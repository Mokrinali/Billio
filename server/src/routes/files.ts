import { Router } from 'express';
import { notFound } from '../http.ts';
import { isStoredImagePath } from '../images.ts';
import { uploadsDir } from '../paths.ts';

export const filesRouter = Router();

// Serves uploaded logos, signatures and stamps. Only paths the server itself generated are allowed.
filesRouter.get('/files/:folder/:name', (req, res, next) => {
  const relative = `${req.params.folder}/${req.params.name}`;
  if (!isStoredImagePath(relative)) {
    next(notFound('ფაილი'));
    return;
  }
  // SVG files may contain scripts; this policy keeps them inert even if opened directly.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(relative, { root: uploadsDir(), maxAge: '1y', immutable: true }, (error) => {
    if (error && !res.headersSent) next(notFound('ფაილი'));
  });
});
