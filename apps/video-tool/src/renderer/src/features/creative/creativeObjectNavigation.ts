import type { CreativeRecord, CreativeRequest, CreativeTarget } from '../../../../shared/creative/contracts'

/** The callback keeps legacy callers compatible while carrying the exact
 * Main-recorded native identity from every result and receipt. */
export type CreativeObjectOpener = (kind: string, id: string, projectId: string, target?: CreativeTarget) => void

export function creativeObjectLocateRequest(kind: string, id: string, projectId: string, target?: CreativeTarget): Extract<CreativeRequest, { type: 'locateObject' }> {
  return { type: 'locateObject', projectId, objectKind: kind, objectId: id,
    ...(target?.parentId !== undefined ? { parentId: target.parentId } : {}),
    ...(target?.revision !== undefined ? { revision: target.revision } : {}) }
}

/** A link's record revision describes the link; its value carries the native
 * object's captured version and parent. Never substitute one for the other. */
export function creativeLinkTarget(link: CreativeRecord): CreativeTarget {
  return { kind: String(link.value.objectKind), id: String(link.value.objectId),
    ...(typeof link.value.parentId === 'string' ? { parentId: link.value.parentId } : {}),
    ...(typeof link.value.revision === 'number' ? { revision: link.value.revision } : {}),
    ...(typeof link.value.workspaceItemId === 'string' ? { workspaceItemId: link.value.workspaceItemId } : {}) }
}

export function creativeObjectIdentity(target: CreativeTarget): string {
  return JSON.stringify([target.kind, target.id, target.parentId, target.revision])
}
