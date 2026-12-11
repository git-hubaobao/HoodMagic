import type { ErrorInfo, ReactNode } from 'react'
import { Component } from 'react'

import type { RendererCrashReport } from '../../shared/ipc/diagnostics'
import type { VideoToolApi } from '../../shared/video'
import { getVideoToolApi } from './api'

const messageFor = (value: unknown): string => {
  if (value instanceof Error) return value.message || value.name
  if (typeof value === 'string') return value
  return 'Unknown renderer failure'
}

const sendReport = (api: VideoToolApi, crash: RendererCrashReport): void => {
  void api.reportRendererCrash(crash).catch(() => {
    console.error('[hoodmagic diagnostics] renderer crash report failed')
  })
}

const report = (kind: 'unhandled_rejection' | 'window_error', reason: unknown): void => {
  const api = getVideoToolApi()
  if (!api) return
  const error = reason instanceof Error ? reason : undefined
  sendReport(api, {
    kind,
    component: 'renderer-global',
    message: messageFor(reason),
    ...(error?.stack ? { stack: error.stack } : {}),
  })
}

export const installRendererCrashReporting = (): (() => void) => {
  const onError = (event: ErrorEvent): void => report('window_error', event.error ?? event.message)
  const onUnhandledRejection = (event: PromiseRejectionEvent): void => report('unhandled_rejection', event.reason)
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)
  return () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onUnhandledRejection)
  }
}

export class DiagnosticsErrorBoundary extends Component<
  Readonly<{ children: ReactNode }>,
  Readonly<{ failed: boolean }>
> {
  state = { failed: false }

  static getDerivedStateFromError(): Readonly<{ failed: boolean }> {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const api = getVideoToolApi()
    if (!api) return
    sendReport(api, {
      kind: 'renderer_error_boundary',
      component: 'renderer-root',
      message: error.message || error.name,
      stack: `${error.stack ?? ''}\n${info.componentStack ?? ''}`.trim(),
    })
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <main role="alert">
          <h1>HoodMagic renderer failed</h1>
          <p>
            Restart the application to continue.
          </p>
        </main>
      )
    }
    return this.props.children
  }
}
