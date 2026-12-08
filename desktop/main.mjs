// Billio desktop app (Electron). Starts the Billio server inside the app on 127.0.0.1 and shows it in
// its own window: no Node.js, no browser, no command window for the user.
//   Data:     %LOCALAPPDATA%\Billio\data (database, images, mail key) — untouched by updates and
//             reinstalls; local, not roaming, so a database is never synced between computers
//   Backups:  Documents\Billio Desktop\backups by default (can be changed in the app); a folder of
//             its own, so the zip version's automatic backups never mix with these
//   Updates:  checked on start from the GitHub releases; installed quietly when the user agrees
//   Log:      %LOCALAPPDATA%\Billio\logs\billio.log
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import electronUpdater from 'electron-updater';

const PORT = Number(process.env.BILLIO_PORT ?? 3710);
const here = app.getAppPath();
// Tests open the app with a throw-away data folder instead of the user's (and never update it).
const testRun = Boolean(process.env.BILLIO_USER_DATA);
app.setPath('userData', process.env.BILLIO_USER_DATA ?? path.join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Billio'));

// ---------- A small log for troubleshooting ----------
let logFile = null;
function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map((part) => (part instanceof Error ? part.stack : String(part))).join(' ')}\n`;
  try {
    if (logFile) fs.appendFileSync(logFile, line);
  } catch {
    // logging must never stop the app
  }
}
// The server reports problems with console.error/warn; in a window app nobody would see them.
console.error = (...parts) => log('error', ...parts);
console.warn = (...parts) => log('warn', ...parts);
process.on('uncaughtException', (error) => log('uncaught', error));
process.on('unhandledRejection', (error) => log('unhandled', error));

let mainWindow = null;
let appOrigin = '';
/** Set while closing for an update: then the installer, not a plain quit, ends the app. */
let updating = false;

if (!app.requestSingleInstanceLock()) {
  // Billio is already open: that one comes to the front (see 'second-instance').
  app.quit();
} else {
  start().catch(fail);
}

function fail(error) {
  log('start failed', error);
  dialog.showErrorBox('Billio', `Billio ვერ ჩაირთო.\n\n${error?.message ?? error}\n\nდეტალები: ${logFile ?? app.getPath('userData')}`);
  app.exit(1);
}

async function start() {
  await app.whenReady();
  const userData = app.getPath('userData');
  const dataDir = path.join(userData, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(userData, 'logs'), { recursive: true });
  logFile = path.join(userData, 'logs', 'billio.log');
  log('start', app.getVersion());

  // A secret for this run: the server answers only requests that carry it, and only this app's
  // windows send it. Other programs and other users of the computer cannot use the server.
  const token = crypto.randomBytes(32).toString('hex');

  // Paths for the server, set before it is loaded (the database client reads them on creation).
  Object.assign(process.env, {
    BILLIO_DATA_DIR: dataDir,
    DATABASE_URL: 'file:' + path.join(dataDir, 'billio.db').replace(/\\/g, '/'),
    BILLIO_BACKUP_DIR: path.join(app.getPath('documents'), 'Billio Desktop', 'backups'),
    BILLIO_CLIENT_DIR: path.join(here, 'client'),
    BILLIO_MIGRATIONS_DIR: path.join(here, 'migrations'),
    BILLIO_FONTS_DIR: path.join(here, 'fonts'),
    BILLIO_DESKTOP_TOKEN: token,
    CHECKPOINT_DISABLE: '1',
  });

  const billio = await import(pathToFileURL(path.join(here, 'server.mjs')).href);
  billio.setPdfRenderer(renderPdf);
  const server = await billio.startServer(PORT);
  appOrigin = `http://127.0.0.1:${server.port}`;
  log('server on port', server.port);

  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${appOrigin}/*`] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'X-Billio-Token': token } });
  });
  // Billio needs no camera, microphone, notifications or location: say no to every request.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  Menu.setApplicationMenu(null);

  app.on('web-contents-created', (_event, contents) => guardNavigation(contents));
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      mainWindow = createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => void server.close());

  mainWindow = createWindow();
  checkForUpdates();
}

const sameOrigin = (target) => {
  try {
    return new URL(target).origin === appOrigin;
  } catch {
    return false;
  }
};

/** Every window: Billio's own pages stay in the app, anything else opens in the user's browser. */
function guardNavigation(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(here, 'icon.png') } };
    }
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (sameOrigin(url) || url.startsWith('file:') || url.startsWith('data:')) return; // PDF windows load a file
    event.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: 'Billio',
    icon: path.join(here, 'icon.png'),
    backgroundColor: '#F4F7F6',
    show: false,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  window.once('ready-to-show', () => {
    window.maximize();
    window.show();
  });
  // Closing the main window ends Billio, also when a document window is still open.
  window.on('closed', () => {
    if (window === mainWindow && !updating) app.quit();
  });

  // Unsaved edits: a browser would ask before leaving the page; Electron needs its own question.
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      buttons: ['გასვლა შენახვის გარეშე', 'დარჩენა'],
      defaultId: 1,
      cancelId: 1,
      title: 'Billio',
      message: 'შეუნახავი ცვლილებები დაიკარგება. გახვიდე შენახვის გარეშე?',
    });
    if (choice === 0) event.preventDefault();
  });

  void window.loadURL(`${appOrigin}/`);
  return window;
}

