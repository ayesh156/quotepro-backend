import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatUptime(seconds: number): string {
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

function formatColomboTimestamp(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Colombo',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(date);
}

/**
 * Renders a self-contained dark minimalist production status dashboard
 * with a live MySQL ping, latency, uptime, heap memory, and Colombo time.
 */
export async function renderStatusPage(): Promise<string> {
  let dbConnected = false;
  let latencyMs = 0;
  let dbError = '';

  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
    latencyMs = Math.max(1, Math.round(performance.now() - start));
  } catch (err) {
    latencyMs = Math.max(1, Math.round(performance.now() - start));
    dbError = err instanceof Error ? err.message.split('\n')[0].slice(0, 110) : 'Database connection failed';
  }

  const uptime = formatUptime(process.uptime());
  const heapMb = (process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1);
  const colomboTime = formatColomboTimestamp(new Date());
  const coreLabel = env.isProduction ? 'Production Core' : 'Development Core';

  const statusText = dbConnected ? 'SYSTEM OPERATIONAL' : 'SYSTEM DEGRADED';
  const dbBadgeText = dbConnected ? 'CONNECTED' : 'DISCONNECTED';
  const dbSubtext = dbConnected
    ? `Live ping successful • Latency: ${latencyMs}ms`
    : `Ping failed (${latencyMs}ms)${dbError ? ` • ${escapeHtml(dbError)}` : ''}`;

  const glowColor = dbConnected ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.16)';
  const statusPillBg = dbConnected ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)';
  const statusPillBorder = dbConnected ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.30)';
  const statusPillColor = dbConnected ? '#34d399' : '#f87171';
  const dotColor = dbConnected ? '#10b981' : '#ef4444';
  const dotGlow = dbConnected ? '0 0 8px rgba(16, 185, 129, 0.85)' : '0 0 8px rgba(239, 68, 68, 0.85)';

  const bannerBg = dbConnected ? 'rgba(16, 185, 129, 0.07)' : 'rgba(239, 68, 68, 0.08)';
  const bannerBorder = dbConnected ? 'rgba(16, 185, 129, 0.24)' : 'rgba(239, 68, 68, 0.28)';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>LC Security — QuotePro Engine Status</title>
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        min-height: 100vh;
        min-height: 100dvh;
        background-color: #090a0c;
        color: #f4f4f5;
        font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      body {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 24px;
        background-image: radial-gradient(600px 420px at 92% 6%, ${glowColor}, transparent 70%);
      }
      .card {
        width: 100%;
        max-width: 560px;
        margin: auto;
        background: #111315;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 16px;
        padding: 28px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      }
      .header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        flex-wrap: wrap;
      }
      .title {
        margin: 0;
        font-size: 18px;
        font-weight: 700;
        letter-spacing: -0.01em;
        color: #ffffff;
      }
      .subtitle {
        margin: 4px 0 0;
        font-size: 13px;
        color: #9ca3af;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 12px;
        border-radius: 9999px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.05em;
        background: ${statusPillBg};
        border: 1px solid ${statusPillBorder};
        color: ${statusPillColor};
        white-space: nowrap;
      }
      .dot {
        width: 7px;
        height: 7px;
        border-radius: 9999px;
        background: ${dotColor};
        box-shadow: ${dotGlow};
      }
      .divider {
        height: 1px;
        background: rgba(255, 255, 255, 0.08);
        margin: 20px 0;
      }
      .db-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        padding: 14px 16px;
        border-radius: 12px;
        background: ${bannerBg};
        border: 1px solid ${bannerBorder};
      }
      .db-title {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
        color: #f9fafb;
      }
      .db-sub {
        margin: 3px 0 0;
        font-size: 12px;
        color: #9ca3af;
      }
      .db-badge {
        padding: 4px 10px;
        border-radius: 9999px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.05em;
        background: ${statusPillBg};
        border: 1px solid ${statusPillBorder};
        color: ${statusPillColor};
        white-space: nowrap;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
        margin-top: 16px;
      }
      .metric {
        background: rgba(255, 255, 255, 0.025);
        border: 1px solid rgba(255, 255, 255, 0.07);
        border-radius: 12px;
        padding: 14px 16px;
      }
      .metric-label {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        color: #71717a;
        text-transform: uppercase;
      }
      .metric-value {
        margin-top: 6px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 15px;
        font-weight: 700;
        color: #f4f4f5;
      }
      .btn {
        display: block;
        width: 100%;
        margin-top: 18px;
        padding: 11px 16px;
        text-align: center;
        text-decoration: none;
        font-size: 13px;
        font-weight: 600;
        color: #e4e4e7;
        background: #1c1f24;
        border: 1px solid rgba(255, 255, 255, 0.09);
        border-radius: 10px;
        transition: background-color 150ms ease, border-color 150ms ease, transform 150ms ease;
      }
      .btn:hover {
        background: #242830;
        border-color: rgba(255, 255, 255, 0.18);
        transform: translateY(-1px);
      }
      .footer {
        margin-top: 18px;
        text-align: center;
        font-size: 11px;
        color: #71717a;
      }
      @media (max-width: 480px) {
        .card { padding: 20px; }
        .grid { grid-template-columns: 1fr; }
        .db-banner { flex-direction: column; align-items: flex-start; }
      }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="header">
        <div>
          <h1 class="title">LC Security — QuotePro Engine</h1>
          <p class="subtitle">Express REST API • ${escapeHtml(coreLabel)}</p>
        </div>
        <span class="pill">
          <span class="dot" aria-hidden="true"></span>
          ${statusText}
        </span>
      </div>

      <div class="divider"></div>

      <div class="db-banner">
        <div>
          <p class="db-title">MySQL Database (Prisma Client)</p>
          <p class="db-sub">${dbSubtext}</p>
        </div>
        <span class="db-badge">${dbBadgeText}</span>
      </div>

      <div class="grid">
        <div class="metric">
          <div class="metric-label">ENVIRONMENT</div>
          <div class="metric-value">${escapeHtml(env.NODE_ENV)}</div>
        </div>
        <div class="metric">
          <div class="metric-label">PROCESS UPTIME</div>
          <div class="metric-value">${escapeHtml(uptime)}</div>
        </div>
        <div class="metric">
          <div class="metric-label">HEAP MEMORY</div>
          <div class="metric-value">${escapeHtml(heapMb)} MB</div>
        </div>
        <div class="metric">
          <div class="metric-label">API RUNTIME</div>
          <div class="metric-value">Active (REST)</div>
        </div>
      </div>

      <a class="btn" href="/api/health">JSON Health Ping</a>

      <div class="footer">Asia/Colombo Time • ${escapeHtml(colomboTime)}</div>
    </main>
  </body>
</html>`;
}
