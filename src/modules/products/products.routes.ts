import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { parse } from '../../lib/validate.js';
import { notFound, conflict } from '../../lib/http-error.js';
import { serializeProduct } from '../../lib/serialize.js';
import { buildPaginationMeta, paginationQueryFields, resolvePagination } from '../../lib/pagination.js';

export const productsRouter = Router();

const imageUrlSchema = z
  .union([
    z
      .string()
      .max(1_400_000, 'Image must be smaller than 1 MB')
      .refine(
        (v) =>
          v === '' ||
          v.startsWith('/') ||
          /^https?:\/\//i.test(v) ||
          /^data:image\/(png|jpe?g|svg\+xml|webp);base64,/i.test(v),
        'Image must be a PNG, JPG, SVG or WebP image or URL',
      ),
    z.null(),
  ])
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : '/logo.jpg'));

const productSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(200),
  slug: z.string().trim().max(220).optional().default(''),
  sku: z.string().trim().max(80).optional().default(''),
  category: z.string().trim().min(1, 'Category is required').max(100),
  brand: z.string().trim().min(1, 'Brand is required').max(100),
  shortDescription: z.string().trim().max(1000).optional().default(''),
  specifications: z.string().max(15000).optional().default(''),
  price: z.coerce.number().min(0, 'Price must be 0 or greater'),
  comparePrice: z
    .union([z.coerce.number().min(0), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' || v === null || v === undefined ? null : Number(v))),
  warranty: z.string().trim().max(150).optional().default('1 Year Comprehensive Warranty'),
  imageUrl: imageUrlSchema,
  stockQty: z.coerce.number().int().min(0).optional().default(10),
  inStock: z.boolean().optional().default(true),
  isFeatured: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

function toSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180) || `product-${Date.now()}`;
}

async function ensureUniqueSlug(base: string, excludeId?: string): Promise<string> {
  const clean = toSlug(base);
  let candidate = clean;
  let suffix = 1;
  while (true) {
    const existing = await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!existing || existing.id === excludeId) return candidate;
    suffix += 1;
    candidate = `${clean}-${suffix}`;
  }
}

const listQuerySchema = z.object({
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  brand: z.string().trim().optional(),
  status: z.enum(['all', 'active', 'inactive']).optional(),
  ...paginationQueryFields,
});

/** GET /api/products — Admin catalog listing (supports optional ?page=&limit=) */
productsRouter.get('/', async (req, res) => {
  const { search, category, brand, status, page, limit } = parse(listQuerySchema, req.query);
  const pg = resolvePagination(page, limit, 10);
  const where = {
    ...(status === 'active' ? { isActive: true } : status === 'inactive' ? { isActive: false } : {}),
    ...(category && category !== 'all' ? { category } : {}),
    ...(brand && brand !== 'all' ? { brand } : {}),
    ...(search
      ? {
          OR: ['name', 'sku', 'category', 'brand'].map((field) => ({
            [field]: { contains: search },
          })),
        }
      : {}),
  };

  if (!pg) {
    const products = await prisma.product.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
    res.json(products.map(serializeProduct));
    return;
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
      skip: pg.skip,
      take: pg.take,
    }),
    prisma.product.count({ where }),
  ]);

  res.json({
    data: products.map(serializeProduct),
    pagination: buildPaginationMeta(total, pg.page, pg.limit),
  });
});

/** POST /api/products — Create a new product */
productsRouter.post('/', async (req, res) => {
  const data = parse(productSchema, req.body);
  const desiredSlug = data.slug ? toSlug(data.slug) : toSlug(data.name);
  const slug = await ensureUniqueSlug(desiredSlug);

  try {
    const product = await prisma.product.create({
      data: {
        name: data.name,
        slug,
        sku: data.sku,
        category: data.category,
        brand: data.brand,
        shortDescription: data.shortDescription,
        specifications: data.specifications,
        price: data.price,
        comparePrice: data.comparePrice,
        warranty: data.warranty || '1 Year Comprehensive Warranty',
        imageUrl: data.imageUrl,
        stockQty: data.stockQty,
        inStock: data.inStock,
        isFeatured: data.isFeatured,
        isActive: data.isActive,
      },
    });
    res.status(201).json(serializeProduct(product));
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'P2002') {
      throw conflict('A product with that slug already exists.');
    }
    throw err;
  }
});

/** PUT /api/products/:id — Update an existing product */
productsRouter.put('/:id', async (req, res) => {
  const existing = await prisma.product.findUnique({ where: { id: req.params.id } });
  if (!existing) throw notFound('Product');

  const data = parse(productSchema, req.body);
  const desiredSlug = data.slug ? toSlug(data.slug) : existing.slug || toSlug(data.name);
  const slug = await ensureUniqueSlug(desiredSlug, existing.id);

  const product = await prisma.product.update({
    where: { id: existing.id },
    data: {
      name: data.name,
      slug,
      sku: data.sku,
      category: data.category,
      brand: data.brand,
      shortDescription: data.shortDescription,
      specifications: data.specifications,
      price: data.price,
      comparePrice: data.comparePrice,
      warranty: data.warranty || '1 Year Comprehensive Warranty',
      imageUrl: data.imageUrl,
      stockQty: data.stockQty,
      inStock: data.inStock,
      isFeatured: data.isFeatured,
      isActive: data.isActive,
    },
  });
  res.json(serializeProduct(product));
});

/** DELETE /api/products/:id — Soft-delete (marks isActive = false) */
productsRouter.delete('/:id', async (req, res) => {
  const existing = await prisma.product.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!existing) throw notFound('Product');

  await prisma.product.update({
    where: { id: existing.id },
    data: { isActive: false },
  });
  res.status(204).end();
});
