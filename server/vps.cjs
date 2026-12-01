/**
 * Runs the whole app on a VPS (instead of Vercel): the built website (dist/), every /api route
 * (server/retail_backend/server.cjs) and the ERP <-> Retail sync (server/retailSyncHandler.cjs),
 * on one port. Start it with pm2 (see ecosystem.config.cjs):
 *
 *   npm run build            # makes dist/
 *   pm2 start ecosystem.config.cjs
 *
 * Settings come from the .env file next to package.json (loaded by node --env-file=.env).
 */
const path = require('path');
const fs = require('fs');
const express = require('express');

const { handleRetailSyncRequest } = require('./retailSyncHandler.cjs');
const { app: api } = require('./retail_backend/server.cjs');

const DIST = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4000);

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist/index.html not found: run "npm run build" first.');
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');

// the ERP <-> Retail sync reads the raw request itself (as on Vercel)
app.use((req, res, next) => (String(req.url || '').startsWith('/api/retail-sync') ? handleRetailSyncRequest(req, res) : next()));

// the website: hashed files cached for a year, index.html never (so a new deploy shows at once)
app.use(express.static(DIST, {
  index: false,
  setHeaders: (res, file) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache'),
}));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(DIST, 'index.html'));
});

// every /api route and /uploads
app.use(api);

app.listen(PORT, '127.0.0.1', () => console.log(`Argus BI on http://127.0.0.1:${PORT} (behind nginx)`));
