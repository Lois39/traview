import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';

export class ZodPipe<T extends ZodTypeAny> implements PipeTransform {
  constructor(private schema: T) {}
  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value ?? {});
    if (!r.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        errors: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return r.data;
  }
}

/** Shorthand: @Body(V(schema)) */
export const V = <T extends ZodTypeAny>(s: T) => new ZodPipe(s);

// ── Reusable field schemas ──
export const zId = z.string().uuid();
export const zOptId = z.string().uuid().nullish();
export const zMoney = z.coerce.number().finite().nonnegative().max(1e13);
export const zPositiveMoney = z.coerce.number().finite().positive().max(1e13);
export const zRate = z.coerce.number().finite().positive().max(1e9);
export const zCurrency = z.string().length(3).transform((s) => s.toUpperCase());
export const zDate = z.coerce.date();
export const zOptDate = z.preprocess((v) => (v === '' ? null : v), z.coerce.date().nullish());
export const zOptStr = z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(5000).nullish());
export const zStr = z.string().trim().min(1).max(500);

export const zPage = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().optional(),
});

export function paged<T>(items: T[], total: number, page: number, pageSize: number) {
  return { items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
}
