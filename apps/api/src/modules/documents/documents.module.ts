import { Body, Controller, Delete, Get, Global, Module, NotFoundException, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { Ctx, CurrentCtx, Public, RequirePermissions } from '../../common/context';
import { verifyPayload } from '../../common/crypto';
import { PrismaService } from '../../common/prisma.service';
import { V, zOptDate, zOptId } from '../../common/zod';
import { DocumentsService } from './documents.service';
import { PdfService } from './pdf.service';
import { MAX_UPLOAD_BYTES, StorageService } from './storage.service';

const uploadMeta = z.object({
  customerId: zOptId, bookingId: zOptId, category: z.string().default('OTHER'), description: z.string().max(500).nullish(),
  expiryDate: zOptDate, replacesId: zOptId, checklistItemId: zOptId, name: z.string().max(200).nullish(),
});

@Controller('documents')
export class DocumentsController {
  constructor(private docs: DocumentsService, private pdf: PdfService) {}

  @Get()
  @RequirePermissions('documents.view')
  list(@CurrentCtx() ctx: Ctx, @Query() q: any) {
    return this.docs.list(ctx, { customerId: q.customerId, bookingId: q.bookingId, category: q.category, q: q.q, expiringWithinDays: q.expiringWithinDays ? Number(q.expiringWithinDays) : undefined });
  }

  @Post()
  @RequirePermissions('documents.manage')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES } }))
  upload(@CurrentCtx() ctx: Ctx, @UploadedFile() file: Express.Multer.File, @Body(V(uploadMeta)) meta: z.infer<typeof uploadMeta>) {
    return this.docs.upload(ctx, file, meta);
  }

  @Get(':id/url')
  @RequirePermissions('documents.view')
  url(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.docs.url(ctx, id);
  }

  @Get(':id/history')
  @RequirePermissions('documents.view')
  history(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.docs.history(ctx, id);
  }

  @Delete(':id')
  @RequirePermissions('documents.manage')
  remove(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    return this.docs.remove(ctx, id);
  }

  /** Generate (and store) a branded PDF: invoice | receipt | quotation | confirmation */
  @Post('generate/:kind/:id')
  @RequirePermissions('documents.view')
  async generate(@CurrentCtx() ctx: Ctx, @Param('kind') kind: string, @Param('id') id: string) {
    if (!['invoice', 'receipt', 'quotation', 'confirmation'].includes(kind)) throw new NotFoundException();
    const { doc } = await this.pdf.generateAndStore(ctx.agencyId, kind as any, id, ctx.userId);
    return this.docs.url(ctx, doc.id).then((u) => ({ document: doc, ...u }));
  }
}

/** Short-lived signed download links for the local storage driver. */
@Controller('files')
export class FilesController {
  constructor(private prisma: PrismaService, private storage: StorageService) {}

  @Public()
  @Get(':token')
  async file(@Param('token') token: string, @Res() res: Response) {
    const p = verifyPayload<{ d: string; a: string }>(token);
    if (!p) throw new NotFoundException('Link expired');
    const doc = await this.prisma.document.findFirst({ where: { id: p.d, agencyId: p.a } });
    if (!doc) throw new NotFoundException();
    const buf = await this.storage.get(doc.storageKey);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${doc.name.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  }
}

@Global()
@Module({
  controllers: [DocumentsController, FilesController],
  providers: [DocumentsService, PdfService, StorageService],
  exports: [DocumentsService, PdfService, StorageService],
})
export class DocumentsModule {}
