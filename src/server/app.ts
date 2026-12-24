import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function createExpressApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', (_request, response) => {
    response.json({ ok: true, service: 'ugadudl' });
  });

  const clientRoot = path.resolve(process.cwd(), 'dist/client');
  if (existsSync(clientRoot)) {
    app.use(express.static(clientRoot, { maxAge: '1h', index: false }));
    app.get('*', (_request, response) => {
      response.sendFile(path.join(clientRoot, 'index.html'));
    });
  }

  return app;
}
