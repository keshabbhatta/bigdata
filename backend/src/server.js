import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, describeDbUrl } from './config.js';
import { api } from './routes/index.js';
import { registry, httpMetrics } from './middleware/metrics.js';
import { migrate } from './database/migrate.js';
import { seedDemoData, seedUsers } from './database/seed.js';
import { loadReferenceData } from './database/referenceData.js';
import { closePools, withAdvisoryLock } from './database/pool.js';
import { initStorage } from './services/storageService.js';
import { connectKafka, disconnectKafka } from './kafka/producer.js';
import { startOutboxPublisher, stopOutboxPublisher } from './kafka/outboxPublisher.js';
import { startReminders, stopReminders } from './services/reminderService.js';
import { startCoordination, stopCoordination, loadDbPointer } from './coordination/coordinator.js';
import { startFailoverMonitor, stopFailoverMonitor, refreshDbHealth } from './coordination/failover.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com'],
      scriptSrc: ["'self'", 'https://accounts.google.com'],
      // blob: shows a lab report PDF the app downloaded (with the user's sign-in) in a preview.
      frameSrc: ['https://accounts.google.com', 'blob:'],
      connectSrc: ["'self'", 'https://accounts.google.com'],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  // "Continue with Google" opens Google's sign-in in a pop-up window that must send the
  // result back to this page. 'same-origin' (helmet's default) cuts that link, so on many
  // phones the pop-up stayed blank. This setting keeps the protection but allows the pop-up.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  // Google checks which website asks for sign-in from the Referer header; 'no-referrer'
  // hid it. Send only our own address (never full page paths) to other sites.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
app.use(cors({
  origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
  exposedHeaders: ['X-Instance-Id'],
}));
app.use(compression());
// inflate:true lets the app send gzip-compressed sync batches (saves bandwidth on 2G).
// Webhooks keep the exact bytes received, to check the sender's signature.
// File uploads are larger: their routes parse the body themselves with a higher limit
// (this parser running first would refuse them at 2 MB).
const FILE_UPLOADS = [/^\/api\/attachments\/?$/, /^\/api\/patients\/[^/]+\/lab-reports\/?$/];
const isJson = (req) => /^application\/(.+\+)?json/i.test(req.headers['content-type'] || '');
app.use(express.json({
  limit: '2mb', inflate: true,
  type: (req) => isJson(req) && !(req.method === 'POST' && FILE_UPLOADS.some((re) => re.test(req.path))),
  verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/api/webhooks/')) req.rawBody = buf; },
}));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'tiny' : 'dev', { skip: (req) => req.path === '/metrics' }));
app.use(httpMetrics);
app.use((_req, res, next) => { res.setHeader('X-Instance-Id', config.instanceId); next(); });

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', registry.contentType);
  res.end(await registry.metrics());
});
app.use('/api', api);

// Serve the built React app (single-server deployment).
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'frontend', 'dist');
if (config.serveFrontend && fs.existsSync(dist)) {
  // ---- Search engines -------------------------------------------------------
  // The public address, e.g. https://sewika.onrender.com (PUBLIC_URL, or worked out from the request).
  const baseUrl = (req) => (process.env.PUBLIC_URL || `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const PUBLIC_PAGES = ['/home', '/problems/signal', '/problems/power', '/problems/shared-records', '/login'];
  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`);
  });
  app.get('/sitemap.xml', (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const urls = PUBLIC_PAGES.map((p) => `  <url><loc>${baseUrl(req)}${p}</loc><lastmod>${today}</lastmod></url>`).join('\n');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  });
  // index.html with the full address of the share image, a canonical link and, if set,
  // Google Search Console's ownership tag (GOOGLE_SITE_VERIFICATION).
  const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const sendIndex = (req, res) => {
    const base = baseUrl(req);
    const page = PUBLIC_PAGES.includes(req.path) ? req.path : '/home';
    const verify = process.env.GOOGLE_SITE_VERIFICATION
      ? `<meta name="google-site-verification" content="${process.env.GOOGLE_SITE_VERIFICATION.replace(/[^\w-]/g, '')}" />` : '';
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(indexHtml
      .replace('content="/og-image.png"', `content="${base}/og-image.png"`)
      .replace('</head>', `    <link rel="canonical" href="${base}${page}" />\n    <meta property="og:url" content="${base}${page}" />\n    ${verify}\n  </head>`));
  };
  app.get('/', sendIndex);
  app.get('/index.html', sendIndex);

  app.use(express.static(dist, {
    index: false,
    setHeaders: (res, file) => {
      if (file.endsWith('sw.js') || file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  app.get(/^(?!\/api|\/metrics).*/, sendIndex);
  console.log('[web] serving frontend from', dist);
}

app.use((req, res) => res.status(404).json({ error: `No route for ${req.method} ${req.path}` }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || (err.type === 'entity.too.large' ? 413 : 500);
  // Errors the code raises on purpose (httpError, e.g. 503 "email is not set up") carry a message
  // written for the user; only unexpected crashes are hidden behind the generic text.
  const intended = Boolean(err.status) && !err.type;
  if (status >= 500) console.error('[error]', req.method, req.path, intended ? err.message : err);
  if (status === 413) return res.status(413).json({ error: 'The file is too large. Choose a smaller file (lab reports: up to 10 MB).' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request could not be read. Try again.' });
  res.status(status).json({ error: status >= 500 && !intended ? 'Something went wrong on the server. Try again.' : err.message });
});

async function start() {
  console.log(`[startup] database: ${describeDbUrl(config.db.primaryUrl)}`);
  await loadDbPointer();
  // Wait for the database (it may still be starting inside Docker).
  for (let i = 1; ; i += 1) {
    try {
      await migrate();
      break;
    } catch (e) {
      if (i >= 30) throw e;
      const why = e.message || e.code || e.errors?.map((x) => x.code).join(', ') || 'no answer';
      console.log(`[startup] database ${describeDbUrl(config.db.primaryUrl)} not ready (${why}); retry ${i}/30`);
      if (i === 1 && process.env.RENDER && /localhost|127\.0\.0\.1/.test(config.db.primaryUrl)) {
        console.log('[startup] DATABASE_URL is missing or wrong: it must be the full postgresql://... link from Neon.');
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  // Two API instances start at the same time in Docker; only one may seed.
  await withAdvisoryLock(424243, async () => {
    await (config.seedDemoData ? seedDemoData() : seedUsers());
    // Real public data (health facilities of Nepal, WHO indicators), loaded once.
    await loadReferenceData().catch((e) => console.warn('[reference] not loaded:', e.message));
  });
  await initStorage();
  await refreshDbHealth();
  if (config.kafka.brokers.length) connectKafka();

  await startCoordination({
    // Follow-up reminder messages are switched off for now (no WhatsApp / SMS yet):
    // set REMINDERS=on to start them again.
    onElected: () => { startOutboxPublisher(); startFailoverMonitor(); if (process.env.REMINDERS === 'on') startReminders(); },
    onDemoted: () => { stopOutboxPublisher(); stopFailoverMonitor(); stopReminders(); },
  });

  const server = app.listen(config.port, () => {
    console.log(`[web] Sewika API ${config.instanceId} listening on :${config.port}`);
  });

  const shutdown = async () => {
    console.log('[web] shutting down');
    server.close();
    stopOutboxPublisher();
    stopReminders();
    stopFailoverMonitor();
    await disconnectKafka();
    await stopCoordination();
    await closePools();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((e) => {
  console.error('[startup] fatal:', e);
  process.exit(1);
});

export { app };
