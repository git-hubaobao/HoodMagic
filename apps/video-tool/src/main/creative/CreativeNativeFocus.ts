import type { CreativeInputReference, CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'

export type CreativeCurrentInputRequest = Readonly<{
  type: 'resolveCurrentInput'; operationId: string; projectId: string; sessionId: string
  objectKind: string; objectId: string
}>
export type CreativeNativeFocusValue = Record<string, unknown> & {
  kind: 'native_input_focus'; sessionId: string; sourceAction: 'app_current_work_after_barrier'
  reference: CreativeInputReference; resolvedAt: string
}
export type CreativeNativeFocusRecord = CreativeRecord<CreativeNativeFocusValue>

function fail(): never { throw new KnownToolRejectionError('creative_current_work_changed', 'Read the exact current work in its owning conversation after saving it.') }
const same = (a: CreativeInputReference, b: CreativeInputReference): boolean =>
  a.kind === b.kind && a.id === b.id && a.objectKind === b.objectKind && a.revision === b.revision && a.contentHash === b.contentHash

/** Human application entry only. The existing UI awaits its save barrier before
 * calling this entry. Main records its own reread, never a client-supplied saved
 * flag or an invented editor selection. Ordinary references have no focus fact. */
export class CreativeNativeFocus {
  constructor(private readonly projects: CreativeProjectService, private readonly references: (projectId: string) => Promise<readonly CreativeInputReference[]>) {}
  async resolve(request: CreativeCurrentInputRequest): Promise<CreativeInputReference> {
    if (!request || Object.keys(request).some(key => !['type', 'operationId', 'projectId', 'sessionId', 'objectKind', 'objectId'].includes(key)) || request.type !== 'resolveCurrentInput' || [request.operationId, request.projectId, request.sessionId, request.objectKind, request.objectId].some(value => typeof value !== 'string' || !value.trim() || value.length > 500)) fail()
    await this.projects.requireProject(request.projectId)
    const session = await this.projects.session(request.sessionId)
    if (session.projectId !== request.projectId || session.value.lifecycle === 'archived') fail()
    const prior = await this.projects.replay(request.operationId, request)
    if (prior) return prior.result as CreativeInputReference
    const matches = (ref: CreativeInputReference) => ref.kind === 'object' && ref.id === request.objectId && (ref.objectKind === request.objectKind || request.objectKind === 'storyboard' && ref.objectKind === 'storyboard_book' || request.objectKind === 'director_scene' && ref.objectKind === 'director')
    const reference = (await this.references(request.projectId)).find(matches)
    if (!reference || reference.revision === undefined || reference.inputSupport === 'unsupported') fail()
    const id = `native-focus-${creativeFingerprint([request.projectId, request.sessionId, request.operationId])}`
    const value: CreativeNativeFocusValue = { kind: 'native_input_focus', sessionId: session.id, sourceAction: 'app_current_work_after_barrier', reference, resolvedAt: new Date().toISOString() }
    const result = { ...reference, focusId: id, focusRevision: 1 }
    // A second authoritative read prevents a version changing while its focus
    // fact is being prepared. It does not grant write or cloud permission.
    if (!(await this.references(request.projectId)).some(ref => matches(ref) && same(ref, reference))) fail()
    await this.projects.commit(request.operationId, request, [{ kind: 'operation', id, projectId: request.projectId, expectedRevision: 0, value }], result, { projectId: request.projectId, sessionId: session.id, operationId: request.operationId, type: 'native_input_focus_resolved', data: { focusId: id, revision: 1 } })
    return result
  }
  async validate(projectId: string, sessionId: string | undefined, selected: CreativeInputReference, actual: CreativeInputReference): Promise<CreativeNativeFocusRecord | undefined> {
    if (selected.focusId === undefined && selected.focusRevision === undefined) return undefined
    if (!sessionId || typeof selected.focusId !== 'string' || !Number.isSafeInteger(selected.focusRevision) || Number(selected.focusRevision) < 1) fail()
    const record = await this.projects.get<CreativeNativeFocusValue>('operation', selected.focusId)
    if (!record || record.projectId !== projectId || record.revision !== selected.focusRevision || record.value.kind !== 'native_input_focus' || record.value.sessionId !== sessionId || record.value.sourceAction !== 'app_current_work_after_barrier' || !same(record.value.reference, selected) || !same(record.value.reference, actual)) fail()
    return record
  }
}
