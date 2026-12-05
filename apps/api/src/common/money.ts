import Decimal from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type MoneyLike = Decimal | string | number | { toString(): string } | null | undefined;

/** Convert anything money-like (Prisma.Decimal, string, number) into decimal.js. */
export function D(v: MoneyLike): Decimal {
  if (v === null || v === undefined || v === '') return new Decimal(0);
  if (v instanceof Decimal) return v;
  return new Decimal(v.toString());
}

export const ZERO = new Decimal(0);

export function sum<T>(items: T[], pick: (t: T) => MoneyLike): Decimal {
  return items.reduce((acc, it) => acc.plus(D(pick(it))), new Decimal(0));
}

/** Round to 2dp for storage. */
export function r2(v: MoneyLike): Decimal {
  return D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Convert an amount to the reporting currency using the rate recorded on the transaction. */
export function toReporting(amount: MoneyLike, fxRate: MoneyLike): Decimal {
  const rate = D(fxRate);
  return r2(D(amount).mul(rate.isZero() ? 1 : rate));
}

export function money(v: MoneyLike): string {
  return r2(v).toFixed(2);
}

export { Decimal };
