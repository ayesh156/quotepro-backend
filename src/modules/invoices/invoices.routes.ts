import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { parse } from '../../lib/validate.js';
import { badRequest, conflict, notFound } from '../../lib/http-error.js';
import { calculateTotals, lineTotal } from '../../lib/calculations.js';
import { isISODate, toDbDate, todayISO } from '../../lib/dates.js';
import { nextDocumentNumber } from '../../lib/numbering.js';
import { serializeInvoice } from '../../lib/serialize.js';
import { buildPaginationMeta, paginationQueryFields, resolvePagination } from '../../lib/pagination.js';
import { itemSchema } from '../quotations/quotations.schemas.js';
import { getOrCreateSettings } from '../settings/settings.routes.js';
import { generateDocumentPdf, type PdfDocumentData } from '../../services/pdf.service.js';
import { sendDocumentEmail } from '../../services/email.service.js';

export const invoicesRouter = Router();

const invoiceInclude = {
  items: { orderBy: { position: 'asc' as const } },
  quotation: { select: { quoteNumber: true } },
};

const listQuery = z.object({
  status: z.enum(['paid', 'unpaid', 'overdue', 'cancelled']).optional(),
  search: z.string().trim().optional(),
  ...paginationQueryFields,
});

const invoiceInputSchema = z.object({
  quotationId: z.string().optional().nullable(),
  clientId: z.string().min(1, 'Select a client'),
  installationSite: z.string().trim().max(500).optional().default(''),
  issueDate: z.string().refine(isISODate, 'Use the format YYYY-MM-DD'),
  dueDate: z.string().refine(isISODate, 'Use the format YYYY-MM-DD'),
  items: z.array(itemSchema).min(1, 'Add at least one item').max(200, 'Too many items'),
  discountType: z.enum(['percentage', 'fixed']).default('percentage'),
  discountValue: z.coerce.number().min(0).max(999_999_999_999).default(0),
  tax: z.object({
    vatEnabled: z.boolean(),
    vatRate: z.coerce.number().min(0).max(100),
    ssclEnabled: z.boolean(),
    ssclRate: z.coerce.number().min(0).max(100),
  }),
  notes: z.string().max(5000).optional().default(''),
  paymentDetails: z.string().max(5000).optional().default(''),
  paymentMethod: z.string().max(100).optional().default(''),
  status: z.enum(['unpaid', 'paid', 'cancelled']).optional().default('unpaid'),
});

const statusUpdateSchema = z.object({
  status: z.enum(['paid', 'unpaid', 'cancelled']),
  paymentMethod: z.string().max(100).optional(),
  paidAt: z.string().optional().nullable(),
});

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

