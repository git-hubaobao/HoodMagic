import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type {
  VideoAnnotationDocument,
  VideoAnnotationDocumentRef,
  VideoAnnotationFrame,
  VideoAnnotationObject,
} from '@hoodmagic/video-core'
import {
  isVideoAnnotationDescription,
  isVideoAnnotationEntryId,
  parseVideoOperationParameters,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { publishPreparedProjectFile } from '../workbench/projects/PreparedProjectFiles'
import { composeVideoAnnotationImage, validateVideoAnnotationObjects } from './videoAnnotationRendering'

export type PortableAnnotationFrame = Readonly<{
  entryId?: string
  description?: string
  timestamp: number
  requestedTimestamp: number
  width: number
  height: number
  durationSeconds: number
  contentHash: string
  renderedContentHash?: string
  objects: readonly VideoAnnotationObject[]
}>
export type PortableVideoAnnotation = Readonly<{
  schemaVersion: 1 | 2
  sourceRevision: string
  version: number
  durationSeconds: number
  frames: readonly PortableAnnotationFrame[]
  editRange?: { startSeconds: number; endSeconds: number }
}>
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
const invalid = (): never => {
  throw new Error('Portable video annotation content is invalid. No editor document was published.')
}

export function parsePortableVideoAnnotation(value: unknown): PortableVideoAnnotation {
  if (
    !record(value) ||
    (value.schemaVersion !== 1 && value.schemaVersion !== 2) ||
    !sha(value.sourceRevision) ||
    !Number.isSafeInteger(value.version) ||
    Number(value.version) < 1 ||
    !finite(value.durationSeconds) ||
    value.durationSeconds <= 0 ||
    !Array.isArray(value.frames) ||
    value.frames.length > 30 ||
    Object.keys(value).some(
      (key) => !['schemaVersion', 'sourceRevision', 'version', 'durationSeconds', 'frames', 'editRange'].includes(key),
    )
  )
    return invalid()
  const range = parseVideoOperationParameters({ editRange: value.editRange })
  if (!range || (range.editRange && range.editRange.endSeconds > value.durationSeconds)) return invalid()
  const durationSeconds = value.durationSeconds
  const entries = new Set<string>()
  const frames = value.frames.map((frame): PortableAnnotationFrame => {
    if (
      !record(frame) ||
      Object.keys(frame).some(
        (key) =>
          ![
            'entryId',
            'description',
            'timestamp',
            'requestedTimestamp',
            'width',
            'height',
            'durationSeconds',
            'contentHash',
            'renderedContentHash',
            'objects',
          ].includes(key),
      ) ||
      !sha(frame.contentHash) ||
      (frame.renderedContentHash !== undefined && !sha(frame.renderedContentHash)) ||
      !finite(frame.timestamp) ||
      !finite(frame.requestedTimestamp) ||
      frame.timestamp < 0 ||
      frame.requestedTimestamp < 0 ||
      frame.timestamp > durationSeconds ||
      frame.requestedTimestamp > durationSeconds ||
      frame.durationSeconds !== value.durationSeconds ||
      !Number.isSafeInteger(frame.width) ||
      !Number.isSafeInteger(frame.height) ||
      Number(frame.width) < 1 ||
      Number(frame.height) < 1 ||
      Number(frame.width) * Number(frame.height) > 100_000_000
    )
      return invalid()
    const entryId =
      frame.entryId ??
      `frame-${hash(JSON.stringify({ sourceRevision: value.sourceRevision, timestamp: frame.timestamp }))}`
    const description = frame.description ?? ''
    if (
      !isVideoAnnotationEntryId(entryId) ||
      !isVideoAnnotationDescription(description) ||
      entries.has(entryId) ||
      (value.schemaVersion === 2 && (frame.entryId === undefined || frame.description === undefined))
    )
      return invalid()
    entries.add(entryId)
    return {
      ...(value.schemaVersion === 2 ? { entryId, description } : {}),
      timestamp: frame.timestamp,
      requestedTimestamp: frame.requestedTimestamp,
      width: Number(frame.width),
      height: Number(frame.height),
      durationSeconds: value.durationSeconds as number,
      contentHash: frame.contentHash,
      ...(frame.renderedContentHash ? { renderedContentHash: frame.renderedContentHash as string } : {}),
      objects: validateVideoAnnotationObjects(frame.objects),
    }
  })
  return {
    schemaVersion: value.schemaVersion,
    sourceRevision: value.sourceRevision,
    version: Number(value.version),
    durationSeconds: value.durationSeconds,
    frames,
    ...(range.editRange ? { editRange: range.editRange } : {}),
  }
}

/** No file path or transport URL from the package is used. Content is looked up by its verified hash. */
export async function installPortableVideoAnnotation(input: {
  payload: unknown
  sourceAssetId: string
  sourceFilePath: string
  directory: string
  readOriginalFrame(contentHash: string): Promise<Uint8Array>
}): Promise<VideoAnnotationDocumentRef> {
  const payload = parsePortableVideoAnnotation(input.payload)
  const source = parseVideoOperationParameters({
    primarySource: { kind: 'asset', assetId: input.sourceAssetId },
  })?.primarySource
  if (!source) return invalid()
  const originalBytes = await readBoundedRegularFile(input.sourceFilePath, 200 * 1024 * 1024)
  if (hash(originalBytes) !== payload.sourceRevision) return invalid()
  const facts = await inspectVideoInputFile(input.sourceFilePath, 'Video')
  if (!finite(facts.durationSeconds) || Math.abs(facts.durationSeconds - payload.durationSeconds) > 0.01)
    return invalid()
  const keyframes: VideoAnnotationDocument['keyframes'][number][] = []
  for (const item of payload.frames) {
    const bytes = await input.readOriginalFrame(item.contentHash)
    if (bytes.byteLength > 64 * 1024 * 1024 || hash(bytes) !== item.contentHash) return invalid()
    const metadata = await sharp(bytes, { limitInputPixels: 100_000_000, failOn: 'error' }).metadata()
    if (metadata.format !== 'png' || metadata.width !== item.width || metadata.height !== item.height) return invalid()
    const id = hash(
      JSON.stringify({
        source,
        revision: payload.sourceRevision,
        timestamp: Math.min(item.requestedTimestamp, Math.max(0, payload.durationSeconds - 0.05)),
      }),
    )
    const frame: VideoAnnotationFrame = {
      id,
      sourceRevision: payload.sourceRevision,
      timestamp: item.timestamp,
      requestedTimestamp: item.requestedTimestamp,
      width: item.width,
      height: item.height,
      durationSeconds: item.durationSeconds,
      previewUrl: `hoodmagic-image://generation-content/${item.contentHash}`,
    }
    await publishPreparedProjectFile(input.directory, join(input.directory, 'images', `${item.contentHash}.png`), {
      bytes,
    })
    await publishPreparedProjectFile(input.directory, join(input.directory, 'frames', `${id}.json`), {
      bytes: Buffer.from(JSON.stringify({ source, frame, assetId: `video-annotation-${item.contentHash}` })),
    })
    if (item.renderedContentHash) {
      const rendered = await input.readOriginalFrame(item.renderedContentHash)
      if (rendered.byteLength > 64 * 1024 * 1024 || hash(rendered) !== item.renderedContentHash) return invalid()
      const metadata = await sharp(rendered, { limitInputPixels: 100_000_000, failOn: 'error' }).metadata()
      if (metadata.format !== 'png' || metadata.width !== item.width || metadata.height !== item.height)
        return invalid()
      await publishPreparedProjectFile(
        input.directory,
        join(input.directory, 'images', `${item.renderedContentHash}.png`),
        { bytes: rendered },
      )
      // Imported rendered pixels are not authoritative over the raw frame/vectors.
      // Rebuild once with our renderer before installing the local cache.
      const composed = await composeVideoAnnotationImage(bytes, item.objects, item.width, item.height)
      const composedHash = hash(composed)
      await publishPreparedProjectFile(input.directory, join(input.directory, 'images', `${composedHash}.png`), {
        bytes: composed,
      })
      const exportKey = hash(
        JSON.stringify({
          sourceRevision: payload.sourceRevision,
          original: `video-annotation-${item.contentHash}`,
          objects: item.objects,
          renderer: 2,
        }),
      )
      await publishPreparedProjectFile(input.directory, join(input.directory, 'exports', `${exportKey}.json`), {
        bytes: Buffer.from(JSON.stringify({ assetId: `video-annotation-${composedHash}` })),
      })
    }
    keyframes.push({
      entryId:
        item.entryId ??
        `frame-${hash(JSON.stringify({ sourceRevision: payload.sourceRevision, timestamp: item.timestamp }))}`,
      description: item.description ?? '',
      frame,
      objects: [...item.objects],
    })
  }
  keyframes.sort((a, b) => a.frame.timestamp - b.frame.timestamp)
  const base = {
    schemaVersion: 2 as const,
    source,
    keyframes,
    ...(payload.editRange ? { editRange: payload.editRange } : {}),
  }
  const reference: VideoAnnotationDocumentRef = {
    id: hash(JSON.stringify({ ...base, version: payload.version })),
    version: payload.version,
    sourceRevision: payload.sourceRevision,
  }
  await publishPreparedProjectFile(input.directory, join(input.directory, 'documents', `${reference.id}.json`), {
    bytes: Buffer.from(JSON.stringify({ ...base, reference })),
  })
  return reference
}
