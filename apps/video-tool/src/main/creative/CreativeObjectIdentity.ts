import type { CreativeRecord } from '../../shared/creative/contracts'

export type CreativeScopedObject = Readonly<{ kind: string; id: string; parentId?: string }>
const canonicalKind = (kind: string) => kind === 'storyboard_book' ? 'storyboard' : kind === 'director' || kind === 'scene' ? 'director_scene' : kind

/** Node/message IDs are local to their native parent, never project-global. */
export const creativeObjectIdentity = (ref: CreativeScopedObject): string => JSON.stringify([canonicalKind(ref.kind), ref.id, ref.parentId ?? null])
export const creativeLinkIdentity = (link: CreativeRecord): string => creativeObjectIdentity({ kind: String(link.value.objectKind), id: String(link.value.objectId), ...(typeof link.value.parentId === 'string' ? { parentId: link.value.parentId } : {}) })
export function creativeObjectLinks(links: readonly CreativeRecord[], ref: CreativeScopedObject): CreativeRecord[] {
  return links.filter(link => !link.value.unlinkedAt && canonicalKind(String(link.value.objectKind)) === canonicalKind(ref.kind) && link.value.objectId === ref.id && (ref.parentId === undefined || link.value.parentId === ref.parentId))
}
