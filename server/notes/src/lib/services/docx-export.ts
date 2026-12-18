import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  HeightRule,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
  type ITableCellOptions,
  type ITableRowOptions,
} from 'docx';
import type { TiptapDoc, TiptapNode } from '../types';
import {
  detectDirection,
  toExportImage,
  type ExportAttachment,
  extractAttachmentId,
  normalizeHexColor,
} from './export-doc';

/** Tahoma ships with Windows and Office and has complete Persian/Arabic shaping support. */
const DOCX_FONT = process.env.EXPORT_DOCX_FONT || 'Tahoma';
const CONTENT_WIDTH_TWIPS = 9638; // A4 width minus 2 x 20 mm margins
const PX_TO_TWIP = 15;

interface RunStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
  color?: string;
}

interface DocxBuildContext {
  attachments: Map<string, ExportAttachment>;
  warnings: string[];
}

function rtlText(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x0590 && code <= 0x08ff) return true;
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) return false;
  }
  return false;
}

function textRun(text: string, style: RunStyle, baseSize = 22): TextRun {
  const rtl = rtlText(text);
  const run = new TextRun({
    text,
    bold: style.bold,
    italics: style.italics,
    strike: style.strike,
    underline: style.underline ? { type: UnderlineType.SINGLE } : undefined,
    color: style.color ?? (style.link ? '0F766E' : style.code ? '0F172A' : undefined),
    font: style.code ? 'Consolas' : DOCX_FONT,
    size: style.code ? baseSize - 2 : baseSize,
    rightToLeft: rtl,
  });
  return run;
}

function marksToStyle(node: TiptapNode): RunStyle {
  const style: RunStyle = {};
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') style.bold = true;
    else if (mark.type === 'italic') style.italics = true;
    else if (mark.type === 'underline') style.underline = true;
    else if (mark.type === 'strike') style.strike = true;
    else if (mark.type === 'code') style.code = true;
    else if (mark.type === 'link') style.link = String(mark.attrs?.href ?? '');
  }
  return style;
}

interface ParagraphContext {
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center' | 'justify';
  dir?: 'rtl' | 'ltr' | 'auto';
  bold?: boolean;
  indent?: number;
  spacingBefore?: number;
  spacingAfter?: number;
  borderStart?: string;
  keepNext?: boolean;
}

function inlineChildren(
  nodes: TiptapNode[] | undefined,
  ctx: DocxBuildContext,
  extra: RunStyle,
  baseSize: number,
): Array<TextRun | ExternalHyperlink> {
  const out: Array<TextRun | ExternalHyperlink> = [];
  for (const node of nodes ?? []) {
    if (node.type === 'text') {
      const text = String(node.text ?? '');
      if (!text) continue;
      const style = { ...marksToStyle(node), ...extra };
      if (style.link && /^(https?:|mailto:|tel:)/i.test(style.link)) {
        out.push(
          new ExternalHyperlink({
            link: style.link,
            children: [
              new TextRun({
                text,
                style: 'Hyperlink',
                underline: { type: UnderlineType.SINGLE },
                color: '0F766E',
                font: DOCX_FONT,
                size: baseSize,
                rightToLeft: rtlText(text),
              }),
            ],
          }),
        );
      } else {
        out.push(textRun(text, style, baseSize));
      }
    } else if (node.type === 'hardBreak') {
      out.push(new TextRun({ break: 1 }));
    } else if (node.type === 'internalLink') {
      const label = String(node.attrs?.label ?? '');
      if (label) {
        out.push(
          textRun(label, { ...extra, bold: true, underline: true, color: '0B5D57' }, baseSize),
        );
      }
    } else if (node.content) {
      out.push(...inlineChildren(node.content, ctx, extra, baseSize));
    }
  }
  return out;
}

function dirFromAttr(node: TiptapNode | undefined, text: string, fallback: 'rtl' | 'ltr'): 'rtl' | 'ltr' {
  const attr = node?.attrs?.dir;
  if (attr === 'rtl' || attr === 'ltr') return attr;
  return detectDirection(text, fallback);
}

function paragraph(
  children: Array<TextRun | ExternalHyperlink | ImageRun>,
  options: ParagraphContext & { heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel] } = {},
): Paragraph {
  const dir = options.dir === 'ltr' ? 'ltr' : 'rtl';
  const alignment =
    options.align === 'center'
      ? AlignmentType.CENTER
      : options.align === 'left'
        ? AlignmentType.LEFT
        : options.align === 'justify'
          ? AlignmentType.BOTH
          : dir === 'ltr'
            ? AlignmentType.LEFT
            : AlignmentType.RIGHT;
  return new Paragraph({
    children,
    heading: options.heading,
    bidirectional: dir === 'rtl',
    alignment,
    indent: options.indent ? { left: options.indent, right: options.indent } : undefined,
    spacing: {
      before: options.spacingBefore ?? 0,
      after: options.spacingAfter ?? 120,
      line: 360,
    },
    keepNext: options.keepNext,
    border: options.borderStart
      ? {
          left: {
            style: BorderStyle.SINGLE,
            size: 18,
            color: options.borderStart,
            space: 8,
          },
        }
      : undefined,
  });
}

