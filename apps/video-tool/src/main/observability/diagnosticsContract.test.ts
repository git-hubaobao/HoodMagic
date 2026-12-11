import { describe, expect, it } from 'vitest'

import { parseRendererCrashReport } from '../../shared/ipc/diagnostics'

describe('parseRendererCrashReport', () => {
  it('accepts and normalizes a bounded crash report', () => {
    expect(
      parseRendererCrashReport({
        kind: 'renderer_error_boundary',
        component: '  workflow-canvas  ',
        message: '  render failed  ',
        stack: '  Error: render failed  ',
      }),
    ).toEqual({
      kind: 'renderer_error_boundary',
      component: 'workflow-canvas',
      message: 'render failed',
      stack: 'Error: render failed',
    })
  })

  it.each([
    undefined,
    [],
    { kind: 'unknown', component: 'canvas', message: 'failed' },
    { kind: 'window_error', component: '', message: 'failed' },
    { kind: 'window_error', component: 'canvas', message: '' },
    { kind: 'window_error', component: 'canvas', message: 'failed', unexpected: true },
    { kind: 'window_error', component: 'x'.repeat(97), message: 'failed' },
    { kind: 'window_error', component: 'canvas', message: 'x'.repeat(2_049) },
    { kind: 'window_error', component: 'canvas', message: 'failed', stack: 'x'.repeat(16_385) },
  ])('rejects malformed, oversized, or field-smuggled reports', (value) => {
    expect(() => parseRendererCrashReport(value)).toThrow(TypeError)
  })
})
