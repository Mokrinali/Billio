// Billio runs on this computer only. A website open in another tab can still make the browser send
// requests to 127.0.0.1, so every request is checked:
// - Host must be a loopback name. Otherwise a site could point its own domain at 127.0.0.1
//   (DNS rebinding) and then read and change everything as if it were Billio itself.
// - A request that changes something must come from the Billio page itself: browsers always send
//   Origin with such requests, and it must name the same host and port the request went to. A page of
//   another site, or of another program on this computer (another port), is refused.
// - A request sent from another site's page for something else than opening it (an <img> pointing at
//   a PDF, say) is refused too: it could only be used to keep the computer busy.
import type { RequestHandler } from 'express';
import { HttpError } from './http.ts';

/** The whole Host value: a loopback name and an optional port, nothing before or after. */
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;
const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameHost(origin: string, host: string): boolean {
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false; // "null" from sandboxed frames and local files
  }
}

export const localOnly: RequestHandler = (req, _res, next) => {
  // The desktop app gives its own window a secret made at each start: then no other program, and no
  // other user of a shared computer, can use this server even from the same machine.
  const desktopToken = process.env.BILLIO_DESKTOP_TOKEN;
  if (desktopToken && req.headers['x-billio-token'] !== desktopToken) {
    next(new HttpError(403, 'Billio-ს ეს ასლი მხოლოდ თავისი ფანჯრიდან იხსნება.'));
    return;
  }
  const host = req.headers.host ?? '';
  if (!LOOPBACK_HOST.test(host)) {
    next(new HttpError(403, 'Billio მხოლოდ ამ კომპიუტერიდან იხსნება: http://127.0.0.1:5173'));
    return;
  }
  const site = req.headers['sec-fetch-site'];
  if (READ_ONLY.has(req.method)) {
    if (site === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate') {
      next(new HttpError(403, 'მოთხოვნა სხვა საიტიდან მოვიდა და უარყოფილია.'));
      return;
    }
  } else {
    const origin = req.headers.origin;
    if (site === 'cross-site' || (origin !== undefined && !sameHost(origin, host))) {
      next(new HttpError(403, 'მოთხოვნა სხვა საიტიდან მოვიდა და უარყოფილია.'));
      return;
    }
  }
  next();
};
