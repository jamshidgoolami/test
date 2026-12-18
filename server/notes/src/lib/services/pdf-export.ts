/**
 * Self-contained PDF export engine for Persian/English notes.
 *
 * Why not HTML -> headless browser? A browser engine needs system libraries that are not
 * available in every deployment. This module builds the PDF directly with pdf-lib and
 * embeds the Vazirmatn font (Regular/Bold), uses the Unicode bidi algorithm for visual
 * ordering (bidi-js) and Arabic/Persian joining (arabic-persian-reshaper + presentation
 * forms) so Persian letters stay joined and RTL/LTR text is laid out correctly.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  PDFDocument,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import bidiFactory from 'bidi-js';
import reshaper from 'arabic-persian-reshaper';
import { AppError } from '../errors';
import type { TiptapDoc, TiptapNode } from '../types';
import {
  detectDirection,
  extractAttachmentId,
  normalizeHexColor,
  toExportImage,
  type ExportAttachment,
} from './export-doc';

const bidi = bidiFactory();

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 56;
const CONTENT_TOP = PAGE_HEIGHT - 68;
const CONTENT_BOTTOM = 54;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const TEAL = rgb(0.059, 0.463, 0.431);
const INK = rgb(0.094, 0.129, 0.184);
const MUTED = rgb(0.392, 0.455, 0.545);
const LINE = rgb(0.796, 0.835, 0.882);
const CODE_BG = rgb(0.945, 0.961, 0.976);

type FontKey = 'regular' | 'bold' | 'mono';

interface StyledUnit {
  ch: string;
  font: FontKey;
  size: number;
  color: RGB;
  underline: boolean;
  strike: boolean;
  link?: string;
}

interface WordToken {
  units: StyledUnit[];
  width: number;
  space?: boolean;
}

interface RenderLine {
  units: StyledUnit[];
  width: number;
}

interface TextBlockStyle {
  size: number;
  font: FontKey;
  color: RGB;
  bold?: boolean;
  underline?: boolean;
  strike?: boolean;
}

class Fonts {
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
  bytes: { regular: Uint8Array; bold: Uint8Array };

  constructor(regular: PDFFont, bold: PDFFont, mono: PDFFont, bytes: { regular: Uint8Array; bold: Uint8Array }) {
    this.regular = regular;
    this.bold = bold;
    this.mono = mono;
    this.bytes = bytes;
  }

  get(key: FontKey): PDFFont {
    return key === 'bold' ? this.bold : key === 'mono' ? this.mono : this.regular;
  }

  width(text: string, key: FontKey, size: number): number {
    return this.get(key).widthOfTextAtSize(text, size);
  }
}

function fontFileCandidates(name: string): string[] {
  return [
    process.env[name],
    path.join(process.cwd(), 'public', 'fonts', `${path.basename(name) || ''}`),
  ].filter(Boolean) as string[];
}

function readFont(envVar: string, fileName: string): Uint8Array {
  const candidates = [
    process.env[envVar],
    path.join(process.cwd(), 'public', 'fonts', fileName),
    path.join(process.cwd(), '.next', 'standalone', 'public', 'fonts', fileName),
    path.join(process.cwd(), 'src', 'assets', 'fonts', fileName),
    '/app/public/fonts/' + fileName,
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return new Uint8Array(fs.readFileSync(candidate));
    } catch {
      // try the next candidate
    }
  }
  throw new AppError(
    'PDF_FONT_MISSING',
    `Persian PDF font not found (${fileName}). Place it in public/fonts or set ${envVar}.`,
    500,
  );
}

/**
 * pdf-lib asks fontkit to lay out each string. fontkit detects Arabic script and reorders
 * glyphs for RTL, which conflicts with our own shaping + Unicode bidi layout. This patch
 * makes layout a plain 1:1 code point -> glyph mapping (Vazirmatn has presentation forms
 * for every joined Arabic/Persian letter), so the exact visual string we computed is drawn.
 */
function useIdentityGlyphLayout(font: PDFFont): void {
  const embedder = (font as unknown as { embedder?: { font?: { layout?: unknown; glyphForCodePoint?: (cp: number) => { advanceWidth?: number } } } }).embedder;
  const fk = embedder?.font;
  if (!fk || typeof fk.glyphForCodePoint !== 'function' || (fk as { __identityLayout?: boolean }).__identityLayout) return;
  (fk as { __identityLayout?: boolean }).__identityLayout = true;
  fk.layout = (text: string) => {
    const glyphs: Array<{ advanceWidth?: number }> = [];
    let advanceWidth = 0;
    for (const ch of text) {
      const glyph = fk.glyphForCodePoint!(ch.codePointAt(0) ?? 0) as { advanceWidth?: number };
      glyphs.push(glyph);
      advanceWidth += glyph.advanceWidth ?? 0;
    }
    return { glyphs, advanceWidth, unitsPerEm: 1000 };
  };
}

const cachedFontBytes: { regular?: Uint8Array; bold?: Uint8Array } = {};

async function embedFonts(pdf: PDFDocument): Promise<Fonts> {
  pdf.registerFontkit(fontkit as never);
  if (!cachedFontBytes.regular) {
    cachedFontBytes.regular = readFont('PDF_FONT_REGULAR', 'Vazirmatn-Regular.ttf');
  }
  if (!cachedFontBytes.bold) {
    cachedFontBytes.bold = readFont('PDF_FONT_BOLD', 'Vazirmatn-Bold.ttf');
  }
  const regular = await pdf.embedFont(cachedFontBytes.regular, { subset: true });
  const bold = await pdf.embedFont(cachedFontBytes.bold, { subset: true });
  useIdentityGlyphLayout(regular);
  useIdentityGlyphLayout(bold);
  const mono = await pdf.embedFont('Courier');
  return new Fonts(regular, bold, mono, {
    regular: cachedFontBytes.regular,
    bold: cachedFontBytes.bold,
  });
}

