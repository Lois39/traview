import { format, formatDistanceToNowStrict, isValid, parseISO } from 'date-fns';

const SYMBOLS: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€', GHS: 'GH₵', KES: 'KSh', ZAR: 'R', AED: 'AED ' };

/** Format money. Amounts arrive from the API as decimal strings — never use floats for arithmetic. */
export function money(value: string | number | null | undefined, ccy = 'NGN', opts: { compact?: boolean; sign?: boolean } = {}) {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  const sym = SYMBOLS[ccy] ?? `${ccy} `;
  const abs = Math.abs(n);
  const body = opts.compact && abs >= 1_000_000
    ? `${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
    : opts.compact && abs >= 10_000
      ? `${(abs / 1000).toFixed(0)}k`
      : abs.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = n < 0 ? '−' : opts.sign && n > 0 ? '+' : '';
  return `${sign}${sym}${body}`;
}

export const currencySymbol = (ccy: string) => SYMBOLS[ccy] ?? ccy;

function toDate(v: string | Date | null | undefined) {
  if (!v) return null;
  const d = typeof v === 'string' ? parseISO(v) : v;
  return isValid(d) ? d : null;
}

export const fmtDate = (v: string | Date | null | undefined) => { const d = toDate(v); return d ? format(d, 'd MMM yyyy') : '—'; };
export const fmtDateTime = (v: string | Date | null | undefined) => { const d = toDate(v); return d ? format(d, 'd MMM yyyy, HH:mm') : '—'; };
export const fmtShort = (v: string | Date | null | undefined) => { const d = toDate(v); return d ? format(d, 'd MMM') : '—'; };
export const fmtTime = (v: string | Date | null | undefined) => { const d = toDate(v); return d ? format(d, 'HH:mm') : ''; };

/** "in 3 days" / "2 hours ago" */
export function relative(v: string | Date | null | undefined) {
  const d = toDate(v);
  if (!d) return '—';
  const s = formatDistanceToNowStrict(d, { addSuffix: true });
  return s;
}

/** Value for <input type="date"> */
export const toDateInput = (v: string | Date | null | undefined) => { const d = toDate(v); return d ? format(d, 'yyyy-MM-dd') : ''; };
export const toDateTimeInput = (v: string | Date | null | undefined) => { const d = toDate(v); return d ? format(d, "yyyy-MM-dd'T'HH:mm") : ''; };

export const titleCase = (s: string | null | undefined) =>
  !s ? '' : s.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const sentence = (s: string | null | undefined) => (!s ? '' : s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' '));

export const personName = (p?: { firstName?: string; lastName?: string; companyName?: string | null; type?: string } | null) =>
  !p ? '—' : p.type === 'CORPORATE' && p.companyName ? p.companyName : `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim();

export const initials = (p?: { firstName?: string; lastName?: string } | null) =>
  `${p?.firstName?.[0] ?? ''}${p?.lastName?.[0] ?? ''}`.toUpperCase() || '?';

export const SERVICE_LABEL: Record<string, string> = { FLIGHT: 'Flight', VISA: 'Visa', TOUR: 'Tour', OTHER: 'Other service' };
export const SOURCE_LABEL: Record<string, string> = { WHATSAPP: 'WhatsApp', INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', PHONE: 'Phone call', REFERRAL: 'Referral', WALK_IN: 'Walk-in', EMAIL: 'Email', WEBSITE: 'Website', OTHER: 'Other' };
export const STAGE_LABEL: Record<string, string> = {
  NEW: 'New enquiry', CONTACTED: 'Contacted', REQUIREMENTS_COLLECTED: 'Requirements collected', QUOTATION_IN_PREPARATION: 'Quotation in preparation',
  QUOTATION_SENT: 'Quotation sent', FOLLOW_UP_REQUIRED: 'Follow-up required', CONVERTED: 'Converted to booking', LOST: 'Lost / closed',
};
export const METHOD_LABEL: Record<string, string> = { BANK_TRANSFER: 'Bank transfer', CASH: 'Cash', POS: 'POS', CARD_ONLINE: 'Online card', CHEQUE: 'Cheque', OTHER: 'Other' };
export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'];
