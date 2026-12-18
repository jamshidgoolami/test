'use client';

import DOMPurify, { type Config } from 'dompurify';
import { marked } from 'marked';
import { htmlToMarkdown } from './convert';

marked.setOptions({
  gfm: true,
  breaks: false,
});

const PURIFY_OPTIONS: Config = {
  ALLOWED_TAGS: [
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
  ],
  ALLOWED_ATTR: [
    'href',
    'title',
    'target',
    'rel',
    'src',
    'alt',
    'width',
    'height',
    'dir',
    'style',
    'class',
    'colspan',
    'rowspan',
    'colwidth',
    'start',
    'data-note-id',
    'data-missing',
  ],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|note):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
};

/** Converts Markdown source to safe HTML for the rich text editor. */
export function markdownToHtml(markdown: string): string {
  const raw = marked.parse(markdown ?? '', { async: false }) as string;
  return DOMPurify.sanitize(raw, PURIFY_OPTIONS);
}

/** Converts editor HTML to Markdown in the browser. */
export function editorHtmlToMarkdown(html: string): string {
  return htmlToMarkdown(html);
}
