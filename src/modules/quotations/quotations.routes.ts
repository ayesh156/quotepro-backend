import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { parse } from '../../lib/validate.js';
import { todayISO } from '../../lib/dates.js';
import { serializeInvoice, serializeQuotation } from '../../lib/serialize.js';
import { getOrCreateSettings } from '../settings/settings.routes.js';
import { generateDocumentPdf, type PdfDocumentData } from '../../services/pdf.service.js';
import { sendDocumentEmail } from '../../services/email.service.js';
import { buildPaginationMeta, resolvePagination } from '../../lib/pagination.js';
import {
  createInvoiceSchema,
  listQuerySchema,
  quotationInputSchema,
  quotationUpdateSchema,
  statusSchema,
} from './quotations.schemas.js';
import * as service from './quotations.service.js';

export const quotationsRouter = Router();

const emailBodySchema = z.object({
  to: z.string().trim().email('Enter a valid recipient email address'),
  cc: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined)),
  subject: z.string().trim().min(1, 'Subject is required').max(200),
  message: z.string().trim().min(1, 'Message is required').max(5000),
});

async function buildQuotationPdfData(id: string): Promise<PdfDocumentData> {
  const [raw, settings] = await Promise.all([service.getQuotation(id), getOrCreateSettings()]);
  const q = serializeQuotation(raw);
  return {
    kind: 'quotation',
    docNumber: q.quoteNumber,
    status: q.status,
    issueDate: q.issueDate,
    dueOrValidDate: q.validUntil,
    validityDays: q.validityDays,
    client: q.client,
    installationSite: q.installationSite,
    items: q.items,
    discountType: q.discountType,
    discountValue: q.discountValue,
    tax: q.tax,
    totals: q.totals,
    notes: q.notes,
    paymentDetails: settings.paymentDetails ?? '',
    company: {
      name: settings.companyName,
      logo: settings.companyLogo,
      address: settings.companyAddress,
      phone: settings.companyPhone,
      secondaryPhone: settings.secondaryPhone,
      email: settings.companyEmail,
      tin: settings.companyTin,
      vatRegNo: settings.companyVatRegNo,
      businessHours: settings.businessHours,
    },
    defaultWarranty: settings.defaultWarranty,
  };
}

/** GET /api/quotations?status=pending&search=lotus&clientId=…&page=1&limit=10 */
quotationsRouter.get('/', async (req, res) => {
  const { page, limit, ...filter } = parse(listQuerySchema, req.query);
  const pg = resolvePagination(page, limit, 10);
  if (!pg) {
    const quotations = await service.listQuotations(filter);
    res.json(quotations.map(serializeQuotation));
    return;
  }

  const [quotations, total] = await Promise.all([
    service.listQuotations({ ...filter, skip: pg.skip, take: pg.take }),
    service.countQuotations(filter),
  ]);
  res.json({
    data: quotations.map(serializeQuotation),
    pagination: buildPaginationMeta(total, pg.page, pg.limit),
  });
});

/** GET /api/quotations/:id */
quotationsRouter.get('/:id', async (req, res) => {
  res.json(serializeQuotation(await service.getQuotation(req.params.id)));
});

/** POST /api/quotations — number and totals are assigned by the server */
quotationsRouter.post('/', async (req, res) => {
  const input = parse(quotationInputSchema, req.body);
  const quotation = await service.createQuotation(input, req.user!.id);
  res.status(201).json(serializeQuotation(quotation));
});

/** PUT /api/quotations/:id */
quotationsRouter.put('/:id', async (req, res) => {
  const input = parse(quotationUpdateSchema, req.body);
  const quotation = await service.updateQuotation(req.params.id, input);
  res.json(serializeQuotation(quotation));
});

/** PATCH /api/quotations/:id/status  { "status": "approved" } */
quotationsRouter.patch('/:id/status', async (req, res) => {
  const { status } = parse(statusSchema, req.body);
  res.json(serializeQuotation(await service.setQuotationStatus(req.params.id, status)));
});

/** DELETE /api/quotations/:id */
quotationsRouter.delete('/:id', async (req, res) => {
  await service.deleteQuotation(req.params.id);
  res.status(204).end();
});

/** POST /api/quotations/:id/invoices  { "dueInDays": 14, "amount"?: 50000 } */
quotationsRouter.post('/:id/invoices', async (req, res) => {
  const opts = parse(createInvoiceSchema, req.body ?? {});
  const invoice = await service.createInvoiceFromQuotation(req.params.id, opts);
  res.status(201).json(serializeInvoice(invoice, todayISO(env.APP_TIMEZONE)));
});

/** GET /api/quotations/:id/pdf — generates executive A4 PDF */
quotationsRouter.get('/:id/pdf', async (req, res) => {
  const doc = await buildQuotationPdfData(req.params.id);
  const pdfBuffer = await generateDocumentPdf(doc);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${doc.docNumber}.pdf"`);
  res.send(pdfBuffer);
});

/** POST /api/quotations/:id/email — sends quotation PDF attachment via SMTP */
quotationsRouter.post('/:id/email', async (req, res) => {
  const body = parse(emailBodySchema, req.body);
  const doc = await buildQuotationPdfData(req.params.id);
  const result = await sendDocumentEmail({ ...body, document: doc });
  res.json({ ok: true, messageId: result.messageId });
});
