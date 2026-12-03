import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { parse } from '../../lib/validate.js';
import { serializeSettings } from '../../lib/serialize.js';
import { requireAdmin } from '../../middleware/auth.js';

export const settingsRouter = Router();

/** Logo as a data URL (PNG/JPG/SVG/WebP up to ~500 KB), relative path (/logo.jpg), https URL, or empty/null. */
const logoSchema = z
  .union([
    z
      .string()
      .max(700_000, 'Logo must be smaller than 500 KB')
      .refine(
        (v) =>
          v === '' ||
          v.startsWith('/') ||
          /^https?:\/\//i.test(v) ||
          /^data:image\/(png|jpe?g|svg\+xml|webp);base64,/i.test(v),
        'Logo must be a PNG, JPG, SVG or WebP image',
      ),
    z.null(),
  ])
  .transform((v) => (v === '' ? null : v));

const updateSchema = z.object({
  company: z
    .object({
      name: z.string().trim().min(1, 'Company name is required').max(200),
      logo: logoSchema,
      address: z.string().max(500),
      phone: z.string().max(40),
      secondaryPhone: z.string().max(40),
      whatsappNumber: z.string().max(40),
      email: z.union([z.string().trim().email('Enter a valid email address'), z.literal('')]),
      website: z.string().max(200),
      tin: z.string().max(50),
      vatRegNo: z.string().max(50),
      businessHours: z.string().max(100),
      googleMapsEmbedUrl: z.string().max(1000),
    })
    .partial()
    .optional(),
  tax: z
    .object({
      vatEnabled: z.boolean(),
      vatRate: z.coerce.number().min(0).max(100),
      ssclEnabled: z.boolean(),
      ssclRate: z.coerce.number().min(0).max(100),
    })
    .partial()
    .optional(),
  quotation: z
    .object({
      prefix: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{1,6}$/, '1–6 letters or numbers'),
      validityDays: z.coerce.number().int().min(1).max(365),
      defaultWarranty: z.string().max(200),
      paymentDetails: z.string().max(2000),
      notes: z.string().max(5000),
    })
    .partial()
    .optional(),
});

/** Default terms for a new install (MySQL TEXT columns can't have a default value). */
export const DEFAULT_QUOTE_NOTES =
  '1. All prices are quoted in Sri Lankan Rupees (LKR).\n' +
  '2. Equipment carries manufacturer warranty against manufacturing defects (physical/lightning damage excluded).\n' +
  '3. Standard installation includes cabling, mounting, and mobile app configuration.\n' +
  '4. This quotation is valid until the date stated above.';

export const DEFAULT_PAYMENT_DETAILS =
  'Bank / Cash Payment Accepted\n50% advance payment upon order confirmation; balance 50% upon installation & handover.';

const DEFAULT_NOTES_FALLBACK = DEFAULT_QUOTE_NOTES;

/** Returns the single settings row, creating it with defaults on first use. */
export async function getOrCreateSettings() {
  return prisma.settings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      companyName: 'LC Security - CCTV & Solutions',
      companyLogo: '/logo.jpg',
      companyAddress: 'Seenipella, Mulatiyana, Sri Lanka, 81071',
      companyPhone: '+94 71 250 0068',
      secondaryPhone: '+94 71 240 5168',
      whatsappNumber: '+94 71 250 0068',
      companyEmail: 'chathurangalasantha819@gmail.com',
      paymentDetails: DEFAULT_PAYMENT_DETAILS,
      quoteNotes: DEFAULT_NOTES_FALLBACK,
    },
    update: {},
  });
}

/** GET /api/settings */
settingsRouter.get('/', async (_req, res) => {
  res.json(serializeSettings(await getOrCreateSettings()));
});

/** PUT & PATCH /api/settings — send only the sections you're changing. Admins only. */
async function handleUpdateSettings(req: import('express').Request, res: import('express').Response) {
  const { company, tax, quotation } = parse(updateSchema, req.body);
  const data = {
    ...(company && {
      companyName: company.name,
      companyLogo: company.logo,
      companyAddress: company.address,
      companyPhone: company.phone,
      secondaryPhone: company.secondaryPhone,
      whatsappNumber: company.whatsappNumber,
      companyEmail: company.email,
      companyWebsite: company.website,
      companyTin: company.tin,
      companyVatRegNo: company.vatRegNo,
      businessHours: company.businessHours,
      googleMapsEmbedUrl: company.googleMapsEmbedUrl,
    }),
    ...(tax && {
      vatEnabled: tax.vatEnabled,
      vatRate: tax.vatRate,
      ssclEnabled: tax.ssclEnabled,
      ssclRate: tax.ssclRate,
    }),
    ...(quotation && {
      quotePrefix: quotation.prefix,
      quoteValidityDays: quotation.validityDays,
      defaultWarranty: quotation.defaultWarranty,
      paymentDetails: quotation.paymentDetails,
      quoteNotes: quotation.notes,
    }),
  };
  // Prisma ignores keys that are `undefined`, so missing fields stay unchanged.
  const settings = await prisma.settings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      paymentDetails: DEFAULT_PAYMENT_DETAILS,
      quoteNotes: DEFAULT_QUOTE_NOTES,
      ...data,
    },
    update: data,
  });
  res.json(serializeSettings(settings));
}

settingsRouter.put('/', requireAdmin, handleUpdateSettings);
settingsRouter.patch('/', requireAdmin, handleUpdateSettings);
