import 'express-async-errors';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';

import { getDb, closeDb } from './db';
import authRoutes from './routes/auth';
import catalogRoutes from './routes/catalog';
import inventoryRoutes from './routes/inventory';
import purchasesRoutes from './routes/purchases';
import salesRoutes from './routes/sales';
import partiesRoutes from './routes/parties';
import returnsRoutes from './routes/returns';
import reportsRoutes from './routes/reports';
import settingsRoutes from './routes/settings';

dotenv.config();

export function createApp() {
  getDb();

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  const uploadsDir = path.resolve(__dirname, '..', 'data', 'uploads');
  if (!process.env.VERCEL) {
    fs.mkdirSync(uploadsDir, { recursive: true });
    app.use('/uploads', express.static(uploadsDir));
  }

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/catalog', catalogRoutes);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/purchases', purchasesRoutes);
  app.use('/api/sales', salesRoutes);
  app.use('/api/parties', partiesRoutes);
  app.use('/api/returns', returnsRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/settings', settingsRoutes);

  // Serve built Vite frontend in production
  const distPath = path.resolve(__dirname, '..', '..', 'frontend', 'dist');
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4000);
  const app = createApp();
  const server = app.listen(port, () => {
    console.log(`Hardware Shop Server running on http://localhost:${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      void closeDb().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
