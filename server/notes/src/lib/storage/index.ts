import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors';

export interface StorageAdapter {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  copy(sourceKey: string, targetKey: string, contentType: string): Promise<void>;
}

function assertSafeKey(key: string) {
  if (!key || key.includes('..') || key.startsWith('/') || key.includes('\\')) {
    throw new AppError('STORAGE_ERROR', 'Invalid storage key', 500);
  }
}

class LocalStorageAdapter implements StorageAdapter {
  private readonly root: string;

  constructor(root?: string) {
    const configured = root || process.env.STORAGE_LOCAL_DIR;
    // The default stays statically scoped so Next's output tracing keeps the folder layout clear.
    this.root = configured
      ? path.resolve(/*turbopackIgnore: true*/ configured)
      : path.resolve(process.cwd(), 'data', 'uploads');
  }

  private resolve(key: string) {
    assertSafeKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) {
      throw new AppError('STORAGE_ERROR', 'Invalid storage path', 500);
    }
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    // Write to a temporary file and rename it so a crash mid-write never leaves a
    // partially written attachment behind.
    const temp = `${full}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, data);
      await fs.rename(temp, full);
    } catch (error) {
      await fs.unlink(temp).catch(() => {});
      throw error;
    }
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await fs.readFile(this.resolve(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AppError('ATTACHMENT_NOT_FOUND', 'File content is not available', 404);
      }
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await fs.unlink(this.resolve(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  async copy(sourceKey: string, targetKey: string): Promise<void> {
    const data = await this.get(sourceKey);
    await this.put(targetKey, data);
  }
}

class S3StorageAdapter implements StorageAdapter {
  private clientPromise: Promise<import('@aws-sdk/client-s3').S3Client> | null = null;
  private readonly bucket: string;
  private readonly region: string;

  constructor() {
    this.bucket = process.env.S3_BUCKET!;
    this.region = process.env.S3_REGION || 'us-east-1';
  }

  private async client() {
    if (!this.clientPromise) {
      this.clientPromise = import('@aws-sdk/client-s3').then(({ S3Client }) => {
        const endpoint = process.env.S3_ENDPOINT;
        return new S3Client({
          region: this.region,
          endpoint: endpoint || undefined,
          forcePathStyle: (process.env.S3_FORCE_PATH_STYLE || 'true') !== 'false',
          credentials:
            process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
              ? {
                  accessKeyId: process.env.S3_ACCESS_KEY_ID,
                  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
                }
              : undefined,
        });
      });
    }
    return this.clientPromise;
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.client();
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    assertSafeKey(key);
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.client();
    try {
      const response = await client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!response.Body) throw new AppError('ATTACHMENT_NOT_FOUND', 'File content is not available', 404);
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (error) {
      if (error instanceof AppError) throw error;
      const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      if (status === 404 || (error as Error)?.name === 'NoSuchKey') {
        throw new AppError('ATTACHMENT_NOT_FOUND', 'File content is not available', 404);
      }
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.client();
    await client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async copy(sourceKey: string, targetKey: string, contentType: string): Promise<void> {
    assertSafeKey(sourceKey);
    assertSafeKey(targetKey);
    const { CopyObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.client();
    const encodedSource = sourceKey.split('/').map(encodeURIComponent).join('/');
    await client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: targetKey,
        CopySource: `${this.bucket}/${encodedSource}`,
        ContentType: contentType,
      }),
    );
  }
}

let cached: StorageAdapter | null = null;

export function getStorage(): StorageAdapter {
  if (!cached) {
    cached = process.env.S3_BUCKET ? new S3StorageAdapter() : new LocalStorageAdapter();
  }
  return cached;
}

export function attachmentUrl(id: string): string {
  return `/api/negar/attachments/${id}/content`;
}

export function storageKeyFor(workspaceId: string, noteId: string, fileName: string): string {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-80) || 'file';
  const unique = crypto.randomUUID();
  return `${workspaceId}/${noteId}/${unique}-${safeName}`;
}
