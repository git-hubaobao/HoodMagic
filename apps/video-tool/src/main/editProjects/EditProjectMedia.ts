import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, link, mkdir, readFile, readdir, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { EditSequenceSource } from '@hoodmagic/video-core'
import { editSequenceSourceKey } from '@hoodmagic/video-core'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { EditProject, EditProjectExportRequest, EditProjectExportResult, EditProjectExportIdentity, EditProjectExportJob, StartEditProjectExportResult, EditProjectThumbnailRequest, EditProjectPlayback, EditProjectRevision } from '../../shared/ipc/editProjects'
import { atomicWriteJson } from '../persistence/atomicJson'
import { LocalVideoMediaService } from '../videos/LocalVideoMediaService'
import { SequenceRenderService, type SequenceRenderResult, type SequenceRenderSpec } from '../videos/SequenceRenderService'
import { EditProjectThumbnails } from './EditProjectThumbnails'
import { EditProjectWaveforms } from './EditProjectWaveforms'
import type { EditProjectService } from './EditProjectService'

export type ResolvedEditProjectOriginal = { filePath: string; url?: string }
type ResolveOriginal = (project: EditProject, source: EditSequenceSource, signal?: AbortSignal) => Promise<ResolvedEditProjectOriginal | undefined>
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
const sourceIdentity = ({ nodeId, assetId, contentHash }: Pick<EditSequenceSource, 'nodeId' | 'assetId' | 'contentHash'>) => JSON.stringify([nodeId, assetId, contentHash])
const checkedRequest = (request: EditProjectRevision, keys: readonly string[] = [], optional: readonly string[] = []) => {
  if (!isRecord(request) || !hasExactKeys(request, ['editProjectId', 'expectedRevision', ...keys], optional) ||
      typeof request.editProjectId !== 'string' || !integer(request.expectedRevision, 0, Number.MAX_SAFE_INTEGER))
    throw new Error('edit_project_media_request_invalid')
}

