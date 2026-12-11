export const WORKBENCH_PROJECT_IPC = Object.freeze({
  pendingExports: 'hoodmagic:project:export:pending',
  prepareExport: 'hoodmagic:project:export:prepare', getExport: 'hoodmagic:project:export:get', listExports: 'hoodmagic:project:export:list',
  export: 'hoodmagic:project:export', inspect: 'hoodmagic:project:inspect', get: 'hoodmagic:project:get', publish: 'hoodmagic:project:publish', cancel: 'hoodmagic:project:cancel', list: 'hoodmagic:project:list', progress: 'hoodmagic:project:progress',
  listResults: 'hoodmagic:project:results:list', previewResult: 'hoodmagic:project:results:preview', selectResult: 'hoodmagic:project:results:select', exportResult: 'hoodmagic:project:results:export',
})
export type WorkbenchProjectReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: { code: string; message: string } }>
export class WorkbenchProjectClientError extends Error {
  constructor(readonly code: string, message: string) {
    // Electron's context bridge carries the Error message without custom properties.
    super(`[${code}] ${message}`)
    this.name = 'WorkbenchProjectClientError'
  }
}
