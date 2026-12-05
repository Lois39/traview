import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { AuditService } from '../../common/audit.service';
import { Ctx } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { IntelligenceService, safeEvaluate } from '../intelligence/engine.service';
import { ALLOWED_UPLOADS, MAX_UPLOAD_BYTES, sniffMime, StorageService } from './storage.service';

export const DOCUMENT_CATEGORIES = ['PASSPORT', 'VISA', 'TICKET', 'ITINERARY', 'INVOICE', 'RECEIPT', 'QUOTATION', 'HOTEL', 'INSURANCE', 'SUPPORTING', 'PAYMENT_EVIDENCE', 'OTHER'];

@Injectable()
export class DocumentsService {
  constructor(private prisma: PrismaService, private storage: StorageService, private audit: AuditService, private engine: IntelligenceService) {}

  async upload(ctx: Ctx, file: Express.Multer.File | undefined, meta: {
    customerId?: string | null; bookingId?: string | null; category: string; description?: string | null; expiryDate?: Date | null; replacesId?: string | null; checklistItemId?: string | null; name?: string | null;
  }) {
    if (!file) throw new BadRequestException('No file uploaded');
    if (file.size > MAX_UPLOAD_BYTES) throw new BadRequestException('File exceeds the 15 MB limit');
    const sniffed = sniffMime(file.buffer);
    if (!sniffed || !ALLOWED_UPLOADS[sniffed]) throw new BadRequestException('Unsupported file type. Upload PDF, JPG, PNG, WEBP or Office documents.');
    const mimeType = sniffed === 'application/zip' || sniffed === 'application/msword' ? (ALLOWED_UPLOADS[sniffed].includes(file.mimetype) ? file.mimetype : ALLOWED_UPLOADS[sniffed][0]) : sniffed;
    if (!DOCUMENT_CATEGORIES.includes(meta.category)) throw new BadRequestException('Invalid document category');

    let customerId = meta.customerId ?? null;
    if (meta.bookingId) {
      const b = await this.prisma.booking.findFirst({ where: { id: meta.bookingId, agencyId: ctx.agencyId } });
      if (!b) throw new NotFoundException('Booking not found');
      customerId ??= b.customerId;
    }
    if (customerId && !(await this.prisma.customer.findFirst({ where: { id: customerId, agencyId: ctx.agencyId } }))) throw new NotFoundException('Customer not found');
    let prev = null;
    if (meta.replacesId) {
      prev = await this.prisma.document.findFirst({ where: { id: meta.replacesId, agencyId: ctx.agencyId, deletedAt: null } });
      if (!prev) throw new NotFoundException('Document to replace not found');
    }
    const key = `${ctx.agencyId}/${randomUUID()}`;
    await this.storage.put(key, file.buffer, mimeType);
    const name = (meta.name || file.originalname || 'document').replace(/[\\/:*?"<>|]/g, '_').slice(0, 200);

    const doc = await this.prisma.$transaction(async (tx) => {
      const d = await tx.document.create({
        data: {
          agencyId: ctx.agencyId, customerId, bookingId: meta.bookingId ?? prev?.bookingId ?? null, category: meta.category, name, description: meta.description ?? null,
          storageKey: key, mimeType, size: file.size, checksum: createHash('sha256').update(file.buffer).digest('hex'), expiryDate: meta.expiryDate ?? null,
          version: (prev?.version ?? 0) + 1, replacesId: prev?.id ?? null, uploadedById: ctx.userId,
        },
      });
      if (prev) await tx.document.update({ where: { id: prev.id }, data: { deletedAt: new Date() } });
      if (meta.checklistItemId) {
        const item = await tx.visaChecklistItem.findFirst({ where: { id: meta.checklistItemId, agencyId: ctx.agencyId } });
        if (item) await tx.visaChecklistItem.update({ where: { id: item.id }, data: { status: 'RECEIVED', documentId: d.id } });
      }
      await this.audit.log(ctx, { action: 'document.uploaded', entityType: 'Document', entityId: d.id, summary: `${prev ? 'Replaced' : 'Uploaded'} ${meta.category.toLowerCase()} document "${name}"` }, tx);
      if (d.bookingId) await tx.bookingEvent.create({ data: { agencyId: ctx.agencyId, bookingId: d.bookingId, type: 'DOCUMENT', message: `Document uploaded: ${name} (${meta.category.toLowerCase()})`, actorId: ctx.userId } });
      return d;
    });
    await safeEvaluate(this.engine, ctx.agencyId, doc.bookingId);
    return doc;
  }

  async list(ctx: Ctx, f: { customerId?: string; bookingId?: string; category?: string; q?: string; expiringWithinDays?: number }) {
    return this.prisma.document.findMany({
      where: {
        agencyId: ctx.agencyId, deletedAt: null, customerId: f.customerId, bookingId: f.bookingId, category: f.category,
        ...(f.q ? { name: { contains: f.q, mode: 'insensitive' } } : {}),
        ...(f.expiringWithinDays ? { expiryDate: { lte: new Date(Date.now() + f.expiringWithinDays * 86_400_000) } } : {}),
      },
      include: { customer: { select: { id: true, firstName: true, lastName: true } }, booking: { select: { id: true, reference: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  async get(ctx: Ctx, id: string) {
    const d = await this.prisma.document.findFirst({ where: { id, agencyId: ctx.agencyId, deletedAt: null } });
    if (!d) throw new NotFoundException('Document not found');
    return d;
  }

  async history(ctx: Ctx, id: string) {
    const out = [];
    let cur = await this.prisma.document.findFirst({ where: { id, agencyId: ctx.agencyId } });
    while (cur) {
      out.push(cur);
      cur = cur.replacesId ? await this.prisma.document.findFirst({ where: { id: cur.replacesId, agencyId: ctx.agencyId } }) : null;
    }
    return out;
  }

  async url(ctx: Ctx, id: string) {
    const d = await this.get(ctx, id);
    await this.audit.log(ctx, { action: 'document.accessed', entityType: 'Document', entityId: id, summary: `Opened document "${d.name}"` });
    return { url: await this.storage.signedUrl(d.storageKey, d.id, ctx.agencyId, d.name, d.mimeType), expiresInSeconds: 300 };
  }

  async remove(ctx: Ctx, id: string) {
    const d = await this.get(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.document.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.visaChecklistItem.updateMany({ where: { documentId: id, agencyId: ctx.agencyId }, data: { documentId: null, status: 'PENDING' } });
      await this.audit.log(ctx, { action: 'document.deleted', entityType: 'Document', entityId: id, summary: `Deleted document "${d.name}"` }, tx);
    });
    await safeEvaluate(this.engine, ctx.agencyId, d.bookingId);
  }
}
