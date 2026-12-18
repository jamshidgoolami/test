import type { TiptapDoc, TiptapNode } from '../types';

export interface ExportAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  data: Buffer;
}

export interface ExportImage {
  data: Buffer;
  width: number;
  height: number;
  type: 'png' | 'jpg' | 'gif';
}

export function extractAttachmentId(src: string | undefined | null): string | null {
  if (!src) return null;
  const match = /\/api\/attachments\/([0-9a-fA-F-]{36})\/content/.exec(src);
  return match ? match[1] : null;
}

export function collectAttachmentIds(doc: TiptapDoc | null | undefined): string[] {
  const ids = new Set<string>();
  const walk = (node: TiptapNode | undefined) => {
    if (!node) return;
    if (node.type === 'image') {
      const id = extractAttachmentId(String(node.attrs?.src ?? ''));
      if (id) ids.add(id);
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc as TiptapNode | undefined);
  return [...ids];
}

/** Reads pixel dimensions from PNG / JPEG / GIF headers. */
export function readImageSize(
  data: Buffer,
  mimeType: string,
): { width: number; height: number; type: 'png' | 'jpg' | 'gif' } | null {
  try {
    if (data.length > 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
      const width = data.readUInt32BE(16);
      const height = data.readUInt32BE(20);
      return width > 0 && height > 0 ? { width, height, type: 'png' } : null;
    }
    if (data.length > 10 && data.subarray(0, 3).toString('ascii') === 'GIF') {
      const width = data.readUInt16LE(6);
      const height = data.readUInt16LE(8);
      return width > 0 && height > 0 ? { width, height, type: 'gif' } : null;
    }
    if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < data.length) {
        if (data[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = data[offset + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        const length = data.readUInt16BE(offset + 2);
        const isSof =
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf);
        if (isSof) {
          const height = data.readUInt16BE(offset + 5);
          const width = data.readUInt16BE(offset + 7);
          return width > 0 && height > 0 ? { width, height, type: 'jpg' } : null;
        }
        offset += 2 + length;
      }
    }
    if (mimeType === 'image/bmp' && data.length > 26 && data[0] === 0x42 && data[1] === 0x4d) {
      const width = data.readInt32LE(18);
      const height = Math.abs(data.readInt32LE(22));
      return width > 0 && height > 0 ? { width, height, type: 'png' } : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function toExportImage(attachment: ExportAttachment | undefined): ExportImage | null {
  if (!attachment) return null;
  const meta = readImageSize(attachment.data, attachment.mimeType);
  if (!meta) return null;
  return { data: attachment.data, width: meta.width, height: meta.height, type: meta.type };
}

export function nodeText(node: TiptapNode | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return String(node.text ?? '');
  if (node.type === 'internalLink') return String(node.attrs?.label ?? '');
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(nodeText).join('');
}

/** Strong direction of the first letter in the text; defaults to RTL for Persian content. */
export function detectDirection(text: string, fallback: 'rtl' | 'ltr' = 'rtl'): 'rtl' | 'ltr' {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x0590 && code <= 0x08ff) return 'rtl';
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) return 'ltr';
  }
  return fallback;
}

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed.slice(1).toUpperCase();
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    return trimmed
      .slice(1)
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(trimmed);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  const named: Record<string, string> = {
    white: 'FFFFFF',
    black: '000000',
    red: 'DC2626',
    green: '16A34A',
    blue: '2563EB',
    yellow: 'FEF08A',
    gray: 'E2E8F0',
    grey: 'E2E8F0',
  };
  return named[trimmed] ?? null;
}
