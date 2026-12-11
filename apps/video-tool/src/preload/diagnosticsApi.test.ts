import { describe, expect, it, vi } from 'vitest'

import { DIAGNOSTICS_IPC_CHANNELS } from '../shared/ipc/diagnostics'
import { createDiagnosticsIpcApi } from './diagnosticsApi'

describe('diagnostics preload API', () => {
  it('invokes only the fixed diagnostics channels with exact arguments', async () => {
    const invoke = vi.fn(async () => undefined)
    const api = createDiagnosticsIpcApi({ invoke })
    const report = {
      kind: 'window_error' as const,
      component: 'renderer-window',
      message: 'failed',
    }

    await api.getDiagnosticSnapshot()
    await api.exportDiagnosticBundle()
    await api.reportRendererCrash(report)

    expect(invoke).toHaveBeenNthCalledWith(1, DIAGNOSTICS_IPC_CHANNELS.getSnapshot)
    expect(invoke).toHaveBeenNthCalledWith(2, DIAGNOSTICS_IPC_CHANNELS.exportBundle)
    expect(invoke).toHaveBeenNthCalledWith(3, DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash, report)
    expect(Object.keys(api).sort()).toEqual(['exportDiagnosticBundle', 'getDiagnosticSnapshot', 'reportRendererCrash'])
  })
})