function colorFrom(value: unknown, fallback: RGB): RGB {
  const hex = normalizeHexColor(value);
  if (!hex) return fallback;
  return rgb(
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  );
}

/* -------------------------------------------------------------------------- */
/*                         Inline content -> word tokens                      */
/* -------------------------------------------------------------------------- */

function reshapeWord(units: StyledUnit[]): StyledUnit[] {
  const out: StyledUnit[] = [];
  let index = 0;
  while (index < units.length) {
    const start = index;
    const font = units[index].font;
    while (index < units.length && units[index].font === font) index += 1;
    const group = units.slice(start, index);
    const needsUnicodeFont = group.some((unit) => (unit.ch.codePointAt(0) ?? 0) > 0xff);
    if (font === 'mono' && !needsUnicodeFont) {
      out.push(...group);
    } else {
      // Courier only covers WinAnsi; Persian text in code spans/blocks falls back to Vazirmatn.
      if (font === 'mono' && needsUnicodeFont) {
        for (const unit of group) unit.font = 'regular';
      }
      const original = group.map((unit) => unit.ch).join('');
      const shaped = reshaper.PersianShaper.convertArabic(original);
      if (shaped.length === group.length) {
        for (let i = 0; i < group.length; i += 1) {
          out.push({ ...group[i], ch: shaped[i] });
        }
      } else {
        // Ligature (for example lam-alef) merged two characters: keep the style of the first.
        const first = group[0];
        for (const ch of shaped.split('')) out.push({ ...first, ch });
      }
    }
  }
  return out;
}

function makeUnits(text: string, style: TextBlockStyle, link?: string): StyledUnit[] {
  return text.split('').map((ch) => ({
    ch,
    font: style.bold ? (style.font === 'mono' ? 'mono' : 'bold') : style.font,
    size: style.size,
    color: style.color,
    underline: Boolean(style.underline),
    strike: Boolean(style.strike),
    link,
  }));
}

function unitsWidth(fonts: Fonts, units: StyledUnit[]): number {
  let total = 0;
  let index = 0;
  while (index < units.length) {
    const unit = units[index];
    let end = index + 1;
    while (end < units.length && units[end].font === unit.font && units[end].size === unit.size) end += 1;
    const text = units.slice(index, end).map((item) => item.ch).join('');
    total += fonts.width(text, unit.font, unit.size);
    index = end;
  }
  return total;
}

interface InlineResult {
  lines: WordToken[][];
  images: TiptapNode[];
}

function inlineToTokens(
  nodes: TiptapNode[] | undefined,
  fonts: Fonts,
  base: TextBlockStyle,
  cellColor?: RGB,
): InlineResult {
  const lines: WordToken[][] = [[]];
  const images: TiptapNode[] = [];
  const current = () => lines[lines.length - 1];

  const pushWord = (units: StyledUnit[]) => {
    if (units.length === 0) return;
    const shaped = reshapeWord(units);
    current().push({ units: shaped, width: unitsWidth(fonts, shaped) });
  };

  const pushSpace = () => {
    const line = current();
    if (line.length === 0) return;
    const last = line[line.length - 1];
    if (last.space) return;
    line.push({ units: [], width: fonts.width(' ', 'regular', base.size), space: true });
  };

  const pushText = (text: string, style: TextBlockStyle, link?: string) => {
    const pieces = text.replace(/\r\n/g, '\n').split(/(\n)/);
    for (const piece of pieces) {
      if (piece === '\n') {
        lines.push([]);
        continue;
      }
      const words = piece.split(/([ \t]+)/);
      for (const part of words) {
        if (!part) continue;
        if (/^[ \t]+$/.test(part)) {
          pushSpace();
        } else {
          pushWord(makeUnits(part, style, link));
        }
      }
    }
  };

  const styleFor = (node: TiptapNode, link?: string): TextBlockStyle => {
    const style: TextBlockStyle = {
      ...base,
      color: cellColor ?? base.color,
      font: base.font,
    };
    let hasLink = link;
    for (const mark of node.marks ?? []) {
      if (mark.type === 'bold') style.bold = true;
      else if (mark.type === 'italic') style.bold = base.bold;
      else if (mark.type === 'underline') style.underline = true;
      else if (mark.type === 'strike') style.strike = true;
      else if (mark.type === 'code') {
        style.font = 'mono';
        style.size = Math.max(7.5, base.size - 1);
        style.color = cellColor ?? rgb(0.06, 0.09, 0.16);
      } else if (mark.type === 'link') {
        const href = String(mark.attrs?.href ?? '');
        if (/^(https?:|mailto:|tel:)/i.test(href)) {
          hasLink = href;
          style.color = TEAL;
          style.underline = true;
        }
      }
    }
    return { ...style, ...(hasLink ? {} : {}) };
  };

  const linkFor = (node: TiptapNode): string | undefined => {
    for (const mark of node.marks ?? []) {
      if (mark.type === 'link') {
        const href = String(mark.attrs?.href ?? '');
        if (/^(https?:|mailto:|tel:)/i.test(href)) return href;
      }
    }
    return undefined;
  };

  const walk = (list: TiptapNode[] | undefined) => {
    for (const node of list ?? []) {
      switch (node.type) {
        case 'text': {
          const link = linkFor(node);
          pushText(String(node.text ?? ''), styleFor(node, link), link);
          break;
        }
        case 'hardBreak':
          lines.push([]);
          break;
        case 'internalLink': {
          const label = String(node.attrs?.label ?? '');
          if (label) pushText(label, { ...base, bold: true, color: TEAL, underline: true });
          break;
        }
        case 'image':
          images.push(node);
          break;
        default:
          if (node.content) walk(node.content);
      }
    }
  };
  walk(nodes);
  return { lines, images };
}

