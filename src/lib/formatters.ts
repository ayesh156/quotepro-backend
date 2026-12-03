const twoDecimalFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function toNumber(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'string' ? Number(value.replace(/[,\s]/g, '')) : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function roundToCents(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(value) + Number.EPSILON) * 100)) / 100;
}

export function formatCurrency(value: unknown, symbol = 'LKR'): string {
  const amount = roundToCents(toNumber(value));
  const digits = twoDecimalFormat.format(Math.abs(amount));
  const text = symbol ? `${symbol} ${digits}` : digits;
  return amount < 0 ? `-${text}` : text;
}

export function formatNumber(value: unknown, maximumFractionDigits = 2): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(toNumber(value));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateDisplay(iso: string): string {
  if (!iso) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const [, y, m, d] = match;
  const monthName = MONTHS[Number(m) - 1] ?? m;
  return `${d} ${monthName} ${y}`;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const SCALES = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const o = ONES[n % 10];
  return o ? `${t} ${o}` : t;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) parts.push(belowHundred(r));
  return parts.join(' ');
}

function numberToWords(n: number): string {
  const whole = Math.floor(Math.abs(n));
  if (whole === 0) return 'Zero';
  const parts: string[] = [];
  let scale = 0;
  let rem = whole;
  while (rem > 0) {
    const chunk = rem % 1000;
    if (chunk) {
      const label = SCALES[scale];
      parts.unshift(label ? `${belowThousand(chunk)} ${label}` : belowThousand(chunk));
    }
    rem = Math.floor(rem / 1000);
    scale++;
  }
  return parts.join(' ');
}

export function amountToWords(value: unknown): string {
  const n = toNumber(value);
  const totalCents = Math.round((Math.abs(n) + Number.EPSILON) * 100);
  const rupees = Math.floor(totalCents / 100);
  const cents = totalCents % 100;
  const parts: string[] = [];
  if (rupees) parts.push(`Rupees ${numberToWords(rupees)}`);
  if (cents) parts.push(`Cents ${numberToWords(cents)}`);
  const words = parts.length ? parts.join(' and ') : 'Rupees Zero';
  return `${n < 0 && totalCents > 0 ? 'Minus ' : ''}${words} Only`;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
