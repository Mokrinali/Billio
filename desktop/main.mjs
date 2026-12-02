// Billio desktop app (Electron). Starts the Billio server inside the app on 127.0.0.1 and shows it in
// its own window: no Node.js, no browser, no command window for the user.
//   Data:     %APPDATA%\Billio\data (database, images, mail key) — untouched by updates and reinstalls
//   Backups:  Documents\Billio\backups by default (can be changed in the app)
//   Updates:  checked on start from the GitHub releases; installed when the user agrees
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import electronUpdater from 'electron-updater';

const PORT = Number(process.env.BILLIO_PORT ?? 3710);
const here = app.getAppPath();
// Tests open the app with a throw-away data folder instead of the user's.
if (process.env.BILLIO_USER_DATA) app.setPath('userData', process.env.BILLIO_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  // Billio is already open: that window comes to the front (see 'second-instance' below).
  app.quit();
} else {
  void start();
}

// ---------- A small log for troubleshooting: %APPDATA%\Billio\logs\billio.log ----------
let logFile = null;
function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map(String).join(' ')}\n`;
  try {
    if (logFile) fs.appendFileSync(logFile, line);
  } catch {
    // logging must never stop the app
  }
}

async function start() {
  await app.whenReady();
  const userData = app.getPath('userData');
  const dataDir = path.join(userData, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(userData, 'logs'), { recursive: true });
  logFile = path.join(userData, 'logs', 'billio.log');
  log('start', app.getVersion());

  // Paths for the server, set before it is loaded (the database client reads them on creation).
  Object.assign(process.env, {
    BILLIO_DATA_DIR: dataDir,
    DATABASE_URL: 'file:' + path.join(dataDir, 'billio.db').replace(/\\/g, '/'),
    BILLIO_BACKUP_DIR: path.join(app.getPath('documents'), 'Billio', 'backups'),
    BILLIO_CLIENT_DIR: path.join(here, 'client'),
    BILLIO_MIGRATIONS_DIR: path.join(here, 'migrations'),
    BILLIO_FONTS_DIR: path.join(here, 'fonts'),
    CHECKPOINT_DISABLE: '1',
  });

  let server;
  try {
    const billio = await import(pathToFileURL(path.join(here, 'server.mjs')).href);
    billio.setPdfRenderer(renderPdf);
    server = await billio.startServer(PORT);
  } catch (error) {
    log('server failed', error?.stack ?? error);
    dialog.showErrorBox('Billio', `Billio ვერ ჩაირთო.\n\n${error?.message ?? error}\n\nდეტალები: ${logFile}`);
    app.quit();
    return;
  }
  log('server on port', server.port);

  Menu.setApplicationMenu(null);
  const window = createWindow(`http://127.0.0.1:${server.port}/`);
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => void server.close());

  checkForUpdates(window);
}

function createWindow(url) {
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

  const appOrigin = new URL(url).origin;
  // Links to the internet open in the user's browser; Billio's own pages (a full-size document) in a
  // window of their own.
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith(appOrigin)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(here, 'icon.png') } };
    }
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith(appOrigin)) {
      event.preventDefault();
      if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    }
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

  void window.loadURL(url);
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
  return pdfSession;
}

async function renderPdf(html, footerTemplate) {
  // A file, not a data: address: documents with inlined fonts are several megabytes.
  const file = path.join(os.tmpdir(), `billio-pdf-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(file, html);
  const window = new BrowserWindow({
    show: false,
    webPreferences: { session: offlineSession(), sandbox: true, contextIsolation: true },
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

function checkForUpdates(window) {
  if (!app.isPackaged) return;
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (error) => log('update error', error?.message ?? error));
  autoUpdater.on('update-downloaded', async (info) => {
    log('update downloaded', info.version);
    const { response } = await dialog.showMessageBox(window, {
      type: 'info',
      buttons: ['ახლავე გადატვირთვა', 'მოგვიანებით'],
      defaultId: 0,
      cancelId: 1,
      title: 'Billio',
      message: `Billio-ს ახალი ვერსია ${info.version} მზადაა.`,
      detail: 'გადატვირთვისას დაყენდება. მონაცემები უცვლელი დარჩება. თუ ახლა არა, დაყენდება, როცა Billio-ს დახურავ.',
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.checkForUpdates().catch((error) => log('update check failed', error?.message ?? error));
}
