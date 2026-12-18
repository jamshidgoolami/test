import { parseOrThrow, searchParamsSchema } from '@/features/notes/lib/validation/schemas';
import type { SearchParamsDTO } from '@/features/notes/lib/types';

function boolParam(value: string | null): boolean | undefined {
  if (value === null || value === '') return undefined;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

export function searchParamsFromUrl(url: URL): SearchParamsDTO {
  const sp = url.searchParams;
  const limit = Number(sp.get('limit') ?? 60);
  return parseOrThrow(searchParamsSchema, {
    q: sp.get('q') ?? '',
    folderId: sp.get('folderId') || undefined,
    includeSubfolders: boolParam(sp.get('includeSubfolders')) ?? true,
    tagId: sp.get('tagId') || undefined,
    favorite: boolParam(sp.get('favorite')),
    hasAttachment: boolParam(sp.get('hasAttachment')),
    updatedFrom: sp.get('updatedFrom') || undefined,
    updatedTo: sp.get('updatedTo') || undefined,
    sort: sp.get('sort') || 'relevance',
    limit: Number.isFinite(limit) ? limit : 60,
  });
}

export function searchParamsToOptions(params: SearchParamsDTO) {
  return {
    query: params.q,
    folderId: params.folderId ?? undefined,
    includeSubfolders: params.includeSubfolders,
    tagId: params.tagId ?? undefined,
    favorite: params.favorite,
    hasAttachment: params.hasAttachment,
    updatedFrom: params.updatedFrom,
    updatedTo: params.updatedTo,
    sort: params.sort,
    limit: params.limit,
  };
}
