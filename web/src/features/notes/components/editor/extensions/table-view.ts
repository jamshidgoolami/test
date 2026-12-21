'use client';

import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { NodeView, ViewMutationRecord } from '@tiptap/pm/view';

/**
 * Table node view for Negar.
 *
 * Same layout model as Tiptap's TableView, but it clears the opposite width
 * property when a column switches between a fixed width (`colwidth`) and the
 * automatic minimum width. Without this, a column that was resized once keeps
 * its stale inline width after "reset widths", deleting a column, or moving
 * columns.
 */
function setColumnStyle(col: HTMLTableColElement, minWidth: number, width: number | undefined) {
  if (width) {
    col.style.removeProperty('min-width');
    col.style.width = `${Math.max(width, minWidth)}px`;
  } else {
    col.style.removeProperty('width');
    col.style.minWidth = `${minWidth}px`;
  }
}

export function updateNegarColumns(
  node: ProseMirrorNode,
  colgroup: HTMLTableColElement,
  table: HTMLTableElement,
  cellMinWidth: number,
  overrideCol?: number,
  overrideValue?: number,
) {
  let totalWidth = 0;
  let fixedWidth = true;
  const specs: Array<{ width: number | undefined }> = [];
  const row = node.firstChild;
  if (row) {
    for (let i = 0, col = 0; i < row.childCount; i += 1) {
      const { colspan, colwidth } = row.child(i).attrs as { colspan: number; colwidth: number[] | null };
      for (let j = 0; j < colspan; j += 1, col += 1) {
        const hasWidth = overrideCol === col ? overrideValue : colwidth?.[j] || undefined;
        totalWidth += hasWidth || cellMinWidth;
        if (!hasWidth) fixedWidth = false;
        specs.push({ width: hasWidth });
      }
    }
  }

  let next = colgroup.firstChild as HTMLTableColElement | null;
  for (const spec of specs) {
    if (!next) {
      next = document.createElement('col');
      colgroup.appendChild(next);
    }
    setColumnStyle(next, cellMinWidth, spec.width);
    next = next.nextSibling as HTMLTableColElement | null;
  }
  while (next) {
    const after = next.nextSibling;
    next.remove();
    next = after as HTMLTableColElement | null;
  }

  if (row && fixedWidth && specs.length > 0) {
    table.style.width = `${totalWidth}px`;
    table.style.minWidth = '';
  } else {
    table.style.width = '';
    table.style.minWidth = `${totalWidth}px`;
  }
}

export class NegarTableView implements NodeView {
  node: ProseMirrorNode;
  cellMinWidth: number;
  dom: HTMLDivElement;
  table: HTMLTableElement;
  colgroup: HTMLTableColElement;
  contentDOM: HTMLTableSectionElement;

  constructor(node: ProseMirrorNode, cellMinWidth: number) {
    this.node = node;
    this.cellMinWidth = cellMinWidth;
    this.dom = document.createElement('div');
    this.dom.className = 'tableWrapper';
    this.table = this.dom.appendChild(document.createElement('table'));
    this.colgroup = this.table.appendChild(document.createElement('colgroup'));
    updateNegarColumns(node, this.colgroup, this.table, cellMinWidth);
    this.contentDOM = this.table.appendChild(document.createElement('tbody'));
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    updateNegarColumns(node, this.colgroup, this.table, this.cellMinWidth);
    return true;
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return (
      mutation.type === 'attributes' &&
      (mutation.target === this.table || this.colgroup.contains(mutation.target))
    );
  }
}
