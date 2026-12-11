import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'

import type { ImageArtifact } from '@hoodmagic/image-core'

import { isControlledMediaRecoveryQuery } from '../media/ControlledMediaResourceUrl'
import { isRetainedLocalPromotedImageArtifact } from './imageReferenceStagingValidation'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from './validateImageBinary'

type MaybePromise<T> = T | Promise<T>

export type ImageArtifactProtocolHandler = (request: Request) => Promise<Response>

export type ImageArtifactProtocolRegistrar = {
  rootDirectory: string
  additionalRootDirectories?: readonly string[]
  handle(scheme: 'hoodmagic-image', handler: ImageArtifactProtocolHandler): void
  fileSystem?: Partial<{
    lstat(path: string): Promise<Stats>
    readFile(path: string): Promise<Buffer>
    realpath(path: string): Promise<string>
  }>
}

/**
 * Main-private, already-contained content-addressed image bytes. The protocol
 * still independently verifies this payload before it becomes renderer-visible.
 */
export type NativeImageContent = Readonly<{
  contentHash: string
  mimeType: ImageArtifact['mimeType']
  sizeBytes: number
  bytes: Uint8Array
}>

export type ImageArtifactProtocolOptions = Readonly<{
  lookupNativeContent?(contentHash: string): MaybePromise<NativeImageContent | undefined>
  lookupStagedPreview?(
    referenceId: string,
  ): MaybePromise<Readonly<{ bytes: Uint8Array; mimeType: 'image/webp' }> | undefined>
}>

type ByteRange = {
  start: number
  end: number
}

const UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const OWNED_ARTIFACT_PATTERN = new RegExp(`^${UUID_SOURCE}\\.(png|jpg|webp)$`, 'i')
const SHA256_PATTERN = /^[a-f0-9]{64}$/u

const extensionForMime = (mimeType: ImageArtifact['mimeType']): 'png' | 'jpg' | 'webp' =>
  mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp'

const emptyResponse = (status: number, headers?: HeadersInit): Response =>
  new Response(null, { status, ...(headers !== undefined ? { headers } : {}) })

export const toControlledImageArtifactUrl = (artifactId: string): string => {
  if (typeof artifactId !== 'string' || artifactId.length === 0) {
    throw new TypeError('Image artifact ID must be a non-empty string.')
  }
  return `hoodmagic-image://artifact/${encodeURIComponent(artifactId)}`
}

export const toControlledStagedImagePreviewUrl = (referenceId: string): string =>
  `hoodmagic-image://staged-reference/${referenceId}`

type ControlledImageLocator =
  | Readonly<{ kind: 'artifact'; artifactId: string }>
  | Readonly<{ kind: 'generation_content'; contentHash: string }>
  | Readonly<{ kind: 'staged_reference'; referenceId: string }>

const parseControlledImageLocator = (requestUrl: string): ControlledImageLocator | undefined => {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return undefined
  }
  if (
    url.protocol !== 'hoodmagic-image:' ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.port.length > 0 ||
    !isControlledMediaRecoveryQuery(url.search) ||
    url.hash.length > 0
  ) {
    return undefined
  }
  if (url.hostname === 'staged-reference') {
    // No paths, query parameters (including recovery/cache busters), or alternate encodings.
    const match = new RegExp(`^/(${UUID_SOURCE})$`).exec(url.pathname)
    return match?.[1] && !url.search ? Object.freeze({ kind: 'staged_reference', referenceId: match[1] }) : undefined
  }
  if (url.hostname === 'generation-content') {
    const match = /^\/([a-f0-9]{64})$/u.exec(url.pathname)
    return match?.[1] && SHA256_PATTERN.test(match[1])
      ? Object.freeze({ kind: 'generation_content', contentHash: match[1] })
      : undefined
  }
  if (url.hostname !== 'artifact') return undefined
  const match = /^\/([^/]+)$/.exec(url.pathname)
  const encodedId = match?.[1]
  if (!encodedId || /%2f|%5c/i.test(encodedId)) return undefined
  try {
    const artifactId = decodeURIComponent(encodedId)
    if (
      artifactId.length === 0 ||
      artifactId === '.' ||
      artifactId === '..' ||
      artifactId.includes('/') ||
      artifactId.includes('\\')
    ) {
      return undefined
    }
    return Object.freeze({ kind: 'artifact', artifactId })
  } catch {
    return undefined
  }
}

