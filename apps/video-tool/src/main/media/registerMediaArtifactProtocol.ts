import { createReadStream, type ReadStream, type Stats } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { isControlledMediaRecoveryQuery } from './ControlledMediaResourceUrl'

type MaybePromise<T> = T | Promise<T>

export type MediaArtifactLocation = Readonly<{
  filePath: string
  mimeType: string
}>

export type MediaArtifactProtocolHandler = (request: Request) => Promise<Response>

export type MediaArtifactProtocolRegistrar = Readonly<{
  allowedRootDirectories: readonly string[]
  resolve(artifactId: string): MaybePromise<MediaArtifactLocation | undefined>
  /** Runs only after canonical source containment; derived output is validated again. */
  preparePreview?(artifact: MediaArtifactLocation): Promise<MediaArtifactLocation>
  handle(scheme: 'hoodmagic-media', handler: MediaArtifactProtocolHandler): void
  fileSystem?: Partial<{
    createReadStream(path: string, options: Readonly<{ start?: number; end?: number }>): ReadStream
    lstat(path: string): Promise<Stats>
    realpath(path: string): Promise<string>
  }>
}>

type ByteRange = Readonly<{
  start: number
  end: number
}>

const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u
const MEDIA_MIME_TYPE_PATTERN = /^(?:audio|video)\/[A-Za-z0-9][A-Za-z0-9.+-]*$/u

const emptyResponse = (status: number, headers?: HeadersInit): Response =>
  new Response(null, { status, ...(headers === undefined ? {} : { headers }) })

const parseArtifactId = (requestUrl: string): string | undefined => {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return undefined
  }

  if (
    url.protocol !== 'hoodmagic-media:' ||
    url.hostname !== 'artifact' ||
    url.username !== '' ||
    url.password !== '' ||
    url.port !== '' ||
    !isControlledMediaRecoveryQuery(url.search) ||
    url.hash !== ''
  ) {
    return undefined
  }

  const match = /^\/([^/]+)$/u.exec(url.pathname)
  const encodedId = match?.[1]
  if (!encodedId || encodedId.includes('%')) return undefined
  return ARTIFACT_ID_PATTERN.test(encodedId) ? encodedId : undefined
}

const isWithinRoot = (rootDirectory: string, filePath: string): boolean => {
  const pathFromRoot = relative(rootDirectory, filePath)
  return pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot)
}

const parseRange = (value: string, size: number): ByteRange | 'malformed' | 'unsatisfiable' => {
  if (!value.startsWith('bytes=') || value.includes(',')) return 'malformed'
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value)
  if (!match || (match[1] === '' && match[2] === '')) return 'malformed'

  if (match[1] === '') {
    const suffixLength = Number(match[2])
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0 || size === 0) {
      return 'unsatisfiable'
    }
    return { start: Math.max(0, size - suffixLength), end: size - 1 }
  }

  const start = Number(match[1])
  const requestedEnd = match[2] === '' ? size - 1 : Number(match[2])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || requestedEnd < start || start >= size) {
    return 'unsatisfiable'
  }
  return { start, end: Math.min(requestedEnd, size - 1) }
}

export const toControlledMediaArtifactUrl = (artifactId: string): string => {
  if (!ARTIFACT_ID_PATTERN.test(artifactId)) {
    throw new TypeError('Media artifact ID must contain only 1-128 ASCII letters, digits, underscores, or hyphens.')
  }
  return `hoodmagic-media://artifact/${artifactId}`
}

