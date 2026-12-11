import { createWorkflowRuntimeSenderTrustPolicy, type WorkflowRuntimeSenderTrustOptions, type WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'

/** Media sessions are callable by the real App entry, never a same-origin auxiliary page. */
export function createMediaSessionMainSenderTrust(options: WorkflowRuntimeSenderTrustOptions): WorkflowRuntimeSenderTrustPolicy {
  const policy = createWorkflowRuntimeSenderTrustPolicy(options)
  const development = options.developmentRendererUrl ? new URL(options.developmentRendererUrl) : undefined
  const developmentIndex = development
    ? new URL('index.html', development.href.endsWith('/') ? development : `${development.href}/`).pathname
    : undefined
  return event => {
    if (!policy(event)) return false
    if (!development) return true
    const actual = new URL(event.senderFrame!.url)
    if (actual.protocol === 'file:') return true
    return !actual.search && !actual.hash &&
      (actual.pathname === development.pathname || actual.pathname === developmentIndex)
  }
}
