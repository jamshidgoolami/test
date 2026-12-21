export const TOOLBAR_TOOL_IDS = [
  'undo',
  'redo',
  'paragraph',
  'bold',
  'italic',
  'underline',
  'strike',
  'bulletList',
  'orderedList',
  'blockquote',
  'link',
  'image',
  'table',
  'inlineCode',
  'codeBlock',
  'hr',
  'internalLink',
  'details',
  'footnote',
  'direction',
  'clearFormatting',
] as const;

export type ToolbarToolId = (typeof TOOLBAR_TOOL_IDS)[number];

/** Tools that live in the "More" menu by default. */
export const DEFAULT_TOOLBAR_HIDDEN: ToolbarToolId[] = [
  'inlineCode',
  'codeBlock',
  'hr',
  'internalLink',
  'details',
  'footnote',
  'direction',
  'clearFormatting',
];

const KNOWN_TOOLS = new Set<string>(TOOLBAR_TOOL_IDS);

export function normalizeToolbarOrder(order: unknown): ToolbarToolId[] {
  const result: ToolbarToolId[] = [];
  if (Array.isArray(order)) {
    for (const id of order) {
      if (typeof id === 'string' && KNOWN_TOOLS.has(id) && !result.includes(id as ToolbarToolId)) {
        result.push(id as ToolbarToolId);
      }
    }
  }
  for (const id of TOOLBAR_TOOL_IDS) {
    if (!result.includes(id)) result.push(id);
  }
  return result;
}

export function normalizeToolbarHidden(hidden: unknown): ToolbarToolId[] {
  const result: ToolbarToolId[] = [];
  if (Array.isArray(hidden)) {
    for (const id of hidden) {
      if (typeof id === 'string' && KNOWN_TOOLS.has(id) && !result.includes(id as ToolbarToolId)) {
        result.push(id as ToolbarToolId);
      }
    }
  }
  return result;
}
