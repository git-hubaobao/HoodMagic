import { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'

import type { ControlledArtifactPathResolver } from './migration/LegacyMigrationBackup'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u
const MEDIA_ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u
const VIDEO_EXTENSIONS = new Set(['.m4v', '.mkv', '.mov', '.mp4', '.webm'])
const MAXIMUM_INDEX_BYTES = 128 * 1024 * 1024
const MAXIMUM_MANIFEST_BYTES = 65_536

type JsonRecord = Record<string, unknown>

type ApplicationArtifactIndex = Readonly<{
  imageArtifacts: readonly JsonRecord[]
  tasks: readonly JsonRecord[]
  assets: readonly JsonRecord[]
}>

const record = (value: unknown): JsonRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : undefined

const records = (value: unknown): readonly JsonRecord[] =>
  Array.isArray(value) ? value.map(record).filter((item): item is JsonRecord => item !== undefined) : []

const string = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined)

const expectedSha256 = (artifact: GenerationArtifact): string | undefined => {
  const identity = artifact.contentIdentity.toLowerCase()
  if (SHA256_PATTERN.test(identity)) return identity
  const prefixed = /^sha256:([a-f0-9]{64})$/u.exec(identity)?.[1]
  if (prefixed) return prefixed
  return undefined
}

const canonicalImageArtifactId = (value: string): string | undefined => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (
    url.protocol !== 'hoodmagic-image:' ||
    url.hostname !== 'artifact' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    return undefined
  }
  const encoded = /^\/([^/]+)$/u.exec(url.pathname)?.[1]
  if (!encoded || /%2f|%5c/iu.test(encoded)) return undefined
  try {
    const id = decodeURIComponent(encoded)
    if (!id || id === '.' || id === '..' || id.includes('/') || id.includes('\\')) return undefined
    return `hoodmagic-image://artifact/${encodeURIComponent(id)}` === value ? id : undefined
  } catch {
    return undefined
  }
}

const canonicalMediaArtifactId = (value: string): string | undefined => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (
    url.protocol !== 'hoodmagic-media:' ||
    url.hostname !== 'artifact' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    return undefined
  }
  const id = /^\/([^/%]+)$/u.exec(url.pathname)?.[1]
  return id && MEDIA_ARTIFACT_ID_PATTERN.test(id) && `hoodmagic-media://artifact/${id}` === value ? id : undefined
}

const canonicalTextBlobId = (value: string): string | undefined => {
  const match = /^hoodmagic-text:\/\/content\/([a-f0-9]{64})$/u.exec(value)
  return match?.[1]
}

const isWithinRoot = (root: string, candidate: string): boolean => {
  const child = relative(root, candidate)
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

const canonicalOwnedFile = async (candidate: string, allowedRoots: readonly string[]): Promise<string | undefined> => {
  try {
    const absoluteCandidate = resolve(candidate)
    const info = await lstat(absoluteCandidate)
    if (!info.isFile() || info.isSymbolicLink()) return undefined
    const canonicalCandidate = await realpath(absoluteCandidate)
    for (const configuredRoot of allowedRoots) {
      const absoluteRoot = resolve(configuredRoot)
      const rootInfo = await lstat(absoluteRoot).catch(() => undefined)
      if (!rootInfo) continue
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) continue
      const canonicalRoot = await realpath(absoluteRoot).catch(() => undefined)
      if (canonicalRoot && isWithinRoot(canonicalRoot, canonicalCandidate)) return canonicalCandidate
    }
  } catch {
    return undefined
  }
  return undefined
}

const loadJsonRecord = async (path: string, maximumBytes: number): Promise<JsonRecord | undefined> => {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > maximumBytes) return undefined
    return record(JSON.parse(await readFile(path, 'utf8')) as unknown)
  } catch {
    return undefined
  }
}

const loadApplicationIndex = async (dataDirectory: string): Promise<ApplicationArtifactIndex> => {
  const data = await loadJsonRecord(join(dataDirectory, 'data.json'), MAXIMUM_INDEX_BYTES)
  const assetCache = record(data?.assetCache)
  return Object.freeze({
    imageArtifacts: records(data?.imageArtifacts),
    tasks: records(data?.tasks),
    assets: records(assetCache?.items),
  })
}

