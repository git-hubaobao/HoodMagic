import { createHash } from 'node:crypto'
import { mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient, WorkflowTextVideoAttachment } from '@hoodmagic/video-core'
import { sanitizeTextAttachments } from '@hoodmagic/video-core'
import type { GoogleImageVideoInput } from '../../shared/ipc/googleImageVideoInputs'
import { ManagedTextMediaInputStore } from '../features/generation/text/ManagedTextMediaInputStore'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import {
  canonicalYoutubeVideo,
  decodeGoogleVideoFile,
  GoogleFilesProvider,
  type GoogleVideoFile,
  googleFilesRoot,
} from './GoogleFilesProvider'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Contracts'

type Binding = MainOnlyResolvedProviderRuntimeBinding
type VideoSourceStore = {
  put(kind: 'video', bytes: Uint8Array, name: string, mimeType?: string): Promise<WorkflowTextVideoAttachment>
  read(source: WorkflowTextVideoAttachment, signal?: AbortSignal): Promise<Uint8Array>
}
type Row = {
  id: string
  scope: string
  modelConfigId: string
  kind: 'youtube' | 'file'
  label: string
  status: GoogleImageVideoInput['status']
  createdAt: string
  youtube?: string
  source?: WorkflowTextVideoAttachment
  file?: GoogleVideoFile
}
type Expected = Readonly<{ providerConnectionId: string; apiKey: string; baseUrl: string }>
const uuid = (input: string) => {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(input))
    throw Error('Invalid video input receipt.')
  return input
}
export const googleImageVideoBinding = (binding: Binding) => {
  if (
    binding.providerDefinitionId !== 'google' ||
    binding.mediaKind !== 'image' ||
    binding.adapterId !== 'google.gemini-interactions' ||
    !['gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image'].includes(binding.upstreamModel) ||
    binding.contractVersion !== 1
  )
    throw Error('This exact image connection does not support native video inputs.')
  const root = googleFilesRoot(String(binding.transport?.endpoint ?? binding.endpointConfig.baseUrl)),
    apiKey = binding.credentials.apiKey
  if (!apiKey || /[\r\n]/u.test(apiKey)) throw Error('The Google API credential is unavailable.')
  const scope = createHash('sha256')
    .update(
      JSON.stringify([
        'google.image-video-input.v1',
        binding.providerConnectionId,
        root,
        apiKey,
        Object.entries(binding.transport?.headers ?? {}).sort(),
      ]),
    )
    .digest('hex')
  return { root, apiKey, scope, providerConnectionId: binding.providerConnectionId }
}
export class GoogleImageVideoInputService {
  private readonly provider: GoogleFilesProvider
  private readonly media: VideoSourceStore
  private rows: Row[] = []
  private loaded = false
  private tail: Promise<unknown> = Promise.resolve()
  private readonly uploads = new Map<string, { owner: number; controller: AbortController }>()
  constructor(
    private readonly options: {
      dataDirectory: string
      httpClient: ProviderHttpClient
      resolveRuntimeBinding: (id: string) => Promise<Binding>
      mediaStore?: VideoSourceStore
      now?: () => number
    },
  ) {
    this.provider = new GoogleFilesProvider(options.httpClient)
    this.media = options.mediaStore ?? new ManagedTextMediaInputStore(options.dataDirectory)
  }
  private now() {
    return (this.options.now ?? Date.now)()
  }
  private async binding(id: string, expected?: Expected) {
    const value = googleImageVideoBinding(await this.options.resolveRuntimeBinding(id))
    if (
      expected &&
      (value.providerConnectionId !== expected.providerConnectionId ||
        value.apiKey !== expected.apiKey ||
        value.root !== googleFilesRoot(expected.baseUrl))
    )
      throw Error('The video input account changed after preparation.')
    return value
  }
  private path() {
    return join(this.options.dataDirectory, 'google-image-video-inputs.json')
  }
  private async load() {
    if (this.loaded) return
    try {
      if ((await stat(this.path())).size > 8 * 1024 * 1024) throw Error('Video input catalog exceeds its bound.')
      const value = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedRegularFile(this.path(), 8 * 1024 * 1024)),
      ) as { version?: unknown; rows?: unknown }
      if (value.version !== 1 || !Array.isArray(value.rows) || value.rows.length > 2000)
        throw Error('Invalid video input catalog.')
      const seen = new Set<string>()
      for (const unknownRow of value.rows) {
        const row = unknownRow as Row
        if (
          !row ||
          typeof row !== 'object' ||
          seen.has(uuid(row.id)) ||
          !/^[a-f0-9]{64}$/u.test(row.scope) ||
          typeof row.modelConfigId !== 'string' ||
          typeof row.label !== 'string' ||
          row.label.length > 500 ||
          !['youtube', 'file'].includes(row.kind) ||
          !['ready', 'processing', 'submission_unknown', 'failed', 'expired', 'deleted', 'deletion_unknown'].includes(
            row.status,
          )
        )
          throw Error('Invalid video input catalog.')
        seen.add(row.id)
        if (row.kind === 'youtube') canonicalYoutubeVideo(row.youtube)
        else if (!row.source || sanitizeTextAttachments([row.source])?.[0]?.kind !== 'video')
          throw Error('Invalid managed video source.')
        if (row.file) {
          const file = decodeGoogleVideoFile({
            ...row.file,
            sha256Hash: Buffer.from(row.file.sha256, 'hex').toString('base64'),
            expirationTime: row.file.expiresAt,
          })
          if (
            file.sha256 !== row.source?.contentHash ||
            file.sizeBytes !== row.source?.sizeBytes ||
            file.mimeType !== row.source?.mimeType ||
            file.displayName !== 'hoodmagic-video-' + row.id
          )
            throw Error('Invalid remote video source identity.')
          row.file = file
        }
        if (row.kind === 'file' && ['ready', 'processing', 'failed'].includes(row.status) && !row.file)
          throw Error('Missing remote video identity.')
      }
      this.rows = value.rows as Row[]
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error
    }
    this.loaded = true
  }
  private async persist() {
    await mkdir(this.options.dataDirectory, { recursive: true })
    const temporary = this.path() + '.tmp'
    await writeFile(temporary, JSON.stringify({ version: 1, rows: this.rows }), 'utf8')
    await rename(temporary, this.path())
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.tail.then(fn)
    this.tail = task.catch(() => undefined)
    return task
  }
  private dto(row: Row): GoogleImageVideoInput {
    const status =
      row.file && Date.parse(row.file.expiresAt) <= this.now() && !['deleted', 'deletion_unknown'].includes(row.status)
        ? 'expired'
        : row.status
    return {
      receiptId: row.id,
      kind: row.kind,
      label: row.label,
      status,
      ...(row.file ? { expiresAt: row.file.expiresAt } : {}),
      ...(row.source ? { sizeBytes: row.source.sizeBytes, durationSeconds: row.source.durationSeconds } : {}),
    }
  }
  private find(id: string, scope: string) {
    const row = this.rows.find((row) => row.id === uuid(id))
    if (!row || row.scope !== scope) throw Error('This video input belongs to another account or is missing.')
    return row
  }
  async list(modelConfigId: string) {
    return this.serial(async () => {
      await this.load()
      const binding = await this.binding(modelConfigId)
      return this.rows.filter((row) => row.scope === binding.scope).map((row) => this.dto(row))
    })
  }
  async attach(input: { modelConfigId: string; requestId: string; url: string; confirmed: true }) {
    return this.serial(async () => {
      if (input.confirmed !== true) throw Error('Explicit YouTube source consent is required.')
      await this.load()
      const binding = await this.binding(input.modelConfigId),
        url = canonicalYoutubeVideo(input.url),
        id = uuid(input.requestId)
      const existing = this.rows.find((row) => row.id === id)
      if (existing) {
        if (existing.scope !== binding.scope || existing.youtube !== url)
          throw Error('Video input request identity changed.')
        return this.dto(existing)
      }
      if (this.rows.length >= 2000) throw Error('The video input catalog is full.')
      const row: Row = {
        id,
        scope: binding.scope,
        modelConfigId: input.modelConfigId,
        kind: 'youtube',
        label: 'YouTube ' + new URL(url).searchParams.get('v'),
        status: 'ready',
        createdAt: new Date(this.now()).toISOString(),
        youtube: url,
      }
      this.rows.push(row)
      await this.persist()
      return this.dto(row)
    })
  }
  async upload(
    owner: number,
    input: {
      modelConfigId: string
      requestId: string
      bytes: ArrayBuffer
      name: string
      mimeType: string
      confirmed: true
    },
  ) {
    const uploadId = uuid(input.requestId),
      controller = new AbortController()
    if (this.uploads.has(uploadId)) throw Error('This upload is already in progress. Do not repeat it.')
    this.uploads.set(uploadId, { owner, controller })
    return this.serial(async () => {
      if (controller.signal.aborted) throw Error('Video upload cancelled before submission.')
      if (input.confirmed !== true) throw Error('Explicit remote video upload consent is required.')
      await this.load()
      const binding = await this.binding(input.modelConfigId),
        id = uuid(input.requestId)
      const previous = this.rows.find((row) => row.id === id)
      if (previous) {
        if (previous.scope !== binding.scope || previous.kind !== 'file')
          throw Error('Video input request account changed.')
        return this.dto(previous)
      }
      if (this.rows.length >= 2000) throw Error('The video input catalog is full.')
      const source = await this.media.put('video', new Uint8Array(input.bytes), input.name, input.mimeType)
      const verified = await this.media.read(source, controller.signal)
      if (controller.signal.aborted) throw Error('Video upload cancelled before submission.')
      if ((await this.binding(input.modelConfigId)).scope !== binding.scope)
        throw Error('The video input account changed.')
      const row: Row = {
        id,
        scope: binding.scope,
        modelConfigId: input.modelConfigId,
        kind: 'file',
        label: source.name,
        status: 'submission_unknown',
        createdAt: new Date(this.now()).toISOString(),
        source,
      }
      this.rows.push(row)
      await this.persist() // Durable unknown before either POST; no automatic upload retry.
      if (controller.signal.aborted) throw Error('Video upload cancelled before submission.')
      try {
        const file = await this.provider.upload(
          binding.root,
          binding.apiKey,
          verified,
          source.mimeType,
          'hoodmagic-video-' + id,
          controller.signal,
        )
        this.apply(row, file)
        await this.persist()
      } catch {
        row.status = 'submission_unknown'
        await this.persist()
      }
      if ((await this.binding(input.modelConfigId)).scope !== binding.scope)
        throw Error('The video input account changed; the previous upload receipt is retained.')
      return this.dto(row)
    }).finally(() => {
      this.uploads.delete(uploadId)
    })
  }
  private apply(row: Row, file: GoogleVideoFile) {
    if (
      !row.source ||
      file.sha256 !== row.source.contentHash ||
      file.sizeBytes !== row.source.sizeBytes ||
      file.mimeType !== row.source.mimeType ||
      file.displayName !== 'hoodmagic-video-' + row.id
    )
      throw Error('Remote video bytes do not match the owned source.')
    row.file = file
    row.status = file.state === 'ACTIVE' ? 'ready' : file.state === 'PROCESSING' ? 'processing' : 'failed'
  }
  async query(modelConfigId: string, receiptId: string) {
    return this.serial(async () => {
      await this.load()
      const binding = await this.binding(modelConfigId),
        row = this.find(receiptId, binding.scope)
      if (row.kind === 'youtube' || ['deleted', 'deletion_unknown', 'expired'].includes(this.dto(row).status))
        return this.dto(row)
      const file = row.file
        ? await this.provider.get(binding.root, binding.apiKey, row.file.name)
        : await this.provider.find(binding.root, binding.apiKey, 'hoodmagic-video-' + row.id)
      if (file) {
        this.apply(row, file)
        await this.persist()
      }
      if ((await this.binding(modelConfigId)).scope !== binding.scope) throw Error('The video input account changed.')
      return this.dto(row)
    })
  }
  async resolve(
    modelConfigId: string,
    receiptId: string,
    expected: Expected,
    signal?: AbortSignal,
  ): Promise<{ uri: string; mimeType: 'video/mp4' | 'video/webm' | 'video/quicktime' }> {
    return this.serial(async () => {
      await this.load()
      const binding = await this.binding(modelConfigId, expected),
        row = this.find(receiptId, binding.scope)
      if (signal?.aborted) throw Error('Video input resolution cancelled.')
      if (this.dto(row).status !== 'ready')
        throw Error('The selected video is not ready, has expired or requires explicit recovery.')
      if (row.kind === 'youtube') return { uri: canonicalYoutubeVideo(row.youtube), mimeType: 'video/mp4' }
      const file = await this.provider.get(binding.root, binding.apiKey, row.file!.name, signal)
      this.apply(row, file)
      await this.persist()
      if (file.state !== 'ACTIVE' || Date.parse(file.expiresAt) <= this.now() || signal?.aborted)
        throw Error('The uploaded video is no longer active.')
      if ((await this.binding(modelConfigId, expected)).scope !== binding.scope)
        throw Error('The video input account changed.')
      return { uri: file.uri, mimeType: file.mimeType }
    })
  }
  async delete(modelConfigId: string, receiptId: string, confirmed: true) {
    return this.serial(async () => {
      if (confirmed !== true) throw Error('Explicit remote file deletion consent is required.')
      await this.load()
      const binding = await this.binding(modelConfigId),
        row = this.find(receiptId, binding.scope)
      if (row.status === 'deleted') return
      if (row.status === 'deletion_unknown')
        throw Error('Remote deletion is unknown and will not be repeated automatically.')
      if (row.kind === 'youtube') {
        row.status = 'deleted'
        await this.persist()
        return
      }
      if (!row.file) throw Error('Recover the accepted upload identity before deleting.')
      row.status = 'deletion_unknown'
      await this.persist()
      await this.provider.delete(binding.root, binding.apiKey, row.file.name)
      row.status = 'deleted'
      await this.persist()
    })
  }
  cancel(owner: number, requestId: string) {
    const pending = this.uploads.get(uuid(requestId))
    if (pending?.owner === owner) pending.controller.abort()
  }
  releaseOwner(owner: number) {
    for (const pending of this.uploads.values()) if (pending.owner === owner) pending.controller.abort()
  }
}