function trimTrailingSpace(line: WordToken[]): WordToken[] {
  const copy = [...line];
  while (copy.length > 0 && copy[copy.length - 1].space) copy.pop();
  return copy;
}

function wrapTokens(fonts: Fonts, tokens: WordToken[], maxWidth: number): RenderLine[] {
  const lines: RenderLine[] = [];
  let current: WordToken[] = [];
  let width = 0;

  const flush = () => {
    const trimmed = trimTrailingSpace(current);
    const units = trimmed.flatMap((token, index) =>
      token.space ? [] : [...(index > 0 && trimmed[index - 1]?.space ? makeSpaceUnits(trimmed, index) : []), ...token.units],
    );
    lines.push({ units, width: Math.min(width, maxWidth) });
    current = [];
    width = 0;
  };

  const makeSpaceUnits = (line: WordToken[], index: number): StyledUnit[] => {
    const prev = line[index - 1]?.units;
    const next = line[index]?.units[0] ?? prev?.[prev.length - 1];
    const ref = next ?? prev?.[0];
    if (!ref) return [];
    return [
      {
        ch: ' ',
        font: ref.font,
        size: ref.size,
        color: ref.color,
        underline: false,
        strike: false,
      },
    ];
  };

  for (const token of tokens) {
    if (token.space && current.length === 0) continue;
    if (width + token.width <= maxWidth || current.length === 0) {
      if (token.width > maxWidth && !token.space && current.length === 0) {
        // Very long word: split by characters.
        const units = token.units;
        let chunk: StyledUnit[] = [];
        let chunkWidth = 0;
        for (const unit of units) {
          const w = fonts.width(unit.ch, unit.font, unit.size);
          if (chunk.length > 0 && chunkWidth + w > maxWidth) {
            lines.push({ units: chunk, width: chunkWidth });
            chunk = [];
            chunkWidth = 0;
          }
          chunk.push(unit);
          chunkWidth += w;
        }
        if (chunk.length > 0) {
          current = [{ units: chunk, width: chunkWidth }];
          width = chunkWidth;
        }
        continue;
      }
      current.push(token);
      width += token.width;
    } else {
      flush();
      if (!token.space) {
        current.push(token);
        width = token.width;
      }
    }
  }
  if (current.length > 0) flush();
  return lines;
}

/* -------------------------------------------------------------------------- */
/*                                  Renderer                                  */
/* -------------------------------------------------------------------------- */

interface LinkRect {
  x: number;
  y: number;
  width: number;
  height: number;
  url: string;
}

class PdfRenderer {
  private pdf!: PDFDocument;
  private fonts!: Fonts;
  private pages: PDFPage[] = [];
  private page!: PDFPage;
  private pageLinks: LinkRect[][] = [];
  private y = CONTENT_TOP;
  private attachmentMap: Map<string, ExportAttachment>;
  private imageCache = new Map<string, { image: PDFImage | null; width: number; height: number }>();
  private totalPages = 0;

  constructor(
    private input: {
      title: string;
      doc: TiptapDoc;
      attachments: ExportAttachment[];
      author?: string;
      locale: 'fa' | 'en';
    },
  ) {
    this.attachmentMap = new Map(input.attachments.map((item) => [item.id, item]));
  }

  private get baseDir(): 'rtl' | 'ltr' {
    return this.input.locale === 'fa' ? 'rtl' : 'ltr';
  }

  async render(): Promise<Buffer> {
    this.pdf = await PDFDocument.create();
    this.pdf.setTitle(this.input.title);
    this.pdf.setAuthor(this.input.author || 'Negar');
    this.pdf.setCreator('Negar');
    this.pdf.setProducer('Negar PDF engine');
    this.fonts = await embedFonts(this.pdf);
    await this.preloadImages();
    this.newPage();

    // Document title
    this.drawText({
      nodes: [{ type: 'text', text: this.input.title }],
      base: { size: 22, font: 'bold', color: INK },
      x: MARGIN_X,
      width: CONTENT_WIDTH,
      dir: detectDirection(this.input.title, this.baseDir),
      spacingAfter: 10,
      keepWithNext: true,
    });

    for (const block of this.input.doc.content ?? []) {
      this.renderBlock(block, { x: MARGIN_X, width: CONTENT_WIDTH, dir: this.baseDir });
    }

    // Header and footer on every page
    this.totalPages = this.pages.length;
    this.pages.forEach((page, index) => {
      page.drawText(this.shapedForFooter(this.input.title, 8.5, 'regular'), {
        x: MARGIN_X,
        y: PAGE_HEIGHT - 34,
        size: 8.5,
        font: this.fonts.regular,
        color: MUTED,
      });
      page.drawLine({
        start: { x: MARGIN_X, y: PAGE_HEIGHT - 42 },
        end: { x: PAGE_WIDTH - MARGIN_X, y: PAGE_HEIGHT - 42 },
        thickness: 0.5,
        color: LINE,
      });
      page.drawLine({
        start: { x: MARGIN_X, y: 40 },
        end: { x: PAGE_WIDTH - MARGIN_X, y: 40 },
        thickness: 0.5,
        color: LINE,
      });
      const label = `${index + 1} / ${this.totalPages}`;
      page.drawText(label, {
        x: PAGE_WIDTH / 2 - this.fonts.width(label, 'regular', 8.5) / 2,
        y: 26,
        size: 8.5,
        font: this.fonts.regular,
        color: MUTED,
      });
      for (const link of this.pageLinks[index] ?? []) {
        try {
          const annot = this.pdf.context.obj({
            Type: 'Annot',
            Subtype: 'Link',
            Rect: [link.x, link.y, link.x + link.width, link.y + link.height],
            Border: [0, 0, 0],
            A: { Type: 'Action', S: 'URI', URI: this.pdf.context.obj(link.url) },
          });
          const ref = this.pdf.context.register(annot);
          page.node.addAnnot(ref);
        } catch {
          // Link annotations are an enhancement; text remains readable if one fails.
        }
      }
    });

    const bytes = await this.pdf.save();
    return Buffer.from(bytes);
  }

