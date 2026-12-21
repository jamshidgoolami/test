'use client';

import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { TableMap, updateColumnsOnResize } from '@tiptap/pm/tables';
import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * RTL-aware column resizing for tables.
 *
 * The stock prosemirror-tables column resizing assumes LTR geometry: the handle
 * sits on the right edge of a cell and dragging to the right widens it. In an
 * RTL table both are wrong, so the handle appears on the wrong border and the
 * column shrinks when the user drags outward. This plugin keeps the same model
 * (handle on the inline-end edge of the resized cell, `colwidth` stored on the
 * column cells) but resolves the edge and drag direction from the computed
 * direction of the table.
 */

interface DragState {
  startX: number;
  startWidth: number;
  rtl: boolean;
}

interface ResizeState {
  activeHandle: number;
  dragging: DragState | null;
}

type ResizeMeta = Partial<ResizeState>;

export const tableResizeKey = new PluginKey<ResizeState>('negarTableResize');

function cellAtPos(doc: PMNode, pos: number): { node: PMNode; pos: number } | null {
  if (pos < 0 || pos > doc.content.size) return null;
  const $pos = doc.resolve(pos);
  if (
    $pos.nodeAfter &&
    ($pos.nodeAfter.type.name === 'tableCell' || $pos.nodeAfter.type.name === 'tableHeader')
  ) {
    return { node: $pos.nodeAfter, pos };
  }
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
      return { node, pos: $pos.before(depth) };
    }
  }
  return null;
}

function handleDecorations(state: EditorState, cell: number) {
  const cellInfo = cellAtPos(state.doc, cell);
  if (!cellInfo) return DecorationSet.empty;
  const $cell = state.doc.resolve(cellInfo.pos);
  const table = $cell.node(-1);
  if (!table) return DecorationSet.empty;
  const map = TableMap.get(table);
  const start = $cell.start(-1);
  const col = map.colCount(cellInfo.pos - start) + Number(cellInfo.node.attrs.colspan ?? 1) - 1;
  const decorations: Decoration[] = [];
  for (let row = 0; row < map.height; row += 1) {
    const index = col + row * map.width;
    const edgeOfColumn =
      (col === map.width - 1 || map.map[index] !== map.map[index + 1]) &&
      (row === 0 || map.map[index] !== map.map[index - map.width]);
    if (!edgeOfColumn) continue;
    const cellPos = map.map[index];
    const node = table.nodeAt(cellPos);
    if (!node) continue;
    // Place the widget at the end of the cell content; the CSS positions it on
    // the inline-end edge, which is the physical left edge in RTL.
    const pos = start + cellPos + node.nodeSize - 1;
    const dom = document.createElement('div');
    dom.className = 'column-resize-handle';
    decorations.push(Decoration.widget(pos, dom));
  }
  return DecorationSet.create(state.doc, decorations);
}

function displayColumnWidth(view: EditorView, cell: number, width: number, defaultCellMinWidth: number) {
  const $cell = view.state.doc.resolve(cell);
  const table = $cell.node(-1);
  const cellNode = $cell.nodeAfter;
  if (!table || !cellNode) return;
  const start = $cell.start(-1);
  const col = TableMap.get(table).colCount($cell.pos - start) + Number(cellNode.attrs.colspan ?? 1) - 1;
  const tableDom = view.nodeDOM(start - 1) as HTMLElement | null;
  let tableEl: HTMLTableElement | null = null;
  if (tableDom) {
    tableEl =
      tableDom.nodeName === 'TABLE'
        ? (tableDom as HTMLTableElement)
        : tableDom.querySelector<HTMLTableElement>('table');
  }
  const colgroup = tableEl?.querySelector<HTMLTableColElement>('colgroup');
  if (!tableEl || !colgroup) return;
  updateColumnsOnResize(table, colgroup, tableEl, defaultCellMinWidth, col, width);
}

function applyColumnWidth(view: EditorView, cell: number, width: number) {
  const $cell = view.state.doc.resolve(cell);
  const table = $cell.node(-1);
  const cellNode = $cell.nodeAfter;
  if (!table || !cellNode) return;
  const map = TableMap.get(table);
  const start = $cell.start(-1);
  const col = map.colCount($cell.pos - start) + Number(cellNode.attrs.colspan ?? 1) - 1;
  const tr = view.state.tr;
  const rounded = Math.round(width);
  for (let row = 0; row < map.height; row += 1) {
    const mapIndex = row * map.width + col;
    if (row && map.map[mapIndex] === map.map[mapIndex - map.width]) continue;
    const pos = map.map[mapIndex];
    const node = table.nodeAt(pos);
    if (!node) continue;
    const attrs = node.attrs;
    const index = attrs.colspan === 1 ? 0 : col - map.colCount(pos);
    if (attrs.colwidth && attrs.colwidth[index] === rounded) continue;
    const colwidth = attrs.colwidth ? attrs.colwidth.slice() : Array<number>(attrs.colspan).fill(0);
    colwidth[index] = rounded;
    tr.setNodeMarkup(start + pos, null, { ...attrs, colwidth });
  }
  if (tr.docChanged) view.dispatch(tr);
}