const imageCandidate = (
  index: ApplicationArtifactIndex,
  artifact: GenerationArtifact,
  artifactId: string,
  locatorUrl: string,
): string | undefined => {
  const expectedHash = expectedSha256(artifact)
  const owned = index.imageArtifacts.find(
    (item) =>
      item.id === artifactId &&
      item.fileUrl === locatorUrl &&
      (!expectedHash || string(item.contentHash)?.toLowerCase() === expectedHash),
  )
  const localAsset = index.assets.find(
    (item) =>
      item.id === artifactId &&
      item.assetType === 'Image' &&
      (item.assetUrl === locatorUrl || item.url === locatorUrl) &&
      (!expectedHash || string(item.contentHash)?.toLowerCase() === expectedHash),
  )
  return string(owned?.filePath) ?? string(localAsset?.localFilePath)
}

const videoCandidate = (
  index: ApplicationArtifactIndex,
  artifactId: string,
  locatorUrl: string,
): string | undefined => {
  const task = index.tasks.find((item) => item.id === artifactId && item.localFileUrl === locatorUrl)
  const asset = index.assets.find(
    (item) =>
      item.id === artifactId && item.assetType === 'Video' && (item.assetUrl === locatorUrl || item.url === locatorUrl),
  )
  const candidate = string(task?.localFilePath) ?? string(asset?.localFilePath)
  return candidate && VIDEO_EXTENSIONS.has(extname(candidate).toLowerCase()) ? candidate : undefined
}

const audioCandidate = async (
  dataDirectory: string,
  artifact: GenerationArtifact,
  artifactId: string,
): Promise<string | undefined> => {
  const manifestRoot = join(dataDirectory, 'generated-results', 'audio', 'manifests')
  const manifest = await loadJsonRecord(join(manifestRoot, `${artifactId}.json`), MAXIMUM_MANIFEST_BYTES)
  const contentHash = string(manifest?.contentHash)?.toLowerCase()
  const fileName = string(manifest?.fileName)
  const expectedHash = expectedSha256(artifact)
  if (
    manifest?.schemaVersion !== 1 ||
    manifest.id !== artifactId ||
    manifest.runId !== artifact.runId ||
    !contentHash ||
    !SHA256_PATTERN.test(contentHash) ||
    (expectedHash !== undefined && expectedHash !== contentHash) ||
    !fileName ||
    !fileName.startsWith(`${contentHash}.`) ||
    fileName.includes('/') ||
    fileName.includes('\\')
  ) {
    return undefined
  }
  return join(dataDirectory, 'generated-results', 'audio', 'content', fileName)
}

