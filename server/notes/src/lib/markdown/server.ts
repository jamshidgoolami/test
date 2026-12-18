import sanitizeHtml from 'sanitize-html';
import type { TiptapDoc, TiptapNode } from '../types';
import { htmlToMarkdown } from './convert';

const ALLOWED_TAGS = [
  'p',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'strike',
  'blockquote',
  'ul',
  'ol',
  'li',
  'code',
  'pre',
  'a',
  'img',
  'hr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'colgroup',
  'col',
  'span',
  'div',
  'mark',
  'sub',
  'sup',
  'details',
  'summary',
];

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel', 'data-note-id', 'data-missing', 'class', 'dir', 'style'],
    sup: ['data-footnote', 'data-footnote-id', 'class'],
    details: ['open', 'class', 'dir'],
    summary: ['class', 'dir'],
    img: ['src', 'alt', 'title', 'width', 'height', 'class', 'style'],
    code: ['class'],
    pre: ['class', 'dir'],
    ol: ['start', 'dir'],
    ul: ['dir'],
    table: ['class', 'style', 'dir'],
    tr: ['style', 'dir'],
    th: ['colspan', 'rowspan', 'colwidth', 'style', 'dir', 'class'],
    td: ['colspan', 'rowspan', 'colwidth', 'style', 'dir', 'class'],
    col: ['width', 'style'],
    '*': ['dir', 'style', 'class'],
  },
  allowedStyles: {
    '*': {
      'text-align': [/^(left|right|center|justify|start|end)$/],
      'min-width': [/^\d+(\.\d+)?px$/],
      width: [/^\d+(\.\d+)?px$/],
      height: [/^\d+(\.\d+)?px$/],
      direction: [/^(rtl|ltr)$/],
      'background-color': [
        /^#[0-9a-fA-F]{3,8}$/,
        /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/,
        /^transparent$/,
      ],
      color: [
        /^#[0-9a-fA-F]{3,8}$/,
        /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/,
      ],
    },
  },
  allowedClasses: {
    a: ['internal-link', 'is-missing', 'external-link'],
    code: ['language-*'],
    pre: ['code-block'],
    table: ['tiptap-table'],
    '*': ['tiptap-table'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel', 'note'],
  allowedSchemesByTag: {
    a: ['http', 'https', 'mailto', 'tel', 'note'],
    img: ['http', 'https'],
  },
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  parser: {
    lowerCaseTags: true,
  },
};

/**
 * Sanitizes editor HTML. Relative image URLs (/api/attachments/...) are preserved.
 */
export function sanitizeNoteHtml(html: string): string {
  return sanitizeHtml(html ?? '', SANITIZE_OPTIONS).trim();
}

/**
 * Normalises editor output into the two persisted representations:
 * clean HTML for rendering/export and Markdown for source mode and export.
 */
export function normalizeNoteContent(html: string): { contentHtml: string; contentMarkdown: string } {
  const contentHtml = sanitizeNoteHtml(html);
  const contentMarkdown = htmlToMarkdown(contentHtml);
  return { contentHtml, contentMarkdown };
}

/* ------------------------- Tiptap JSON sanitisation ------------------------ */

const ALLOWED_NODE_TYPES = new Set([
  'doc',
  'paragraph',
  'text',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'codeBlock',
  'horizontalRule',
  'hardBreak',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'image',
  'internalLink',
  'details',
  'footnoteRef',
]);

const ALLOWED_MARKS = new Set(['bold', 'italic', 'strike', 'code', 'underline', 'link']);
const SAFE_ALIGN = new Set(['left', 'right', 'center', 'justify', 'start', 'end']);
const SAFE_DIR = new Set(['auto', 'rtl', 'ltr']);
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)|transparent)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_LINK_SCHEMES = /^(https?:|mailto:|tel:)/i;
const SAFE_IMAGE_SRC = /^(https?:\/\/|\/api\/attachments\/[0-9a-f-]{36}\/content(?:[?#].*)?$)/i;

function asString(value: unknown, max: number): string | null {
  return typeof value === 'string' ? value.slice(0, max) : null;
}

function asPositiveInt(value: unknown, max: number): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function sanitizeAttrs(type: string, raw: unknown): Record<string, unknown> {
  const attrs = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const safe: Record<string, unknown> = {};
  switch (type) {
    case 'paragraph':
    case 'heading':
    case 'blockquote': {
      if (typeof attrs.dir === 'string' && SAFE_DIR.has(attrs.dir)) safe.dir = attrs.dir;
      if (type === 'heading') {
        const level = asPositiveInt(attrs.level, 6);
        safe.level = level ?? 1;
        if (typeof attrs.textAlign === 'string' && SAFE_ALIGN.has(attrs.textAlign)) safe.textAlign = attrs.textAlign;
      }
      break;
    }
    case 'orderedList': {
      const start = asPositiveInt(attrs.start, 1_000_000);
      if (start) safe.start = start;
      break;
    }
    case 'codeBlock': {
      const language = asString(attrs.language, 40);
      if (language) safe.language = language;
      break;
    }
    case 'table': {
      if (typeof attrs.dir === 'string' && SAFE_DIR.has(attrs.dir)) safe.dir = attrs.dir;
      break;
    }
    case 'tableRow': {
      const height = asPositiveInt(attrs.height, 2000);
      if (height) safe.height = height;
      break;
    }
    case 'tableHeader':
    case 'tableCell': {
      const colspan = asPositiveInt(attrs.colspan, 100);
      const rowspan = asPositiveInt(attrs.rowspan, 100);
      safe.colspan = colspan ?? 1;
      safe.rowspan = rowspan ?? 1;
      if (Array.isArray(attrs.colwidth)) {
        const widths = attrs.colwidth.slice(0, 100).map((item) => Number(item)).filter((item) => Number.isFinite(item) && item >= 0);
        if (widths.length > 0) safe.colwidth = widths;
      }
      if (typeof attrs.backgroundColor === 'string' && SAFE_COLOR.test(attrs.backgroundColor)) {
        safe.backgroundColor = attrs.backgroundColor;
      }
      if (typeof attrs.textColor === 'string' && SAFE_COLOR.test(attrs.textColor)) {
        safe.textColor = attrs.textColor;
      }
      if (typeof attrs.textAlign === 'string' && SAFE_ALIGN.has(attrs.textAlign)) safe.textAlign = attrs.textAlign;
      break;
    }
    case 'details': {
      safe.summary = asString(attrs.summary, 500) ?? '';
      break;
    }
    case 'footnoteRef': {
      safe.id = asString(attrs.id, 80) ?? '';
      safe.text = asString(attrs.text, 2000) ?? '';
      break;
    }
    case 'image': {
      const src = asString(attrs.src, 2048);
      if (src) safe.src = src;
      const alt = asString(attrs.alt, 1000);
      if (alt !== null) safe.alt = alt;
      const title = asString(attrs.title, 1000);
      if (title !== null) safe.title = title;
      const width = asPositiveInt(attrs.width, 10000);
      if (width) safe.width = width;
      const height = asPositiveInt(attrs.height, 10000);
      if (height) safe.height = height;
      break;
    }
    case 'internalLink': {
      const noteId = asString(attrs.noteId, 64);
      safe.noteId = noteId && UUID_RE.test(noteId) ? noteId : '';
      safe.label = asString(attrs.label, 500) ?? '';
      safe.missing = Boolean(attrs.missing);
      break;
    }
    default:
      break;
  }
  return safe;
}

function sanitizeMarks(raw: unknown): Array<{ type: string; attrs?: Record<string, unknown> }> {
  if (!Array.isArray(raw)) return [];
  const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const mark = item as { type?: unknown; attrs?: unknown };
    if (typeof mark.type !== 'string' || !ALLOWED_MARKS.has(mark.type)) continue;
    if (mark.type === 'link') {
      const attrs = mark.attrs && typeof mark.attrs === 'object' ? (mark.attrs as Record<string, unknown>) : {};
      const href = asString(attrs.href, 2048);
      if (!href || !ALLOWED_LINK_SCHEMES.test(href)) continue;
      const target = attrs.target === '_blank' ? '_blank' : null;
      const rel = asString(attrs.rel, 200);
      const cls = asString(attrs.class, 200);
      marks.push({
        type: 'link',
        attrs: {
          href,
          ...(target ? { target } : {}),
          ...(rel ? { rel } : {}),
          ...(cls ? { class: cls } : {}),
        },
      });
    } else {
      marks.push({ type: mark.type });
    }
  }
  return marks;
}

function sanitizeNode(raw: unknown, depth: number, counter: { count: number }): TiptapNode | null {
  if (depth > 100 || counter.count > 250_000) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as { type?: unknown; attrs?: unknown; content?: unknown; text?: unknown; marks?: unknown };
  if (typeof input.type !== 'string' || !ALLOWED_NODE_TYPES.has(input.type)) return null;
  counter.count += 1;
  const node: TiptapNode = { type: input.type };

  if (input.attrs !== undefined) {
    const attrs = sanitizeAttrs(input.type, input.attrs);
    if (Object.keys(attrs).length > 0) node.attrs = attrs;
  }
  if (input.type === 'text') {
    if (typeof input.text !== 'string') return null;
    node.text = input.text.slice(0, 2_000_000);
    const marks = sanitizeMarks(input.marks);
    if (marks.length > 0) node.marks = marks;
    return node;
  }
  if (input.type === 'image') {
    const src = typeof node.attrs?.src === 'string' ? node.attrs.src : '';
    if (!SAFE_IMAGE_SRC.test(src)) return null;
    return node;
  }
  if (input.type === 'internalLink') return node;
  if (input.type === 'footnoteRef') return node;
  if (input.type === 'horizontalRule' || input.type === 'hardBreak') return node;

  if (Array.isArray(input.content)) {
    const children: TiptapNode[] = [];
    for (const child of input.content.slice(0, 100_000)) {
      const safeChild = sanitizeNode(child, depth + 1, counter);
      if (safeChild) children.push(safeChild);
    }
    if (children.length > 0) node.content = children;
  }
  return node;
}

/**
 * Sanitises an untrusted Tiptap JSON document before it is persisted or sent to the
 * editor: only known node/mark types are kept and link/image URLs are scheme-checked.
 */
export function sanitizeTiptapDoc(raw: unknown): Record<string, unknown> {
  const root = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!root || root.type !== 'doc' || !Array.isArray(root.content)) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  const clean = sanitizeNode(root, 0, { count: 0 });
  if (!clean || clean.type !== 'doc') {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  return clean as unknown as Record<string, unknown>;
}
