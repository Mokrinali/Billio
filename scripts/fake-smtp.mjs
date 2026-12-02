// A tiny SMTP server for tests and the browser check: it accepts mail on 127.0.0.1 and keeps it in memory.
// Supports EHLO, AUTH PLAIN / LOGIN (one user and password), MAIL, RCPT, DATA, RSET, NOOP, QUIT.
import net from 'node:net';

/**
 * @param {{ user: string, password: string }} account
 * @returns {Promise<import('./fake-smtp.d.mts').FakeSmtp>}
 */
export async function startFakeSmtp(account) {
  /** @type {import('./fake-smtp.d.mts').ReceivedMail[]} */
  const messages = [];

  const server = net.createServer((socket) => {
    socket.setEncoding('latin1');
    let buffer = '';
    let authed = false;
    /** @type {null | 'user' | 'password'} */
    let loginStep = null;
    let loginUser = '';
    let envelope = { from: '', to: /** @type {string[]} */ ([]) };
    /** @type {string[] | null} */
    let data = null;

    const reply = (/** @type {string} */ line) => socket.write(`${line}\r\n`);
    const checkLogin = (/** @type {string} */ user, /** @type {string} */ password) => {
      authed = user === account.user && password === account.password;
      reply(authed ? '235 2.7.0 Authentication successful' : '535 5.7.8 Authentication credentials invalid');
    };

    reply('220 fake-smtp ready');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);

        if (data) {
          if (line === '.') {
            const raw = Buffer.from(data.join('\r\n'), 'latin1').toString('utf8');
            messages.push({ from: envelope.from, to: envelope.to, raw });
            data = null;
            envelope = { from: '', to: [] };
            reply('250 2.0.0 Queued');
          } else {
            data.push(line.startsWith('..') ? line.slice(1) : line);
          }
          continue;
        }

        if (loginStep) {
          const value = Buffer.from(line, 'base64').toString('utf8');
          if (loginStep === 'user') {
            loginUser = value;
            loginStep = 'password';
            reply('334 UGFzc3dvcmQ6');
          } else {
            loginStep = null;
            checkLogin(loginUser, value);
          }
          continue;
        }

        const [command = '', ...rest] = line.split(' ');
        const argument = rest.join(' ');
        switch (command.toUpperCase()) {
          case 'EHLO':
          case 'HELO':
            socket.write('250-fake-smtp\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n');
            break;
          case 'AUTH': {
            const [mechanism = '', initial] = argument.split(' ');
            if (mechanism.toUpperCase() === 'PLAIN') {
              const [, user = '', password = ''] = Buffer.from(initial ?? '', 'base64').toString('utf8').split('\0');
              checkLogin(user, password);
            } else if (mechanism.toUpperCase() === 'LOGIN') {
              loginStep = 'user';
              reply('334 VXNlcm5hbWU6');
            } else {
              reply('504 Unknown mechanism');
            }
            break;
          }
          case 'MAIL':
            if (!authed) reply('530 5.7.0 Authentication required');
            else {
              envelope.from = /<([^>]*)>/.exec(argument)?.[1] ?? '';
              reply('250 OK');
            }
            break;
          case 'RCPT':
            envelope.to.push(/<([^>]*)>/.exec(argument)?.[1] ?? '');
            reply('250 OK');
            break;
          case 'DATA':
            data = [];
            reply('354 End data with <CR><LF>.<CR><LF>');
            break;
          case 'RSET':
            envelope = { from: '', to: [] };
            reply('250 OK');
            break;
          case 'NOOP':
            reply('250 OK');
            break;
          case 'QUIT':
            reply('221 Bye');
            socket.end();
            break;
          default:
            reply('502 Command not implemented');
        }
      }
    });
    socket.on('error', () => {});
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {net.AddressInfo} */ (server.address());
  return {
    port: address.port,
    messages,
    close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
  };
}

/** Decodes "=?UTF-8?B?...?=" and "=?UTF-8?Q?...?=" words in a header value. */
export function decodeHeader(/** @type {string} */ value) {
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_match, _charset, encoding, text) =>
      encoding.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64').toString('utf8')
        : Buffer.from(
            text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (/** @type {string} */ _m, /** @type {string} */ hex) => String.fromCharCode(parseInt(hex, 16))),
            'latin1',
          ).toString('utf8'),
    );
}

/** One header of a raw message (folded lines joined, encoded words decoded). */
export function header(/** @type {string} */ raw, /** @type {string} */ name) {
  const head = raw.split(/\r\n\r\n/)[0] ?? '';
  const unfolded = head.replace(/\r\n[ \t]+/g, ' ');
  const line = unfolded.split('\r\n').find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return line ? decodeHeader(line.slice(name.length + 1).trim()) : '';
}

/**
 * The attachment's file name from part headers: plain `filename=`, RFC 2231 `filename*=` and its
 * split form `filename*0*=utf-8''…; filename*1*=…`, or the encoded `name=` of Content-Type.
 */
function attachmentName(/** @type {string} */ headText) {
  const pieces = [...headText.matchAll(/filename\*(\d+)?(\*)?="?([^";\r\n]*)"?/gi)]
    .map((match) => ({ index: Number(match[1] ?? 0), encoded: Boolean(match[2]) || match[1] === undefined, value: match[3] ?? '' }))
    .sort((a, b) => a.index - b.index);
  if (pieces.length > 0) {
    const joined = pieces
      .map((piece) => (piece.encoded ? piece.value.replace(/^[\w-]+'[\w-]*'/, '') : encodeURIComponent(piece.value)))
      .join('');
    return decodeURIComponent(joined);
  }
  const plain = /filename="?([^";\r\n]+)"?/i.exec(headText) ?? /\bname="([^"]+)"/i.exec(headText);
  return plain ? decodeHeader(plain[1] ?? '') : '';
}

/**
 * The parts of a multipart message with their decoded bodies.
 * @returns {{ contentType: string, filename: string, body: Buffer }[]}
 */
export function mimeParts(/** @type {string} */ raw) {
  const boundary = /boundary="?([^";\r\n]+)"?/i.exec(raw)?.[1];
  // A message without attachments is a single part: its own headers and body.
  const sections = boundary ? raw.split(`--${boundary}`).slice(1, -1) : [raw];
  /** @type {{ contentType: string, filename: string, body: Buffer }[]} */
  const parts = [];
  for (const section of sections) {
    const split = section.indexOf('\r\n\r\n');
    const headText = section.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
    const bodyText = section.slice(split + 4).replace(/\r\n$/, '');
    if (/multipart\//i.test(headText)) {
      parts.push(...mimeParts(section.trimStart()));
      continue;
    }
    const encoding = /content-transfer-encoding:\s*([^\s;]+)/i.exec(headText)?.[1]?.toLowerCase();
    const body =
      encoding === 'base64'
        ? Buffer.from(bodyText.replace(/\s+/g, ''), 'base64')
        : encoding === 'quoted-printable'
          ? Buffer.from(
              bodyText.replace(/=\r\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16))),
              'latin1',
            )
          : Buffer.from(bodyText, 'utf8');
    const filename = attachmentName(headText);
    parts.push({ contentType: (/content-type:\s*([^;\s]+)/i.exec(headText)?.[1] ?? '').toLowerCase(), filename, body });
  }
  return parts;
}