const bytesResponse = (request: Request, bytes: Uint8Array, mimeType: ImageArtifact['mimeType']): Response => {
  const commonHeaders: Record<string, string> = {
    'accept-ranges': 'bytes',
    'content-type': mimeType,
    'cache-control': 'private, no-store',
  }
  const rangeValue = request.headers.get('range')
  if (rangeValue !== null) {
    const range = parseRange(rangeValue, bytes.byteLength)
    if (range === 'malformed') return emptyResponse(400)
    if (range === 'unsatisfiable') {
      return emptyResponse(416, { ...commonHeaders, 'content-range': `bytes */${bytes.byteLength}` })
    }
    const length = range.end - range.start + 1
    const headers = {
      ...commonHeaders,
      'content-length': String(length),
      'content-range': `bytes ${range.start}-${range.end}/${bytes.byteLength}`,
    }
    return request.method === 'HEAD'
      ? emptyResponse(206, headers)
      : new Response(bytes.subarray(range.start, range.end + 1), { status: 206, headers })
  }
  const headers = { ...commonHeaders, 'content-length': String(bytes.byteLength) }
  return request.method === 'HEAD' ? emptyResponse(200, headers) : new Response(bytes, { status: 200, headers })
}

const verifyNativeImageContent = async (
  expectedContentHash: string,
  value: NativeImageContent | undefined,
): Promise<Readonly<{ bytes: Uint8Array; mimeType: ImageArtifact['mimeType'] }> | undefined> => {
  if (
    !value ||
    value.contentHash !== expectedContentHash ||
    !SHA256_PATTERN.test(value.contentHash) ||
    (value.mimeType !== 'image/png' && value.mimeType !== 'image/jpeg' && value.mimeType !== 'image/webp') ||
    !Number.isSafeInteger(value.sizeBytes) ||
    value.sizeBytes <= 0 ||
    !(value.bytes instanceof Uint8Array) ||
    value.bytes.byteLength !== value.sizeBytes
  ) {
    return undefined
  }
  try {
    const validated = await validateImageBinary(value.bytes, {
      maxBytes: MAX_IMAGE_BINARY_BYTES,
      expectedMimeType: value.mimeType,
    })
    if (
      validated.sizeBytes !== value.sizeBytes ||
      createHash('sha256').update(validated.bytes).digest('hex') !== expectedContentHash
    ) {
      return undefined
    }
    return Object.freeze({ bytes: validated.bytes, mimeType: validated.mimeType })
  } catch {
    return undefined
  }
}

