// Requests the API is still working on. A restore closes the database and swaps its file; a PDF render
// or mail send that is still running would reopen it halfway, and on Windows the swap then fails.
// So the restore first waits until nothing else is in progress.
import type { RequestHandler, Response } from 'express';

const active = new Set<Response>();
let backgroundJobs = 0;

/**
 * Counts a request from when it passes the "restoring" gate until its handler has answered.
 * A browser that gives up (reload, closed tab) closes the connection while the handler may still be
 * sending a mail or writing to the database, so the connection closing is not the end: the handler
 * ending its response (res.writableEnded) is.
 */
export const trackRequests: RequestHandler = (_req, res, next) => {
  active.add(res);
  const done = () => {
    if (res.writableEnded) active.delete(res);
  };
  res.once('finish', done);
  res.once('close', done);
  next();
};

/** Requests whose handler is still running. */
function running(own: Response | undefined): boolean {
  let busy = false;
  for (const res of active) {
    if (res.writableEnded) active.delete(res); // answered after its client left
    else if (res !== own) busy = true;
  }
  return busy;
}

/** Runs work that is not a request (the automatic backup) so a restore waits for it too. */
export async function asBackgroundJob<T>(work: () => Promise<T>): Promise<T> {
  backgroundJobs++;
  try {
    return await work();
  } finally {
    backgroundJobs--;
  }
}

/**
 * Waits until no request (other than `own`, the restore request itself) and no background job is
 * running. Returns false if that did not happen within `timeoutMs`.
 */
export async function waitForIdle(own: Response | undefined, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const busy = () => backgroundJobs > 0 || running(own);
  while (busy()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}
