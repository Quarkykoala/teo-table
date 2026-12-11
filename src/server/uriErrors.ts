/** Validation and HTTP 400 error responses for malformed percent-encoded URLs. */

import type { NextFunction, Request, Response } from 'express';

const INVALID_URL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Invalid link — TwoTable</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 1.5rem;
        background: #F7F0E1;
        color: #22314F;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.6;
      }
      main {
        width: 100%;
        max-width: 30rem;
        padding: 2rem;
        border: 1px solid #DFD1B4;
        border-radius: 0.75rem;
        background: #FCF8EF;
      }
      h1 {
        margin: 0 0 0.75rem;
        font-family: Georgia, Cambria, "Times New Roman", serif;
        font-weight: 400;
        font-size: 1.875rem;
        line-height: 1.15;
      }
      p {
        margin: 0 0 1.5rem;
        color: #545F77;
      }
      a {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 44px;
        padding: 0.625rem 1.25rem;
        border-radius: 0.5rem;
        background: #C2563B;
        color: #FCF8EF;
        font-size: 14px;
        font-weight: 600;
        text-decoration: none;
      }
      a:hover {
        background: #A6442C;
      }
    </style>
  </head>
  <body>
    <main role="alert">
      <h1>That link looks broken</h1>
      <p>
        The web address could not be read because it contains invalid encoding. If someone sent you
        an invite link, ask them to share it again.
      </p>
      <a href="/#/">Go to the wall</a>
    </main>
  </body>
</html>
`;

export function isUriError(err: unknown): boolean {
  if (err instanceof URIError) {
    return true;
  }
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'URIError';
}

export function isApiRequest(req: Request): boolean {
  const url = req.originalUrl || req.url || '';
  return /^\/api(?:\/|\?|$)/.test(url);
}

/** Rejects requests with malformed percent-encoding before static or route handlers run. */
export function validateRawUrl(req: Request, _res: Response, next: NextFunction): void {
  const rawUrl = req.originalUrl || req.url || '';
  try {
    decodeURIComponent(rawUrl);
    next();
  } catch (err) {
    next(err);
  }
}

export function sendInvalidUrlResponse(req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  if (isApiRequest(req)) {
    res.status(400).json({ error: 'Invalid URL' });
    return;
  }
  res.status(400).type('html').send(INVALID_URL_HTML);
}
