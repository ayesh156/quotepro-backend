import type { Client, Invoice, Prisma, Product, Quotation, QuotationItem, Settings } from '@prisma/client';
import { toISODate } from './dates.js';

/**
 * Turns database rows into the JSON shapes the frontend uses
 * (see frontend/src/types). Money comes out of Prisma as Decimal objects,
 * so it's converted to plain numbers here.
 */

const num = (value: Prisma.Decimal | number): number => Number(value);

export function serializeClient(c: Client) {
  return {
    id: c.id,
    companyName: c.companyName,
    contactName: c.contactName,
    email: c.email,
    phone: c.phone,
    address: c.address,
    city: c.city,
    taxId: c.taxId ?? undefined,
    createdAt: toISODate(c.createdAt),
  };
}

export type QuotationWithItems = Quotation & { items: QuotationItem[] };

export function serializeQuotation(q: QuotationWithItems) {
  return {
    id: q.id,
    quoteNumber: q.quoteNumber,
    status: q.status,
    clientId: q.clientId,
    client: {
      companyName: q.clientCompanyName,
      contactName: q.clientContactName,
      email: q.clientEmail,
      phone: q.clientPhone,
      address: q.clientAddress,
      city: q.clientCity,
      taxId: q.clientTaxId ?? undefined,
    },
    installationSite: q.installationSite || undefined,
    issueDate: toISODate(q.issueDate),
    validUntil: toISODate(q.validUntil),
    validityDays: q.validityDays,
    items: [...q.items]
      .sort((a, b) => a.position - b.position)
      .map((i) => ({
        id: i.id,
        description: i.description,
        warranty: i.warranty,
        quantity: num(i.quantity),
        unitPrice: num(i.unitPrice),
        ...(i.imageUrl ? { imageUrl: i.imageUrl } : {}),
      })),
    discountType: q.discountType,
    discountValue: num(q.discountValue),
    tax: {
      vatEnabled: q.vatEnabled,
      vatRate: num(q.vatRate),
      ssclEnabled: q.ssclEnabled,
      ssclRate: num(q.ssclRate),
    },
    totals: {
      subtotal: num(q.subtotal),
      discountAmount: num(q.discountAmount),
      netAmount: num(q.netAmount),
      ssclAmount: num(q.ssclAmount),
      vatAmount: num(q.vatAmount),
      grandTotal: num(q.grandTotal),
    },
    notes: q.notes,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
  };
}

export type InvoiceWithItems = Invoice & {
  items?: {
    id: string;
    position: number;
    description: string;
    warranty: string;
    quantity: Prisma.Decimal | number;
    unitPrice: Prisma.Decimal | number;
    lineTotal: Prisma.Decimal | number;
    imageUrl: string | null;
  }[];
  quotation?: { quoteNumber: string } | null;
};

/** Unpaid invoices past their due date are reported as "overdue". */
export function serializeInvoice(inv: InvoiceWithItems, today: string) {
  const dueDate = toISODate(inv.dueDate);
  const items = (inv.items ?? [])
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((i) => ({
      id: i.id,
      description: i.description,
      warranty: i.warranty,
      quantity: num(i.quantity),
      unitPrice: num(i.unitPrice),
      ...(i.imageUrl ? { imageUrl: i.imageUrl } : {}),
    }));

  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    quotationId: inv.quotationId ?? null,
    quotationNumber: inv.quotation?.quoteNumber ?? null,
    clientId: inv.clientId ?? null,
    clientName: inv.clientName,
    client: {
      companyName: inv.clientName,
      contactName: inv.clientContactName,
      email: inv.clientEmail,
      phone: inv.clientPhone,
      address: inv.clientAddress,
      city: inv.clientCity,
      taxId: inv.clientTaxId ?? undefined,
    },
    installationSite: inv.installationSite || undefined,
    items,
    discountType: inv.discountType,
    discountValue: num(inv.discountValue),
    tax: {
      vatEnabled: inv.vatEnabled,
      vatRate: num(inv.vatRate),
      ssclEnabled: inv.ssclEnabled,
      ssclRate: num(inv.ssclRate),
    },
    totals: {
      subtotal: num(inv.subtotal),
      discountAmount: num(inv.discountAmount),
      netAmount: num(inv.netAmount),
      ssclAmount: num(inv.ssclAmount),
      vatAmount: num(inv.vatAmount),
      grandTotal: num(inv.amount),
    },
    amount: num(inv.amount),
    notes: inv.notes ?? '',
    paymentDetails: inv.paymentDetails ?? '',
    paymentMethod: inv.paymentMethod || '',
    status: inv.status === 'unpaid' && dueDate < today ? ('overdue' as const) : inv.status,
    issueDate: toISODate(inv.issueDate),
    dueDate,
    paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
    updatedAt: inv.updatedAt.toISOString(),
  };
}

export function serializeSettings(s: Settings) {
  return {
    company: {
      name: s.companyName,
      logo: s.companyLogo,
      address: s.companyAddress,
      phone: s.companyPhone,
      secondaryPhone: s.secondaryPhone,
      whatsappNumber: s.whatsappNumber,
      email: s.companyEmail,
      website: s.companyWebsite,
      tin: s.companyTin,
      vatRegNo: s.companyVatRegNo,
      businessHours: s.businessHours,
      googleMapsEmbedUrl: s.googleMapsEmbedUrl,
    },
    tax: {
      vatEnabled: s.vatEnabled,
      vatRate: num(s.vatRate),
      ssclEnabled: s.ssclEnabled,
      ssclRate: num(s.ssclRate),
    },
    quotation: {
      prefix: s.quotePrefix,
      validityDays: s.quoteValidityDays,
      defaultWarranty: s.defaultWarranty,
      paymentDetails: s.paymentDetails ?? '',
      notes: s.quoteNotes,
    },
  };
}

export function serializeProduct(p: Product) {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    sku: p.sku,
    category: p.category,
    brand: p.brand,
    shortDescription: p.shortDescription,
    specifications: p.specifications ?? '',
    price: num(p.price),
    comparePrice: p.comparePrice !== null && p.comparePrice !== undefined ? num(p.comparePrice) : null,
    warranty: p.warranty,
    imageUrl: p.imageUrl || '/logo.jpg',
    stockQty: p.stockQty,
    inStock: p.inStock,
    isFeatured: p.isFeatured,
    isActive: p.isActive,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}
