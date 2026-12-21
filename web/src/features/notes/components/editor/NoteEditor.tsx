'use client';

import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Bold,
  ChevronDown,
  Code as CodeIcon,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Strikethrough,
  Table2,
  Underline as UnderlineIcon,
} from 'lucide-react';
import { NegarTable, NegarTableCell, NegarTableHeader, NegarTableRow, TABLE_CELL_MIN_WIDTH, parseTabularText, pasteTableData } from './extensions/table';
import { useI18n } from '@/features/notes/hooks/use-i18n';
import { InternalLink } from './extensions/internal-link';
import { TextDirection } from './extensions/text-direction';
import { CollapsibleSection, FootnoteRef, HighlightedCodeBlock } from './extensions/advanced';
import type { TranslationKey } from '@/features/notes/lib/i18n';
import type { EditorMode, TiptapDoc } from '@/features/notes/lib/types';

interface NoteEditorProps {
  initialHtml: string;
  /** Enriched Tiptap JSON from the server; preferred over initialHtml so live link labels are shown. */
  initialContent?: TiptapDoc | null;
  mode: EditorMode;
  onEditor: (editor: Editor | null) => void;
  onDirty: () => void;
  onInternalLinkClick: (noteId: string, missing: boolean) => void;
  onStats?: (stats: { words: number; minutes: number }) => void;
  searchQuery?: string;
  searchNonce?: number;
}

const searchHighlightKey = new PluginKey<{ query: string; decorations: DecorationSet }>('searchHighlight');

