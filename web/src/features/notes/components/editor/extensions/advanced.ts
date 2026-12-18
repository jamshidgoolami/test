import CodeBlock from '@tiptap/extension-code-block';
import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

const KEYWORDS: Record<string, Set<string>> = {
  js: new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case',
    'break', 'continue', 'new', 'class', 'extends', 'import', 'export', 'from', 'default', 'async',
    'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'this', 'super',
    'true', 'false', 'null', 'undefined', 'interface', 'type', 'enum', 'implements', 'public', 'private',
    'protected', 'readonly', 'as', 'void', 'yield', 'delete', 'static', 'get', 'set',
  ]),
  python: new Set([
    'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'import', 'from', 'as', 'class', 'try',
    'except', 'finally', 'with', 'lambda', 'yield', 'True', 'False', 'None', 'and', 'or', 'not', 'in',
    'is', 'pass', 'break', 'continue', 'raise', 'global', 'nonlocal', 'assert', 'async', 'await',
  ]),
  sql: new Set([
    'select', 'from', 'where', 'join', 'left', 'right', 'inner', 'outer', 'on', 'group', 'by', 'order',
    'having', 'limit', 'offset', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create', 'table',
    'alter', 'drop', 'index', 'as', 'and', 'or', 'not', 'null', 'primary', 'key', 'references', 'distinct',
  ]),
  bash: new Set(['if', 'then', 'else', 'fi', 'for', 'in', 'do', 'done', 'while', 'case', 'esac', 'function', 'export', 'echo', 'cd', 'npm', 'node']),
};

const TOKEN_RE = /(\/\/[^\n]*|#[^\n]*|--[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)\b/g;

function languageFamily(language: string): string {
  const lang = language.toLowerCase();
  if (lang === 'ts' || lang === 'typescript' || lang === 'tsx' || lang === 'jsx' || lang === 'javascript' || lang === 'js' || lang === 'json' || lang === 'css' || lang === 'html') return 'js';
  if (lang === 'py' || lang === 'python') return 'python';
  if (lang === 'sql' || lang === 'postgres' || lang === 'psql') return 'sql';
  if (lang === 'sh' || lang === 'bash' || lang === 'shell' || lang === 'zsh') return 'bash';
  return 'js';
}

function buildDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return;
    const language = String(node.attrs.language ?? '');
    const keywords = KEYWORDS[languageFamily(language)] ?? KEYWORDS.js;
    const text = node.textContent;
    if (!text) return;
    const base = pos + 1;
    TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TOKEN_RE.exec(text))) {
      let cls = '';
      if (match[1]) cls = 'tok-comment';
      else if (match[2]) cls = 'tok-string';
      else if (match[3]) cls = 'tok-number';
      else if (match[4] && keywords.has(match[4])) cls = 'tok-keyword';
      if (!cls) continue;
      const from = base + match.index;
      const to = Math.min(base + text.length, from + match[0].length);
      if (to > from) decorations.push(Decoration.inline(from, to, { class: cls }));
    }
  });
  return DecorationSet.create(doc, decorations);
}

const highlightKey = new PluginKey('negar-code-highlight');

const highlightPlugin = () =>
  new Plugin({
    key: highlightKey,
    state: {
      init: (_config, { doc }) => buildDecorations(doc),
      apply: (tr, old) => (tr.docChanged ? buildDecorations(tr.doc) : old),
    },
    props: {
      decorations(state) {
        return highlightKey.getState(state) as DecorationSet | undefined;
      },
    },
  });

export const HighlightedCodeBlock = CodeBlock.extend({
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), highlightPlugin()];
  },
});

export const CollapsibleSection = Node.create({
  name: 'details',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      summary: {
        default: '',
        parseHTML: (element) => element.querySelector(':scope > summary')?.textContent ?? '',
        renderHTML: () => ({}),
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'details',
        contentElement: (element) => {
          const clone = element.cloneNode(true) as HTMLElement;
          clone.querySelectorAll(':scope > summary').forEach((summary) => summary.remove());
          const wrapper = clone.querySelector(':scope > .details-content');
          return (wrapper ?? clone) as HTMLElement;
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'details',
      mergeAttributes(HTMLAttributes, { open: '', class: 'negar-details' }),
      ['summary', {}, String(node.attrs.summary ?? '')],
      ['div', { class: 'details-content' }, 0],
    ];
  },
});

export function formatFootnoteNumber(index: number): string {
  return String(index);
}

export const FootnoteRef = Node.create({
  name: 'footnoteRef',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      id: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-footnote-id') ?? '',
        renderHTML: (attributes) => ({ 'data-footnote-id': attributes.id }),
      },
      text: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-footnote') ?? element.textContent ?? '',
        renderHTML: (attributes) => ({ 'data-footnote': attributes.text }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'sup[data-footnote]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sup', mergeAttributes(HTMLAttributes, { class: 'footnote-ref' }), ''];
  },
});
