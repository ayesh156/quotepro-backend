import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Multi-path .env resolution so tsx dev, PM2, and VPS/OpenLiteSpeed deployments
 * load environment variables reliably regardless of working directory.
 */
export function loadEnv(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), 'backend', '.env'),
    path.resolve(__dirname, '../../.env'),
    path.resolve(__dirname, '../../../.env'),
  ];

  const seen = new Set<string>();
  for (const envPath of candidates) {
    if (seen.has(envPath)) continue;
    seen.add(envPath);
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
    }
  }
}

loadEnv();

/** Reads and checks environment variables once at start-up, with clear errors. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z
    .string()
    .trim()
    .default('4000')
    .transform((val): number | string => {
      const asNum = Number(val);
      return Number.isInteger(asNum) && asNum > 0 ? asNum : val;
    }),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (v) => v.startsWith('mysql://'),
      'DATABASE_URL must be a MySQL URL like mysql://root:password@localhost:3306/quotepro?allowPublicKeyRetrieval=true&sslmode=disable',
    ),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters').optional(),
  ACCESS_TOKEN_EXPIRY: z.string().default('15m'),
  REFRESH_TOKEN_EXPIRY: z.string().default('7d'),
  JWT_EXPIRES_IN: z.string().optional(),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  CORS_ORIGIN: z.string().optional(),
  BODY_SIZE_LIMIT: z.string().default('5mb'),
  APP_TIMEZONE: z.string().default('Asia/Colombo'),
  // Optional PDF browser executable path (auto-detected if omitted)
  PUPPETEER_EXECUTABLE_PATH: z.string().optional(),
  // Optional SMTP settings for sending Quotation & Invoice emails with PDF attachments
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('\n❌ Invalid environment variables (check your .env file):');
  for (const issue of parsed.error.issues) {
    console.error(`   • ${issue.path.join('.')}: ${issue.message}`);
  }
  console.error('');
  process.exit(1);
}

const rawOrigins = [parsed.data.FRONTEND_URL, parsed.data.CORS_ORIGIN ?? '']
  .join(',')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const env = {
  ...parsed.data,
  JWT_REFRESH_SECRET: parsed.data.JWT_REFRESH_SECRET ?? parsed.data.JWT_SECRET,
  corsOrigins: Array.from(new Set(rawOrigins)),
  isProduction: parsed.data.NODE_ENV === 'production',
};
