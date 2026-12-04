import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { connectDB, isDbConnected, prisma } from './lib/prisma.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { clientsRouter } from './modules/clients/clients.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { invoicesRouter } from './modules/invoices/invoices.routes.js';
import { productsRouter } from './modules/products/products.routes.js';
import { storeRouter } from './modules/products/store.routes.js';
import { quotationsRouter } from './modules/quotations/quotations.routes.js';
import { settingsRouter, getOrCreateSettings } from './modules/settings/settings.routes.js';
import { closePdfBrowser } from './services/pdf.service.js';
import { renderStatusPage } from './utils/statusPage.js';

// ── 1. Zero-Crash Process Shield ───────────────────────────────────
const IGNORED_STREAM_CODES = new Set(['EPIPE', 'ECONNRESET', 'ERR_STREAM_WRITE_AFTER_END', 'ECANCELED']);

process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
  const code = err?.code ?? '';
  const msg = (err?.message ?? '').toLowerCase();
  if (IGNORED_STREAM_CODES.has(code) || msg.includes('write after end')) {
    return;
  }
  console.error('❌ Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('❌ Unhandled Rejection:', reason);
});

// Extend Express Request with requestId
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// ── 2. Trust Proxy ─────────────────────────────────────────────────
app.set('trust proxy', 1);
app.disable('x-powered-by');

// ── 3. Origin Header Cleanup Middleware ────────────────────────────
app.use((req: Request, _res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.includes(',')) {
    req.headers.origin = origin.split(',')[0].trim();
  }
  next();
});

// ── 4. Header De-duplication Guard ─────────────────────────────────
app.use((_req: Request, res: Response, next: NextFunction) => {
  const originalWriteHead = res.writeHead.bind(res) as typeof res.writeHead;

  const collapseHeader = (name: string) => {
    const val = res.getHeader(name);
    if (Array.isArray(val)) {
      res.setHeader(name, val[0].toString().trim());
    } else if (typeof val === 'string' && val.includes(',')) {
      res.setHeader(name, val.split(',')[0].trim());
    }
  };

  res.writeHead = function patchedWriteHead(
    statusCode: number,
    statusMessageOrHeaders?: string | http.OutgoingHttpHeaders | http.OutgoingHttpHeader[],
    headersArg?: http.OutgoingHttpHeaders | http.OutgoingHttpHeader[],
  ) {
    collapseHeader('Access-Control-Allow-Origin');
    collapseHeader('Vary');

    const headersObj =
      typeof statusMessageOrHeaders === 'object' && !Array.isArray(statusMessageOrHeaders)
        ? statusMessageOrHeaders
        : typeof headersArg === 'object' && !Array.isArray(headersArg)
          ? headersArg
          : undefined;

    if (headersObj) {
      for (const key of Object.keys(headersObj)) {
        const lower = key.toLowerCase();
        if (lower === 'access-control-allow-origin' || lower === 'vary') {
          const raw = headersObj[key];
          if (Array.isArray(raw)) {
            headersObj[key] = String(raw[0]).trim();
          } else if (typeof raw === 'string' && raw.includes(',')) {
            headersObj[key] = raw.split(',')[0].trim();
          }
        }
      }
    }

    return originalWriteHead(statusCode, statusMessageOrHeaders as string, headersArg);
  } as typeof res.writeHead;

  next();
});

// ── 5. Request ID Tracing ──────────────────────────────────────────
app.use((req: Request, res: Response, next: NextFunction) => {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && incoming.trim()
      ? incoming.trim()
      : Array.isArray(incoming) && incoming[0]?.trim()
        ? incoming[0].trim()
        : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-ID', requestId);
  next();
});

// ── 6. Security Headers (Helmet) ───────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: env.isProduction
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", 'https://static.cloudflareinsights.com'],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            frameSrc: ["'self'", 'https://maps.google.com', 'https://www.google.com'],
            connectSrc: [
              "'self'",
              `http://localhost:${env.PORT}`,
              'https://lcsecurity.nebulainfinite.com',
              'https://api-lcsecurity.nebulainfinite.com',
              'https://cloudflareinsights.com',
              ...env.corsOrigins,
            ],
          },
        }
      : false,
    hsts: env.isProduction
      ? {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: true,
        }
      : false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }),
);

// ── 7. Bulletproof CORS ────────────────────────────────────────────
const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