function headingLevel(level: number) {
  if (level <= 1) return HeadingLevel.HEADING_1;
  if (level === 2) return HeadingLevel.HEADING_2;
  if (level === 3) return HeadingLevel.HEADING_3;
  return HeadingLevel.HEADING_4;
}

function buildList(
  node: TiptapNode,
  ctx: DocxBuildContext,
  ordered: boolean,
  fallbackDir: 'rtl' | 'ltr',
  depth: number,
): Array<Paragraph | Table> {
  const out: Array<Paragraph | Table> = [];
  let counter = Number(node.attrs?.start ?? 1) || 1;
  for (const item of node.content ?? []) {
    if (item.type !== 'listItem') continue;
    let first = true;
    for (const child of item.content ?? []) {
      if (child.type === 'bulletList' || child.type === 'orderedList') {
        out.push(...buildList(child, ctx, child.type === 'orderedList', fallbackDir, depth + 1));
        continue;
      }
      const text = collectPlainText(child);
      const dir = dirFromAttr(child, text, fallbackDir);
      const prefix = first ? (ordered ? `${counter}. ` : '• ') : '';
      if (first) counter += 1;
      first = false;
      const children = [
        ...(prefix ? [textRun(prefix, { bold: false }, 22)] : []),
        ...renderInlineNodes(child, ctx, {}, 22),
      ];
      out.push(
        paragraph(children, {
          dir,
          indent: 360 + depth * 360,
          spacingAfter: 60,
        }),
      );
    }
  }
  return out;
}

function collectPlainText(node: TiptapNode | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return String(node.text ?? '');
  if (node.type === 'internalLink') return String(node.attrs?.label ?? '');
  return (node.content ?? []).map(collectPlainText).join('');
}

function renderInlineNodes(
  node: TiptapNode,
  ctx: DocxBuildContext,
  extra: RunStyle,
  size: number,
): Array<TextRun | ExternalHyperlink | ImageRun> {
  const out: Array<TextRun | ExternalHyperlink | ImageRun> = [];
  for (const child of node.content ?? []) {
    if (child.type === 'image') {
      const image = imageRunFor(child, ctx);
      if (image) out.push(image);
      continue;
    }
    out.push(...inlineChildren([child], ctx, extra, size));
  }
  return out;
}

function imageRunFor(node: TiptapNode, ctx: DocxBuildContext): ImageRun | null {
  const src = String(node.attrs?.src ?? '');
  const id = extractAttachmentId(src);
  const attachment = id ? ctx.attachments.get(id) : undefined;
  const image = toExportImage(attachment);
  if (!image) {
    const alt = String(node.attrs?.alt ?? attachment?.fileName ?? 'image');
    ctx.warnings.push(`image-not-embedded:${alt}`);
    return null;
  }
  const maxWidthPx = 600;
  const scale = Math.min(1, maxWidthPx / image.width);
  const width = Math.max(24, Math.round(image.width * scale));
  const height = Math.max(16, Math.round(image.height * scale));
  return new ImageRun({
    data: image.data,
    type: image.type,
    transformation: { width, height },
    altText: {
      name: String(node.attrs?.alt ?? attachment?.fileName ?? 'image'),
      description: String(node.attrs?.alt ?? ''),
      title: String(node.attrs?.title ?? ''),
    },
  });
}