const parseRange = (value: string, size: number): ByteRange | 'malformed' | 'unsatisfiable' => {
  if (!value.startsWith('bytes=') || value.includes(',')) return 'malformed'
  const match = /^bytes=(\d*)-(\d*)$/.exec(value)
  if (!match || (match[1] === '' && match[2] === '')) return 'malformed'
  const first = match[1]
  const second = match[2]
  if (first === '') {
    const suffix = Number(second)
    if (!Number.isSafeInteger(suffix) || suffix <= 0 || size <= 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(first)
  const requestedEnd = second === '' ? size - 1 : Number(second)
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start < 0 ||
    requestedEnd < start ||
    start >= size
  ) {
    return 'unsatisfiable'
  }
  return { start, end: Math.min(requestedEnd, size - 1) }
}

export const registerImageArtifactProtocol = (
  registrar: ImageArtifactProtocolRegistrar,
  lookupArtifact: (artifactId: string) => MaybePromise<ImageArtifact | undefined>,
  options: ImageArtifactProtocolOptions = {},
): void => {
  const fileSystem = {
    lstat: registrar.fileSystem?.lstat ?? lstat,
    readFile: registrar.fileSystem?.readFile ?? readFile,
    realpath: registrar.fileSystem?.realpath ?? realpath,
  }
  const configuredRootDirectories = [registrar.rootDirectory, ...(registrar.additionalRootDirectories ?? [])].map(
    (directory) => resolve(directory),
  )
  let canonicalRootDirectories: Promise<ReadonlySet<string>> | undefined
  const resolveCanonicalRootDirectories = (): Promise<ReadonlySet<string>> => {
    if (canonicalRootDirectories) return canonicalRootDirectories
    const resolution = Promise.all(
      configuredRootDirectories.map(async (directory): Promise<string | undefined> => {
        try {
          const configuredInfo = await fileSystem.lstat(directory)
          if (!configuredInfo.isDirectory() || configuredInfo.isSymbolicLink()) return undefined
          return fileSystem.realpath(directory)
        } catch {
          return undefined
        }
      }),
    ).then((directories) => {
      const validDirectories = directories.filter((directory): directory is string => directory !== undefined)
      if (validDirectories.length !== configuredRootDirectories.length) canonicalRootDirectories = undefined
      return new Set(validDirectories)
    })
    canonicalRootDirectories = resolution
    return resolution
  }

  registrar.handle('hoodmagic-image', async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return emptyResponse(405, { allow: 'GET, HEAD' })
    }
    const locator = parseControlledImageLocator(request.url)
    if (!locator) return emptyResponse(400)

    try {
      if (locator.kind === 'staged_reference') {
        const preview = await options.lookupStagedPreview?.(locator.referenceId)
        return preview ? bytesResponse(request, preview.bytes, preview.mimeType) : emptyResponse(404)
      }
      if (locator.kind === 'generation_content') {
        const verified = await verifyNativeImageContent(
          locator.contentHash,
          await options.lookupNativeContent?.(locator.contentHash),
        )
        return verified ? bytesResponse(request, verified.bytes, verified.mimeType) : emptyResponse(404)
      }
      const artifact = await lookupArtifact(locator.artifactId)
      if (!artifact || artifact.id !== locator.artifactId) return emptyResponse(404)
      const requestedPath = resolve(artifact.filePath)
      const fileName = basename(requestedPath)
      const expectedName = `${artifact.id}.${extensionForMime(artifact.mimeType)}`
      const localPromotion = isRetainedLocalPromotedImageArtifact(artifact)
      if (fileName !== expectedName || (!OWNED_ARTIFACT_PATTERN.test(fileName) && !localPromotion)) {
        return emptyResponse(404)
      }

      const requestedInfo = await fileSystem.lstat(requestedPath)
      if (!requestedInfo.isFile() || requestedInfo.isSymbolicLink()) return emptyResponse(404)
      const [rootDirectories, filePath] = await Promise.all([
        resolveCanonicalRootDirectories(),
        fileSystem.realpath(requestedPath),
      ])
      if (
        !rootDirectories.has(dirname(filePath)) ||
        basename(filePath) !== expectedName ||
        (!OWNED_ARTIFACT_PATTERN.test(basename(filePath)) && !localPromotion)
      ) {
        return emptyResponse(404)
      }
      // A retained local promotion must remain at its catalog path, including
      // regular roots whose ancestors may have been redirected by a junction.
      const normalize = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
      if (localPromotion && normalize(filePath) !== normalize(requestedPath)) return emptyResponse(404)
      const canonicalInfo = await fileSystem.lstat(filePath)
      if (!canonicalInfo.isFile() || canonicalInfo.isSymbolicLink()) return emptyResponse(404)

      const bytes = await fileSystem.readFile(filePath)
      if (
        bytes.byteLength !== artifact.sizeBytes ||
        createHash('sha256').update(bytes).digest('hex') !== artifact.contentHash
      ) {
        return emptyResponse(404)
      }

      if (localPromotion) {
        const validated = await validateImageBinary(bytes, {
          maxBytes: MAX_IMAGE_BINARY_BYTES,
          expectedMimeType: artifact.mimeType,
        })
        if (
          (artifact.width !== undefined && artifact.width !== validated.width) ||
          (artifact.height !== undefined && artifact.height !== validated.height)
        )
          return emptyResponse(404)
      }

      return bytesResponse(request, bytes, artifact.mimeType)
    } catch {
      return emptyResponse(404)
    }
  })
}
