import { createElement, type ErrorInfo } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { VideoToolApi } from '../../shared/video'
import { DiagnosticsErrorBoundary, installRendererCrashReporting } from './DiagnosticsErrorBoundary'

type Listener = (event: never) => void

const originalWindow = globalThis.window

afterEach(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
  vi.restoreAllMocks()
})

const installFakeWindow = (reportRendererCrash: VideoToolApi['reportRendererCrash']) => {
  const listeners = new Map<string, Listener>()
  const windowValue = {
    videoTool: { reportRendererCrash },
    addEventListener: vi.fn((type: string, listener: Listener) => listeners.set(type, listener)),
    removeEventListener: vi.fn((type: string, listener: Listener) => {
      if (listeners.get(type) === listener) listeners.delete(type)
    }),
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: windowValue })
  return { listeners, windowValue }
}

describe('renderer diagnostics crash reporting', () => {
  it('reports window errors and unhandled rejections, then removes fixed listeners', async () => {
    const reportRendererCrash = vi.fn(async () => undefined)
    const { listeners, windowValue } = installFakeWindow(reportRendererCrash)
    const dispose = installRendererCrashReporting()

    listeners.get('error')?.({ error: new Error('window failed'), message: 'fallback' } as never)
    listeners.get('unhandledrejection')?.({ reason: 'promise failed' } as never)
    await Promise.resolve()

    expect(reportRendererCrash).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: 'window_error', component: 'renderer-global', message: 'window failed' }),
    )
    expect(reportRendererCrash).toHaveBeenNthCalledWith(2, {
      kind: 'unhandled_rejection',
      component: 'renderer-global',
      message: 'promise failed',
    })

    dispose()
    expect(windowValue.removeEventListener).toHaveBeenCalledTimes(2)
    expect(listeners.size).toBe(0)
  })

  it('reports error-boundary failures and renders a recovery-oriented fallback', async () => {
    const reportRendererCrash = vi.fn(async () => undefined)
    installFakeWindow(reportRendererCrash)
    const boundary = new DiagnosticsErrorBoundary({ children: createElement('div', null, 'safe') })

    boundary.componentDidCatch(new Error('render failed'), {
      componentStack: '\n    at WorkflowCanvas',
    } as ErrorInfo)
    await Promise.resolve()

    expect(reportRendererCrash).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'renderer_error_boundary',
        component: 'renderer-root',
        message: 'render failed',
        stack: expect.stringContaining('WorkflowCanvas'),
      }),
    )
    boundary.state = { failed: true }
    const markup = renderToStaticMarkup(boundary.render())
    expect(markup).toContain('<main')
    expect(markup).toContain('Restart the application to continue.')
    expect(markup).not.toContain('Settings → Diagnostics')
  })

  it('handles crash-report transport failure without creating another unhandled rejection', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const reportRendererCrash = vi.fn(async () => {
      throw new Error('ipc unavailable')
    })
    const { listeners } = installFakeWindow(reportRendererCrash)
    installRendererCrashReporting()

    listeners.get('error')?.({ error: new Error('window failed'), message: 'fallback' } as never)
    await Promise.resolve()
    await Promise.resolve()

    expect(consoleError).toHaveBeenCalledExactlyOnceWith('[hoodmagic diagnostics] renderer crash report failed')
  })
})
