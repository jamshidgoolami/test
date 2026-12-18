'use client';

import { Node, mergeAttributes } from '@tiptap/core';

/**
 * Inline atom that references another note by its stable UUID.
 * The label is only a cache: the server refreshes it from the target note on load,
 * so renaming or moving the target never breaks the link.
 */
export const InternalLink = Node.create({
  name: 'internalLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  priority: 1000,

  addAttributes() {
    return {
      noteId: {
        default: '',
        // Tiptap applies this attribute rule on top of the node's parse rule, so it must also
        // recover the id from note:// links that have no data-note-id yet (Markdown source, pasted HTML).
        parseHTML: (element) =>
          element.getAttribute('data-note-id') || (element.getAttribute('href') || '').replace(/^note:\/\//, ''),
        renderHTML: (attributes) => ({ 'data-note-id': attributes.noteId }),
      },
      label: {
        default: '',
        parseHTML: (element) => element.textContent || '',
        renderHTML: () => ({}),
      },
      missing: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-missing') === 'true',
        renderHTML: (attributes) => ({ 'data-missing': attributes.missing ? 'true' : 'false' }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-note-id]',
        priority: 1000,
        getAttrs: (element) => {
          const el = element as HTMLElement;
          return {
            noteId: el.getAttribute('data-note-id') || '',
            label: el.textContent || '',
            missing: el.getAttribute('data-missing') === 'true',
          };
        },
      },
      {
        tag: 'a[href^="note://"]',
        priority: 1000,
        getAttrs: (element) => {
          const el = element as HTMLElement;
          return {
            noteId: (el.getAttribute('href') || '').replace(/^note:\/\//, ''),
            label: el.textContent || '',
            missing: el.getAttribute('data-missing') === 'true',
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes, node }) {
    const noteId = String(node.attrs.noteId || '');
    const label = String(node.attrs.label || '');
    const missing = Boolean(node.attrs.missing);
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        class: `internal-link${missing ? ' is-missing' : ''}`,
        href: `note://${noteId}`,
        'data-note-id': noteId,
        'data-missing': missing ? 'true' : 'false',
      }),
      label,
    ];
  },

  renderText({ node }) {
    return String(node.attrs.label || '');
  },
});
