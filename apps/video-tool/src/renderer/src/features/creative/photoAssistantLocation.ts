import type { CreativeApi } from '../../../../shared/creative/contracts'
import type { CreativeAssistantLocation, CreativeAssistantScope } from './CreativeAssistantWorkspace'
import { creativeInputReferences } from './creativeInputReferences'

/** Call after navigation has flushed the native editor and conversation draft.
 * The link identifies the owning project. Only Main can issue the exact focus
 * reference for the chosen session. Never guess among multiple conversations. */
export async function photoAssistantLocation(api: CreativeApi, photoId: string, current?: CreativeAssistantScope): Promise<CreativeAssistantLocation | undefined> {
  if (!api.projectFileWindow) return
  const { snapshot } = await api.creative({ type: 'snapshot' })
  if (!snapshot) return
  const owners = snapshot.projects.filter(project => project.value.lifecycle === 'active' && snapshot.links.some(link =>
    link.projectId === project.id && !link.value.unlinkedAt && link.value.objectKind === 'photocraft' && link.value.objectId === photoId))
  if (owners.length !== 1) return
  const projectId = owners[0]!.id
  const sessions = snapshot.sessions.filter(session => session.projectId === projectId && session.value.role === 'primary' && session.value.lifecycle !== 'archived')
  const selected = current ? sessions.find(session => current.projectId === projectId && current.sessionId === session.id) : sessions.length === 1 ? sessions[0] : undefined
  if (!selected) return { projectId }
  const sessionId = selected.id
  const response = await api.creative({ type: 'resolveCurrentInput', operationId: crypto.randomUUID(), projectId, sessionId, objectKind: 'photocraft', objectId: photoId })
  const [reference] = creativeInputReferences([response.result])
  if (reference?.kind !== 'object' || reference.objectKind !== 'photocraft' || reference.id !== photoId || !reference.revision || !reference.focusId || !reference.focusRevision || reference.inputSupport === 'unsupported') return
  return { projectId, sessionId, photoAttachment: { reference, sessionRevision: selected.revision } }
}
