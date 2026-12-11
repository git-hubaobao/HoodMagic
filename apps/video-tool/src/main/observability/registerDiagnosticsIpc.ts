import {
  DIAGNOSTICS_IPC_CHANNELS,
  parseRendererCrashReport,
  type RendererCrashReport,
} from '../../shared/ipc/diagnostics'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { DiagnosticsService } from './DiagnosticsService'

export type DiagnosticsIpcEvent = Readonly<{
  sender: Readonly<{ id: number; mainFrame?: unknown }>
  senderFrame?: unknown
}>

export type DiagnosticsIpcRegistrar = Readonly<{
  handle: (channel: string, handler: (event: DiagnosticsIpcEvent, ...args: unknown[]) => unknown) => void
  removeHandler?: (channel: string) => void
}>

const noArguments = (args: readonly unknown[]): void => {
  if (args.length !== 0) throw new TypeError('Diagnostics IPC handler does not accept arguments.')
}

export const registerDiagnosticsIpc = (
  registrar: DiagnosticsIpcRegistrar,
  service: Pick<DiagnosticsService, 'getSnapshot' | 'exportBundle' | 'reportRendererCrash'>,
  isTrustedSender: WorkflowRuntimeSenderTrustPolicy,
): Readonly<{ dispose: () => void }> => {
  const assertTrusted = (event: DiagnosticsIpcEvent): void => {
    if (!isTrustedSender(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) {
      throw new Error('Diagnostics IPC sender is not trusted.')
    }
  }
  registrar.handle(DIAGNOSTICS_IPC_CHANNELS.getSnapshot, (event, ...args) => {
    assertTrusted(event)
    noArguments(args)
    return service.getSnapshot()
  })
  registrar.handle(DIAGNOSTICS_IPC_CHANNELS.exportBundle, (event, ...args) => {
    assertTrusted(event)
    noArguments(args)
    return service.exportBundle()
  })
  registrar.handle(DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash, (event, ...args) => {
    assertTrusted(event)
    if (args.length !== 1) throw new TypeError('Renderer crash reporting requires exactly one argument.')
    return service.reportRendererCrash(parseRendererCrashReport(args[0]) satisfies RendererCrashReport)
  })
  return Object.freeze({
    dispose: () => {
      registrar.removeHandler?.(DIAGNOSTICS_IPC_CHANNELS.getSnapshot)
      registrar.removeHandler?.(DIAGNOSTICS_IPC_CHANNELS.exportBundle)
      registrar.removeHandler?.(DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash)
    },
  })
}