function currentCellWidth(view: EditorView, cellPos: number, cell: PMNode): number {
  const colwidth = cell.attrs.colwidth as number[] | null;
  if (colwidth) {
    const last = colwidth[colwidth.length - 1];
    if (last) return last;
  }
  const dom = view.nodeDOM(cellPos) as HTMLElement | null;
  const cellEl = dom && /^(TD|TH)$/.test(dom.nodeName) ? dom : dom?.querySelector<HTMLElement>('td,th');
  if (!cellEl) return 0;
  const width = cellEl.getBoundingClientRect().width;
  const span = Number(cell.attrs.colspan ?? 1) || 1;
  return width > 0 ? width / span : 0;
}

function clearHandle(view: EditorView) {
  const state = tableResizeKey.getState(view.state);
  if (state && state.activeHandle > -1 && !state.dragging) {
    view.dispatch(view.state.tr.setMeta(tableResizeKey, { activeHandle: -1 }));
  }
}

function onMouseMove(view: EditorView, event: MouseEvent, handleWidth: number) {
  if (!view.editable) return;
  const state = tableResizeKey.getState(view.state);
  if (!state || state.dragging) return;
  const target = event.target as HTMLElement | null;
  const cellEl = target?.closest?.('td,th') as HTMLElement | null;
  let next = -1;
  if (cellEl && view.dom.contains(cellEl)) {
    const rect = cellEl.getBoundingClientRect();
    const rtl = getComputedStyle(cellEl).direction === 'rtl';
    const nearInlineEnd = rtl
      ? event.clientX - rect.left <= handleWidth
      : rect.right - event.clientX <= handleWidth;
    if (nearInlineEnd) {
      const pos = view.posAtDOM(cellEl, 0);
      const cell = cellAtPos(view.state.doc, pos);
      if (cell) next = cell.pos;
    }
  }
  if (next !== state.activeHandle) {
    view.dispatch(view.state.tr.setMeta(tableResizeKey, { activeHandle: next }));
  }
}

function onMouseDown(view: EditorView, event: MouseEvent, cellMinWidth: number): boolean {
  if (!view.editable) return false;
  const state = tableResizeKey.getState(view.state);
  if (!state || state.activeHandle < 0 || state.dragging) return false;
  const cell = cellAtPos(view.state.doc, state.activeHandle);
  if (!cell) return false;
  const cellEl = view.nodeDOM(state.activeHandle) as HTMLElement | null;
  const rtl = getComputedStyle(cellEl ?? view.dom).direction === 'rtl';
  const startX = event.clientX;
  const startWidth = currentCellWidth(view, state.activeHandle, cell.node) || cellMinWidth;
  const handle = state.activeHandle;
  view.dispatch(view.state.tr.setMeta(tableResizeKey, { dragging: { startX, startWidth, rtl } }));

  const win = view.dom.ownerDocument.defaultView ?? window;
  const widthFor = (clientX: number) =>
    Math.max(cellMinWidth, Math.round(startWidth + (rtl ? startX - clientX : clientX - startX)));
  const move = (moveEvent: MouseEvent) => {
    displayColumnWidth(view, handle, widthFor(moveEvent.clientX), cellMinWidth);
  };
  const finish = (upEvent: MouseEvent) => {
    win.removeEventListener('mousemove', move);
    win.removeEventListener('mouseup', finish);
    const latest = tableResizeKey.getState(view.state);
    if (latest?.dragging) {
      applyColumnWidth(view, latest.activeHandle, widthFor(upEvent.clientX));
      view.dispatch(view.state.tr.setMeta(tableResizeKey, { dragging: null }));
    }
  };
  win.addEventListener('mousemove', move);
  win.addEventListener('mouseup', finish);
  event.preventDefault();
  return true;
}

export function createTableResizePlugin(options: { handleWidth: number; cellMinWidth: number }) {
  return new Plugin<ResizeState>({
    key: tableResizeKey,
    state: {
      init: () => ({ activeHandle: -1, dragging: null }),
      apply(tr, prev) {
        const meta = tr.getMeta(tableResizeKey) as ResizeMeta | undefined;
        let next = prev;
        if (meta) next = { ...next, ...meta };
        if (tr.docChanged && next.activeHandle > -1) {
          const mapped = tr.mapping.map(next.activeHandle, -1);
          next = { ...next, activeHandle: cellAtPos(tr.doc, mapped) ? mapped : -1 };
        }
        return next;
      },
    },
    props: {
      attributes: (state): Record<string, string> => {
        const pluginState = tableResizeKey.getState(state);
        return pluginState && pluginState.activeHandle > -1 ? { class: 'resize-cursor' } : {};
      },
      handleDOMEvents: {
        mousemove: (view, event) => {
          onMouseMove(view, event as MouseEvent, options.handleWidth);
          return false;
        },
        mouseleave: (view) => {
          clearHandle(view);
          return false;
        },
        mousedown: (view, event) => onMouseDown(view, event as MouseEvent, options.cellMinWidth),
      },
      decorations: (state) => {
        const pluginState = tableResizeKey.getState(state);
        if (!pluginState || pluginState.activeHandle < 0) return null;
        return handleDecorations(state, pluginState.activeHandle);
      },
    },
  });
}