// ---------- PDF with the app's own Chromium ----------

let pdfSession = null;
/** A session that cannot reach the network: documents are self-contained (fonts, images inline). */
function offlineSession() {
  if (pdfSession) return pdfSession;
  pdfSession = session.fromPartition('billio-pdf');
  pdfSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !/^(file|data|blob|about):/.test(details.url) });
  });
  pdfSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  return pdfSession;
}

async function renderPdf(html, footerTemplate) {
  // A file, not a data: address: documents with inlined fonts are several megabytes.
  const file = path.join(os.tmpdir(), `billio-pdf-${process.pid}-${crypto.randomBytes(6).toString('hex')}.html`);
  fs.writeFileSync(file, html);
  const window = new BrowserWindow({
    show: false,
    webPreferences: { session: offlineSession(), sandbox: true, contextIsolation: true, javascript: true },
  });
  try {
    await window.loadFile(file);
    await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    const pdf = await window.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate,
    });
    return Buffer.from(pdf);
  } finally {
    window.destroy();
    fs.rmSync(file, { force: true });
  }
}

// ---------- Updates from GitHub releases ----------

function checkForUpdates() {
  if (!app.isPackaged || testRun || process.env.BILLIO_NO_UPDATE) return;
  const { autoUpdater } = electronUpdater;
  autoUpdater.logger = { info: (m) => log('update', m), warn: (m) => log('update', m), error: (m) => log('update error', m), debug: () => {} };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', async (info) => {
    if (!mainWindow || mainWindow.isDestroyed()) return; // installed on quit anyway
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      buttons: ['ახლავე გადატვირთვა', 'მოგვიანებით'],
      defaultId: 0,
      cancelId: 1,
      title: 'Billio',
      message: `Billio-ს ახალი ვერსია ${info.version} მზადაა.`,
      detail: 'გადატვირთვისას დაყენდება. მონაცემები უცვლელი დარჩება. თუ ახლა არა, დაყენდება, როცა Billio-ს დახურავ.',
    });
    if (response !== 0) return;
    // Close the window first: with unsaved edits the user is asked, and may stay. Only once it is
    // really closed does the installer run, quietly, and Billio start again.
    updating = true;
    mainWindow.once('closed', () => autoUpdater.quitAndInstall(true, true));
    // If the user chooses to stay (unsaved edits), the update is installed when the window is closed later.
    mainWindow.close();
  });
  autoUpdater.checkForUpdates().catch((error) => log('update check failed', error));
  // Billio may stay open for days: look again every few hours. Once one is downloaded, the dialog
  // above has been shown; later checks only find the same version and do nothing.
  let offered = false;
  autoUpdater.once('update-downloaded', () => {
    offered = true;
  });
  setInterval(() => {
    if (!offered) autoUpdater.checkForUpdates().catch((error) => log('update check failed', error));
  }, UPDATE_CHECK_HOURS * 60 * 60 * 1000).unref();
}

const UPDATE_CHECK_HOURS = 6;
