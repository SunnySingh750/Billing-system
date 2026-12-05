import type { Request, Response } from 'express';
import { createApp } from '../backend/server';

let app: ReturnType<typeof createApp> | undefined;

export default function handler(req: Request, res: Response): void {
  app ??= createApp();
  const url = new URL(req.url || '/', 'http://vercel.local');
  const apiPath = url.searchParams.get('path');

  if (apiPath !== null) {
    url.searchParams.delete('path');
    req.url = `/api/${apiPath.replace(/^\/+/, '')}${url.search}`;
  }

  app(req, res);
}