/** Highlights every match of the active tree search query inside the document. */
const SearchHighlight = Extension.create({
  name: 'searchHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchHighlightKey,
        state: {
          init: () => ({ query: '', decorations: DecorationSet.empty }),
          apply(tr, value, _oldState, newState) {
            const meta = tr.getMeta(searchHighlightKey) as { query?: string } | undefined;
            const query = (meta?.query ?? value.query).trim();
            if (!query) return { query: '', decorations: DecorationSet.empty };
            const needle = query.toLocaleLowerCase('fa');
            const decorations: Decoration[] = [];
            newState.doc.descendants((node, pos) => {
              if (!node.isText || !node.text) return;
              const lower = node.text.toLocaleLowerCase('fa');
              let index = lower.indexOf(needle);
              while (index !== -1) {
                decorations.push(
                  Decoration.inline(pos + index, pos + index + needle.length, { class: 'search-hit' }),
                );
                index = lower.indexOf(needle, index + needle.length);
              }
            });
            return { query, decorations: DecorationSet.create(newState.doc, decorations) };
          },
        },
        props: {
          decorations(state) {
            return searchHighlightKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

interface SlashState {
  query: string;
  from: number;
  to: number;
  top: number;
  left: number;
}

interface SlashCommand {
  id: string;
  labelKey: TranslationKey;
  icon: React.ReactNode;
  keywords: string;
  run: (editor: Editor, range: { from: number; to: number }) => void;
}

/**
 * Cleans HTML coming from external apps before Tiptap parses it.
 * Scripts/iframes and inline styles are removed; semantic tags (headings, lists,
 * tables, links, images) and internal link data attributes are preserved.
 */
function cleanPastedHtml(html: string): string {
  try {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    parsed
      .querySelectorAll('script, style, meta, link, noscript, iframe, object, embed, template')
      .forEach((element) => element.remove());
    parsed.querySelectorAll('*').forEach((element) => {
      for (const attribute of Array.from(element.attributes)) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith('on')) {
          element.removeAttribute(attribute.name);
          continue;
        }
        if (name === 'style') {
          element.removeAttribute(attribute.name);
          continue;
        }
        if (name === 'class' && !/^language-/.test(attribute.value)) {
          element.removeAttribute(attribute.name);
        }
      }
    });
    return parsed.body.innerHTML;
  } catch {
    return html;
  }
}

const cellParagraph = (text = '') => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function NoteEditor({
  initialHtml,
  initialContent,
  mode,
  onEditor,
  onDirty,
  onInternalLinkClick,
  onStats,
  searchQuery = '',
  searchNonce = 0,
}: NoteEditorProps) {
  const { t, dir } = useI18n();
  const modeRef = useRef<EditorMode>(mode);
  // Keep refs so editor callbacks can access the latest handlers without re-creating the editor.
  const onDirtyRef = useRef(onDirty);
  const onLinkClickRef = useRef(onInternalLinkClick);
  const onEditorRef = useRef(onEditor);
  const onStatsRef = useRef(onStats);
  const tRef = useRef(t);
  const editorRef = useRef<Editor | null>(null);
  const slashRef = useRef<SlashState | null>(null);
  const slashIndexRef = useRef(0);
  const commandsRef = useRef<SlashCommand[]>([]);

  const [slash, setSlash] = useState<SlashState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [bubble, setBubble] = useState<{ top: number; left: number } | null>(null);

  modeRef.current = mode;
  onDirtyRef.current = onDirty;
  onLinkClickRef.current = onInternalLinkClick;
  onEditorRef.current = onEditor;
  onStatsRef.current = onStats;
  tRef.current = t;
  slashRef.current = slash;
  slashIndexRef.current = slashIndex;

  const updateStats = (activeEditor: Editor) => {
    const words = countWords(activeEditor.getText());
    const minutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
    onStatsRef.current?.({ words, minutes });
  };

  const detectSlash = (activeEditor: Editor) => {
    if (modeRef.current !== 'edit') {
      setSlash(null);
      return;
    }
    const { selection } = activeEditor.state;
    if (!selection.empty) {
      setSlash(null);
      return;
    }
    const { $from } = selection;
    if ($from.parent.type.name !== 'paragraph') {
      setSlash(null);
      return;
    }
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC');
    const match = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(textBefore);
    if (!match) {
      if (slashRef.current) setSlash(null);
      return;
    }
    const query = match[1] ?? '';
    const from = $from.pos - query.length - 1;
    const coords = activeEditor.view.coordsAtPos($from.pos);
    const maxLeft = Math.max(8, window.innerWidth - 300);
    const maxTop = Math.max(8, window.innerHeight - 260);
    setSlash({
      query,
      from,
      to: $from.pos,
      left: Math.min(Math.max(8, coords.left), maxLeft),
      top: Math.min(coords.bottom + 6, maxTop),
    });
    setSlashIndex(0);
  };

  const updateBubble = (activeEditor: Editor) => {
    const { selection } = activeEditor.state;
    if (
      modeRef.current !== 'edit' ||
      selection.empty ||
      !activeEditor.isEditable ||
      activeEditor.isActive('codeBlock') ||
      slashRef.current
    ) {
      setBubble((current) => (current ? null : current));
      return;
    }
    try {
      const start = activeEditor.view.coordsAtPos(selection.from);
      const end = activeEditor.view.coordsAtPos(selection.to);
      const left = Math.min(
        Math.max(8, (start.left + end.right) / 2 - 105),
        Math.max(8, window.innerWidth - 230),
      );
      const top = Math.max(8, Math.min(start.top, end.top) - 44);
      setBubble({ top, left });
    } catch {
      setBubble(null);
    }
  };

  const editor = useEditor({
    immediatelyRender: false,
    editable: mode === 'edit',
    content: (initialContent ?? initialHtml ?? '') as JSONContent | string,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        codeBlock: false,
      }),
      HighlightedCodeBlock.configure({ HTMLAttributes: { class: 'code-block', dir: 'ltr' } }),
      CollapsibleSection,
      FootnoteRef,
      Underline,
      Link.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        protocols: ['http', 'https', 'mailto', 'tel'],
        HTMLAttributes: {
          class: 'external-link',
          rel: 'noopener noreferrer nofollow',
          target: '_blank',
        },
      }),
      Image.configure({
        inline: false,
        allowBase64: false,
        HTMLAttributes: { loading: 'lazy', decoding: 'async' },
      }),
      NegarTable.configure({
        resizable: true,
        allowTableNodeSelection: true,
        cellMinWidth: TABLE_CELL_MIN_WIDTH,
        HTMLAttributes: { class: 'tiptap-table' },
      }),
      NegarTableRow,
      NegarTableHeader,
      NegarTableCell,
      Placeholder.configure({
        placeholder: t('editorPlaceholder'),
      }),
      InternalLink,
      TextDirection,
      SearchHighlight,
    ],
    editorProps: {
      attributes: {
        class: 'focus:outline-none',
      },
      transformPastedHTML(html) {
        return cleanPastedHtml(html);
      },
      handleKeyDown(_view, event) {
        const activeSlash = slashRef.current;
        if (!activeSlash) return false;
        const key = event.key;
        if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(key)) return false;
        const commands = commandsRef.current;
        const query = activeSlash.query.trim().toLocaleLowerCase('fa');
        const filtered = commands.filter((command) => {
          if (!query) return true;
          const label = tRef.current(command.labelKey).toLocaleLowerCase('fa');
          return label.includes(query) || command.keywords.includes(query) || command.id.includes(query);
        });
        if (key === 'Escape') {
          event.preventDefault();
          setSlash(null);
          return true;
        }
        if (filtered.length === 0) {
          if (key === 'Enter') {
            event.preventDefault();
            setSlash(null);
            return true;
          }
          return false;
        }
        if (key === 'ArrowDown' || key === 'ArrowUp') {
          event.preventDefault();
          const delta = key === 'ArrowDown' ? 1 : -1;
          setSlashIndex((index) => (index + delta + filtered.length) % filtered.length);
          return true;
        }
        if (key === 'Enter' || key === 'Tab') {
          event.preventDefault();
          const command = filtered[Math.min(slashIndexRef.current, filtered.length - 1)];
          const activeEditor = editorRef.current;
          setSlash(null);
          if (command && activeEditor) {
            activeEditor.chain().focus().deleteRange({ from: activeSlash.from, to: activeSlash.to }).run();
            command.run(activeEditor, { from: activeSlash.from, to: activeSlash.to });
          }
          return true;
        }
        return false;
      },
      handlePaste(_view, event) {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const html = clipboard.getData('text/html');
        const text = clipboard.getData('text/plain');
        // Spreadsheet / table data pasted as plain text: fill cells from the caret cell
        // (or create a new table when the caret is outside a table).
        if ((!html || !/<table/i.test(html)) && text && /[\t\n]/.test(text)) {
          const parsed = parseTabularText(text);
          const activeEditor = editorRef.current;
          if (parsed && activeEditor) {
            if (activeEditor.isActive('table')) {
              event.preventDefault();
              return pasteTableData(activeEditor, parsed);
            }
            if (parsed.cols >= 2 && parsed.rows.length >= 2) {
              event.preventDefault();
              const headRow = parsed.rows[0].map((cell) => ({
                type: 'tableHeader',
                content: [{ type: 'paragraph', content: cell ? [{ type: 'text', text: cell }] : [] }],
              }));
              const bodyRows = parsed.rows.slice(1).map((row) => ({
                type: 'tableRow',
                content: Array.from({ length: parsed.cols }, (_, i) => ({
                  type: 'tableCell',
                  content: [{ type: 'paragraph', content: row[i] ? [{ type: 'text', text: row[i] }] : [] }],
                })),
              }));
              activeEditor
                .chain()
                .focus()
                .insertContent({
                  type: 'table',
                  content: [{ type: 'tableRow', content: headRow }, ...bodyRows],
                })
                .run();
              return true;
            }
          }
        }
        return false;
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        if (!target) return false;
        const internal = target.closest('a[data-note-id]') as HTMLElement | null;
        if (internal) {
          event.preventDefault();
          const noteId = internal.getAttribute('data-note-id') || '';
          if (noteId) {
            onLinkClickRef.current(noteId, internal.getAttribute('data-missing') === 'true');
          }
          return true;
        }
        const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
        if (anchor) {
          const href = anchor.getAttribute('href') || '';
          const editing = modeRef.current === 'edit';
          const withModifier = event.metaKey || event.ctrlKey;
          if ((!editing || withModifier) && /^(https?:|mailto:|tel:)/i.test(href)) {
            event.preventDefault();
            window.open(href, '_blank', 'noopener,noreferrer');
            return true;
          }
        }
        return false;
      },
    },
    onUpdate({ editor: activeEditor }) {
      onDirtyRef.current();
      detectSlash(activeEditor);
      updateStats(activeEditor);
    },
    onSelectionUpdate({ editor: activeEditor }) {
      detectSlash(activeEditor);
      updateBubble(activeEditor);
    },
    onCreate({ editor: activeEditor }) {
      updateStats(activeEditor);
    },
  });

  // Slash commands are rebuilt on each render so labels follow the active language.
  commandsRef.current = [
    {
      id: 'h1',
      labelKey: 'slashHeading1',
      keywords: 'heading title h1 عنوان',
      icon: <Heading1 className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().setHeading({ level: 1 }).run(),
    },
    {
      id: 'h2',
      labelKey: 'slashHeading2',
      keywords: 'heading title h2 عنوان',
      icon: <Heading2 className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().setHeading({ level: 2 }).run(),
    },
    {
      id: 'h3',
      labelKey: 'slashHeading3',
      keywords: 'heading title h3 عنوان',
      icon: <Heading3 className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().setHeading({ level: 3 }).run(),
    },
    {
      id: 'bullet',
      labelKey: 'slashBulletList',
      keywords: 'bullet list ul لیست',
      icon: <List className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().toggleBulletList().run(),
    },
    {
      id: 'ordered',
      labelKey: 'slashOrderedList',
      keywords: 'ordered number list ol شماره',
      icon: <ListOrdered className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().toggleOrderedList().run(),
    },
    {
      id: 'quote',
      labelKey: 'slashQuote',
      keywords: 'quote blockquote نقل',
      icon: <Quote className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().toggleBlockquote().run(),
    },
    {
      id: 'code',
      labelKey: 'slashCodeBlock',
      keywords: 'code pre block کد',
      icon: <CodeIcon className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().toggleCodeBlock().run(),
    },
    {
      id: 'table',
      labelKey: 'slashTable',
      keywords: 'table grid جدول',
      icon: <Table2 className="h-4 w-4" aria-hidden />,
      run: (activeEditor) =>
        activeEditor
          .chain()
          .focus()
          .insertContent({
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [0, 1, 2].map(() => ({ type: 'tableHeader', content: [cellParagraph()] })),
              },
              ...[0, 1].map(() => ({
                type: 'tableRow',
                content: [0, 1, 2].map(() => ({ type: 'tableCell', content: [cellParagraph()] })),
              })),
            ],
          })
          .run(),
    },
    {
      id: 'details',
      labelKey: 'slashDetails',
      keywords: 'details collapsible toggle بازشو',
      icon: <ChevronDown className="h-4 w-4" aria-hidden />,
      run: (activeEditor) =>
        activeEditor
          .chain()
          .focus()
          .insertContent({
            type: 'details',
            attrs: { summary: tRef.current('slashDetails') },
            content: [{ type: 'paragraph' }],
          })
          .run(),
    },
    {
      id: 'footnote',
      labelKey: 'slashFootnote',
      keywords: 'footnote reference پانویس',
      icon: <span className="text-[13px] font-bold leading-none">¹</span>,
      run: (activeEditor) =>
        activeEditor
          .chain()
          .focus()
          .insertContent({
            type: 'footnoteRef',
            attrs: { id: crypto.randomUUID(), text: tRef.current('slashFootnote') },
          })
          .run(),
    },
    {
      id: 'divider',
      labelKey: 'slashDivider',
      keywords: 'divider hr line جداکننده',
      icon: <Minus className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().setHorizontalRule().run(),
    },
    {
      id: 'paragraph',
      labelKey: 'slashParagraph',
      keywords: 'paragraph text p متن',
      icon: <Pilcrow className="h-4 w-4" aria-hidden />,
      run: (activeEditor) => activeEditor.chain().focus().setParagraph().run(),
    },
  ];

  const slashQuery = slash?.query.trim().toLocaleLowerCase('fa') ?? '';
  const slashCommands = commandsRef.current;
  const filteredSlash = slash
    ? slashCommands.filter((command) => {
        if (!slashQuery) return true;
        const label = t(command.labelKey).toLocaleLowerCase('fa');
        return label.includes(slashQuery) || command.keywords.includes(slashQuery) || command.id.includes(slashQuery);
      })
    : [];

  useEffect(() => {
    editorRef.current = editor ?? null;
    onEditorRef.current(editor ?? null);
    if (editor) {
      updateStats(editor);
    } else {
      setBubble(null);
      setSlash(null);
    }
    return () => {
      editorRef.current = null;
      onEditorRef.current(null);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(mode === 'edit', false);
    if (mode !== 'edit') {
      setBubble(null);
      setSlash(null);
    }
  }, [editor, mode]);

  // Apply the tree search highlight and scroll to the first match.
  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta(searchHighlightKey, { query: searchQuery ?? '' }));
    if (!searchQuery?.trim()) return;
    const timer = window.setTimeout(() => {
      const hit = document.querySelector('.note-editor .ProseMirror .search-hit');
      hit?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [editor, searchQuery, searchNonce, initialContent, initialHtml]);

  // Hide the floating toolbar while the editor body scrolls.
  useEffect(() => {
    if (!bubble) return;
    const hide = () => setBubble(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [bubble]);

  const runBubble = (run: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => {
    if (!editor) return;
    run(editor.chain().focus()).run();
  };

  return (
    <div className="note-editor" dir={dir}>
      <EditorContent editor={editor} />

      {bubble && editor && mode === 'edit' && !slash ? (
        <div
          className="editor-bubble"
          style={{ top: bubble.top, left: bubble.left }}
          onMouseDown={(event) => event.preventDefault()}
          role="toolbar"
          aria-label={t('toolbarBold')}
        >
          <button
            type="button"
            title={t('toolbarBold')}
            aria-label={t('toolbarBold')}
            data-active={editor.isActive('bold')}
            onClick={() => runBubble((chain) => chain.toggleBold())}
          >
            <Bold className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t('toolbarItalic')}
            aria-label={t('toolbarItalic')}
            data-active={editor.isActive('italic')}
            onClick={() => runBubble((chain) => chain.toggleItalic())}
          >
            <Italic className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t('toolbarUnderline')}
            aria-label={t('toolbarUnderline')}
            data-active={editor.isActive('underline')}
            onClick={() => runBubble((chain) => chain.toggleUnderline())}
          >
            <UnderlineIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t('toolbarStrike')}
            aria-label={t('toolbarStrike')}
            data-active={editor.isActive('strike')}
            onClick={() => runBubble((chain) => chain.toggleStrike())}
          >
            <Strikethrough className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t('toolbarInlineCode')}
            aria-label={t('toolbarInlineCode')}
            data-active={editor.isActive('code')}
            onClick={() => runBubble((chain) => chain.toggleCode())}
          >
            <CodeIcon className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t('toolbarClearFormatting')}
            aria-label={t('toolbarClearFormatting')}
            onClick={() => runBubble((chain) => chain.unsetAllMarks().clearNodes())}
          >
            <Eraser className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      ) : null}

      {slash ? (
        <div
          className="slash-menu"
          style={{ top: slash.top, left: slash.left }}
          role="listbox"
          aria-label={t('slashHint')}
        >
          {filteredSlash.length === 0 ? (
            <p className="px-3 py-3 text-center text-[12.5px] text-muted">{t('slashEmpty')}</p>
          ) : (
            filteredSlash.map((command, index) => (
              <button
                key={command.id}
                type="button"
                role="option"
                aria-selected={index === Math.min(slashIndex, filteredSlash.length - 1)}
                data-selected={index === Math.min(slashIndex, filteredSlash.length - 1)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  const activeEditor = editorRef.current;
                  setSlash(null);
                  if (!activeEditor) return;
                  activeEditor.chain().focus().deleteRange({ from: slash.from, to: slash.to }).run();
                  command.run(activeEditor, { from: slash.from, to: slash.to });
                }}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center text-muted">{command.icon}</span>
                <span className="min-w-0 flex-1 truncate">{t(command.labelKey)}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