async function buildInvoicePdfData(id: string): Promise<PdfDocumentData> {
  const [raw, settings] = await Promise.all([
    prisma.invoice.findUnique({ where: { id }, include: invoiceInclude }),
    getOrCreateSettings(),
  ]);
  if (!raw) throw notFound('Invoice');
  const inv = serializeInvoice(raw, todayISO(env.APP_TIMEZONE));

  // If a legacy invoice has no items yet, synthesize a single summary line so PDF totals always match.
  const items =
    inv.items.length > 0
      ? inv.items
      : [
          {
            description: inv.quotationNumber
              ? `Services & Equipment per Quotation ${inv.quotationNumber}`
              : `Invoice ${inv.invoiceNumber} — Consolidated Amount`,
            warranty: settings.defaultWarranty || '1 Year',
            quantity: 1,
            unitPrice: inv.amount,
          },
        ];

  const subtotal = inv.items.length > 0 ? inv.totals.subtotal : inv.amount;

  return {
    kind: 'invoice',
    docNumber: inv.invoiceNumber,
    linkedQuoteNumber: inv.quotationNumber,
    status: inv.status,
    issueDate: inv.issueDate,
    dueOrValidDate: inv.dueDate,
    client: inv.client,
    installationSite: inv.installationSite,
    items,
    discountType: inv.discountType,
    discountValue: inv.discountValue,
    tax: inv.tax,
    totals: {
      ...inv.totals,
      subtotal,
      grandTotal: inv.amount,
    },
    notes: inv.notes || settings.quoteNotes,
    paymentDetails: inv.paymentDetails || settings.paymentDetails || '',
    paymentMethod: inv.paymentMethod,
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

/** GET /api/invoices?status=overdue&search=lotus&page=1&limit=10 */
invoicesRouter.get('/', async (req, res) => {
  const { status, search, page, limit } = parse(listQuery, req.query);
  const today = todayISO(env.APP_TIMEZONE);
  const todayDate = toDbDate(today);
  const pg = resolvePagination(page, limit, 10);

  const where = {
    ...(status === 'paid' ? { status: 'paid' as const } : {}),
    ...(status === 'cancelled' ? { status: 'cancelled' as const } : {}),
    ...(status === 'unpaid' ? { status: 'unpaid' as const, dueDate: { gte: todayDate } } : {}),
    ...(status === 'overdue' ? { status: 'unpaid' as const, dueDate: { lt: todayDate } } : {}),
    ...(search
      ? {
          OR: [
            { invoiceNumber: { contains: search } },
            { clientName: { contains: search } },
            { clientContactName: { contains: search } },
          ],
        }
      : {}),
  };

  if (!pg) {
    const invoices = await prisma.invoice.findMany({
      where,
      include: invoiceInclude,
      orderBy: [{ issueDate: 'desc' }, { invoiceNumber: 'desc' }],
    });
    res.json(invoices.map((inv) => serializeInvoice(inv, today)));
    return;
  }

  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      include: invoiceInclude,
      orderBy: [{ issueDate: 'desc' }, { invoiceNumber: 'desc' }],
      skip: pg.skip,
      take: pg.take,
    }),
    prisma.invoice.count({ where }),
  ]);

  res.json({
    data: invoices.map((inv) => serializeInvoice(inv, today)),
    pagination: buildPaginationMeta(total, pg.page, pg.limit),
  });
});

/** GET /api/invoices/:id */
invoicesRouter.get('/:id', async (req, res) => {
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: invoiceInclude });
  if (!invoice) throw notFound('Invoice');
  res.json(serializeInvoice(invoice, todayISO(env.APP_TIMEZONE)));
});

/** POST /api/invoices — create a standalone or quotation-linked invoice */
invoicesRouter.post('/', async (req, res) => {
  const input = parse(invoiceInputSchema, req.body);
  const today = todayISO(env.APP_TIMEZONE);

  const created = await prisma.$transaction(async (tx) => {
    const client = await tx.client.findUnique({ where: { id: input.clientId } });
    if (!client) throw badRequest('Selected client was not found', { clientId: 'Selected client was not found' });

    if (input.quotationId) {
      const q = await tx.quotation.findUnique({ where: { id: input.quotationId }, select: { id: true, status: true } });
      if (!q) throw badRequest('Linked quotation was not found', { quotationId: 'Linked quotation was not found' });
      if (q.status === 'draft' || q.status === 'pending') {
        await tx.quotation.update({ where: { id: q.id }, data: { status: 'approved' } });
      }
    }

    const totals = calculateTotals(input.items, { type: input.discountType, value: input.discountValue }, input.tax);
    const invoiceNumber = await nextDocumentNumber(tx, 'INV', Number(input.issueDate.slice(0, 4)));

    return tx.invoice.create({
      data: {
        invoiceNumber,
        quotationId: input.quotationId || null,
        clientId: client.id,
        clientName: client.companyName,
        clientContactName: client.contactName,
        clientEmail: client.email,
        clientPhone: client.phone,
        clientAddress: client.address,
        clientCity: client.city,
        clientTaxId: client.taxId,
        installationSite: input.installationSite ?? '',
        discountType: input.discountType,
        discountValue: input.discountValue,
        vatEnabled: input.tax.vatEnabled,
        vatRate: input.tax.vatRate,
        ssclEnabled: input.tax.ssclEnabled,
        ssclRate: input.tax.ssclRate,
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        netAmount: totals.netAmount,
        ssclAmount: totals.ssclAmount,
        vatAmount: totals.vatAmount,
        amount: totals.grandTotal,
        notes: input.notes,
        paymentDetails: input.paymentDetails,
        paymentMethod: input.paymentMethod,
        status: input.status,
        paidAt: input.status === 'paid' ? new Date() : null,
        issueDate: toDbDate(input.issueDate),
        dueDate: toDbDate(input.dueDate),
        items: {
          create: input.items.map((item, position) => ({
            position,
            description: item.description,
            warranty: item.warranty ?? '1 Year',
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: lineTotal(item.quantity, item.unitPrice),
            imageUrl: item.imageUrl,
          })),
        },
      },
      include: invoiceInclude,
    });
  });

  res.status(201).json(serializeInvoice(created, today));
});

