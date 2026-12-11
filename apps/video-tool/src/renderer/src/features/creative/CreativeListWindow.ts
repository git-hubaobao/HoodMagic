export const CREATIVE_LIST_PAGE_SIZE = 100

/** A display window over complete Main metadata. This is not database paging. */
export function creativeProjectListWindow<T extends { readonly projectId?: string }>(records: readonly T[], projectId: string, limit = CREATIVE_LIST_PAGE_SIZE): Readonly<{ items: readonly T[]; total: number; hasMore: boolean; nextLimit: number }> {
  if (!projectId || !Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid creative list window.')
  const scoped = records.filter(record => record.projectId === projectId)
  return { items: scoped.slice(0, limit), total: scoped.length, hasMore: scoped.length > limit, nextLimit: Math.min(scoped.length, limit + CREATIVE_LIST_PAGE_SIZE) }
}