  /** Embeds every image that is referenced by the document before layout starts. */
  private async preloadImages(): Promise<void> {
    const walk = async (node: TiptapNode | undefined): Promise<void> => {
      if (!node) return;
      if (node.type === 'image') {
        const id = extractAttachmentId(String(node.attrs?.src ?? ''));
        const attachment = id ? this.attachmentMap.get(id) : undefined;
        if (!attachment || this.imageCache.has(attachment.id)) return;
        const meta = toExportImage(attachment);
        if (!meta) {
          this.imageCache.set(attachment.id, { image: null, width: 0, height: 0 });
          return;
        }
        try {
          const embedded =
            meta.type === 'png'
              ? await this.pdf.embedPng(meta.data)
              : meta.type === 'jpg'
                ? await this.pdf.embedJpg(meta.data)
                : null;
          this.imageCache.set(
            attachment.id,
            embedded ? { image: embedded, width: meta.width, height: meta.height } : { image: null, width: 0, height: 0 },
          );
        } catch {
          this.imageCache.set(attachment.id, { image: null, width: 0, height: 0 });
        }
      }
      for (const child of node.content ?? []) await walk(child);
    };
    await walk(this.input.doc as TiptapNode);
  }

  private shapedForFooter(text: string, size: number, font: FontKey): string {
    try {
      const shaped = reshaper.PersianShaper.convertArabic(text);
      const levels = bidi.getEmbeddingLevels(shaped, 'rtl');
      return bidi.getReorderedString(shaped, levels);
    } catch {
      return text;
    }
  }

  private newPage() {
    this.page = this.pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.pages.push(this.page);
    this.pageLinks.push([]);
    this.y = CONTENT_TOP;
  }

  private ensureSpace(height: number, keepWithNext = false): boolean {
    const minY = CONTENT_BOTTOM + (keepWithNext ? 36 : 0);
    if (this.y - height < minY) {
      this.newPage();
      return true;
    }
    return false;
  }

  private drawUnitsLine(
    units: StyledUnit[],
    width: number,
    x: number,
    lineWidth: number,
    dir: 'rtl' | 'ltr',
    align: 'start' | 'center' | 'end' = 'start',
    baselineY = this.y,
  ): void {
    // Logical order -> visual order using Unicode bidi flips.
    const chars = units.map((unit) => unit.ch);
    const plain = chars.join('');
    let visual = units;
    let visualPlain = plain;
    try {
      const levels = bidi.getEmbeddingLevels(plain, dir);
      const flips = bidi.getReorderSegments(plain, levels);
      const arr = [...units];
      for (const [start, end] of flips) {
        let i = start;
        let j = end;
        while (i < j) {
          const tmp = arr[i];
          arr[i] = arr[j];
          arr[j] = tmp;
          i += 1;
          j -= 1;
        }
      }
      const mirrored = bidi.getMirroredCharactersMap(plain, levels);
      for (const [index, replacement] of mirrored) {
        if (arr[index]) arr[index] = { ...arr[index], ch: replacement };
      }
      visual = arr;
      visualPlain = arr.map((unit) => unit.ch).join('');
    } catch {
      visual = units;
      visualPlain = plain;
    }

    let cursorX = x;
    if (align === 'center') cursorX = x + (lineWidth - width) / 2;
    else if (align === 'end') cursorX = x + (lineWidth - width);

    // Draw styled runs in visual (left to right) order.
    let index = 0;
    while (index < visual.length) {
      const first = visual[index];
      let end = index + 1;
      while (
        end < visual.length &&
        visual[end].font === first.font &&
        visual[end].size === first.size &&
        visual[end].underline === first.underline &&
        visual[end].strike === first.strike &&
        visual[end].link === first.link &&
        visual[end].color === first.color
      ) {
        end += 1;
      }
      const run = visual.slice(index, end);
      const text = run.map((unit) => unit.ch).join('');
      if (text.trim().length > 0 || text === ' ') {
        this.page.drawText(text, {
          x: cursorX,
          y: baselineY,
          size: first.size,
          font: this.fonts.get(first.font),
          color: first.color,
        });
      }
      const runWidth = this.fonts.width(text, first.font, first.size);
      if (first.underline && text.trim()) {
        this.page.drawLine({
          start: { x: cursorX, y: baselineY - 1.6 },
          end: { x: cursorX + runWidth, y: baselineY - 1.6 },
          thickness: 0.6,
          color: first.color,
        });
      }
      if (first.strike && text.trim()) {
        this.page.drawLine({
          start: { x: cursorX, y: baselineY + first.size * 0.3 },
          end: { x: cursorX + runWidth, y: baselineY + first.size * 0.3 },
          thickness: 0.6,
          color: first.color,
        });
      }
      if (first.link && runWidth > 0) {
        this.pageLinks[this.pages.length - 1].push({
          x: cursorX,
          y: baselineY - 2,
          width: runWidth,
          height: first.size + 3,
          url: first.link,
        });
      }
      cursorX += runWidth;
      index = end;
    }
    void visualPlain;
  }