/** PUT /api/invoices/:id — full invoice edit */
invoicesRouter.put('/:id', async (req, res) => {
  const input = parse(invoiceInputSchema, req.body);
  const today = todayISO(env.APP_TIMEZONE);

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('Invoice');

    const client = await tx.client.findUnique({ where: { id: input.clientId } });
    if (!client) throw badRequest('Selected client was not found', { clientId: 'Selected client was not found' });

    const totals = calculateTotals(input.items, { type: input.discountType, value: input.discountValue }, input.tax);
    await tx.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });

    return tx.invoice.update({
      where: { id: existing.id },
      data: {
        quotationId: input.quotationId ?? existing.quotationId,
        clientId: client.id,
        clientName: client.companyName,
        clientContactName: client.contactName,
        clientEmail: client.email,
        clientPhone: client.phone,
        clientAddress: client.address,
        clientCity: client.city,
        clientTaxId: client.taxId,
        installationSite: input.installationSite ?? '',
        discountType: input.discountType,
        discountValue: input.discountValue,
        vatEnabled: input.tax.vatEnabled,
        vatRate: input.tax.vatRate,
        ssclEnabled: input.tax.ssclEnabled,
        ssclRate: input.tax.ssclRate,
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        netAmount: totals.netAmount,
        ssclAmount: totals.ssclAmount,
        vatAmount: totals.vatAmount,
        amount: totals.grandTotal,
        notes: input.notes,
        paymentDetails: input.paymentDetails,
        paymentMethod: input.paymentMethod,
        status: input.status,
        paidAt: input.status === 'paid' ? (existing.paidAt ?? new Date()) : null,
        issueDate: toDbDate(input.issueDate),
        dueDate: toDbDate(input.dueDate),
        items: {
          create: input.items.map((item, position) => ({
            position,
            description: item.description,
            warranty: item.warranty ?? '1 Year',
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: lineTotal(item.quantity, item.unitPrice),
            imageUrl: item.imageUrl,
          })),
        },
      },
      include: invoiceInclude,
    });
  });

  res.json(serializeInvoice(updated, today));
});

/** PATCH /api/invoices/:id/status */
invoicesRouter.patch('/:id/status', async (req, res) => {
  const { status, paymentMethod, paidAt } = parse(statusUpdateSchema, req.body);
  const exists = await prisma.invoice.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!exists) throw notFound('Invoice');
  const invoice = await prisma.invoice.update({
    where: { id: req.params.id },
    data: {
      status,
      ...(paymentMethod !== undefined ? { paymentMethod } : {}),
      paidAt: status === 'paid' ? (paidAt ? new Date(paidAt) : new Date()) : null,
    },
    include: invoiceInclude,
  });
  res.json(serializeInvoice(invoice, todayISO(env.APP_TIMEZONE)));
});

/** DELETE /api/invoices/:id — only unpaid/cancelled invoices can be deleted */
invoicesRouter.delete('/:id', async (req, res) => {
  const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id } });
  if (!invoice) throw notFound('Invoice');
  if (invoice.status === 'paid') throw conflict('Paid invoices cannot be deleted. Mark it unpaid first.');
  await prisma.invoice.delete({ where: { id: invoice.id } });
  res.status(204).end();
});

/** GET /api/invoices/:id/pdf — generates single-page-optimized A4 PDF */
invoicesRouter.get('/:id/pdf', async (req, res) => {
  const doc = await buildInvoicePdfData(req.params.id);
  const pdfBuffer = await generateDocumentPdf(doc);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${doc.docNumber}.pdf"`);
  res.send(pdfBuffer);
});

/** POST /api/invoices/:id/email — sends invoice PDF attachment via SMTP */
invoicesRouter.post('/:id/email', async (req, res) => {
  const body = parse(emailBodySchema, req.body);
  const doc = await buildInvoicePdfData(req.params.id);
  const result = await sendDocumentEmail({ ...body, document: doc });
  res.json({ ok: true, messageId: result.messageId });
});