const configuredAllowedOrigins = [
  'https://lcsecurity.nebulainfinite.com',
  'https://api-lcsecurity.nebulainfinite.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  process.env.FRONTEND_URL || '',
  ...env.corsOrigins,
].filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);

      const cleanOrigin = origin.replace(/\/+$/, '');
      const isAllowed =
        configuredAllowedOrigins.some((item) => cleanOrigin === item.replace(/\/+$/, '')) ||
        LOCALHOST_ORIGIN_RE.test(cleanOrigin) ||
        /nebulainfinite\.com$/i.test(cleanOrigin);

      if (isAllowed) {
        return callback(null, cleanOrigin);
      }

      // Safe Fallback to LC Security Frontend domain
      return callback(null, process.env.FRONTEND_URL || 'https://lcsecurity.nebulainfinite.com');
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Cookie',
      'X-Requested-With',
      'Accept',
      'X-Request-ID',
      'Cache-Control',
      'Pragma',
      'Expires',
    ],
    exposedHeaders: ['Set-Cookie', 'X-Request-ID'],
    maxAge: 86400,
  }),
);

// ── 8. Compression (BEFORE body parsers) ───────────────────────────
app.use(compression({ threshold: 1024 }));

// ── 9. Body & Cookie Parsers ───────────────────────────────────────
app.use(express.json({ limit: env.BODY_SIZE_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: env.BODY_SIZE_LIMIT }));
app.use(cookieParser());

// ── 10. Additional Security Headers ────────────────────────────────
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (env.isProduction) {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
  next();
});

// ── 11. Static Uploads Serving ─────────────────────────────────────
const uploadsCandidates = [
  path.resolve(process.cwd(), 'public', 'uploads'),
  path.resolve(__dirname, '../public/uploads'),
];
const uploadsDir = uploadsCandidates.find((dir) => fs.existsSync(dir)) ?? uploadsCandidates[0];

const uploadsMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (!fs.existsSync(uploadsDir)) {
    return next();
  }
  return express.static(uploadsDir)(req, res, next);
};

app.use('/uploads', uploadsMiddleware);
app.use('/api/uploads', uploadsMiddleware);

// ── 12. Health Check & Status Page ─────────────────────────────────
app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    service: 'quotepro-api',
    environment: env.NODE_ENV,
    uptime: Math.round(process.uptime()),
    dbConnected: isDbConnected(),
    timestamp: new Date().toISOString(),
  });
});

const handleStatusPage = async (_req: Request, res: Response) => {
  const html = await renderStatusPage();
  const isDegraded = html.includes('SYSTEM DEGRADED');
  res.status(isDegraded ? 503 : 200).type('text/html; charset=utf-8').send(html);
};

app.get('/api/test', handleStatusPage);
app.get('/test', handleStatusPage);

// ── 13. Routes & Global Error Handler ──────────────────────────────
const api = Router();
api.use('/auth', authRouter);

// Safe public branding endpoint (used by Storefront, Contact page & Login page before authentication).
api.get('/settings/branding', async (_req: Request, res: Response) => {
  const s = await getOrCreateSettings();
  res.json({
    name: s.companyName,
    logo: s.companyLogo,
    address: s.companyAddress,
    phone: s.companyPhone,
    secondaryPhone: s.secondaryPhone,
    whatsappNumber: s.whatsappNumber,
    email: s.companyEmail,
    businessHours: s.businessHours,
    googleMapsEmbedUrl: s.googleMapsEmbedUrl,
  });
});

// Public read-only storefront catalog endpoints.
api.use('/store', storeRouter);

// Everything below requires an authenticated user.
api.use(requireAuth);
api.use('/clients', clientsRouter);
api.use('/quotations', quotationsRouter);
api.use('/invoices', invoicesRouter);
api.use('/products', productsRouter);
api.use('/settings', settingsRouter);
api.use('/dashboard', dashboardRouter);

app.use('/api', api);
app.use(notFoundHandler);
app.use(errorHandler);

// ── 14. Server Initialization & Lifecycle ──────────────────────────
let server: http.Server | undefined;

async function startServer(): Promise<void> {
  await connectDB();

  server = app.listen(env.PORT, () => {
    const portLabel = typeof env.PORT === 'number' ? `http://localhost:${env.PORT}/api` : String(env.PORT);
    console.log(`✅ QuotePro API running on ${portLabel} (${env.NODE_ENV})`);
    console.log(`   Allowed frontend origins: ${env.corsOrigins.join(', ')}`);
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`❌ Port ${env.PORT} is already in use (EADDRINUSE). Exiting.`);
      process.exit(1);
    }
    console.error('❌ Server error:', err);
    process.exit(1);
  });
}

async function shutdown(signal: string): Promise<void> {
  console.log(`\n${signal} received, shutting down gracefully…`);
  const forceTimer = setTimeout(() => {
    console.error('❌ Graceful shutdown timed out, forcing exit.');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  if (server) {
    server.close(async () => {
      await closePdfBrowser();
      await prisma.$disconnect();
      process.exit(0);
    });
  } else {
    await closePdfBrowser();
    await prisma.$disconnect();
    process.exit(0);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

if (process.env.NODE_ENV !== 'test') {
  void startServer();
}

export default app;