type Journal = { job: EditProjectExportJob; destination: string; startedAt: number; sha256?: string }
type Running = { record: Journal; abort: AbortController; publishing: boolean; settled?: Promise<void> }
const isJobId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id)
const hashFile = async (file: string) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export class EditProjectMedia {
  private exporting = false
  private publish?: (project: EditProject, stage: string, sha256: string) => Promise<void>
  bindProjectPublisher(publish: NonNullable<EditProjectMedia['publish']>) {
    this.publish = publish
    return () => { if (this.publish === publish) delete this.publish }
  }
  private active?: Running
  private readonly thumbnailsCache: EditProjectThumbnails
  private readonly waveforms: EditProjectWaveforms
  constructor(private readonly projects: Pick<EditProjectService, 'get'>, private readonly outputDirectory: string,
    private readonly resolveOriginal: ResolveOriginal, private readonly chooseDestination: (name: string) => Promise<string | undefined>) {
    this.thumbnailsCache = new EditProjectThumbnails(join(outputDirectory, 'derived'))
    this.waveforms = new EditProjectWaveforms(join(outputDirectory, 'derived'))
  }

  private async freeze(request: EditProjectRevision) {
    const project = await this.projects.get(request.editProjectId)
    if (project.revision !== request.expectedRevision) throw new Error('edit_project_revision_conflict')
    return project
  }

  async playback(request: EditProjectRevision): Promise<EditProjectPlayback> {
    checkedRequest(request)
    const project = await this.freeze(request)
    const inspected = new Map<string, string | undefined>()
    const sources: { clipId: string; url: string }[] = []
    for (const track of project.sequence.tracks) for (const clip of track.clips) {
      const key = editSequenceSourceKey(clip.source)
      if (!inspected.has(key)) inspected.set(key, (await this.resolveOriginal(project, clip.source).catch(() => undefined))?.url)
      const url = inspected.get(key)
      if (url) sources.push({ clipId: clip.id, url })
    }
    await this.freeze(request)
    return { sources }
  }

  async thumbnails(request: EditProjectThumbnailRequest) {
    if (!isRecord(request)) throw new Error('edit_project_media_request_invalid')
    checkedRequest(request, 'assetId' in request ? ['assetId'] : ['clipId', 'timesMs'])
    const project = await this.freeze(request)
    let source: EditSequenceSource | undefined
    let times: readonly number[]
    if ('assetId' in request) {
      const asset = project.assets?.find(asset => asset.id === request.assetId)
      if (!asset || asset.kind === 'audio') return []
      source = asset.source
      times = [0]
    } else {
      const clip = project.sequence.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips).find(clip => clip.id === request.clipId)
      times = request.timesMs
      if (!clip || !Array.isArray(times) || times.length < 1 || times.length > 4 || !times.every(ms => integer(ms, clip.inMs, clip.outMs - 1)))
        throw new Error('edit_project_thumbnail_request_invalid')
      source = clip.source
    }
    const original = await this.resolveOriginal(project, source).catch(() => undefined)
    if (!original) return []
    const result = await Promise.all(times.map(ms => this.thumbnailsCache.get(original.filePath, source.contentHash, ms)))
    await this.freeze(request)
    return result
  }

  async waveform(request: EditProjectRevision & { clipId: string }) {
    checkedRequest(request, ['clipId'])
    if (typeof request.clipId !== 'string' || request.clipId.length > 256) throw new Error('edit_project_media_request_invalid')
    const project = await this.freeze(request)
    const clip = project.sequence.tracks.flatMap(track => track.clips).find(clip => clip.id === request.clipId)
    if (!clip) throw new Error('edit_project_clip_not_found')
    const original = await this.resolveOriginal(project, clip.source)
    if (!original || /\.(png|jpe?g|webp|gif|bmp|tiff?)$/iu.test(original.filePath)) return { peaks: [] }
    const peaks = await this.waveforms.get(clip.source.contentHash, clip.source.durationMs, original.filePath)
    await this.freeze(request)
    return { peaks }
  }

  private spec(request: EditProjectExportRequest) {
    checkedRequest(request, ['width', 'height', 'frameRate'], ['subtitleMode'])
    if (!integer(request.width, 2, 8192) || !integer(request.height, 2, 8192) || request.width % 2 || request.height % 2 ||
        !isRecord(request.frameRate) || !hasExactKeys(request.frameRate, ['numerator', 'denominator']) ||
        !integer(request.frameRate.numerator, 1, 100_000) || !integer(request.frameRate.denominator, 1, 100_000) ||
        Object.hasOwn(request, 'subtitleMode') && request.subtitleMode !== 'burn' && request.subtitleMode !== 'soft' && request.subtitleMode !== 'none')
      throw new Error('edit_project_export_spec_invalid')
    return { width: request.width, height: request.height, frameRate: { ...request.frameRate },
      ...(request.subtitleMode ? { subtitleMode: request.subtitleMode } : {}) }
  }

  private get jobsDirectory() { return join(this.outputDirectory, 'jobs') }
  private journalPath(id: string) { return join(this.jobsDirectory, `${id}.json`) }
  private async saveRecord(record: Journal) {
    await mkdir(this.jobsDirectory, { recursive: true })
    await atomicWriteJson(this.journalPath(record.job.id), record)
  }
  private async prepare(request: EditProjectExportRequest, authorize: () => void) {
    const project = await this.freeze(request)
    if (!project.sequence.tracks.some(track => track.clips.length || track.cues?.length)) throw new Error('edit_project_export_empty')
    const destination = await this.chooseDestination(project.name)
    if (!destination) return undefined
    if (extname(destination).toLowerCase() !== '.mp4') throw new Error('edit_project_export_extension_invalid')
    authorize()
    return { project, destination }
  }

  async startExport(request: EditProjectExportRequest, authorize: () => void = () => undefined): Promise<StartEditProjectExportResult> {
    const spec = this.spec(request)
    if (this.exporting) throw new Error('edit_project_export_busy')
    this.exporting = true
    try {
      const prepared = await this.prepare(request, authorize)
      if (!prepared) { this.exporting = false; return { cancelled: true } }
      const { project, destination } = prepared
      const job: EditProjectExportJob = { id: randomUUID(), editProjectId: project.id, revision: project.revision,
        status: 'rendering', progress: 0, fileName: basename(destination) }
      const running: Running = { record: { job, destination, startedAt: Date.now() }, abort: new AbortController(), publishing: false }
      await this.saveRecord(running.record)
      this.active = running
      running.settled = this.runJob(project, spec, running)
      return { cancelled: false, job }
    } catch (error) { this.exporting = false; throw error }
  }

  private async runJob(project: EditProject, spec: ReturnType<EditProjectMedia['spec']>, running: Running) {
    const { record, abort } = running
    try {
      await this.renderTo(project, spec, record.destination, abort.signal, () => undefined, running)
      record.job = { ...record.job, status: 'complete', progress: 1 }
    } catch (error) {
      record.job = abort.signal.aborted ? { ...record.job, status: 'cancelled' }
        : { ...record.job, status: 'failed', error: error instanceof Error ? error.message.slice(0, 1000) : 'edit_project_export_failed' }
    } finally {
      // Retain the job in memory if the filesystem cannot persist its final state;
      // on restart a prepared hash can still verify any atomically published file.
      try { await this.saveRecord(record); delete this.active } catch { /* queried from in-memory job */ }
      this.exporting = false
    }
  }

  private checkIdentity(identity: EditProjectExportIdentity) {
    if (!isRecord(identity) || !hasExactKeys(identity, ['editProjectId', 'jobId']) || !isJobId(identity.jobId) ||
        typeof identity.editProjectId !== 'string') throw new Error('edit_project_export_identity_invalid')
  }
  async exportStatus(identity: EditProjectExportIdentity): Promise<EditProjectExportJob> {
    this.checkIdentity(identity)
    if (this.active?.record.job.id === identity.jobId && this.active.record.job.editProjectId === identity.editProjectId) return this.active.record.job
    const record = JSON.parse(await readFile(this.journalPath(identity.jobId), 'utf8').catch(() => { throw new Error('edit_project_export_not_found') })) as Journal
    if (record.job.id !== identity.jobId || record.job.editProjectId !== identity.editProjectId) throw new Error('edit_project_export_not_found')
    if (record.job.status !== 'rendering') return record.job
    const published = record.sha256 && await hashFile(record.destination).catch(() => undefined) === record.sha256
    record.job = published ? { ...record.job, status: 'complete', progress: 1 } : { ...record.job, status: 'interrupted' }
    await this.saveRecord(record)
    return record.job
  }
  async latestExport(editProjectId: string): Promise<EditProjectExportJob | undefined> {
    await this.projects.get(editProjectId)
    let latest: Journal | undefined
    for (const filename of await readdir(this.jobsDirectory).catch(() => [] as string[])) {
      if (!filename.endsWith('.json') || !isJobId(filename.slice(0, -5))) continue
      try {
        const record = JSON.parse(await readFile(join(this.jobsDirectory, filename), 'utf8')) as Journal
        if (record.job.editProjectId === editProjectId && (!latest || record.startedAt > latest.startedAt)) latest = record
      } catch { /* unrelated unreadable job */ }
    }
    return latest && this.exportStatus({ editProjectId, jobId: latest.job.id })
  }
  async cancelExport(identity: EditProjectExportIdentity): Promise<EditProjectExportJob> {
    this.checkIdentity(identity)
    const running = this.active
    if (running?.record.job.id === identity.jobId && running.record.job.editProjectId === identity.editProjectId) {
      if (!running.publishing) running.abort.abort()
      await running.settled
      return running.record.job
    }
    return this.exportStatus(identity)
  }

  /** Compatibility for callers that wait for one result, including legacy fixtures. */
  async export(request: EditProjectExportRequest, authorize: () => void = () => undefined): Promise<EditProjectExportResult> {
    const spec = this.spec(request)
    if (this.exporting) throw new Error('edit_project_export_busy')
    this.exporting = true
    try {
      const prepared = await this.prepare(request, authorize)
      if (!prepared) return { cancelled: true }
      const { project, destination } = prepared
      await this.renderTo(project, spec, destination, undefined, authorize)
      return { cancelled: false, revision: project.revision, fileName: basename(destination) }
    } finally { this.exporting = false }
  }

  private sequenceRenderer(project: EditProject) {
    const sources = new Map(project.sequence.tracks.flatMap(track => track.clips.map(clip => [sourceIdentity(clip.source), clip.source])))
    return new SequenceRenderService(new LocalVideoMediaService({ outputDirectory: this.outputDirectory, resolveOriginal: async (identity, signal) => {
      const source = sources.get(sourceIdentity(identity))
      return source ? (await this.resolveOriginal(project, source, signal))?.filePath : undefined
    } }))
  }

  /** Main-only. Never accept a path from the caller or open a save dialog.
   * The consumer must retain the verified original before the ephemeral stage is removed. */
  async renderManaged<T>(project: EditProject, spec: SequenceRenderSpec, signal: AbortSignal,
    consume: (output: SequenceRenderResult) => Promise<T>): Promise<T> {
    if (this.exporting) throw new Error('edit_project_export_busy')
    this.exporting = true
    let stage: string | undefined
    try {
      const frozen = await this.freeze({ editProjectId: project.id, expectedRevision: project.revision })
      if (JSON.stringify(frozen.sequence) !== JSON.stringify(project.sequence)) throw new Error('edit_project_revision_conflict')
      const output = await this.sequenceRenderer(frozen).render(frozen.sequence, spec, signal)
      stage = output.video.filePath
      signal.throwIfAborted()
      return await consume(output)
    } finally {
      this.exporting = false
      if (stage) {
        await unlink(stage).catch(() => undefined)
        await rmdir(dirname(stage)).catch(() => undefined)
      }
    }
  }

  private async renderTo(project: EditProject, spec: ReturnType<EditProjectMedia['spec']>, destination: string,
    signal: AbortSignal | undefined, authorize: () => void, running?: Running) {
    let stage: string | undefined
    try {
      const render = this.sequenceRenderer(project)
      const update = (progress: number) => {
        if (running && Number.isFinite(progress)) running.record.job = { ...running.record.job, progress: Math.max(running.record.job.progress, Math.min(.98, progress)) }
      }
      const result = await render.render(project.sequence, spec, signal, update)
      stage = result.video.filePath
      update(.98)
      signal?.throwIfAborted()
      authorize()
      const incoming = join(dirname(destination), `.hoodmagic-edit-${randomUUID()}.tmp`)
      let ownsIncoming = false
      try {
        await copyFile(stage, incoming, constants.COPYFILE_EXCL)
        ownsIncoming = true
        if (running) {
          running.record.sha256 = await hashFile(incoming)
          await this.saveRecord(running.record)
        }
        authorize()
        signal?.throwIfAborted()
        if (running) running.publishing = true
        await link(incoming, destination)
        // The user's file has been published. A secondary project copy failing
        // must not cause a second export or fabricate an assistant result.
        if (running?.record.sha256 && this.publish) {
          try { await this.publish(project, stage, running.record.sha256) }
          catch { console.warn('edit_project_library_publication_failed') }
        }
      } finally { if (ownsIncoming) await unlink(incoming).catch(() => undefined) }
    } finally {
      if (stage) {
        await unlink(stage).catch(() => undefined)
        await rmdir(dirname(stage)).catch(() => undefined)
      }
    }
  }
}