function buildTable(node: TiptapNode, ctx: DocxBuildContext, fallbackDir: 'rtl' | 'ltr'): Table {
  const rowNodes = (node.content ?? []).filter((row) => row.type === 'tableRow');
  // Column widths: use the first row's colwidth values where available.
  const firstRowCells = rowNodes[0]?.content ?? [];
  const rawWidths: number[] = [];
  for (const cell of firstRowCells) {
    const colwidth = cell.attrs?.colwidth;
    const width = Array.isArray(colwidth)
      ? colwidth.reduce((sum, item) => sum + Number(item || 0), 0)
      : Number(cell.attrs?.width ?? 0);
    rawWidths.push(width > 0 ? width : 160);
  }
  const totalPx = rawWidths.reduce((sum, value) => sum + value, 0) || 1;
  const columnWidthsTwips = rawWidths.map((width) => Math.max(600, Math.round((width / totalPx) * CONTENT_WIDTH_TWIPS)));

  const rows: TableRow[] = rowNodes.map((rowNode) => {
    const cells = (rowNode.content ?? []).filter(
      (cell) => cell.type === 'tableCell' || cell.type === 'tableHeader',
    );
    let columnIndex = 0;
    const docxCells: TableCell[] = cells.map((cell) => {
      const colspan = Math.max(1, Number(cell.attrs?.colspan ?? 1) || 1);
      const rowspan = Math.max(1, Number(cell.attrs?.rowspan ?? 1) || 1);
      const widthTwips = columnWidthsTwips
        .slice(columnIndex, columnIndex + colspan)
        .reduce((sum, value) => sum + value, 0);
      columnIndex += colspan;
      const text = collectPlainText(cell);
      const dir = dirFromAttr(cell, text, fallbackDir);
      const alignAttr = String(cell.attrs?.textAlign ?? '');
      const align =
        alignAttr === 'center'
          ? 'center'
          : alignAttr === 'left'
            ? 'left'
            : alignAttr === 'right'
              ? 'right'
              : alignAttr === 'justify'
                ? 'justify'
                : undefined;
      const cellColor = normalizeHexColor(cell.attrs?.textColor);
      const bg = normalizeHexColor(cell.attrs?.backgroundColor);
      const children = (cell.content ?? []).flatMap((child): Array<Paragraph | Table> => {
        if (child.type === 'paragraph') {
          const inline = renderInlineNodes(child, ctx, cellColor ? { color: cellColor } : {}, 20);
          return [
            paragraph(inline.length > 0 ? inline : [new TextRun({ text: '' })], {
              dir: dirFromAttr(child, collectPlainText(child), dir),
              align,
              spacingAfter: 0,
            }),
          ];
        }
        if (child.type === 'bulletList' || child.type === 'orderedList') {
          return buildList(child, ctx, child.type === 'orderedList', dir, 0);
        }
        return buildBlock(child, ctx, dir);
      });
      const fill = cell.attrs?.backgroundColor ? bg : null;
      const options: ITableCellOptions = {
        children: children.length > 0 ? children : [paragraph([new TextRun({ text: '' })], { dir })],
        columnSpan: colspan > 1 ? colspan : undefined,
        rowSpan: rowspan > 1 ? rowspan : undefined,
        width: { size: widthTwips, type: WidthType.DXA },
        shading: fill
          ? { type: ShadingType.CLEAR, fill, color: 'auto' }
          : cell.type === 'tableHeader'
            ? { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' }
            : undefined,
        margins: { top: 80, bottom: 80, left: 110, right: 110 },
        verticalAlign: 'center',
      };
      return new TableCell(options);
    });
    const rowHeightPx = Number(rowNode.attrs?.height ?? rowNode.attrs?.rowHeight ?? 0);
    const rowOptions: ITableRowOptions = {
      children: docxCells,
      ...(rowHeightPx > 0
        ? { height: { value: Math.round(rowHeightPx * PX_TO_TWIP), rule: HeightRule.ATLEAST } }
        : {}),
    };
    return new TableRow(rowOptions);
  });

  return new Table({
    rows,
    columnWidths: columnWidthsTwips,
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    visuallyRightToLeft: fallbackDir === 'rtl',
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    },
  });
}

