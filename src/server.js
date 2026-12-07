import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import router from './router.js';
import { authMiddleware } from './iam/auth.js';
import { seed } from './config/config.js';
import { errorBody } from './common/response.js';
import './models.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  seed(); // idempotent: seeds the demo dataset on first run
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));
  app.use(authMiddleware);
  app.use('/api', router);
  // Vue 3 + vue-i18n global builds are vendored locally so the demo has no CDN dependency.
  app.use('/vendor', express.static(path.resolve(__dirname, '../vendor')));
  app.use(express.static(path.resolve(__dirname, '../public')));
  app.use((req, res) => res.status(404).json(errorBody({ code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` })));
  app.use((err, _req, res, _next) => {
    const status = err?.status || 500;
    if (status >= 500) console.error('[error]', err);
    res.status(status).json(errorBody(err));
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () => {
    console.log(`[mvp] Shanjiang Overseas Sourcing MVP listening on http://localhost:${port}`);
    console.log('[mvp] Demo accounts: buyer@example.com / alpha@example.com / expert@example.com / supervisor@example.com / admin@example.com / compliance@example.com');
    console.log('[mvp] Password: Demo@12345 | MFA code (non-supplier): 123456');
  });
}
