import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export { installTrustedRendererIpcHandlers } from '../security/RendererIpcTrust'

export type WorkflowRuntimeSenderFrame = Readonly<{
  url: string
  parent: unknown
  isDestroyed?: () => boolean
  send?: (channel: string, ...args: unknown[]) => void
}>

export type WorkflowRuntimeTrustSender = Readonly<{
  id: number
  mainFrame?: WorkflowRuntimeSenderFrame
}>

export type WorkflowRuntimeSenderTrustEvent = Readonly<{
  sender: WorkflowRuntimeTrustSender
  senderFrame?: WorkflowRuntimeSenderFrame
}>

export type WorkflowRuntimeSenderTrustPolicy = (event: WorkflowRuntimeSenderTrustEvent) => boolean

export type WorkflowRuntimeSenderTrustOptions = Readonly<{
  developmentRendererUrl?: string
  packagedRendererPath: string
  isApplicationWebContents: (sender: WorkflowRuntimeTrustSender) => boolean
}>

const developmentOrigin = (value: string | undefined): string | undefined => {
  if (!value) return undefined
  const url = new URL(value)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The development Renderer URL must use HTTP or HTTPS.')
  }
  return url.origin
}

export const createWorkflowRuntimeSenderTrustPolicy = (
  options: WorkflowRuntimeSenderTrustOptions,
): WorkflowRuntimeSenderTrustPolicy => {
  const trustedDevelopmentOrigin = developmentOrigin(options.developmentRendererUrl)
  const trustedPackagedPath = resolve(options.packagedRendererPath)
  return (event) => {
    const frame = event.senderFrame
    if (
      !frame ||
      frame !== event.sender.mainFrame ||
      !options.isApplicationWebContents(event.sender) ||
      frame.parent !== null ||
      frame.isDestroyed?.() ||
      typeof frame.url !== 'string'
    ) {
      return false
    }
    let url: URL
    try {
      url = new URL(frame.url)
    } catch {
      return false
    }
    if (
      trustedDevelopmentOrigin &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === trustedDevelopmentOrigin
    ) {
      return true
    }
    // A query or fragment survives into the renderer's location but is
    // discarded by `fileURLToPath`; do not trust it as the packaged entry.
    if (url.protocol !== 'file:' || url.search || url.hash) return false
    try {
      return resolve(fileURLToPath(url)) === trustedPackagedPath
    } catch {
      return false
    }
  }
}