function buildBlock(node: TiptapNode, ctx: DocxBuildContext, fallbackDir: 'rtl' | 'ltr'): Array<Paragraph | Table> {
  switch (node.type) {
    case 'paragraph': {
      const text = collectPlainText(node);
      const dir = dirFromAttr(node, text, fallbackDir);
      const inline = renderInlineNodes(node, ctx, {}, 22);
      if (inline.length === 0) return [paragraph([new TextRun({ text: '' })], { dir, spacingAfter: 100 })];
      // Images need their own paragraph so they never share a line with text runs.
      const imageItems = inline.filter((item): item is ImageRun => item instanceof ImageRun);
      const textItems = inline.filter((item) => !(item instanceof ImageRun));
      const out: Paragraph[] = [];
      if (textItems.length > 0) out.push(paragraph(textItems, { dir }));
      for (const image of imageItems) {
        out.push(paragraph([image], { dir, align: 'center', spacingBefore: 80, spacingAfter: 160 }));
      }
      return out;
    }
    case 'heading': {
      const level = Number(node.attrs?.level ?? 1) || 1;
      const text = collectPlainText(node);
      const dir = dirFromAttr(node, text, fallbackDir);
      const size = level === 1 ? 40 : level === 2 ? 32 : level === 3 ? 28 : 24;
      const inline = renderInlineNodes(node, ctx, { bold: true }, size);
      return [
        paragraph(inline, {
          dir,
          heading: headingLevel(level),
          spacingBefore: 240,
          spacingAfter: 120,
          keepNext: true,
        }),
      ];
    }
    case 'bulletList':
      return buildList(node, ctx, false, fallbackDir, 0);
    case 'orderedList':
      return buildList(node, ctx, true, fallbackDir, 0);
    case 'blockquote': {
      const out: Array<Paragraph | Table> = [];
      for (const child of node.content ?? []) {
        const text = collectPlainText(child);
        const dir = dirFromAttr(child, text, fallbackDir);
        out.push(
          ...buildBlock(
            { ...child, attrs: { ...(child.attrs ?? {}), dir } },
            ctx,
            dir,
          ).map((block) => block),
        );
      }
      // Add a start border to the paragraphs created above (docx paragraphs are immutable, so rebuild simple form).
      return out.map((block) =>
        block instanceof Paragraph
          ? paragraph(
              renderInlineNodes(node.content?.[0] ?? {}, ctx, {}, 22),
              { dir: fallbackDir, borderStart: '0F766E', spacingAfter: 120 },
            )
          : block,
      );
    }
    case 'codeBlock': {
      const text = (node.content ?? []).map((child) => String(child.text ?? '')).join('') || ' ';
      return text.split('\n').map(
        (line) =>
          new Paragraph({
            children: [
              new TextRun({
                text: line || ' ',
                font: 'Consolas',
                size: 18,
                color: '0F172A',
              }),
            ],
            alignment: AlignmentType.LEFT,
            bidirectional: false,
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
            spacing: { before: 0, after: 0, line: 280 },
            indent: { left: 240, right: 240 },
          }),
      );
    }
    case 'table':
      return [buildTable(node, ctx, fallbackDir)];
    case 'horizontalRule':
      return [
        new Paragraph({
          children: [new TextRun({ text: '' })],
          border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: 'CBD5E1', space: 1 } },
          spacing: { before: 120, after: 160 },
        }),
      ];
    case 'image': {
      const run = imageRunFor(node, ctx);
      return [paragraph(run ? [run] : [new TextRun({ text: `[${String(node.attrs?.alt ?? 'image')}]` })], { dir: fallbackDir, align: 'center' })];
    }
    default: {
      const text = collectPlainText(node);
      if (!text) return [];
      const dir = dirFromAttr(node, text, fallbackDir);
      return [paragraph(renderInlineNodes(node, ctx, {}, 22), { dir })];
    }
  }
}

export interface DocxExportInput {
  title: string;
  doc: TiptapDoc;
  attachments: ExportAttachment[];
  author?: string;
  locale: 'fa' | 'en';
}

export async function buildDocx(input: DocxExportInput): Promise<{ buffer: Buffer; warnings: string[] }> {
  const attachmentMap = new Map(input.attachments.map((item) => [item.id, item]));
  const ctx: DocxBuildContext = { attachments: attachmentMap, warnings: [] };
  const bodyText = collectPlainText(input.doc as TiptapNode);
  const baseDir = input.locale === 'fa' ? 'rtl' : 'ltr';
  const titleDir = dirFromAttr(undefined, input.title, baseDir);

  const children: Array<Paragraph | Table> = [
    paragraph(inlineChildren([{ type: 'text', text: input.title }], ctx, { bold: true }, 36), {
      dir: titleDir,
      heading: HeadingLevel.TITLE,
      spacingAfter: 240,
    }),
  ];

  for (const block of input.doc.content ?? []) {
    if (block.type === 'paragraph' && block.attrs?.dir === undefined) {
      const text = collectPlainText(block);
      const dir = dirFromAttr(block, text || bodyText, baseDir);
      children.push(...buildBlock({ ...block, attrs: { ...(block.attrs ?? {}), dir } }, ctx, baseDir));
    } else {
      children.push(...buildBlock(block, ctx, baseDir));
    }
  }

  const doc = new Document({
    creator: input.author || 'Negar',
    title: input.title,
    description: 'Exported from Negar',
    styles: {
      default: {
        document: {
          run: {
            font: DOCX_FONT,
            size: 22,
            language: { value: input.locale === 'fa' ? 'fa-IR' : 'en-US', bidirectional: 'ar-SA' },
          },
          paragraph: {
            spacing: { line: 360, after: 120 },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                bidirectional: baseDir === 'rtl',
                alignment: baseDir === 'rtl' ? AlignmentType.RIGHT : AlignmentType.LEFT,
                children: [
                  new TextRun({
                    text: input.title,
                    color: '64748B',
                    size: 18,
                    font: DOCX_FONT,
                    rightToLeft: titleDir === 'rtl',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '64748B', font: DOCX_FONT }),
                  new TextRun({ children: [' / ', PageNumber.TOTAL_PAGES], size: 18, color: '64748B', font: DOCX_FONT }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return { buffer: Buffer.from(buffer), warnings: ctx.warnings };
}

export { PageBreak };
