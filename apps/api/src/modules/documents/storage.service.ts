import { Injectable, Logger } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import { config } from '../../config';
import { signPayload } from '../../common/crypto';

/**
 * Private object storage. Files are never placed in a publicly served directory:
 *  - local: written under STORAGE_DIR, streamed only through authenticated API routes
 *  - s3:    private bucket (S3 / Cloudflare R2), downloads via short-lived presigned URLs
 * Metadata lives in Postgres (Document table); only the storage key is kept here.
 */
@Injectable()
export class StorageService {
  private log = new Logger('Storage');
  private s3: any = null;

  private get driver() {
    return config().STORAGE_DRIVER;
  }

  private async client() {
    if (!this.s3) {
      const { S3Client } = await import('@aws-sdk/client-s3');
      this.s3 = new S3Client({
        region: config().S3_REGION || 'auto',
        endpoint: config().S3_ENDPOINT || undefined,
        credentials: { accessKeyId: config().S3_ACCESS_KEY_ID!, secretAccessKey: config().S3_SECRET_ACCESS_KEY! },
      });
    }
    return this.s3;
  }

  private localPath(key: string) {
    const root = path.resolve(config().STORAGE_DIR);
    const full = path.resolve(root, key);
    if (!full.startsWith(root)) throw new Error('Invalid storage key');
    return full;
  }

  async put(key: string, data: Buffer, contentType: string) {
    if (this.driver === 's3') {
      const { PutObjectCommand } = await import('@aws-sdk/client-s3');
      await (await this.client()).send(new PutObjectCommand({ Bucket: config().S3_BUCKET, Key: key, Body: data, ContentType: contentType }));
      return;
    }
    const p = this.localPath(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, data);
  }

  async get(key: string): Promise<Buffer> {
    if (this.driver === 's3') {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const out = await (await this.client()).send(new GetObjectCommand({ Bucket: config().S3_BUCKET, Key: key }));
      return Buffer.from(await out.Body.transformToByteArray());
    }
    return fs.readFile(this.localPath(key));
  }

  async remove(key: string) {
    try {
      if (this.driver === 's3') {
        const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
        await (await this.client()).send(new DeleteObjectCommand({ Bucket: config().S3_BUCKET, Key: key }));
      } else {
        await fs.unlink(this.localPath(key));
      }
    } catch (e: any) {
      this.log.warn(`Failed to remove ${key}: ${e.message}`);
    }
  }

  /** Short-lived URL that can be opened in a browser tab without an Authorization header. */
  async signedUrl(key: string, documentId: string, agencyId: string, filename: string, contentType: string, ttlSeconds = 300) {
    if (this.driver === 's3') {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
      return getSignedUrl(
        await this.client(),
        new GetObjectCommand({ Bucket: config().S3_BUCKET, Key: key, ResponseContentDisposition: `inline; filename="${filename.replace(/"/g, '')}"`, ResponseContentType: contentType }),
        { expiresIn: ttlSeconds },
      );
    }
    const token = signPayload({ d: documentId, a: agencyId }, ttlSeconds);
    return `/api/files/${token}`;
  }
}

/** Detect actual file type from magic bytes — never trust the client's mime type alone. */
export function sniffMime(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  if (buf.subarray(0, 4).toString() === '%PDF') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'application/zip'; // docx/xlsx container
  if (buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'application/msword';
  return null;
}

export const ALLOWED_UPLOADS: Record<string, string[]> = {
  'application/pdf': ['application/pdf'],
  'image/jpeg': ['image/jpeg'],
  'image/png': ['image/png'],
  'image/webp': ['image/webp'],
  'application/zip': [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  'application/msword': ['application/msword', 'application/vnd.ms-excel'],
};

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
