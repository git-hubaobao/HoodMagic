export const WORKBENCH_TEMPLATE_IPC = Object.freeze({
  list: 'hoodmagic:templates:list', get: 'hoodmagic:templates:get', mutate: 'hoodmagic:templates:mutate', folderImpact: 'hoodmagic:templates:folder-impact',
  fromLibrary: 'hoodmagic:templates:from-library', inspectPrompts: 'hoodmagic:templates:inspect-prompts', getPromptImport: 'hoodmagic:templates:get-prompt-import', publishPrompts: 'hoodmagic:templates:publish-prompts', exportPrompts: 'hoodmagic:templates:export-prompts',
  draft: 'hoodmagic:templates:draft', editor: 'hoodmagic:templates:editor', editContext: 'hoodmagic:templates:edit-context',
  blank: 'hoodmagic:templates:blank', prepareCanvas: 'hoodmagic:templates:prepare-canvas', getCanvasSave: 'hoodmagic:templates:get-canvas-save', getCanvasSaveStatus: 'hoodmagic:templates:get-canvas-save-status', commitCanvas: 'hoodmagic:templates:commit-canvas',
  inspectCanvas: 'hoodmagic:templates:inspect-canvas', instantiate: 'hoodmagic:templates:instantiate', prepareExport: 'hoodmagic:templates:prepare-export', cancel: 'hoodmagic:templates:cancel', operations: 'hoodmagic:templates:operations',
  changed: 'hoodmagic:templates:changed', progress: 'hoodmagic:templates:progress',
})
export type WorkbenchTemplateReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: { code: string; message: string } }>
export class WorkbenchTemplateClientError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'WorkbenchTemplateClientError' }
}
/** contextBridge drops custom Error fields. Reject a plain, bounded public record
 * instead, so Renderer can distinguish business rejection from an unknown reply. */
export function workbenchTemplateBridgeFailure(code: string, message: string): Readonly<{ name: string; code: string; message: string }> {
  return { name: 'WorkbenchTemplateClientError', code: /^[a-z_]{1,80}$/u.test(code) ? code : 'template_reply_invalid', message }
}
