'use client';

import { generateJSON } from '@tiptap/html';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { editorHtmlToMarkdown, markdownToHtml } from '@/features/notes/lib/markdown/client';
import {
  NegarTable,
  NegarTableCell,
  NegarTableHeader,
  NegarTableRow,
} from '@/features/notes/components/editor/extensions/table';
import type { TiptapDoc } from '@/features/notes/lib/types';

/** Tiptap extensions needed to turn imported Markdown HTML into a document JSON. */
const importExtensions = [
  StarterKit,
  Image,
  NegarTable,
  NegarTableRow,
  NegarTableHeader,
  NegarTableCell,
];

/** Converts a Markdown file body into the (json, html, markdown) triple expected by the import API. */
export function markdownToImportPayload(markdown: string): {
  contentJson: Record<string, unknown>;
  contentHtml: string;
  contentMarkdown: string;
} {
  const html = markdownToHtml(markdown);
  const json = generateJSON(html, importExtensions) as TiptapDoc;
  const contentJson = json as unknown as Record<string, unknown>;
  const contentHtml = html;
  const contentMarkdown = editorHtmlToMarkdown(html);
  return { contentJson, contentHtml, contentMarkdown };
}

/** Converts pasted/imported HTML into the same payload triple. */
export function htmlToImportPayload(rawHtml: string): {
  contentJson: Record<string, unknown>;
  contentHtml: string;
  contentMarkdown: string;
} {
  const parsed = new DOMParser().parseFromString(rawHtml, 'text/html');
  parsed
    .querySelectorAll('script, style, meta, link, noscript, iframe, object, embed, template')
    .forEach((element) => element.remove());
  parsed.querySelectorAll('*').forEach((element) => {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || name === 'style') element.removeAttribute(attribute.name);
    }
  });
  const html = parsed.body.innerHTML;
  const json = generateJSON(html, importExtensions) as TiptapDoc;
  return {
    contentJson: json as unknown as Record<string, unknown>,
    contentHtml: html,
    contentMarkdown: editorHtmlToMarkdown(html),
  };
}