  /** Draws wrapped inline content and returns the height used. */
  private drawText(args: {
    nodes?: TiptapNode[];
    lines?: RenderLine[];
    base: TextBlockStyle;
    x: number;
    width: number;
    dir: 'rtl' | 'ltr';
    align?: 'start' | 'center' | 'end';
    lineHeight?: number;
    spacingBefore?: number;
    spacingAfter?: number;
    keepWithNext?: boolean;
    cellColor?: RGB;
    indent?: boolean;
    barColor?: RGB;
  }): number {
    let totalHeight = 0;
    if (args.spacingBefore && args.spacingBefore > 0) {
      this.y -= args.spacingBefore;
      if (this.y < CONTENT_BOTTOM) this.newPage();
      totalHeight += args.spacingBefore;
    }

    let lines: RenderLine[];
    let images: TiptapNode[] = [];
    if (args.lines) {
      lines = args.lines;
    } else {
      const inline = inlineToTokens(args.nodes, this.fonts, args.base, args.cellColor);
      images = inline.images;
      lines = [];
      for (const tokenLine of inline.lines) {
        if (tokenLine.length === 0) {
          lines.push({ units: [], width: 0 });
          continue;
        }
        lines.push(...wrapTokens(this.fonts, tokenLine, args.width));
      }
    }
    if (lines.length === 0) lines = [{ units: [], width: 0 }];

    const lineHeight = args.lineHeight ?? Math.round(args.base.size * 1.85);
    if (args.keepWithNext) this.ensureSpace(Math.min(lineHeight * 2, 120));
    for (let i = 0; i < lines.length; i += 1) {
      this.ensureSpace(lineHeight, args.keepWithNext && i < 2);
      const baseline = this.y - lineHeight + (lineHeight - args.base.size) * 0.45;
      if (lines[i].units.length > 0) {
        this.drawUnitsLine(
          lines[i].units,
          lines[i].width,
          args.x,
          args.width,
          args.dir,
          args.align ?? 'start',
          baseline,
        );
      }
      this.y -= lineHeight;
      totalHeight += lineHeight;
    }

    for (const imageNode of images) {
      totalHeight += this.renderImage(imageNode, args.x, args.width);
    }

    if (args.spacingAfter) {
      this.y -= args.spacingAfter;
      totalHeight += args.spacingAfter;
    }
    return totalHeight;
  }

  private renderImage(node: TiptapNode, x: number, width: number): number {
    const src = String(node.attrs?.src ?? '');
    const id = extractAttachmentId(src);
    const attachment = id ? this.attachmentMap.get(id) : undefined;
    if (!attachment) {
      return this.drawText({
        lines: [{ units: makeUnits(`[${String(node.attrs?.alt ?? 'image')}]`, { size: 9, font: 'regular', color: MUTED }), width: 80 }],
        base: { size: 9, font: 'regular', color: MUTED },
        x,
        width,
        dir: this.baseDir,
        spacingAfter: 8,
      });
    }
    const cached = this.imageCache.get(attachment.id) ?? { image: null, width: 0, height: 0 };
    if (!cached.image) {
      return this.drawText({
        nodes: [{ type: 'text', text: `[${attachment.fileName}]` }],
        base: { size: 9, font: 'regular', color: MUTED },
        x,
        width,
        dir: this.baseDir,
        spacingAfter: 8,
      });
    }
    const maxWidth = Math.min(width, 430);
    const maxHeight = 420;
    const scale = Math.min(maxWidth / cached.width, maxHeight / cached.height, 1);
    const w = Math.max(20, cached.width * scale);
    const h = Math.max(20, cached.height * scale);
    this.ensureSpace(h + 16);
    const drawX = x + (width - w) / 2;
    this.page.drawImage(cached.image, { x: drawX, y: this.y - h - 4, width: w, height: h });
    this.y -= h + 14;
    return h + 14;
  }

