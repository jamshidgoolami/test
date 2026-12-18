'use client';

import { mergeAttributes, type Editor } from '@tiptap/core';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';

const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)|transparent)$/;

function safeColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return COLOR_RE.test(trimmed) ? trimmed : null;
}

/** Shared cell attributes: background color, text color and horizontal alignment. */
function cellAttributes() {
  return {
    backgroundColor: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        safeColor(element.getAttribute('data-bg')) ?? safeColor(element.style.backgroundColor),
      renderHTML: (attributes: Record<string, unknown>) =>
        attributes.backgroundColor ? { style: `background-color: ${String(attributes.backgroundColor)}` } : {},
    },
    textColor: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        safeColor(element.getAttribute('data-color')) ?? safeColor(element.style.color),
      renderHTML: (attributes: Record<string, unknown>) =>
        attributes.textColor ? { style: `color: ${String(attributes.textColor)}` } : {},
    },
    textAlign: {
      default: null,
      parseHTML: (element: HTMLElement) => {
        const align = element.style.textAlign || element.getAttribute('data-align') || '';
        return ['left', 'right', 'center', 'justify', 'start', 'end'].includes(align) ? align : null;
      },
      renderHTML: (attributes: Record<string, unknown>) =>
        attributes.textAlign ? { style: `text-align: ${String(attributes.textAlign)}` } : {},
    },
  };
}

// The table node itself keeps the stock options. NoteEditor configures it with
// `NegarTable.configure({ resizable: true, allowTableNodeSelection: true, ... })`;
// overriding addOptions here would call `this.parent()` before Tiptap links the parent
// extension and drop defaults such as the resizable TableView.
export const NegarTable = Table.extend({
  name: 'table',
});

export const NegarTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.style.height || element.getAttribute('data-height') || '';
          const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
          return match ? Math.round(Number(match[1])) : null;
        },
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.height ? { style: `height: ${Number(attributes.height)}px` } : {},
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    return ['tr', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0];
  },
});

export const NegarTableCell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellAttributes() };
  },
});

export const NegarTableHeader = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellAttributes() };
  },
});

export const TABLE_CELL_BACKGROUNDS: Array<{ value: string | null; label: string }> = [
  { value: null, label: 'بدون رنگ' },
  { value: '#e6f4f2', label: 'سبزآبی' },
  { value: '#fef9c3', label: 'زرد' },
  { value: '#dcfce7', label: 'سبز' },
  { value: '#dbeafe', label: 'آبی' },
  { value: '#fce7f3', label: 'صورتی' },
  { value: '#f1f5f9', label: 'خاکستری' },
  { value: '#fee2e2', label: 'قرمز' },
];

export const TABLE_TEXT_COLORS: Array<{ value: string | null; label: string }> = [
  { value: null, label: 'پیش‌فرض' },
  { value: '#18212f', label: 'مشکی' },
  { value: '#b91c1c', label: 'قرمز' },
  { value: '#0f766e', label: 'سبزآبی' },
  { value: '#1d4ed8', label: 'آبی' },
  { value: '#7c3aed', label: 'بنفش' },
  { value: '#b45309', label: 'نارنجی' },
  { value: '#64748b', label: 'خاکستری' },
];

function currentRowNode(editor: Editor) {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'tableRow') {
      return { node, pos: $from.before(depth) };
    }
  }
  return null;
}

/** Resizes the current table row. Rows are saved in the document, so the height survives reloads. */
export function changeRowHeight(editor: Editor, delta: number): void {
  const current = currentRowNode(editor);
  if (!current) return;
  const existing = Number(current.node.attrs.height ?? 0) || 0;
  const next = Math.max(32, Math.min(600, existing === 0 ? 64 + delta : existing + delta));
  editor.view.dispatch(editor.state.tr.setNodeMarkup(current.pos, undefined, { ...current.node.attrs, height: next }));
}

export function resetRowHeight(editor: Editor): void {
  const current = currentRowNode(editor);
  if (!current) return;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(current.pos, undefined, { ...current.node.attrs, height: null }));
}

/** Copies the table that contains the caret (rich HTML + TSV plain text) to the clipboard. */
export async function copyCurrentTable(editor: Editor): Promise<boolean> {
  const { $from, from, to } = editor.state.selection;
  let tablePos = -1;
  let tableNode = null as ReturnType<typeof editor.state.doc.nodeAt>;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'table') {
      tablePos = $from.before(depth);
      tableNode = node;
      break;
    }
  }
  if (!tableNode || tablePos < 0) return false;
  const slice = editor.state.doc.slice(tablePos, tablePos + tableNode.nodeSize);
  const html = editor.view.serializeForClipboard(slice)?.dom?.innerHTML ?? '';
  const rows: string[] = [];
  tableNode.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      cells.push(cell.textContent.replace(/\s+/g, ' ').trim());
    });
    rows.push(cells.join('\t'));
  });
  const tsv = rows.join('\n');
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([tsv], { type: 'text/plain' }),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(tsv);
    }
    void from;
    void to;
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(tsv);
      return true;
    } catch {
      return false;
    }
  }
}

export interface ParsedTable {
  rows: string[][];
  cols: number;
}

