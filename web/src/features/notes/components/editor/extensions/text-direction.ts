'use client';

import { Extension } from '@tiptap/core';

export type TextDirectionValue = 'auto' | 'rtl' | 'ltr';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textDirection: {
      /** Sets the base text direction on all paragraph-like blocks in the selection. */
      setTextDirection: (direction: TextDirectionValue) => ReturnType;
    };
  }
}

const DIRECTION_TYPES = ['paragraph', 'heading', 'blockquote'];

/**
 * Adds a per-block `dir` attribute (auto | rtl | ltr) for mixed Persian/English text.
 * "auto" is stored as the absence of an explicit dir attribute; CSS uses
 * `unicode-bidi: plaintext` so the first strong character picks the base direction.
 */
export const TextDirection = Extension.create({
  name: 'textDirection',

  addGlobalAttributes() {
    return [
      {
        types: DIRECTION_TYPES,
        attributes: {
          dir: {
            default: 'auto',
            parseHTML: (element) => {
              const value = element.getAttribute('dir');
              return value === 'rtl' || value === 'ltr' ? value : 'auto';
            },
            renderHTML: (attributes) => {
              const value = attributes.dir as string | undefined;
              return value === 'rtl' || value === 'ltr' ? { dir: value } : {};
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setTextDirection:
        (direction: TextDirectionValue) =>
        ({ tr, state, dispatch }) => {
          const { from, to, empty, $from } = state.selection;
          const positions: number[] = [];

          if (empty) {
            for (let depth = $from.depth; depth > 0; depth -= 1) {
              const node = $from.node(depth);
              if (DIRECTION_TYPES.includes(node.type.name)) {
                positions.push($from.before(depth));
                break;
              }
            }
          } else {
            state.doc.nodesBetween(from, to, (node, pos) => {
              if (DIRECTION_TYPES.includes(node.type.name)) positions.push(pos);
            });
          }

          if (positions.length === 0) return false;
          if (dispatch) {
            for (const pos of positions) {
              const node = tr.doc.nodeAt(pos);
              if (!node) continue;
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, dir: direction });
            }
          }
          return true;
        },
    };
  },
});
