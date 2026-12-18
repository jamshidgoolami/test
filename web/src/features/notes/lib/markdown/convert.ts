import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import type { TiptapDoc, TiptapNode } from '@/features/notes/lib/types';

/**
 * Shared HTML -> Markdown converter (used in browser and on the server).
 * Internal links keep their stable note id in the href (note://<uuid>).
 */
export function createMarkdownConverter(): TurndownService {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  });
  turndown.use(gfm);
  turndown.addRule('internalNoteLink', {
    filter: (node) => {
      if (node.nodeName !== 'A') return false;
      const element = node as HTMLElement;
      return Boolean(element.getAttribute('data-note-id') || (element.getAttribute('href') || '').startsWith('note://'));
    },
    replacement: (content, node) => {
      const element = node as HTMLElement;
      const noteId = element.getAttribute('data-note-id') || (element.getAttribute('href') || '').replace('note://', '');
      const label = (content || element.textContent || '').replace(/\s+/g, ' ').trim() || noteId;
      return `[${label}](note://${noteId})`;
    },
  });
  turndown.addRule('footnoteRef', {
    filter: (node) =>
      node.nodeName === 'SUP' && Boolean((node as HTMLElement).getAttribute('data-footnote') !== null),
    replacement: (_content, node) => {
      const text = (node as HTMLElement).getAttribute('data-footnote') ?? '';
      const escaped = text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<sup data-footnote="${escaped}"></sup>`;
    },
  });
  turndown.addRule('collapsibleSection', {
    filter: (node) => node.nodeName === 'DETAILS',
    replacement: (_content, node) => {
      const element = node as HTMLElement;
      const summary = element.querySelector(':scope > summary')?.textContent?.trim() ?? '';
      const clone = element.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(':scope > summary').forEach((item) => item.remove());
      const inner = turndown.turndown(clone.innerHTML).trim();
      return `\n\n<details>\n<summary>${summary.replace(/</g, '&lt;')}</summary>\n\n${inner}\n\n</details>\n\n`;
    },
  });
  return turndown;
}

/**
 * Normalises editor HTML for Turndown/GFM:
 * - removes single paragraph wrappers inside list items and table cells;
 * - turns multi-paragraph / <br> cell content into inline spaces (newlines break GFM tables);
 * - gives header-less Tiptap tables a header row, because GFM tables require one.
 */
export function simplifyHtmlForMarkdown(html: string): string {
  let result = html.trim();

  // Empty <sup> nodes are dropped by Turndown's DOM walker; give them temporary content so the rule runs.
  result = result.replace(/<sup\b([^>]*\bdata-footnote="[^"]*"[^>]*)>\s*<\/sup>/gi, '<sup$1>•</sup>');

  result = result.replace(/<table(\s[^>]*)?>([\s\S]*?)<\/table>/gi, (match, attrs: string | undefined, inner: string) => {
    if (!/<tr\b/i.test(inner)) return match;
    let body = inner;
    if (!/<th\b/i.test(body)) {
      let converted = false;
      body = body.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/i, (_rowMatch, rowAttrs: string, rowInner: string) => {
        converted = true;
        const header = rowInner.replace(/<td\b([^>]*)>/gi, '<th$1>').replace(/<\/td>/gi, '</th>');
        return `<tr${rowAttrs}>${header}</tr>`;
      });
      if (!converted) return match;
    }
    return `<table${attrs ?? ''}>${body}</table>`;
  });

  result = result.replace(/<(th|td)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (_match, tag: string, attrs: string | undefined, inner: string) => {
    const inline = inner
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/p>\s*<p(?:\s[^>]*)?>/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return `<${tag}${attrs ?? ''}>${inline}</${tag}>`;
  });

  const pattern = /<(li|th|td)(\s[^>]*)?>\s*<p(?:\s[^>]*)?>([\s\S]*?)<\/p>\s*<\/\1>/gi;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = result.replace(pattern, '<$1$2>$3</$1>');
    if (next === result) break;
    result = next;
  }
  return result;
}

export function htmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return '';
  const converter = createMarkdownConverter();
  return converter
    .turndown(simplifyHtmlForMarkdown(html))
    .replace(/\r\n/g, '\n')
    .trim();
}

/** Collects unique target note ids from a Tiptap document. */
export function extractInternalNoteIds(doc: unknown): string[] {
  const ids = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const candidate = node as TiptapNode;
    if (candidate.type === 'internalLink') {
      const noteId = candidate.attrs?.noteId;
      if (typeof noteId === 'string' && noteId.length > 0) ids.add(noteId);
    }
    if (Array.isArray(candidate.content)) {
      candidate.content.forEach(walk);
    }
  };
  walk(doc);
  return [...ids];
}

export interface InternalLinkTarget {
  id: string;
  title: string;
  deleted: boolean;
}

export function deletedLabelSuffix(locale: 'fa' | 'en'): string {
  return locale === 'fa' ? 'حذف‌شده' : 'deleted';
}

/**
 * Returns a copy of the document where every internal link shows the live title
 * of its target and carries a `missing` flag when the target is in trash or gone.
 */
export function enrichInternalLinks(
  doc: TiptapDoc,
  targets: Map<string, InternalLinkTarget>,
  locale: 'fa' | 'en',
): TiptapDoc {
  const suffix = deletedLabelSuffix(locale);
  const walk = (node: TiptapNode): TiptapNode => {
    if (node.type === 'internalLink') {
      const noteId = typeof node.attrs?.noteId === 'string' ? node.attrs.noteId : '';
      const originalLabel = typeof node.attrs?.label === 'string' && node.attrs.label ? node.attrs.label : noteId;
      const target = targets.get(noteId);
      if (!target) {
        const marker = ` (${suffix})`;
        const baseLabel = originalLabel.endsWith(marker) ? originalLabel.slice(0, -marker.length) : originalLabel;
        return {
          ...node,
          attrs: {
            ...node.attrs,
            label: `${baseLabel}${marker}`,
            missing: true,
          },
        };
      }
      if (target.deleted) {
        return {
          ...node,
          attrs: {
            ...node.attrs,
            label: `${target.title} (${suffix})`,
            missing: true,
          },
        };
      }
      return {
        ...node,
        attrs: {
          ...node.attrs,
          label: target.title,
          missing: false,
        },
      };
    }
    if (Array.isArray(node.content)) {
      return { ...node, content: node.content.map(walk) };
    }
    return node;
  };
  return { ...doc, content: (doc.content ?? []).map(walk) };
}

/** Reads the resolved label and missing flag of every internal link in a document. */
export function collectInternalLinkLabels(doc: TiptapDoc): Map<string, { label: string; missing: boolean }> {
  const labels = new Map<string, { label: string; missing: boolean }>();
  const walk = (node: TiptapNode) => {
    if (node.type === 'internalLink') {
      const noteId = typeof node.attrs?.noteId === 'string' ? node.attrs.noteId : '';
      if (noteId) {
        labels.set(noteId, {
          label: typeof node.attrs?.label === 'string' ? node.attrs.label : '',
          missing: Boolean(node.attrs?.missing),
        });
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  };
  (doc.content ?? []).forEach(walk);
  return labels;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Rewrites internal-link anchors in stored HTML so they show the live target
 * title and missing state, matching the enriched Tiptap document.
 */
export function enrichInternalLinksHtml(
  html: string,
  labels: Map<string, { label: string; missing: boolean }>,
): string {
  if (!html || labels.size === 0) return html;
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (match, attrs: string) => {
    const idMatch = /\bdata-note-id="([^"]+)"/i.exec(attrs) || /\bhref="note:\/\/([^"]+)"/i.exec(attrs);
    if (!idMatch) return match;
    const info = labels.get(idMatch[1]);
    if (!info) return match;
    const safeId = escapeHtml(idMatch[1]);
    return `<a class="internal-link${info.missing ? ' is-missing' : ''}" href="note://${safeId}" data-note-id="${safeId}" data-missing="${info.missing ? 'true' : 'false'}">${escapeHtml(info.label)}</a>`;
  });
}