  private renderBlock(
    node: TiptapNode,
    ctx: { x: number; width: number; dir: 'rtl' | 'ltr'; listDepth?: number },
  ): void {
    const blockDir = (fallback: 'rtl' | 'ltr'): 'rtl' | 'ltr' => {
      const attr = node.attrs?.dir;
      if (attr === 'rtl' || attr === 'ltr') return attr;
      if (fallback === 'ltr') return 'ltr';
      return 'rtl';
    };

    switch (node.type) {
      case 'paragraph': {
        const hasImageOnly = (node.content ?? []).every((child) => child.type === 'image');
        if (hasImageOnly && (node.content ?? []).length > 0) {
          for (const image of node.content ?? []) this.renderImage(image, ctx.x, ctx.width);
          return;
        }
        this.drawText({
          nodes: node.content,
          base: { size: 10.5, font: 'regular', color: INK },
          x: ctx.x,
          width: ctx.width,
          dir: blockDir(ctx.dir),
          spacingAfter: 6,
        });
        return;
      }
      case 'heading': {
        const level = Number(node.attrs?.level ?? 1) || 1;
        const size = level === 1 ? 17 : level === 2 ? 14.5 : level === 3 ? 12.5 : 11.5;
        this.drawText({
          nodes: node.content,
          base: { size, font: 'bold', color: INK },
          x: ctx.x,
          width: ctx.width,
          dir: blockDir(ctx.dir),
          lineHeight: Math.round(size * 1.8),
          spacingBefore: level === 1 ? 14 : 10,
          spacingAfter: 4,
          keepWithNext: true,
        });
        return;
      }
      case 'bulletList':
      case 'orderedList': {
        const ordered = node.type === 'orderedList';
        let counter = Number(node.attrs?.start ?? 1) || 1;
        const depth = ctx.listDepth ?? 0;
        const indent = 16 * (depth + 1);
        for (const item of node.content ?? []) {
          if (item.type !== 'listItem') continue;
          let firstText = true;
          for (const child of item.content ?? []) {
            if (child.type === 'bulletList' || child.type === 'orderedList') {
              this.renderBlock(child, { ...ctx, listDepth: depth + 1 });
              continue;
            }
            const marker = firstText ? (ordered ? `${counter}.` : '•') : '';
            if (firstText) counter += 1;
            const markerWidth = 18;
            const isRtl = ctx.dir === 'rtl';
            const markerX = isRtl ? ctx.x + ctx.width - markerWidth : ctx.x;
            const textX = isRtl ? ctx.x : ctx.x + markerWidth;
            const textWidth = ctx.width - markerWidth;
            // Keep marker aligned with the first line of the item.
            const startY = this.y;
            const used = this.drawText({
              nodes: child.content,
              base: { size: 10.5, font: 'regular', color: INK },
              x: textX,
              width: textWidth,
              dir: blockDir(ctx.dir),
              spacingAfter: firstText ? 3 : 2,
            });
            if (marker) {
              const lineHeight = Math.round(10.5 * 1.85);
              const firstLineBaseline = startY - lineHeight + (lineHeight - 10.5) * 0.45;
              const label = reshapeWord(makeUnits(marker, { size: 10.5, font: 'regular', color: TEAL }));
              const labelWidth = unitsWidth(this.fonts, label);
              const baseline = Math.min(firstLineBaseline, startY - 6);
              this.page.drawText(label.map((unit) => unit.ch).join(''), {
                x: isRtl ? markerX + markerWidth - labelWidth - 4 : markerX + 4,
                y: baseline,
                size: 10.5,
                font: this.fonts.regular,
                color: TEAL,
              });
            }
            void indent;
            firstText = false;
            void used;
          }
        }
        return;
      }
      case 'blockquote': {
        const quoteX = ctx.dir === 'rtl' ? ctx.x : ctx.x + 14;
        const quoteWidth = ctx.width - 16;
        const barX = ctx.dir === 'rtl' ? ctx.x + ctx.width - 4 : ctx.x;
        const startY = this.y;
        for (const child of node.content ?? []) {
          this.renderBlock(child, { x: quoteX, width: quoteWidth, dir: ctx.dir });
        }
        const endY = this.y;
        if (startY - endY > 4) {
          // The bar may span pages; draw on the current page only when it fits.
          const top = Math.min(startY, PAGE_HEIGHT - 42);
          const bottom = Math.max(endY, 42);
          if (top > bottom && this.y >= CONTENT_BOTTOM - 1) {
            this.page.drawRectangle({
              x: barX,
              y: bottom,
              width: 2.5,
              height: top - bottom,
              color: TEAL,
            });
          }
        }
        return;
      }
      case 'codeBlock': {
        this.renderCodeBlock(node, ctx);
        return;
      }
      case 'table': {
        this.renderTable(node, ctx);
        return;
      }
      case 'horizontalRule': {
        this.ensureSpace(14);
        this.page.drawLine({
          start: { x: ctx.x, y: this.y - 7 },
          end: { x: ctx.x + ctx.width, y: this.y - 7 },
          thickness: 1,
          color: LINE,
          dashArray: [4, 3],
        });
        this.y -= 16;
        return;
      }
      case 'image': {
        this.renderImage(node, ctx.x, ctx.width);
        return;
      }
      default: {
        if (node.content) {
          for (const child of node.content) this.renderBlock(child, ctx);
        }
      }
    }
  }

