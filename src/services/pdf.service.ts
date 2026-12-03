import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser } from 'puppeteer-core';
import { env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';
import {
  amountToWords,
  escapeHtml,
  formatCurrency,
  formatDateDisplay,
  formatNumber,
} from '../lib/formatters.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface PdfLineItem {
  description: string;
  warranty?: string;
  quantity: number;
  unitPrice: number;
  imageUrl?: string | null;
}

export interface PdfDocumentData {
  kind: 'quotation' | 'invoice';
  docNumber: string;
  linkedQuoteNumber?: string | null;
  status: string;
  issueDate: string;
  dueOrValidDate: string;
  validityDays?: number;
  client: {
    companyName: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    taxId?: string;
  };
  installationSite?: string;
  items: PdfLineItem[];
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  tax: {
    vatEnabled: boolean;
    vatRate: number;
    ssclEnabled: boolean;
    ssclRate: number;
  };
  totals: {
    subtotal: number;
    discountAmount: number;
    netAmount: number;
    ssclAmount: number;
    vatAmount: number;
    grandTotal: number;
  };
  notes?: string;
  paymentDetails?: string;
  paymentMethod?: string;
  company: {
    name: string;
    logo?: string | null;
    address: string;
    phone: string;
    secondaryPhone?: string;
    email: string;
    tin?: string;
    vatRegNo?: string;
    businessHours?: string;
  };
  defaultWarranty?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
};

/**
 * Resolves a local asset path (like `/logo.jpg` or `/uploads/item.png`) into an inline
 * base64 data URI so headless Chromium never fails on relative URLs or missing static mounts.
 */
function resolveAssetUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const rel = trimmed.replace(/^\/+/, '');
  const candidates = [
    path.resolve(process.cwd(), 'public', rel),
    path.resolve(process.cwd(), 'backend', 'public', rel),
    path.resolve(process.cwd(), '../frontend/public', rel),
    path.resolve(__dirname, '../../public', rel),
    path.resolve(__dirname, '../../../frontend/public', rel),
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_BY_EXT[ext] ?? 'image/jpeg';
      const b64 = fs.readFileSync(filePath).toString('base64');
      return `data:${mime};base64,${b64}`;
    }
  }
  return null;
}

const BROWSER_CANDIDATES = [
  env.PUPPETEER_EXECUTABLE_PATH,
  // Linux (Contabo Ubuntu / Debian VPS)
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  // Windows
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter((p): p is string => Boolean(p && p.trim()));

function findBrowserExecutable(): string | null {
  for (const candidate of BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

let browserPromise: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing.connected) return existing;
    } catch {
      browserPromise = null;
    }
  }

  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new HttpError(
      503,
      'PDF renderer browser not found. Install Chromium/Chrome or set PUPPETEER_EXECUTABLE_PATH in backend/.env.',
    );
  }

  browserPromise = puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-first-run',
    ],
  });

  try {
    const browser = await browserPromise;
    browser.on('disconnected', () => {
      browserPromise = null;
    });
    return browser;
  } catch (err) {
    browserPromise = null;
    throw err;
  }
}

export async function closePdfBrowser(): Promise<void> {
  if (!browserPromise) return;
  try {
    const browser = await browserPromise;
    await browser.close();
  } catch {
    // ignore close errors during shutdown
  } finally {
    browserPromise = null;
  }
}

