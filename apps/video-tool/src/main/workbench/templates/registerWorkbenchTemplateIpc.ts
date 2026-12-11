import { WORKBENCH_TEMPLATE_IPC, type WorkbenchTemplateReply } from '../../../shared/ipc/workbenchTemplates'
import type { WorkbenchTemplatesApi } from '../../../shared/workbench/templates'
import { libraryIdentity, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'

type Sender = Readonly<{ id: number; mainFrame?: unknown; send?(channel: string, ...args: unknown[]): void; isDestroyed?(): boolean }>
type Event = Readonly<{ sender: Sender; senderFrame?: unknown }>
export type TemplateIpcRegistrar = Readonly<{ handle(channel: string, listener: (event: Event, ...args: unknown[]) => Promise<unknown>): void; removeHandler?(channel: string): void }>
type Service = WorkbenchTemplatesApi

/** Public operations are explicit. There is no renderer-facing raw store, path, bundle-write or receipt endpoint. */
export function registerWorkbenchTemplateIpc(registrar: TemplateIpcRegistrar, getService: () => Service, trusted: WorkflowRuntimeSenderTrustPolicy): { dispose(): void } {
  const channels: string[] = [], senders = new Map<number, Sender>()
  let subscribed: Service | undefined, offChanged: (() => void) | undefined, offProgress: (() => void) | undefined
  const broadcast = (channel: string, ...args: unknown[]) => {
    for (const [id, sender] of senders) {
      if (sender.isDestroyed?.() || !trusted({ sender, ...(sender.mainFrame ? { senderFrame: sender.mainFrame } : {}) } as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) { senders.delete(id); continue }
      try { sender.send?.(channel, ...args) } catch { senders.delete(id) }
    }
  }
  const register = (channel: string, action: (service: Service, value: unknown) => Promise<unknown>) => {
    channels.push(channel)
    registrar.handle(channel, async (event, ...args): Promise<WorkbenchTemplateReply<unknown>> => {
      if (!trusted(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) throw new Error('Template IPC sender is not trusted.')
      if (args.length !== 1) throw new TypeError('Template operations require exactly one argument.')
      try {
        const service = getService()
        for (const [id, sender] of senders) if (sender.isDestroyed?.()) senders.delete(id)
        senders.set(event.sender.id, event.sender)
        if (subscribed !== service) {
          offChanged?.(); offProgress?.(); subscribed = service
          offChanged = service.onWorkbenchTemplatesChanged(() => broadcast(WORKBENCH_TEMPLATE_IPC.changed))
          offProgress = service.onWorkbenchTemplateProgress((progress) => broadcast(WORKBENCH_TEMPLATE_IPC.progress, progress))
        }
        return { ok: true, value: await action(service, args[0]) }
      } catch (error) {
        if (error instanceof WorkbenchInputError) return { ok: false, error: { code: error.code, message: error.message } }
        return { ok: false, error: { code: 'template_operation_failed', message: 'The template operation did not finish. Existing templates, originals and accepted operation records were preserved.' } }
      }
    })
  }
  const c = WORKBENCH_TEMPLATE_IPC
  register(c.operations, (service, value) => { if (value !== null) throw new WorkbenchInputError('invalid_template_request', 'This operation does not accept an argument.'); return service.listWorkbenchTemplateOperations() })
  register(c.list, (service, value) => service.queryWorkbenchTemplates(value as Parameters<Service['queryWorkbenchTemplates']>[0]))
  register(c.get, (service, value) => { if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_request', 'Choose a template.'); return service.getWorkbenchTemplate(libraryIdentity(value.id), value.version === undefined ? undefined : libraryRevision(value.version)) })
  register(c.mutate, (service, value) => service.mutateWorkbenchTemplates(value as Parameters<Service['mutateWorkbenchTemplates']>[0]))
  register(c.folderImpact, (service, value) => service.getWorkbenchTemplateFolderImpact(libraryIdentity(value)))
  register(c.fromLibrary, (service, value) => service.createPromptTemplateFromLibrary(value as Parameters<Service['createPromptTemplateFromLibrary']>[0]))
  register(c.inspectPrompts, (service, value) => service.inspectPromptTemplateImport(libraryIdentity(value)))
  register(c.getPromptImport, (service, value) => service.getPromptTemplateImport(libraryIdentity(value)))
  register(c.publishPrompts, (service, value) => service.publishPromptTemplateImport(libraryIdentity(value)))
  register(c.exportPrompts, (service, value) => service.exportPromptTemplates(value as Parameters<Service['exportPromptTemplates']>[0]))
  register(c.draft, (service, value) => service.createCanvasTemplateDraft(value as Parameters<Service['createCanvasTemplateDraft']>[0]))
  register(c.editor, (service, value) => service.openCanvasTemplateEditor(value as Parameters<Service['openCanvasTemplateEditor']>[0]))
  register(c.editContext, (service, value) => service.getCanvasTemplateEditContext(libraryIdentity(value)))
  register(c.blank, (service, value) => service.createBlankCanvasTemplate(value as Parameters<Service['createBlankCanvasTemplate']>[0]))
  register(c.prepareCanvas, (service, value) => service.prepareCanvasTemplate(value as Parameters<Service['prepareCanvasTemplate']>[0]))
  register(c.inspectCanvas, (service, value) => service.inspectCanvasTemplateImport(value as Parameters<Service['inspectCanvasTemplateImport']>[0]))
  register(c.getCanvasSave, (service, value) => service.getCanvasTemplateSave(libraryIdentity(value)))
  register(c.getCanvasSaveStatus, (service, value) => service.getCanvasTemplateSaveStatus(libraryIdentity(value)))
  register(c.commitCanvas, (service, value) => service.commitCanvasTemplateSave(libraryIdentity(value)))
  register(c.instantiate, (service, value) => service.prepareCanvasTemplateInstance(value as Parameters<Service['prepareCanvasTemplateInstance']>[0]))
  register(c.prepareExport, (service, value) => service.prepareCanvasTemplateExport(value as Parameters<Service['prepareCanvasTemplateExport']>[0]))
  register(c.cancel, (service, value) => service.cancelTemplateOperation(libraryIdentity(value)))
  return { dispose() { offChanged?.(); offProgress?.(); subscribed = undefined; offChanged = undefined; offProgress = undefined; senders.clear(); for (const channel of channels) registrar.removeHandler?.(channel) } }
}