/** Parses TSV / CSV text (with at least one tab or two rows) into a rectangular matrix. */
export function parseTabularText(text: string): ParsedTable | null {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return null;
  const lines = normalized.split('\n').filter((line) => line.length > 0);
  const hasTab = lines.some((line) => line.includes('\t'));
  const isCsv = !hasTab && lines.some((line) => line.includes(','));
  if (!hasTab && !(isCsv && lines.length >= 2)) return null;
  const split = (line: string): string[] => {
    if (hasTab) return line.split('\t').map((cell) => cell.trim());
    // Minimal CSV: supports quoted cells.
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          quoted = !quoted;
        }
      } else if (ch === ',' && !quoted) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };
  const rows = lines.map(split);
  const cols = Math.max(...rows.map((row) => row.length));
  if (cols < 2 && rows.length < 2) return null;
  return { rows, cols };
}

/**
 * Fills table cells starting at the current cell with parsed tabular text.
 * Extra rows/columns are added when the pasted data is larger than the table.
 */
export function pasteTableData(editor: Editor, data: ParsedTable): boolean {
  const { $from } = editor.state.selection;
  let cellDepth = -1;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') {
      cellDepth = depth;
      break;
    }
  }
  if (cellDepth < 0) return false;

  // Collect the current table and every cell with its absolute position.
  let tableDepth = cellDepth;
  while (tableDepth > 0 && $from.node(tableDepth).type.name !== 'table') tableDepth -= 1;
  if (tableDepth <= 0) return false;
  const tableNode = $from.node(tableDepth);
  const tableStart = $from.before(tableDepth) + 1;
  const cellsByRow: Array<Array<{ pos: number; node: import('@tiptap/pm/model').Node }>> = [];
  let runningPos = tableStart;
  let startRow = 0;
  let startCol = 0;
  tableNode.forEach((row, _offset, rowIndex) => {
    const rowStart = runningPos;
    const rowCells: Array<{ pos: number; node: import('@tiptap/pm/model').Node }> = [];
    row.forEach((cell, cellOffset) => {
      const pos = rowStart + cellOffset;
      rowCells.push({ pos, node: cell });
    });
    cellsByRow.push(rowCells);
    runningPos = rowStart + row.nodeSize;
    // Locate the caret's row.
    if ($from.pos > rowStart && $from.pos < rowStart + row.nodeSize) startRow = rowIndex;
  });

  for (let col = 0; col < cellsByRow[startRow].length; col += 1) {
    const entry = cellsByRow[startRow][col];
    if ($from.pos >= entry.pos && $from.pos <= entry.pos + entry.node.nodeSize) {
      startCol = col;
      break;
    }
  }

  const neededRows = startRow + data.rows.length;
  const currentRows = cellsByRow.length;
  const currentCols = Math.max(...cellsByRow.map((row) => row.length));
  const neededCols = startCol + data.cols;

  let chain = editor.chain().focus();
  if (neededRows > currentRows) {
    // Move to the last cell to add rows at the end.
    const lastRow = cellsByRow[currentRows - 1];
    const lastCell = lastRow[lastRow.length - 1];
    chain = chain.setTextSelection(lastCell.pos + 2);
    for (let i = currentRows; i < neededRows; i += 1) chain = chain.addRowAfter();
  }
  if (neededCols > currentCols) {
    // Add columns at the end using the current (target) cell.
    const targetCell = cellsByRow[startRow][Math.min(startCol, cellsByRow[startRow].length - 1)];
    chain = chain.setTextSelection(targetCell.pos + 2);
    for (let i = currentCols; i < neededCols; i += 1) chain = chain.addColumnAfter();
  }
  chain.run();

  // Re-read the table layout after the structural changes.
  const selectionPos = $from.pos;
  const state = editor.state;
  const $pos = state.doc.resolve(Math.min(selectionPos, state.doc.content.size));
  let depth = $pos.depth;
  while (depth > 0 && !['tableCell', 'tableHeader'].includes($pos.node(depth).type.name)) depth -= 1;
  let tableD = depth;
  while (tableD > 0 && $pos.node(tableD).type.name !== 'table') tableD -= 1;
  if (depth <= 0 || tableD <= 0) return true;
  const tbl = $pos.node(tableD);
  const tblStart = $pos.before(tableD) + 1;
  const matrix: Array<Array<{ pos: number; node: import('@tiptap/pm/model').Node }>> = [];
  let p = tblStart;
  tbl.forEach((row) => {
    const rowStart = p;
    const list: Array<{ pos: number; node: import('@tiptap/pm/model').Node }> = [];
    row.forEach((cell, offset) => list.push({ pos: rowStart + offset, node: cell }));
    matrix.push(list);
    p = rowStart + row.nodeSize;
  });

  // Find the caret's cell again in the fresh document.
  let baseRow = 0;
  let baseCol = 0;
  for (let r = 0; r < matrix.length; r += 1) {
    const idx = matrix[r].findIndex((cell) => $pos.pos >= cell.pos && $pos.pos <= cell.pos + cell.node.nodeSize);
    if (idx >= 0) {
      baseRow = r;
      baseCol = idx;
      break;
    }
  }

  // Build replacements in one transaction (positions from the same document snapshot).
  const tr = state.tr;
  const paragraphType = state.schema.nodes.paragraph;
  for (let r = 0; r < data.rows.length; r += 1) {
    const row = matrix[baseRow + r];
    if (!row) continue;
    for (let c = 0; c < data.rows[r].length; c += 1) {
      const cell = row[baseCol + c];
      if (!cell) continue;
      const text = data.rows[r][c] ?? '';
      const contentStart = cell.pos + 1;
      const contentEnd = cell.pos + cell.node.nodeSize - 1;
      const nodes = text
        ? [paragraphType.create(null, state.schema.text(text))]
        : [paragraphType.create()];
      tr.replaceWith(contentStart, contentEnd, nodes);
    }
  }
  editor.view.dispatch(tr);
  return true;
}
