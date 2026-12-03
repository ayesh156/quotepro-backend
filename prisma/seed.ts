/**
 * Seeds the database:  npm run db:seed
 *  • the first admin user (from ADMIN_EMAIL / ADMIN_PASSWORD in .env)
 *  • the settings row with Sri Lankan defaults
 *  • optional sample clients, quotations and invoices (SEED_SAMPLE_DATA=true)
 *
 * Strictly idempotent: safe to run multiple times without duplicating or overwriting user data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import { PrismaClient, type QuotationStatus } from '@prisma/client';
import { calculateTotals, lineTotal } from '../src/lib/calculations.js';
import { addDays, toDbDate, todayISO } from '../src/lib/dates.js';
import { nextDocumentNumber } from '../src/lib/numbering.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const envPath of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'backend', '.env'),
  path.resolve(__dirname, '../.env'),
]) {
  if (fs.existsSync(envPath)) dotenv.config({ path: envPath });
}

const prisma = new PrismaClient();

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL ?? 'admin@quotepro.lk').toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD ?? 'Admin@123';
const ADMIN_NAME = process.env.ADMIN_NAME ?? process.env.SEED_ADMIN_NAME ?? 'Admin';
const WITH_SAMPLES = (process.env.SEED_SAMPLE_DATA ?? 'true') === 'true';
const TODAY = todayISO(process.env.APP_TIMEZONE ?? 'Asia/Colombo');

const DEFAULT_NOTES =
  '1. All prices are quoted in Sri Lankan Rupees (LKR).\n' +
  '2. Equipment carries manufacturer warranty against manufacturing defects (physical/lightning damage excluded).\n' +
  '3. Standard installation includes cabling, mounting, and mobile app configuration.\n' +
  '4. This quotation is valid until the date stated above.';

const DEFAULT_PAYMENT_DETAILS =
  'Bank / Cash Payment Accepted\n50% advance payment upon order confirmation; balance 50% upon installation & handover.';

const CCTV_PRODUCTS = [
  {
    name: 'EZVIZ H6c Pro 2K+ Indoor Smart Pan & Tilt Camera',
    slug: 'ezviz-h6c-pro-2k-indoor-pan-tilt',
    sku: 'EZ-H6C-PRO-4MP',
    category: 'Indoor Wi-Fi Cameras',
    brand: 'EZVIZ',
    shortDescription: '4MP 2K+ motorized pan-and-tilt indoor Wi-Fi camera with smart human motion tracking, patrol mode, and two-way calling.',
    specifications:
      'Resolution: 2K+ (2560 × 1440) 4MP\nPan / Tilt: 340° Horizontal, 55° Vertical\nNight Vision: Smart Color & IR up to 10m\nAudio: Two-Way Talk with Touch Call Button\nStorage: MicroSD up to 512GB & CloudPlay\nConnectivity: Dual-Band Wi-Fi (2.4GHz / 5GHz)',
    price: 14500,
    comparePrice: 16900,
    warranty: '1 Year Comprehensive Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 18,
    inStock: true,
    isFeatured: true,
    isActive: true,
  },
  {
    name: 'EZVIZ H3c 2MP Color Night Vision Outdoor Bullet',
    slug: 'ezviz-h3c-2mp-outdoor-color-night-vision',
    sku: 'EZ-H3C-2MP-CNV',
    category: 'Outdoor Bullet Cameras',
    brand: 'EZVIZ',
    shortDescription: 'Weatherproof IP67 1080p outdoor Wi-Fi bullet camera featuring AI human detection, active siren defense, and color night vision.',
    specifications:
      'Resolution: 1080p Full HD (1920 × 1080)\nNight Vision: Color Night Vision up to 30m\nWeatherproof Rating: IP67 Heavy Rain & Dustproof\nDetection: AI-Powered Human Shape Detection\nAudio: Built-in Noise-Canceling Mic\nStorage: MicroSD up to 512GB',
    price: 16800,
    comparePrice: 19500,
    warranty: '1 Year Comprehensive Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 15,
    inStock: true,
    isFeatured: true,
    isActive: true,
  },
  {
    name: 'EZVIZ H8c 360° Outdoor PTZ Wi-Fi Camera',
    slug: 'ezviz-h8c-360-outdoor-ptz-wifi',
    sku: 'EZ-H8C-PTZ-2MP',
    category: '360° PTZ Cameras',
    brand: 'EZVIZ',
    shortDescription: 'Full 360-degree motorized outdoor PTZ Wi-Fi camera with auto-tracking, active strobe light & siren, and color night vision.',
    specifications:
      'Resolution: 1080p Full HD (2MP)\nCoverage: 350° Pan, 80° Tilt Motorized PTZ\nNight Vision: Color Night Vision + IR 30m\nDefense: Active Siren & Dual Spotlights\nWeatherproof: IP65 Outdoor Rated\nAudio: Two-Way Talk',
    price: 21500,
    comparePrice: 24500,
    warranty: '1 Year Comprehensive Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 12,
    inStock: true,
    isFeatured: true,
    isActive: true,
  },
  {
    name: 'Hikvision 2MP ColorVu Fixed Bullet Camera',
    slug: 'hikvision-2mp-colorvu-fixed-bullet',
    sku: 'DS-2CE10DF0T-PF',
    category: 'Outdoor Bullet Cameras',
    brand: 'Hikvision',
    shortDescription: '24/7 vivid full-color imaging even in zero-light environments with F1.0 super-aperture lens and IP67 metal housing.',
    specifications:
      'Resolution: 2MP (1920 × 1080) Turbo HD\nAperture: F1.0 Super-Aperture ColorVu\nSupplemental Light: Up to 20m White Light\nProtection: IP67 Water & Dust Resistant\nSignal: Switchable TVI/AHD/CVI/CVBS\nLens: 2.8mm / 3.6mm Fixed Focal',
    price: 9800,
    comparePrice: 11500,
    warranty: '2 Years Manufacturer Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 30,
    inStock: true,
    isFeatured: true,
    isActive: true,
  },
  {
    name: 'Hikvision 4MP AcuSense Indoor IP Dome Camera',
    slug: 'hikvision-4mp-acusense-indoor-dome',
    sku: 'DS-2CD2143G2-I',
    category: 'Indoor Wi-Fi Cameras',
    brand: 'Hikvision',
    shortDescription: '4MP PoE network dome camera with deep-learning AcuSense human/vehicle classification and 120dB true WDR.',
    specifications:
      'Resolution: 4MP (2688 × 1520) IP Camera\nAI Analytics: AcuSense Human & Vehicle Filter\nWDR: 120dB True Wide Dynamic Range\nVandal Proof: IK10 & IP67 Rated\nPower: PoE (802.3af) & 12V DC\nCompression: H.265+ Efficient Bandwidth',
    price: 26500,
    comparePrice: 29900,
    warranty: '2 Years Manufacturer Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 10,
    inStock: true,
    isFeatured: false,
    isActive: true,
  },
  {
    name: '4G Solar Wireless Outdoor PTZ Camera (No Wi-Fi Needed)',
    slug: '4g-solar-wireless-outdoor-ptz-camera',
    sku: 'LC-SOLAR-4G-PTZ',
    category: 'Solar 4G Cameras',
    brand: 'LC Security',
    shortDescription: '100% wire-free 4G LTE SIM camera with high-efficiency solar panel and built-in battery — ideal for farms, estates, and remote sites.',
    specifications:
      'Connectivity: 4G LTE Nano-SIM (Dialog/Mobitel/Hutch)\nSolar Panel: 8W Monocrystalline + 10400mAh Battery\nResolution: 2K 3MP Full Color Night Vision\nPTZ: 355° Pan, 90° Tilt\nDetection: PIR Human Sensor + Instant App Alert\nWeatherproof: IP66 All-Weather Housing',
    price: 34500,
    comparePrice: 39000,
    warranty: '1 Year Comprehensive Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 8,
    inStock: true,
    isFeatured: true,
    isActive: true,
  },
  {
    name: '4-Camera Complete Hikvision 2MP ColorVu CCTV Kit',
    slug: '4-camera-complete-hikvision-colorvu-kit',
    sku: 'LC-KIT-4CH-CVU',
    category: 'Complete CCTV Kits',
    brand: 'Hikvision',
    shortDescription: 'All-in-one 4-camera home & shop surveillance package with DVR, 1TB HDD, power supply, BNC/DC connectors, and mobile viewing setup.',
    specifications:
      'Cameras: 4× Hikvision 2MP ColorVu Bullet/Dome\nRecorder: 4-Channel 1080p Turbo HD DVR\nStorage Included: 1TB Surveillance Hard Drive\nAccessories: 4× 20m Coaxial + Power Cables & PSU\nRemote View: Hik-Connect Mobile & PC App\nInstallation: Available Islandwide',
    price: 68500,
    comparePrice: 76000,
    warranty: '2 Years Manufacturer Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 9,
    inStock: true,
    isFeatured: true,
    isActive: true,
  },
  {
    name: '8-Camera Commercial NVR 4MP IP Security Package',
    slug: '8-camera-commercial-nvr-4mp-package',
    sku: 'LC-KIT-8CH-NVR4',
    category: 'Complete CCTV Kits',
    brand: 'Hikvision',
    shortDescription: 'Enterprise-grade 8-channel 4MP PoE IP surveillance kit with 2TB surveillance storage for offices, warehouses, and showrooms.',
    specifications:
      'Cameras: 8× 4MP PoE IP Weatherproof Cameras\nRecorder: 8-Channel 4K PoE Network Video Recorder\nStorage Included: 2TB Surveillance Hard Drive\nCabling: Cat6 Pure Copper Cabling Ready\nSmart Alerts: Line Crossing & Intrusion Detection\nWarranty: 2 Years System Warranty',
    price: 165000,
    comparePrice: 185000,
    warranty: '2 Years Comprehensive Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 5,
    inStock: true,
    isFeatured: false,
    isActive: true,
  },
  {
    name: 'WD Purple 1TB Surveillance Hard Drive (3.5" SATA)',
    slug: 'wd-purple-1tb-surveillance-hard-drive',
    sku: 'WD11PURZ-1TB',
    category: 'Storage & Accessories',
    brand: 'Western Digital',
    shortDescription: 'Purpose-built 24/7 surveillance hard drive engineered with AllFrame technology for reliable DVR & NVR continuous recording.',
    specifications:
      'Capacity: 1TB (1000GB)\nForm Factor: 3.5-inch SATA 6Gb/s\nWorkload Rating: Up to 180TB/year (24/7 Duty)\nCamera Support: Up to 64 HD Cameras\nCache: 64MB Buffer\nCompatibility: Hikvision, Dahua, EZVIZ & All DVRs/NVRs',
    price: 16500,
    comparePrice: 18500,
    warranty: '2 Years Replacement Warranty',
    imageUrl: '/logo.jpg',
    stockQty: 22,
    inStock: true,
    isFeatured: false,
    isActive: true,
  },
];

// Fictional sample clients.
const CLIENTS = [
  { companyName: 'Serendib Logistics (Pvt) Ltd', contactName: 'Nimal Perera', email: 'nimal@serendiblogistics.lk', phone: '+94 77 123 4567', address: 'No. 18, Baseline Road', city: 'Colombo 09', taxId: '114567890-7000' },
  { companyName: 'Kandy Hills Hotels', contactName: 'Dilani Fernando', email: 'dilani@kandyhills.lk', phone: '+94 81 222 3344', address: '25 Peradeniya Road', city: 'Kandy', taxId: null },
  { companyName: 'Ruhuna Agro Exports', contactName: 'Kasun Jayasinghe', email: 'kasun@ruhunaagro.lk', phone: '+94 71 456 7890', address: '112 Matara Road', city: 'Galle', taxId: '409876543-7000' },
  { companyName: 'Lotus Tech Solutions', contactName: 'Tharushi Wickramasinghe', email: 'tharushi@lotustech.lk', phone: '+94 76 111 2222', address: 'Level 5, 77 Union Place', city: 'Colombo 02', taxId: '123450987-7000' },
  { companyName: 'Jaffna Builders & Engineers', contactName: 'Arjun Sivakumar', email: 'arjun@jaffnabuilders.lk', phone: '+94 21 333 4444', address: '9 Hospital Road', city: 'Jaffna', taxId: null },
  { companyName: 'Negombo Seafoods', contactName: 'Ruwan Silva', email: 'ruwan@negomboseafoods.lk', phone: '+94 31 222 7788', address: '41 Lewis Place', city: 'Negombo', taxId: null },
];

// [client index, status, days ago, discount %, items]
const QUOTES: [number, QuotationStatus, number, number, [string, number, number][]][] = [
  [3, 'approved', 45, 5, [['Annual cloud hosting — high-availability cluster', 1, 450000], ['Security audit & compliance report', 1, 250000], ['Tier 3 support (monthly)', 12, 12500]]],
  [1, 'approved', 38, 0, [['Hotel booking website redesign', 1, 385000], ['Online payment gateway integration', 1, 95000]]],
  [0, 'expired', 36, 0, [['Fleet tracking devices', 25, 18500], ['Installation per vehicle', 25, 3500]]],
  [2, 'rejected', 30, 10, [['Export documentation system', 1, 620000]]],
  [4, 'pending', 6, 0, [['Site office network cabling', 1, 175000], ['Wi-Fi access points', 6, 32500], ['CCTV cameras (4MP)', 12, 21000]]],
  [5, 'pending', 3, 0, [['Cold-room temperature monitoring kit', 4, 68000], ['Monitoring subscription (annual)', 1, 54000]]],
  [1, 'draft', 2, 0, [['Staff POS training (per day)', 3, 45000]]],
  [3, 'draft', 1, 2.5, [['Mobile app — phase 2 development', 1, 1250000], ['UI/UX design sprint', 2, 150000]]],
];

async function main() {
  // 1. Admin user (idempotent upsert — never overwrites existing user credentials)
  const adminPasswordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);
  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {},
    create: {
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
      role: 'admin',
      passwordHash: adminPasswordHash,
      mustChangePassword: true,
      isActive: true,
    },
  });
  console.log(`✓ Admin ready: ${admin.email}`);

  // 2. Settings (idempotent upsert — populates LC Security - CCTV & Solutions defaults)
  await prisma.settings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      companyName: 'LC Security - CCTV & Solutions',
      companyLogo: '/logo.jpg',
      companyAddress: 'Seenipella, Mulatiyana, Sri Lanka, 81071',
      companyPhone: '+94 71 250 0068',
      secondaryPhone: '+94 71 240 5168',
      companyEmail: 'chathurangalasantha819@gmail.com',
      companyWebsite: '',
      businessHours: 'Always open',
      bgImagePath: '/bg-image.jpg',
      defaultWarranty: '1 Year Comprehensive Warranty',
      paymentDetails: DEFAULT_PAYMENT_DETAILS,
      quoteNotes: DEFAULT_NOTES,
    },
  });
  console.log('✓ Settings ready');

  // 2b. CCTV Products catalog (idempotent upsert by slug — never overwrites user edits)
  for (const product of CCTV_PRODUCTS) {
    await prisma.product.upsert({
      where: { slug: product.slug },
      update: {},
      create: product,
    });
  }
  console.log(`✓ ${CCTV_PRODUCTS.length} CCTV products ready`);

  // 3. Sample data (only seeded if no quotations exist yet)
  if (!WITH_SAMPLES) return;
  if ((await prisma.quotation.count()) > 0) {
    console.log('• Quotations already exist — sample data skipped');
    return;
  }

  const clients = [];
  for (const c of CLIENTS) {
    const existingClient = await prisma.client.findFirst({ where: { email: c.email } });
    clients.push(existingClient ?? (await prisma.client.create({ data: c })));
  }
  console.log(`✓ ${clients.length} sample clients`);

  const tax = { vatEnabled: true, vatRate: 18, ssclEnabled: true, ssclRate: 2.5 };
  // Oldest first, so numbers follow the dates.
  for (const [clientIndex, status, daysAgo, discount, items] of QUOTES) {
    const client = clients[clientIndex];
    const issueDate = addDays(TODAY, -daysAgo);
    const lines = items.map(([description, quantity, unitPrice]) => ({ description, quantity, unitPrice }));
    const totals = calculateTotals(lines, { type: 'percentage', value: discount }, tax);

    await prisma.$transaction(async (tx) => {
      const quoteNumber = await nextDocumentNumber(tx, 'QT', Number(issueDate.slice(0, 4)));
      const quotation = await tx.quotation.create({
        data: {
          quoteNumber,
          status,
          clientId: client.id,
          clientCompanyName: client.companyName,
          clientContactName: client.contactName,
          clientEmail: client.email,
          clientPhone: client.phone,
          clientAddress: client.address,
          clientCity: client.city,
          clientTaxId: client.taxId,
          issueDate: toDbDate(issueDate),
          validUntil: toDbDate(addDays(issueDate, 14)),
          validityDays: 14,
          discountType: 'percentage',
          discountValue: discount,
          ...tax,
          ...totals,
          notes: DEFAULT_NOTES,
          createdById: admin.id,
          items: {
            create: lines.map((l, position) => ({ ...l, position, lineTotal: lineTotal(l.quantity, l.unitPrice) })),
          },
        },
      });

      // Approved quotations get an invoice: the first one paid, the second overdue.
      if (status === 'approved') {
        const invoiceNumber = await nextDocumentNumber(tx, 'INV', Number(issueDate.slice(0, 4)));
        const paid = clientIndex === 3;
        const invoiceDate = addDays(issueDate, 3);
        await tx.invoice.create({
          data: {
            invoiceNumber,
            quotation: { connect: { id: quotation.id } },
            client: { connect: { id: client.id } },
            clientName: client.companyName,
            clientContactName: client.contactName,
            clientEmail: client.email,
            clientPhone: client.phone,
            clientAddress: client.address,
            clientCity: client.city,
            clientTaxId: client.taxId,
            discountType: 'percentage',
            discountValue: discount,
            ...tax,
            subtotal: totals.subtotal,
            discountAmount: totals.discountAmount,
            netAmount: totals.netAmount,
            ssclAmount: totals.ssclAmount,
            vatAmount: totals.vatAmount,
            amount: totals.grandTotal,
            notes: DEFAULT_NOTES,
            paymentDetails: DEFAULT_PAYMENT_DETAILS,
            paymentMethod: paid ? 'Bank Transfer' : '',
            status: paid ? 'paid' : 'unpaid',
            paidAt: paid ? new Date() : null,
            issueDate: toDbDate(invoiceDate),
            dueDate: toDbDate(addDays(invoiceDate, 14)),
            items: {
              create: lines.map((l, position) => ({ ...l, position, lineTotal: lineTotal(l.quantity, l.unitPrice) })),
            },
          },
        });
      }
    });
  }
  console.log(`✓ ${QUOTES.length} sample quotations and 2 invoices`);
}

main()
  .catch((err) => {
    console.error('Seeding failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