export const registerMediaArtifactProtocol = (registrar: MediaArtifactProtocolRegistrar): void => {
  if (registrar.allowedRootDirectories.length === 0) {
    throw new TypeError('At least one media artifact root directory is required.')
  }

  const fileSystem = {
    createReadStream: registrar.fileSystem?.createReadStream ?? createReadStream,
    lstat: registrar.fileSystem?.lstat ?? lstat,
    realpath: registrar.fileSystem?.realpath ?? realpath,
  }
  let rootDirectories: Promise<readonly string[]> | undefined
  const resolveRootDirectories = (): Promise<readonly string[]> => {
    if (rootDirectories) return rootDirectories
    const resolution = Promise.all(
      registrar.allowedRootDirectories.map(async (directory): Promise<string | undefined> => {
        try {
          const configuredDirectory = resolve(directory)
          const info = await fileSystem.lstat(configuredDirectory)
          return info.isDirectory() && !info.isSymbolicLink() ? fileSystem.realpath(configuredDirectory) : undefined
        } catch {
          return undefined
        }
      }),
    ).then((directories) => {
      const validDirectories = directories.filter((directory): directory is string => directory !== undefined)
      if (validDirectories.length !== registrar.allowedRootDirectories.length) rootDirectories = undefined
      return validDirectories
    })
    rootDirectories = resolution
    return resolution
  }

  const validateLocation = async (artifact: MediaArtifactLocation) => {
    if (!MEDIA_MIME_TYPE_PATTERN.test(artifact.mimeType)) return undefined
    const requestedPath = resolve(artifact.filePath),
      requestedInfo = await fileSystem.lstat(requestedPath)
    if (!requestedInfo.isFile() || requestedInfo.isSymbolicLink()) return undefined
    const [allowedRoots, canonicalPath] = await Promise.all([
      resolveRootDirectories(),
      fileSystem.realpath(requestedPath),
    ])
    if (!allowedRoots.some((root) => isWithinRoot(root, canonicalPath))) return undefined
    const canonicalInfo = await fileSystem.lstat(canonicalPath)
    return canonicalInfo.isFile() && !canonicalInfo.isSymbolicLink() ? { canonicalPath, canonicalInfo } : undefined
  }

  registrar.handle('hoodmagic-media', async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return emptyResponse(405, { allow: 'GET, HEAD' })
    }

    const artifactId = parseArtifactId(request.url)
    if (!artifactId) return emptyResponse(400)

    try {
      let artifact = await registrar.resolve(artifactId)
      if (!artifact || !MEDIA_MIME_TYPE_PATTERN.test(artifact.mimeType)) {
        return emptyResponse(404)
      }

      let location = await validateLocation(artifact)
      if (!location) return emptyResponse(404)
      if (registrar.preparePreview) {
        artifact = await registrar.preparePreview({ ...artifact, filePath: location.canonicalPath })
        location = await validateLocation(artifact)
        if (!location) return emptyResponse(404)
      }
      const { canonicalPath, canonicalInfo } = location

      const size = canonicalInfo.size
      const commonHeaders: Record<string, string> = {
        'accept-ranges': 'bytes',
        'cache-control': 'private, no-store',
        'content-type': artifact.mimeType,
        'x-content-type-options': 'nosniff',
      }
      const rangeHeader = request.headers.get('range')
      if (rangeHeader !== null) {
        const range = parseRange(rangeHeader, size)
        if (range === 'malformed') return emptyResponse(400)
        if (range === 'unsatisfiable') {
          return emptyResponse(416, {
            ...commonHeaders,
            'content-range': `bytes */${size}`,
          })
        }

        const contentLength = range.end - range.start + 1
        const headers = {
          ...commonHeaders,
          'content-length': String(contentLength),
          'content-range': `bytes ${range.start}-${range.end}/${size}`,
        }
        if (request.method === 'HEAD') return emptyResponse(206, headers)
        const stream = fileSystem.createReadStream(canonicalPath, { start: range.start, end: range.end })
        return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: 206, headers })
      }

      const headers = { ...commonHeaders, 'content-length': String(size) }
      if (request.method === 'HEAD') return emptyResponse(200, headers)
      const stream = fileSystem.createReadStream(canonicalPath, {})
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: 200, headers })
    } catch {
      return emptyResponse(404)
    }
  })
}
