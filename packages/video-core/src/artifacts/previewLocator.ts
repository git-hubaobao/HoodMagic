export type PreviewLocator =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{
      kind: 'url'
      url: string
      source: 'local' | 'cache' | 'remote' | 'snapshot'
    }>
  | Readonly<{ kind: 'unavailable'; reason: PreviewUnavailableReason }>

export type PreviewUnavailableReason =
  | 'no_output_locator'
  | 'output_not_available'
  | 'unsupported_scheme'
  | 'invalid_locator'

export type ControlledPreviewOrigin = Readonly<{
  scheme: string
  host: string
}>

export type PreviewProtocolPolicy = Readonly<{
  controlledOrigins: readonly ControlledPreviewOrigin[]
  remoteSchemes: readonly string[]
}>

export type ArtifactPreviewInput = Readonly<{
  text?: string
  localUrl?: string
  cacheUrl?: string
  remoteUrl?: string
  snapshotUrl?: string
  remoteAvailable?: boolean
}>

export const DEFAULT_PREVIEW_PROTOCOL_POLICY: PreviewProtocolPolicy = Object.freeze({
  controlledOrigins: Object.freeze([
    Object.freeze({ scheme: 'hoodmagic-image:', host: 'artifact' }),
    Object.freeze({ scheme: 'hoodmagic-image:', host: 'cache' }),
    Object.freeze({ scheme: 'hoodmagic-image:', host: 'generation-content' }),
    Object.freeze({ scheme: 'hoodmagic-image:', host: 'workbench' }),
    Object.freeze({ scheme: 'hoodmagic-media:', host: 'artifact' }),
    Object.freeze({ scheme: 'hoodmagic-media:', host: 'cache' }),
    Object.freeze({ scheme: 'hoodmagic-media:', host: 'workbench' }),
  ]),
  remoteSchemes: Object.freeze(['https:', 'http:']),
})

type UrlClass = 'controlled' | 'remote'

const canonicalSchemes = (schemes: readonly string[]): Set<string> =>
  new Set(schemes.map((scheme) => scheme.trim().toLowerCase()))

const hasUnsafePathSegment = (url: URL): boolean => {
  try {
    return url.pathname.split('/').some((segment) => {
      const decoded = decodeURIComponent(segment)
      return decoded === '.' || decoded === '..' || decoded.includes('\\')
    })
  } catch {
    return true
  }
}

const hasUnsafeRawPathSegment = (value: string): boolean => {
  try {
    const path = value.split(/[?#]/u, 1)[0] ?? ''
    return path.split('/').some((segment) => {
      const decoded = decodeURIComponent(segment)
      return decoded === '.' || decoded === '..' || decoded.includes('\\')
    })
  } catch {
    return true
  }
}

const isGenerationContentLocator = (url: URL): boolean =>
  url.protocol.toLowerCase() === 'hoodmagic-image:' &&
  url.hostname.toLowerCase() === 'generation-content' &&
  url.port.length === 0 &&
  url.search.length === 0 &&
  url.hash.length === 0 &&
  /^\/[a-f0-9]{64}$/u.test(url.pathname)

/** Workbench previews are content-addressed originals, never arbitrary local paths. */
const isWorkbenchContentLocator = (url: URL): boolean =>
  !url.port &&
  !url.search &&
  !url.hash &&
  (url.protocol === 'hoodmagic-image:'
    ? /^\/[a-f0-9]{64}\.(?:png|jpg|jpeg|webp|gif)$/u.test(url.pathname)
    : url.protocol === 'hoodmagic-media:' &&
      /^\/[a-f0-9]{64}\.(?:mp4|mov|webm|mp3|wav|flac|ogg|m4a|aac|opus)$/u.test(url.pathname))

const isAllowedControlledOrigin = (url: URL, policy: PreviewProtocolPolicy): boolean =>
  policy.controlledOrigins.some(
    (origin) =>
      origin.scheme.trim().toLowerCase() === url.protocol.toLowerCase() &&
      origin.host.trim().toLowerCase() === url.hostname.toLowerCase(),
  )

const parseAllowedUrl = (
  value: string | undefined,
  expected: UrlClass,
  policy: PreviewProtocolPolicy,
): string | undefined => {
  if (typeof value !== 'string' || !value.trim()) return undefined
  if (hasUnsafeRawPathSegment(value.trim())) return undefined
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return undefined
  }
  if (url.username || url.password || hasUnsafePathSegment(url)) return undefined

  const remoteSchemes = canonicalSchemes(policy.remoteSchemes)
  if (expected === 'controlled') {
    if (!isAllowedControlledOrigin(url, policy)) return undefined
    if (url.hostname === 'workbench' && !isWorkbenchContentLocator(url)) return undefined
    if (
      url.protocol.toLowerCase() === 'hoodmagic-image:' &&
      url.hostname.toLowerCase() === 'generation-content' &&
      !isGenerationContentLocator(url)
    ) {
      return undefined
    }
  } else {
    if (!remoteSchemes.has(url.protocol.toLowerCase()) || !url.hostname) return undefined
  }
  return url.toString()
}

const hasAnyLocator = (input: ArtifactPreviewInput): boolean =>
  [input.localUrl, input.cacheUrl, input.remoteUrl, input.snapshotUrl].some(
    (value) => typeof value === 'string' && Boolean(value.trim()),
  )

export const resolveArtifactPreview = (
  input: ArtifactPreviewInput,
  policy: PreviewProtocolPolicy = DEFAULT_PREVIEW_PROTOCOL_POLICY,
): PreviewLocator => {
  const text = input.text?.trim()
  if (text) return { kind: 'text', text }

  const candidates = [
    ['local', parseAllowedUrl(input.localUrl, 'controlled', policy)],
    ['cache', parseAllowedUrl(input.cacheUrl, 'controlled', policy)],
    ['remote', input.remoteAvailable === false ? undefined : parseAllowedUrl(input.remoteUrl, 'remote', policy)],
    [
      'snapshot',
      parseAllowedUrl(input.snapshotUrl, 'controlled', policy) ?? parseAllowedUrl(input.snapshotUrl, 'remote', policy),
    ],
  ] as const

  for (const [source, url] of candidates) {
    if (url) return { kind: 'url', url, source }
  }

  if (!hasAnyLocator(input)) {
    return {
      kind: 'unavailable',
      reason: input.remoteAvailable === false ? 'output_not_available' : 'no_output_locator',
    }
  }
  return { kind: 'unavailable', reason: 'unsupported_scheme' }
}
