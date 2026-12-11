import { DIAGNOSTICS_IPC_CHANNELS, type DiagnosticsIpcApi, type RendererCrashReport } from '../shared/ipc/diagnostics'

export type DiagnosticsIpcRenderer = Readonly<{
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
}>

export const createDiagnosticsIpcApi = (ipcRenderer: DiagnosticsIpcRenderer): DiagnosticsIpcApi =>
  Object.freeze({
    getDiagnosticSnapshot: () =>
      ipcRenderer.invoke(DIAGNOSTICS_IPC_CHANNELS.getSnapshot) as ReturnType<
        DiagnosticsIpcApi['getDiagnosticSnapshot']
      >,
    exportDiagnosticBundle: () =>
      ipcRenderer.invoke(DIAGNOSTICS_IPC_CHANNELS.exportBundle) as ReturnType<
        DiagnosticsIpcApi['exportDiagnosticBundle']
      >,
    reportRendererCrash: (report: RendererCrashReport) =>
      ipcRenderer.invoke(DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash, report) as ReturnType<
        DiagnosticsIpcApi['reportRendererCrash']
      >,
  })
