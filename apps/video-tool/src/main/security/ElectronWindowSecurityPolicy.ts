import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type ApplicationUrlPolicyOptions = Readonly<{
  developmentRendererUrl?: string
  packagedRendererPath: string
}>

export type ApplicationUrlPolicy = (candidateUrl: string) => boolean

export type ElectronNavigationEvent = Readonly<{
  preventDefault(): void
}>

export type ElectronInputEvent = Readonly<{
  preventDefault(): void
}>

export type ElectronKeyboardInput = Readonly<{
  type: string
  key: string
  code?: string
  control?: boolean
  meta?: boolean
  shift?: boolean
}>

export type ElectronWebContentsSecurityEventMap = Readonly<{
  'will-navigate': (event: ElectronNavigationEvent, url: string) => void
  'will-redirect': (event: ElectronNavigationEvent, url: string) => void
  'will-frame-navigate': (event: ElectronNavigationEvent, url: string) => void
  'will-attach-webview': (event: ElectronNavigationEvent) => void
  'before-input-event': (event: ElectronInputEvent, input: ElectronKeyboardInput) => void
  'destroyed': () => void
}>

export type ElectronFullscreenPermissionOwner = Readonly<{
  id: number
  mainFrame: Readonly<{ url: string; parent: unknown; isDestroyed(): boolean }>
  isDestroyed(): boolean
}>

export type ElectronWebContentsSecurityTarget = Readonly<{
  setWindowOpenHandler(handler: (details: Readonly<{ url: string }>) => Readonly<{ action: 'deny' }>): void
  on<EventName extends keyof ElectronWebContentsSecurityEventMap>(
    event: EventName,
    listener: ElectronWebContentsSecurityEventMap[EventName],
  ): void
}>

export type ElectronSessionSecurityTarget = Readonly<{
  setPermissionCheckHandler(
    handler: (webContents: unknown, permission: string, requestingOrigin: string, details: unknown) => boolean,
  ): void
  setPermissionRequestHandler(
    handler: (webContents: unknown, permission: string, callback: (allowed: boolean) => void, details: unknown) => void,
  ): void
}>

export type ElectronWindowSecurityPolicyOptions = ApplicationUrlPolicyOptions &
  Readonly<{
    production: boolean
    /** Main-only live session predicate; never inferred from an origin or Renderer payload. */
    canFullscreenVideoPreview?: (owner: ElectronFullscreenPermissionOwner) => boolean
  }>

type FullscreenPolicy = Readonly<{
  isApplicationUrl: ApplicationUrlPolicy
  authorize?: (owner: ElectronFullscreenPermissionOwner) => boolean
}>
// Permission handlers belong to a Session, which may be shared by multiple
// App/auxiliary windows. Each decision uses the actual registered object.
const sessionFullscreenPolicies = new WeakMap<ElectronSessionSecurityTarget, Map<object, FullscreenPolicy>>()

const allowFullscreen = (
  policies: Map<object, FullscreenPolicy>, contents: unknown, permission: string, details: unknown,
): boolean => {
  if (permission !== 'fullscreen' || !contents || typeof contents !== 'object' ||
    !details || typeof details !== 'object') return false
  const policy = policies.get(contents)
  if (!policy?.authorize) return false
  const request = details as { isMainFrame?: unknown; requestingUrl?: unknown }
  const owner = contents as ElectronFullscreenPermissionOwner
  try {
    if (request.isMainFrame !== true || typeof request.requestingUrl !== 'string' ||
      !Number.isSafeInteger(owner.id) || typeof owner.isDestroyed !== 'function' || owner.isDestroyed() ||
      !owner.mainFrame || owner.mainFrame.parent !== null ||
      typeof owner.mainFrame.isDestroyed !== 'function' || owner.mainFrame.isDestroyed() ||
      request.requestingUrl !== owner.mainFrame.url || !policy.isApplicationUrl(owner.mainFrame.url)) return false
    return policy.authorize(owner) === true
  } catch {
    return false
  }
}

const registerFullscreenPolicy = (
  webContents: ElectronWebContentsSecurityTarget, session: ElectronSessionSecurityTarget,
  policy: FullscreenPolicy,
): void => {
  let policies = sessionFullscreenPolicies.get(session)
  if (!policies) {
    policies = new Map()
    sessionFullscreenPolicies.set(session, policies)
    const registered = policies
    session.setPermissionCheckHandler((contents, permission, _origin, details) =>
      allowFullscreen(registered, contents, permission, details))
    session.setPermissionRequestHandler((contents, permission, callback, details) =>
      callback(allowFullscreen(registered, contents, permission, details)))
  }
  policies.set(webContents, policy)
  const registered = policies
  webContents.on('destroyed', () => {
    if (registered.get(webContents) === policy) registered.delete(webContents)
  })
}

const configuredDevelopmentOrigin = (value: string | undefined): string | undefined => {
  if (!value) return undefined
  const url = new URL(value)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The development Renderer URL must use HTTP or HTTPS.')
  }
  return url.origin
}

export const createApplicationUrlPolicy = (options: ApplicationUrlPolicyOptions): ApplicationUrlPolicy => {
  const developmentOrigin = configuredDevelopmentOrigin(options.developmentRendererUrl)
  const packagedRendererPath = resolve(options.packagedRendererPath)
  return (candidateUrl) => {
    let url: URL
    try {
      url = new URL(candidateUrl)
    } catch {
      return false
    }
    if (
      developmentOrigin &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === developmentOrigin
    ) {
      return true
    }
    // `fileURLToPath` intentionally ignores search/hash.  Treating either as
    // equivalent would let an untrusted navigation inject renderer-visible
    // location state while still passing the exact-file check below.
    if (url.protocol !== 'file:' || url.search || url.hash) return false
    try {
      return resolve(fileURLToPath(url)) === packagedRendererPath
    } catch {
      return false
    }
  }
}

const isDevToolsShortcut = (input: ElectronKeyboardInput): boolean => {
  if (input.type !== 'keyDown') return false
  const key = input.key.toLowerCase()
  return key === 'f12' || Boolean((input.control || input.meta) && input.shift && (key === 'i' || key === 'j'))
}

export const installElectronWindowSecurityPolicy = (
  webContents: ElectronWebContentsSecurityTarget,
  session: ElectronSessionSecurityTarget,
  options: ElectronWindowSecurityPolicyOptions,
): void => {
  const isApplicationUrl = createApplicationUrlPolicy(options)
  const preventForeignNavigation = (event: ElectronNavigationEvent, url: string): void => {
    if (!isApplicationUrl(url)) event.preventDefault()
  }

  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Electron emits server redirects and subframe navigations on distinct,
  // cancellable events, so they must use the same allowlist as main-frame navigation.
  webContents.on('will-navigate', preventForeignNavigation)
  webContents.on('will-redirect', preventForeignNavigation)
  webContents.on('will-frame-navigate', preventForeignNavigation)
  webContents.on('will-attach-webview', (event) => event.preventDefault())
  webContents.on('before-input-event', (event, input) => {
    if (options.production && isDevToolsShortcut(input)) event.preventDefault()
  })

  registerFullscreenPolicy(webContents, session, {
    isApplicationUrl,
    ...(options.canFullscreenVideoPreview ? { authorize: options.canFullscreenVideoPreview } : {}),
  })
}
