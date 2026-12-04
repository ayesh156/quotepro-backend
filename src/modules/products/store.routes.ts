import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { parse } from '../../lib/validate.js';
import { notFound } from '../../lib/http-error.js';
import { serializeProduct } from '../../lib/serialize.js';
import { buildPaginationMeta, paginationQueryFields, resolvePagination } from '../../lib/pagination.js';

export const storeRouter = Router();

const listQuerySchema = z.object({
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  brand: z.string().trim().optional(),
  featured: z.enum(['true', 'false']).optional(),
  sort: z.enum(['featured', 'price-asc', 'price-desc', 'newest']).optional(),
  ...paginationQueryFields,
});

/** GET /api/store/products — Public catalog of active CCTV products (supports optional ?page=&limit=) */
storeRouter.get('/products', async (req, res) => {
  const { search, category, brand, featured, sort, page, limit } = parse(listQuerySchema, req.query);
  const pg = resolvePagination(page, limit, 12);

  const where: Prisma.ProductWhereInput = {
    isActive: true,
    ...(category && category !== 'all' ? { category } : {}),
    ...(brand && brand !== 'all' ? { brand } : {}),
    ...(featured === 'true' ? { isFeatured: true } : {}),
    ...(search
      ? {
          OR: ['name', 'sku', 'category', 'brand', 'shortDescription'].map((field) => ({
            [field]: { contains: search },
          })),
        }
      : {}),
  };

  let orderBy: Prisma.ProductOrderByWithRelationInput[] = [
    { isFeatured: 'desc' },
    { createdAt: 'desc' },
  ];

  if (sort === 'price-asc') {
    orderBy = [{ price: 'asc' }];
  } else if (sort === 'price-desc') {
    orderBy = [{ price: 'desc' }];
  } else if (sort === 'newest') {
    orderBy = [{ createdAt: 'desc' }];
  }

  if (!pg) {
    const products = await prisma.product.findMany({ where, orderBy });
    res.json(products.map(serializeProduct));
    return;
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({ where, orderBy, skip: pg.skip, take: pg.take }),
    prisma.product.count({ where }),
  ]);

  res.json({
    data: products.map(serializeProduct),
    pagination: buildPaginationMeta(total, pg.page, pg.limit),
  });
});

/** GET /api/store/filters — Distinct active categories and brands for storefront filters */
storeRouter.get('/filters', async (_req, res) => {
  const active = await prisma.product.findMany({
    where: { isActive: true },
    select: { category: true, brand: true },
  });

  const categories = Array.from(new Set(active.map((p) => p.category).filter(Boolean))).sort();
  const brands = Array.from(new Set(active.map((p) => p.brand).filter(Boolean))).sort();

  res.json({ categories, brands });
});

/** GET /api/store/products/:idOrSlug — Public product detail by id or slug */
storeRouter.get('/products/:idOrSlug', async (req, res) => {
  const { idOrSlug } = req.params;
  const product = await prisma.product.findFirst({
    where: {
      isActive: true,
      OR: [{ id: idOrSlug }, { slug: idOrSlug }],
    },
  });

  if (!product) throw notFound('Product');
  res.json(serializeProduct(product));
});