const STATUS_BADGE: Record<string, { bg: string; fg: string; border: string; label: string }> = {
  draft: { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1', label: 'Draft' },
  pending: { bg: '#fffbeb', fg: '#b45309', border: '#fde68a', label: 'Pending' },
  approved: { bg: '#ecfdf5', fg: '#047857', border: '#a7f3d0', label: 'Approved' },
  rejected: { bg: '#fff1f2', fg: '#be123c', border: '#fecdd3', label: 'Rejected' },
  expired: { bg: '#f4f4f5', fg: '#52525b', border: '#d4d4d8', label: 'Expired' },
  paid: { bg: '#ecfdf5', fg: '#047857', border: '#a7f3d0', label: 'Paid' },
  unpaid: { bg: '#f0f9ff', fg: '#0369a1', border: '#bae6fd', label: 'Unpaid' },
  overdue: { bg: '#fff1f2', fg: '#be123c', border: '#fecdd3', label: 'Overdue' },
  cancelled: { bg: '#f4f4f5', fg: '#52525b', border: '#d4d4d8', label: 'Cancelled' },
};

export function renderDocumentHtml(doc: PdfDocumentData): string {
  const isInvoice = doc.kind === 'invoice';
  const titleLabel = isInvoice ? 'INVOICE' : 'QUOTATION';
  const numberLabel = isInvoice ? 'Invoice No' : 'Quotation No';
  const dueLabel = isInvoice ? 'Due Date' : 'Valid Until';
  const logoSrc = resolveAssetUrl(doc.company.logo) ?? resolveAssetUrl('/logo.jpg');
  const phones = [doc.company.phone, doc.company.secondaryPhone].filter((p) => Boolean(p && p.trim())).join(' / ');
  const badge = STATUS_BADGE[doc.status] ?? { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1', label: doc.status };

  const clientAddress = [doc.client.address, doc.client.city].filter(Boolean).join(', ');
  const siteText = doc.installationSite?.trim() || clientAddress || 'As per client billing address';
  const compact = doc.items.length <= 3;

  const itemRows =
    doc.items.length > 0
      ? doc.items
          .map((item, idx) => {
            const imgSrc = resolveAssetUrl(item.imageUrl);
            const lineSum = item.quantity * item.unitPrice;
            const thumbHtml = imgSrc
              ? `<img src="${escapeHtml(imgSrc)}" alt="" class="item-thumb" />`
              : `<div class="item-thumb-placeholder">IMG</div>`;
            return `
              <tr class="${idx % 2 === 1 ? 'alt-row' : ''}">
                <td class="col-num">${idx + 1}</td>
                <td class="col-desc">
                  <div class="desc-wrap">
                    ${thumbHtml}
                    <span class="desc-text">${escapeHtml(item.description).replace(/\n/g, '<br/>')}</span>
                  </div>
                </td>
                <td class="col-warranty">
                  <span class="warranty-pill">${escapeHtml(item.warranty || doc.defaultWarranty || '1 Year')}</span>
                </td>
                <td class="col-qty">${escapeHtml(formatNumber(item.quantity))}</td>
                <td class="col-price">${escapeHtml(formatCurrency(item.unitPrice, ''))}</td>
                <td class="col-total">${escapeHtml(formatCurrency(lineSum, ''))}</td>
              </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" class="empty-items">Consolidated amount — see grand total below.</td></tr>`;

  const discountRow =
    doc.totals.discountAmount > 0
      ? `
        <div class="total-row">
          <span>${doc.discountType === 'percentage' ? `Discount (${doc.discountValue}%)` : 'Discount'}</span>
          <span class="num">− ${escapeHtml(formatCurrency(doc.totals.discountAmount))}</span>
        </div>
        <div class="total-row">
          <span>Net Amount</span>
          <span class="num">${escapeHtml(formatCurrency(doc.totals.netAmount))}</span>
        </div>`
      : '';

  const ssclRow = doc.tax.ssclEnabled
    ? `<div class="total-row"><span>SSCL (${doc.tax.ssclRate}%)</span><span class="num">${escapeHtml(formatCurrency(doc.totals.ssclAmount))}</span></div>`
    : '';
  const vatRow = doc.tax.vatEnabled
    ? `<div class="total-row"><span>VAT (${doc.tax.vatRate}%)</span><span class="num">${escapeHtml(formatCurrency(doc.totals.vatAmount))}</span></div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(doc.docNumber)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Segoe UI', Inter, Arial, sans-serif;
      color: #1e293b;
      background: #ffffff;
      font-size: 11px;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .accent-bar {
      height: 7px;
      background: linear-gradient(90deg, #0F294A 0%, #1E3A8A 55%, #C81E1E 100%);
    }
    .sheet {
      padding: ${compact ? '16px 26px 14px' : '20px 28px'};
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid rgba(15, 41, 74, 0.15);
      padding-bottom: ${compact ? '11px' : '14px'};
    }
    .brand-left {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      flex: 1;
    }
    .logo {
      width: ${compact ? '56px' : '64px'};
      height: ${compact ? '56px' : '64px'};
      border-radius: 10px;
      border: 1px solid #e2e8f0;
      object-fit: contain;
      padding: 4px;
      background: #fff;
      flex-shrink: 0;
    }
    .company-name {
      font-size: 17px;
      font-weight: 800;
      color: #0F294A;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-bottom: 3px;
    }
    .company-meta {
      font-size: 10.5px;
      color: #475569;
      line-height: 1.45;
    }
    .company-meta .dot-red { color: #C81E1E; font-weight: 700; }
    .meta-right {
      text-align: right;
      min-width: 205px;
      flex-shrink: 0;
    }
    .doc-pill {
      display: inline-block;
      background: #0F294A;
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.2em;
      padding: 5px 14px;
      border-radius: 6px;
    }
    .meta-box {
      margin-top: 8px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 8px;
      padding: 8px 11px;
      display: grid;
      grid-template-columns: auto auto;
      gap: 3px 14px;
      font-size: 10.5px;
      text-align: right;
    }
    .meta-box .k { color: #64748b; font-weight: 500; text-align: left; }
    .meta-box .v { color: #0f172a; font-weight: 700; }
    .meta-box .v-red { color: #C81E1E; font-weight: 700; }
    .status-badge {
      display: inline-block;
      padding: 1px 8px;
      border-radius: 999px;
      font-size: 9.5px;
      font-weight: 700;
      border: 1px solid ${badge.border};
      background: ${badge.bg};
      color: ${badge.fg};
    }
    .client-grid {
      margin-top: ${compact ? '11px' : '14px'};
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 10px;
      padding: ${compact ? '10px 13px' : '12px 15px'};
    }
    .panel-navy { border-left: 3.5px solid #0F294A; padding-left: 10px; }
    .panel-red { border-left: 3.5px solid #C81E1E; padding-left: 10px; }
    .panel-title {
      font-size: 9.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 3px;
    }
    .panel-navy .panel-title { color: #0F294A; }
    .panel-red .panel-title { color: #C81E1E; }
    .client-company { font-size: 12.5px; font-weight: 700; color: #0f172a; margin-bottom: 2px; }
    .panel-body { font-size: 10.5px; color: #475569; line-height: 1.45; }
    .panel-body strong { color: #1e293b; }

    table.items {
      width: 100%;
      border-collapse: collapse;
      margin-top: ${compact ? '11px' : '14px'};
      font-size: 10.5px;
    }
    table.items thead { display: table-header-group; }
    table.items thead tr { background: #0F294A; color: #ffffff; }
    table.items th {
      padding: ${compact ? '7px 8px' : '8px 9px'};
      font-weight: 700;
      text-align: left;
    }
    table.items th:first-child { border-top-left-radius: 6px; text-align: center; width: 34px; }
    table.items th:last-child { border-top-right-radius: 6px; text-align: right; width: 92px; }
    table.items th.col-warranty { text-align: center; width: 88px; }
    table.items th.col-qty { text-align: center; width: 42px; }
    table.items th.col-price { text-align: right; width: 84px; }

    table.items td {
      padding: ${compact ? '7px 8px' : '8px 9px'};
      border-bottom: 1px solid #e2e8f0;
      vertical-align: middle;
    }
    table.items tbody tr { border-left: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; break-inside: avoid; page-break-inside: avoid; }
    table.items tbody tr.alt-row { background: #f8fafc; }
    .col-num { text-align: center; color: #64748b; font-weight: 600; }
    .desc-wrap { display: flex; align-items: center; gap: 8px; }
    .item-thumb {
      width: 34px;
      height: 34px;
      border-radius: 6px;
      object-fit: cover;
      border: 1px solid #e2e8f0;
      background: #fff;
      flex-shrink: 0;
    }
    .item-thumb-placeholder {
      width: 34px;
      height: 34px;
      border-radius: 6px;
      border: 1px dashed #cbd5e1;
      background: #f8fafc;
      color: #94a3b8;
      font-size: 8px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .desc-text { font-weight: 500; color: #0f172a; }
    .col-warranty { text-align: center; }
    .warranty-pill {
      display: inline-block;
      background: #f1f5f9;
      color: #334155;
      border-radius: 5px;
      padding: 2px 6px;
      font-size: 9.5px;
      font-weight: 600;
    }
    .col-qty { text-align: center; font-weight: 600; }
    .col-price { text-align: right; font-variant-numeric: tabular-nums; }
    .col-total { text-align: right; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }
    .empty-items { text-align: center; color: #64748b; padding: 14px; }

    .totals-section {
      margin-top: ${compact ? '12px' : '15px'};
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .words-box {
      flex: 1;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 8px;
      padding: 9px 12px;
      font-size: 10.5px;
      color: #334155;
    }
    .words-box strong { color: #0F294A; text-transform: uppercase; font-size: 10px; }
    .totals-box {
      width: 245px;
      flex-shrink: 0;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 8px;
      padding: 9px 12px;
      font-size: 10.5px;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      padding: 3px 0;
      border-bottom: 1px solid #e2e8f0;
      color: #475569;
    }
    .total-row .num { font-weight: 600; color: #0f172a; font-variant-numeric: tabular-nums; }
    .grand-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 2px solid #0F294A;
      margin-top: 4px;
      padding-top: 6px;
    }
    .grand-row .lbl { font-size: 11.5px; font-weight: 800; color: #0F294A; text-transform: uppercase; }
    .grand-row .val { font-size: 14.5px; font-weight: 800; color: #C81E1E; font-variant-numeric: tabular-nums; }

    .terms-grid {
      margin-top: ${compact ? '12px' : '16px'};
      border-top: 1px solid #e2e8f0;
      padding-top: ${compact ? '10px' : '12px'};
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      font-size: 10px;
      color: #475569;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .terms-grid h3 {
      font-size: 10px;
      font-weight: 800;
      color: #0F294A;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 4px;
    }
    .terms-text { white-space: pre-line; line-height: 1.45; }

    .signatures {
      margin-top: ${compact ? '16px' : '22px'};
      border-top: 1px solid #e2e8f0;
      padding-top: ${compact ? '10px' : '14px'};
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      font-size: 10.5px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sig-col { display: flex; flex-direction: column; }
    .sig-col.right { align-items: flex-end; text-align: right; }
    .sig-line {
      margin-top: ${compact ? '22px' : '28px'};
      width: 190px;
      border-bottom: 1.5px solid #94a3b8;
    }
    .sig-col.right .sig-line { border-bottom-color: #0F294A; }
    .sig-title { margin-top: 5px; font-weight: 700; color: #0f172a; }
    .sig-col.right .sig-title { color: #0F294A; }
    .sig-sub { color: #64748b; font-size: 10px; }
  </style>
</head>
<body>
  <div class="accent-bar"></div>
  <div class="sheet">
    <header class="header">
      <div class="brand-left">
        ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="Logo" class="logo" />` : ''}
        <div>
          <div class="company-name">${escapeHtml(doc.company.name)}</div>
          <div class="company-meta">
            <div><span class="dot-red">▸</span> ${escapeHtml(doc.company.address).replace(/\n/g, ', ')}</div>
            <div><span class="dot-red">▸</span> Tel: ${escapeHtml(phones)} &nbsp;|&nbsp; Email: ${escapeHtml(doc.company.email)}</div>
            <div>
              Hours: ${escapeHtml(doc.company.businessHours || 'Always open')}
              ${doc.company.tin ? ` &middot; TIN: ${escapeHtml(doc.company.tin)}` : ''}
              ${doc.company.vatRegNo ? ` &middot; VAT: ${escapeHtml(doc.company.vatRegNo)}` : ''}
            </div>
          </div>
        </div>
      </div>

      <div class="meta-right">
        <span class="doc-pill">${titleLabel}</span>
        <div class="meta-box">
          <span class="k">${numberLabel}</span>
          <span class="v">${escapeHtml(doc.docNumber)}</span>
          ${doc.linkedQuoteNumber ? `<span class="k">Quotation Ref</span><span class="v">${escapeHtml(doc.linkedQuoteNumber)}</span>` : ''}
          <span class="k">Issue Date</span>
          <span class="v">${escapeHtml(formatDateDisplay(doc.issueDate))}</span>
          <span class="k">${dueLabel}</span>
          <span class="v-red">${escapeHtml(formatDateDisplay(doc.dueOrValidDate))}</span>
          <span class="k">Status</span>
          <span><span class="status-badge">${escapeHtml(badge.label)}</span></span>
        </div>
      </div>
    </header>

    <section class="client-grid">
      <div class="panel-navy">
        <div class="panel-title">Customer / Billing Details</div>
        <div class="client-company">${escapeHtml(doc.client.companyName)}</div>
        <div class="panel-body">
          ${doc.client.contactName ? `<div><strong>Attn:</strong> ${escapeHtml(doc.client.contactName)}</div>` : ''}
          ${doc.client.phone ? `<div><strong>Contact:</strong> ${escapeHtml(doc.client.phone)}</div>` : ''}
          ${doc.client.email ? `<div><strong>Email:</strong> ${escapeHtml(doc.client.email)}</div>` : ''}
          ${clientAddress ? `<div><strong>Address:</strong> ${escapeHtml(clientAddress)}</div>` : ''}
          ${doc.client.taxId ? `<div>TIN / VAT: ${escapeHtml(doc.client.taxId)}</div>` : ''}
        </div>
      </div>

      <div class="panel-red">
        <div class="panel-title">${isInvoice ? 'Installation Site &amp; Payment Info' : 'Installation Site &amp; Project Info'}</div>
        <div class="panel-body">
          <div><strong>Site Location:</strong> ${escapeHtml(siteText)}</div>
          ${
            isInvoice
              ? `<div><strong>Payment Method:</strong> ${escapeHtml(doc.paymentMethod || 'Bank Transfer / Cash')}</div>`
              : `<div><strong>Validity:</strong> ${doc.validityDays ?? 14} Days (until ${escapeHtml(formatDateDisplay(doc.dueOrValidDate))})</div>`
          }
          <div><strong>Currency:</strong> Sri Lankan Rupees (LKR)</div>
        </div>
      </div>
    </section>

    <table class="items">
      <thead>
        <tr>
          <th>#</th>
          <th>Description / Specifications</th>
          <th class="col-warranty">Warranty</th>
          <th class="col-qty">Qty</th>
          <th class="col-price">Unit Price (LKR)</th>
          <th class="col-total">Line Total (LKR)</th>
        </tr>
      </thead>
      <tbody>
        ${itemRows}
      </tbody>
    </table>

    <div class="totals-section">
      <div class="words-box">
        <strong>Amount in Words: </strong>
        <span>${escapeHtml(amountToWords(doc.totals.grandTotal))}</span>
      </div>
      <div class="totals-box">
        <div class="total-row">
          <span>Subtotal</span>
          <span class="num">${escapeHtml(formatCurrency(doc.totals.subtotal))}</span>
        </div>
        ${discountRow}
        ${ssclRow}
        ${vatRow}
        <div class="grand-row">
          <span class="lbl">Grand Total</span>
          <span class="val">${escapeHtml(formatCurrency(doc.totals.grandTotal))}</span>
        </div>
      </div>
    </div>

    <div class="terms-grid">
      <div>
        <h3>${isInvoice ? 'Terms &amp; Notes' : 'Warranty &amp; Installation Terms'}</h3>
        <div class="terms-text">${escapeHtml(doc.notes?.trim() || '—')}</div>
      </div>
      <div>
        <h3>Payment Details</h3>
        <div class="terms-text">${escapeHtml(doc.paymentDetails?.trim() || '—')}</div>
      </div>
    </div>

    <footer class="signatures">
      <div class="sig-col">
        <div class="sig-line"></div>
        <div class="sig-title">${isInvoice ? 'Customer / Receiver Signature' : 'Customer Acceptance Signature'}</div>
        <div class="sig-sub">Name &amp; Date: ___________________________</div>
      </div>
      <div class="sig-col right">
        <div class="sig-line"></div>
        <div class="sig-title">Authorized Signature</div>
        <div class="sig-sub">For ${escapeHtml(doc.company.name)}</div>
      </div>
    </footer>
  </div>
</body>
</html>`;
}

export async function generateDocumentPdf(doc: PdfDocumentData): Promise<Buffer> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    const html = renderDocumentHtml(doc);
    await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await page.close().catch(() => undefined);
  }
}
