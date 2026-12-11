import { WORKBENCH_TEMPLATE_IPC, workbenchTemplateBridgeFailure, type WorkbenchTemplateReply } from '../shared/ipc/workbenchTemplates'
import type { WorkbenchTemplatesApi } from '../shared/workbench/templates'
import type { ProjectTransferProgress } from '../shared/workbench/portableProject'

type Ipc = Readonly<{ invoke(channel: string, ...args: unknown[]): Promise<unknown>; on(channel: string, listener: (...args: any[]) => void): unknown; removeListener(channel: string, listener: (...args: any[]) => void): unknown }>
export function createWorkbenchTemplatesApi(ipc: Ipc): WorkbenchTemplatesApi {
  const invoke = async <T>(channel: string, argument: unknown): Promise<T> => {
    let reply: WorkbenchTemplateReply<T>
    try { reply = await ipc.invoke(channel, argument) as WorkbenchTemplateReply<T> }
    catch { throw workbenchTemplateBridgeFailure('template_response_unknown', 'The template response was not received. Check or retry the same accepted operation.') }
    if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') throw workbenchTemplateBridgeFailure('template_reply_invalid', 'The template service returned an invalid response.')
    if (!reply.ok) {
      if (!reply.error || typeof reply.error.code !== 'string' || !/^[a-z_]{1,80}$/u.test(reply.error.code) || typeof reply.error.message !== 'string' || reply.error.message.length > 2000) throw workbenchTemplateBridgeFailure('template_reply_invalid', 'The template service returned an invalid error response.')
      throw workbenchTemplateBridgeFailure(reply.error.code, reply.error.message)
    }
    return reply.value
  }
  const subscribe = <T>(channel: string, listener: (value: T) => void, project: (value: unknown) => T) => {
    if (typeof listener !== 'function') throw new TypeError('A template listener is required.')
    let active = true
    const receive = (_event: unknown, value: unknown) => { if (active) listener(project(value)) }
    ipc.on(channel, receive)
    return () => { if (!active) return; active = false; ipc.removeListener(channel, receive) }
  }
  const c = WORKBENCH_TEMPLATE_IPC
  return Object.freeze<WorkbenchTemplatesApi>({
    listWorkbenchTemplateOperations: () => invoke(c.operations, null),
    queryWorkbenchTemplates: (query) => invoke(c.list, query),
    getWorkbenchTemplate: (id, version) => invoke(c.get, { id, ...(version === undefined ? {} : { version }) }),
    mutateWorkbenchTemplates: (request) => invoke(c.mutate, request),
    getWorkbenchTemplateFolderImpact: (id) => invoke(c.folderImpact, id),
    createPromptTemplateFromLibrary: (request) => invoke(c.fromLibrary, request),
    inspectPromptTemplateImport: (id) => invoke(c.inspectPrompts, id),
    getPromptTemplateImport: (id) => invoke(c.getPromptImport, id),
    publishPromptTemplateImport: (id) => invoke(c.publishPrompts, id),
    exportPromptTemplates: (request) => invoke(c.exportPrompts, request),
    createCanvasTemplateDraft: (request) => invoke(c.draft, request),
    openCanvasTemplateEditor: (request) => invoke(c.editor, request),
    getCanvasTemplateEditContext: (id) => invoke(c.editContext, id),
    createBlankCanvasTemplate: (request) => invoke(c.blank, request),
    prepareCanvasTemplate: (request) => invoke(c.prepareCanvas, request),
    inspectCanvasTemplateImport: (request) => invoke(c.inspectCanvas, request),
    getCanvasTemplateSave: (id) => invoke(c.getCanvasSave, id),
    getCanvasTemplateSaveStatus: (id) => invoke(c.getCanvasSaveStatus, id),
    commitCanvasTemplateSave: (id) => invoke(c.commitCanvas, id),
    prepareCanvasTemplateInstance: (request) => invoke(c.instantiate, request),
    prepareCanvasTemplateExport: (request) => invoke(c.prepareExport, request),
    cancelTemplateOperation: (id) => invoke(c.cancel, id),
    onWorkbenchTemplatesChanged: (listener) => subscribe(c.changed, listener, () => undefined),
    onWorkbenchTemplateProgress: (listener) => subscribe(c.progress, listener, (value) => value as ProjectTransferProgress),
  })
}
