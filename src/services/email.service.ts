import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';
import { escapeHtml, formatCurrency, formatDateDisplay } from '../lib/formatters.js';
import { generateDocumentPdf, type PdfDocumentData } from './pdf.service.js';

export interface SendDocumentEmailInput {
  to: string;
  cc?: string;
  subject: string;
  message: string;
  document: PdfDocumentData;
}

export function isSmtpConfigured(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}

export async function sendDocumentEmail(input: SendDocumentEmailInput): Promise<{ messageId: string }> {
  if (!isSmtpConfigured()) {
    throw new HttpError(
      503,
      'Email delivery is not configured yet. Set SMTP_HOST, SMTP_USER, and SMTP_PASS in backend/.env.',
    );
  }

  const pdfBuffer = await generateDocumentPdf(input.document);
  const { document: doc } = input;
  const isInvoice = doc.kind === 'invoice';
  const kindLabel = isInvoice ? 'Invoice' : 'Quotation';
  const phones = [doc.company.phone, doc.company.secondaryPhone].filter((p) => Boolean(p && p.trim())).join(' / ');

  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:620px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;background:#ffffff;color:#1e293b;">
    <div style="height:6px;background:linear-gradient(90deg,#0F294A,#1E3A8A,#C81E1E);"></div>
    <div style="padding:24px 28px;background:#0F294A;color:#ffffff;">
      <div style="font-size:18px;font-weight:800;letter-spacing:0.03em;">${escapeHtml(doc.company.name)}</div>
      <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${kindLabel} ${escapeHtml(doc.docNumber)}</div>
    </div>
    <div style="padding:24px 28px;font-size:14px;line-height:1.6;">
      <div style="white-space:pre-line;margin-bottom:20px;">${escapeHtml(input.message)}</div>
      <table style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
        <tr>
          <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">${kindLabel} Number</td>
          <td style="padding:10px 14px;font-weight:700;color:#0F294A;text-align:right;border-bottom:1px solid #e2e8f0;">${escapeHtml(doc.docNumber)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">${isInvoice ? 'Due Date' : 'Valid Until'}</td>
          <td style="padding:10px 14px;font-weight:600;text-align:right;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatDateDisplay(doc.dueOrValidDate))}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px;color:#64748b;">Total Amount</td>
          <td style="padding:10px 14px;font-weight:800;color:#C81E1E;text-align:right;font-size:15px;">${escapeHtml(formatCurrency(doc.totals.grandTotal))}</td>
        </tr>
      </table>
      <p style="margin-top:18px;font-size:12px;color:#64748b;">The official PDF document (<strong>${escapeHtml(doc.docNumber)}.pdf</strong>) is attached to this email.</p>
    </div>
    <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
      <strong style="color:#0F294A;">${escapeHtml(doc.company.name)}</strong><br/>
      ${escapeHtml(doc.company.address).replace(/\n/g, ', ')}<br/>
      Tel: ${escapeHtml(phones)} &bull; Email: ${escapeHtml(doc.company.email)}
    </div>
  </div>`;

  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT ?? 587,
    secure: env.SMTP_SECURE ?? false,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });

  const info = await transporter.sendMail({
    from: env.SMTP_FROM || `"${doc.company.name}" <${env.SMTP_USER}>`,
    to: input.to,
    ...(input.cc ? { cc: input.cc } : {}),
    subject: input.subject,
    text: `${input.message}\n\n${kindLabel}: ${doc.docNumber}\nTotal: ${formatCurrency(doc.totals.grandTotal)}\n\n${doc.company.name}\nTel: ${phones}`,
    html,
    attachments: [
      {
        filename: `${doc.docNumber}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  });

  return { messageId: info.messageId };
}