export const createControlledGenerationArtifactPathResolver = (
  dataDirectory: string,
): ControlledArtifactPathResolver => {
  const root = resolve(dataDirectory)
  const resolvePath: ControlledArtifactPathResolver = async (artifact) => {
    if (artifact.locator.kind !== 'controlled_local') return undefined
    const managed = parseManagedContentLocator(artifact.locator.url)
    if (managed) {
      const hash = managed.id.slice(0, 64)
      const metadata = artifact.metadata
      if (
        metadata.contentId !== managed.id ||
        metadata.sha256 !== hash ||
        expectedSha256(artifact) !== hash ||
        typeof metadata.mimeType !== 'string' ||
        !metadata.mimeType.startsWith(`${artifact.mediaKind}/`) ||
        !Number.isSafeInteger(metadata.sizeBytes) ||
        (metadata.sizeBytes as number) <= 0 ||
        (artifact.mediaKind === 'image'
          ? managed.presentation !== 'image'
          : artifact.mediaKind === 'text'
            ? managed.presentation !== 'original'
            : managed.presentation !== 'media')
      )
        return undefined
      const workbenchRoot = join(root, 'workbench')
      try {
        const parent = await lstat(workbenchRoot)
        if (!parent.isDirectory() || parent.isSymbolicLink()) return undefined
        const file = await canonicalOwnedFile(join(workbenchRoot, 'blobs', managed.id), [join(workbenchRoot, 'blobs')])
        if (!file || (await lstat(file)).size !== metadata.sizeBytes) return undefined
        const digest = createHash('sha256')
        for await (const chunk of createReadStream(file)) digest.update(chunk as Buffer)
        return digest.digest('hex') === hash ? file : undefined
      } catch {
        return undefined
      }
    }
    if (artifact.mediaKind === 'text') {
      const blobId = canonicalTextBlobId(artifact.locator.url)
      if (!blobId || expectedSha256(artifact) !== blobId) return undefined
      return canonicalOwnedFile(join(root, 'generation-v2', 'text-content', `${blobId}.txt`), [
        join(root, 'generation-v2', 'text-content'),
      ])
    }
    if (artifact.mediaKind === 'image') {
      const contentHash = /^hoodmagic-image:\/\/generation-content\/([a-f0-9]{64})$/u.exec(artifact.locator.url)?.[1]
      if (contentHash) {
        if (expectedSha256(artifact) !== contentHash || artifact.metadata.contentHash !== contentHash) return undefined
        try {
          const content = await new ManagedImageInputStore(root).resolve(contentHash)
          if (
            ['mimeType', 'width', 'height', 'sizeBytes'].some(
              (key) =>
                artifact.metadata[key] !== content.descriptor[key as 'mimeType' | 'width' | 'height' | 'sizeBytes'],
            )
          )
            return undefined
          return content.filePath
        } catch {
          return undefined
        }
      }
      const artifactId = canonicalImageArtifactId(artifact.locator.url)
      if (!artifactId) return undefined
      const candidate = imageCandidate(await loadApplicationIndex(root), artifact, artifactId, artifact.locator.url)
      return candidate
        ? canonicalOwnedFile(candidate, [
            join(root, 'generated-results', 'images'),
            join(root, 'image-artifacts'),
            join(root, 'local-assets'),
          ])
        : undefined
    }
    const artifactId = canonicalMediaArtifactId(artifact.locator.url)
    if (!artifactId) return undefined
    if (artifact.mediaKind === 'audio') {
      const candidate = await audioCandidate(root, artifact, artifactId)
      return candidate
        ? canonicalOwnedFile(candidate, [join(root, 'generated-results', 'audio', 'content')])
        : undefined
    }
    // Native video outputs live in the owned result store without a legacy task index.
    if (artifactId === artifact.id && expectedSha256(artifact)) {
      const directory = join(root, 'generated-results', 'videos')
      try {
        const names = (await readdir(directory)).filter(
          (name) =>
            VIDEO_EXTENSIONS.has(extname(name).toLowerCase()) && name.slice(0, -extname(name).length) === artifactId,
        )
        if (names.length === 1) {
          const native = await canonicalOwnedFile(join(directory, names[0]!), [directory])
          if (native) return native
        }
      } catch {
        /* Legacy index remains a supported controlled source. */
      }
    }
    const candidate = videoCandidate(await loadApplicationIndex(root), artifactId, artifact.locator.url)
    return candidate
      ? canonicalOwnedFile(candidate, [
          join(root, 'generated-results', 'videos'),
          join(root, 'generated-results'),
          join(root, 'local-assets'),
        ])
      : undefined
  }
  return async (artifact) => {
    const expected = expectedSha256(artifact)
    if (!expected || artifact.availability !== 'available') return undefined
    if (
      [artifact.metadata.sha256, artifact.metadata.contentHash].some(
        (value) => value !== undefined && value !== expected,
      )
    )
      return undefined
    const path = await resolvePath(artifact)
    if (!path) return undefined
    try {
      const digest = createHash('sha256')
      for await (const chunk of createReadStream(path)) digest.update(chunk as Buffer)
      return digest.digest('hex') === expected ? path : undefined
    } catch {
      return undefined
    }
  }
}

/** Content projection only: immutable locators and historical owner identities are retained. */
export async function readControlledGenerationTextArtifact(
  dataDirectory: string,
  artifact: GenerationArtifact,
): Promise<string | undefined> {
  if (artifact.mediaKind !== 'text' || artifact.availability !== 'available') return undefined
  if (artifact.locator.kind === 'inline_text') return artifact.locator.text
  const path = await createControlledGenerationArtifactPathResolver(dataDirectory)(artifact)
  if (!path || (await lstat(path)).size > 16 * 1024 * 1024) return undefined
  const bytes = await readFile(path)
  if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256(artifact)) return undefined
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}