  private renderCodeBlock(node: TiptapNode, ctx: { x: number; width: number; dir: 'rtl' | 'ltr' }): void {
    const raw = (node.content ?? []).map((child) => String(child.text ?? '')).join('');
    const lines = raw.replace(/\t/g, '  ').split('\n');
    const size = 8.5;
    const lineHeight = 12.5;
    const pad = 8;
    const maxTextWidth = ctx.width - pad * 2;

    interface CodeLine {
      text: string;
      unicode: boolean;
    }
    const wrapped: CodeLine[] = [];
    const pushWrapped = (line: string, unicode: boolean) => {
      if (line.length === 0) {
        wrapped.push({ text: '', unicode });
        return;
      }
      const fontKey: FontKey = unicode ? 'regular' : 'mono';
      const measure = (value: string) => this.fonts.width(value, fontKey, size);
      if (measure(line) <= maxTextWidth) {
        wrapped.push({ text: line, unicode });
        return;
      }
      let chunk = '';
      for (const ch of line.split('')) {
        if (measure(chunk + ch) > maxTextWidth && chunk) {
          wrapped.push({ text: chunk, unicode });
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      if (chunk) wrapped.push({ text: chunk, unicode });
    };
    for (const line of lines) {
      const unicode = /[^\x00-\xff]/.test(line);
      pushWrapped(line, unicode);
    }

    const maxLinesPerPage = Math.max(1, Math.floor((CONTENT_TOP - CONTENT_BOTTOM - 16) / lineHeight));
    let index = 0;
    while (index < wrapped.length) {
      let remaining = Math.floor((this.y - CONTENT_BOTTOM) / lineHeight);
      if (remaining < 2) {
        this.newPage();
        remaining = Math.floor((this.y - CONTENT_BOTTOM) / lineHeight);
      }
      const count = Math.min(wrapped.length - index, remaining, maxLinesPerPage);
      const boxHeight = count * lineHeight + pad * 2;
      this.page.drawRectangle({
        x: ctx.x,
        y: this.y - boxHeight,
        width: ctx.width,
        height: boxHeight,
        color: CODE_BG,
      });
      for (let i = 0; i < count; i += 1) {
        const entry = wrapped[index + i];
        const baseline = this.y - pad - (i + 1) * lineHeight + 3.2;
        if (!entry.unicode) {
          this.page.drawText(entry.text || ' ', {
            x: ctx.x + pad,
            y: baseline,
            size,
            font: this.fonts.mono,
            color: rgb(0.06, 0.09, 0.16),
          });
        } else {
          const units = makeUnits(entry.text || ' ', { size, font: 'regular', color: rgb(0.06, 0.09, 0.16) });
          const shaped = reshapeWord(units);
          const width = Math.min(unitsWidth(this.fonts, shaped), maxTextWidth);
          this.drawUnitsLine(shaped, width, ctx.x + pad, maxTextWidth, 'ltr', 'start', baseline);
        }
      }
      this.y -= boxHeight + 8;
      index += count;
      if (index < wrapped.length) this.newPage();
    }
  }

  /* ---------------------------------- Table --------------------------------- */

  private renderTable(node: TiptapNode, ctx: { x: number; width: number; dir: 'rtl' | 'ltr' }): void {
    interface CellInfo {
      node: TiptapNode;
      row: number;
      col: number;
      colSpan: number;
      rowSpan: number;
      width: number;
      x: number;
      bg: RGB | null;
      textColor: RGB | undefined;
      align: 'start' | 'center' | 'end';
      lines: RenderLine[];
      isHeader: boolean;
      height: number;
      startRowHeight: number;
    }
    const rowNodes = (node.content ?? []).filter((row) => row.type === 'tableRow');
    if (rowNodes.length === 0) return;

    // 1. Grid occupancy and column widths.
    const grid: Array<Array<boolean>> = [];
    const cells: CellInfo[] = [];
    let columnCount = 0;
    const rawColWidths: number[] = [];

    rowNodes.forEach((rowNode, r) => {
      grid[r] = grid[r] ?? [];
      let col = 0;
      for (const cellNode of rowNode.content ?? []) {
        if (cellNode.type !== 'tableCell' && cellNode.type !== 'tableHeader') continue;
        while (grid[r][col]) col += 1;
        const colSpan = Math.max(1, Number(cellNode.attrs?.colspan ?? 1) || 1);
        const rowSpan = Math.max(1, Number(cellNode.attrs?.rowspan ?? 1) || 1);
        for (let rr = r; rr < Math.min(rowNodes.length, r + rowSpan); rr += 1) {
          grid[rr] = grid[rr] ?? [];
          for (let cc = col; cc < col + colSpan; cc += 1) grid[rr][cc] = true;
        }
        const colwidth = cellNode.attrs?.colwidth;
        if (r === 0 || rawColWidths[col] === undefined) {
          const widthList = Array.isArray(colwidth) ? colwidth.map(Number) : [];
          for (let cc = 0; cc < colSpan; cc += 1) {
            if (rawColWidths[col + cc] === undefined) {
              rawColWidths[col + cc] = widthList[cc] > 0 ? widthList[cc] : 0;
            }
          }
        }
        cells.push({
          node: cellNode,
          row: r,
          col,
          colSpan,
          rowSpan,
          width: 0,
          x: 0,
          bg: cellNode.attrs?.backgroundColor ? colorFrom(cellNode.attrs.backgroundColor, rgb(1, 1, 1)) : null,
          textColor: cellNode.attrs?.textColor ? colorFrom(cellNode.attrs.textColor, INK) : undefined,
          align:
            cellNode.attrs?.textAlign === 'center'
              ? 'center'
              : cellNode.attrs?.textAlign === 'left'
                ? 'start'
                : cellNode.attrs?.textAlign === 'right'
                  ? 'end'
                  : 'start',
          lines: [],
          isHeader: cellNode.type === 'tableHeader',
          height: 0,
          startRowHeight: 0,
        });
        col += colSpan;
        columnCount = Math.max(columnCount, col);
      }
    });

    // 2. Column widths in points.
    const fallback = 120;
    const widthsPx = Array.from({ length: columnCount }, (_, i) => rawColWidths[i] || (rawColWidths.some((w) => w > 0) ? fallback : 100));
    const totalPx = widthsPx.reduce((sum, w) => sum + w, 0) || 1;
    const colWidths = widthsPx.map((w) => (w / totalPx) * ctx.width);
    // RTL tables: first logical column is on the right.
    const colX: number[] = [];
    for (let c = 0; c < columnCount; c += 1) {
      if (ctx.dir === 'rtl') {
        const fromRight = colWidths.slice(0, c).reduce((sum, w) => sum + w, 0);
        colX[c] = ctx.x + ctx.width - fromRight - colWidths[c];
      } else {
        colX[c] = ctx.x + colWidths.slice(0, c).reduce((sum, w) => sum + w, 0);
      }
    }

    const cellPad = 5;
    const fontSize = 9;
    const lineHeight = 14;

    for (const cell of cells) {
      cell.width = colWidths.slice(cell.col, cell.col + cell.colSpan).reduce((sum, w) => sum + w, 0);
      cell.x = ctx.dir === 'rtl' ? colX[cell.col + cell.colSpan - 1] : colX[cell.col];
      const innerWidth = Math.max(20, cell.width - cellPad * 2);
      const lines: RenderLine[] = [];
      for (const child of cell.node.content ?? []) {
        if (child.type === 'paragraph') {
          const inline = inlineToTokens(
            child.content,
            this.fonts,
            { size: fontSize, font: cell.isHeader ? 'bold' : 'regular', color: cell.textColor ?? INK },
            cell.textColor,
          );
          if (inline.lines.every((line) => line.length === 0)) {
            lines.push({ units: [], width: 0 });
          } else {
            for (const tokenLine of inline.lines) {
              lines.push(...wrapTokens(this.fonts, tokenLine, innerWidth));
            }
          }
        } else if (child.type === 'bulletList' || child.type === 'orderedList') {
          let counter = 1;
          for (const item of child.content ?? []) {
            const text = (item.content ?? []).map((c) => flattenText(c)).join(' ');
            const prefix = child.type === 'orderedList' ? `${counter}. ` : '• ';
            counter += 1;
            const inline = inlineToTokens(
              [{ type: 'text', text: `${prefix}${text}` }],
              this.fonts,
              { size: fontSize, font: 'regular', color: cell.textColor ?? INK },
              cell.textColor,
            );
            for (const tokenLine of inline.lines) lines.push(...wrapTokens(this.fonts, tokenLine, innerWidth));
          }
        }
      }
      if (lines.length === 0) lines.push({ units: [], width: 0 });
      cell.lines = lines;
      cell.height = lines.length * lineHeight + cellPad * 2;
    }

    // 3. Row heights (distribute multi-row cell content requirements over its rows).
    const rowHeights = rowNodes.map(() => 0);
    for (const cell of cells) {
      const requirement = Math.ceil(cell.height / cell.rowSpan);
      rowHeights[cell.row] = Math.max(rowHeights[cell.row], requirement);
    }
    for (const cell of cells) cell.startRowHeight = rowHeights[cell.row];

    // 4. Draw rows; page break between rows when needed.
    const rowNodeHeight = rowNodes.map((rowNode) => Number(rowNode.attrs?.height ?? rowNode.attrs?.rowHeight ?? 0));
    for (let r = 0; r < rowNodes.length; r += 1) {
      if (rowNodeHeight[r] > 0) rowHeights[r] = Math.max(rowHeights[r], rowNodeHeight[r]);
    }

    const maxRowHeight = CONTENT_TOP - CONTENT_BOTTOM;
    for (let r = 0; r < rowNodes.length; r += 1) {
      let rowHeight = rowHeights[r];
      let offsetInRow = 0;
      let remainingHeight = rowHeight;
      while (remainingHeight > 0) {
        let available = this.y - CONTENT_BOTTOM;
        if (available < 24) {
          this.newPage();
          available = this.y - CONTENT_BOTTOM;
        }
        const chunkHeight = Math.min(remainingHeight, available, maxRowHeight);
        const chunkTop = this.y;
        const chunkBottom = chunkTop - chunkHeight;
        const cellsInRow = cells.filter((cell) => cell.row === r);
        for (const cell of cellsInRow) {
          // Row-spanning cells get the combined height of all rows they cover.
          const spanHeight = rowHeights
            .slice(cell.row, Math.min(rowHeights.length, cell.row + cell.rowSpan))
            .reduce((sum, value) => sum + value, 0);
          const drawHeight = Math.min(spanHeight, Math.max(0, chunkTop - CONTENT_BOTTOM));
          if (drawHeight <= 0) continue;
          const rectY = chunkTop - drawHeight;
          if (cell.bg || cell.isHeader) {
            this.page.drawRectangle({
              x: cell.x,
              y: rectY,
              width: cell.width,
              height: drawHeight,
              color: cell.bg ?? rgb(0.945, 0.961, 0.976),
            });
          }
          // Borders
          this.page.drawRectangle({
            x: cell.x,
            y: rectY,
            width: cell.width,
            height: drawHeight,
            borderColor: LINE,
            borderWidth: 0.6,
          });
          // Draw the text lines that fit inside this page chunk.
          for (let li = 0; li < cell.lines.length; li += 1) {
            const lineTop = chunkTop - (offsetInRow + li * lineHeight + cellPad);
            const baseline = lineTop - lineHeight + (lineHeight - fontSize) * 0.45;
            if (baseline < chunkBottom - 2 || baseline > chunkTop) continue;
            const line = cell.lines[li];
            if (line.units.length === 0) continue;
            this.drawUnitsLine(
              line.units,
              line.width,
              cell.x + cellPad,
              cell.width - cellPad * 2,
              ctx.dir,
              line.width > cell.width - cellPad * 2 ? 'start' : cell.align,
              baseline,
            );
          }
        }
        this.y = chunkBottom;
        offsetInRow += chunkHeight;
        remainingHeight -= chunkHeight;
        if (remainingHeight > 0.5) this.newPage();
      }
    }
    this.y -= 10;
  }
}

function flattenText(node: TiptapNode | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return String(node.text ?? '');
  if (node.type === 'internalLink') return String(node.attrs?.label ?? '');
  return (node.content ?? []).map(flattenText).join('');
}

export interface PdfExportInput {
  title: string;
  doc: TiptapDoc;
  attachments: ExportAttachment[];
  author?: string;
  locale: 'fa' | 'en';
}

export async function buildPdf(input: PdfExportInput): Promise<Buffer> {
  const renderer = new PdfRenderer(input);
  return renderer.render();
}

export const PDF_FONT_FILES = { regular: 'Vazirmatn-Regular.ttf', bold: 'Vazirmatn-Bold.ttf' };

export function fontFileCandidatesForTest(): string[] {
  return fontFileCandidates(PDF_FONT_FILES.regular);
}
