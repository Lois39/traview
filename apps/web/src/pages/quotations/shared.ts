export const QUOTE_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'] as const;
export const QUOTE_STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', SENT: 'Sent', ACCEPTED: 'Accepted', REJECTED: 'Rejected', EXPIRED: 'Expired' };

/** Convert a decimal string/number to integer minor units (kobo/cents) for safe display arithmetic. */
export const toMinor = (v: string | number | null | undefined) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const fromMinor = (m: number) => (m / 100).toFixed(2);

export const isExpiredDate = (q: { validUntil?: string | null; status: string }) =>
  !!q.validUntil && ['DRAFT', 'SENT'].includes(q.status) && new Date(q.validUntil) < new Date();

export const ITEM_DETAIL_LABELS: Record<string, string> = {
  route: 'Route', departureDate: 'Departure', returnDate: 'Return', airline: 'Airline', class: 'Class', country: 'Country', category: 'Visa type', packageName: 'Package',
};
