import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_EDIT_SETTINGS, editSequenceClipEnd, editSequenceFrameAt } from '@hoodmagic/video-core'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { EditProject } from '../../shared/ipc/editProjects'
import { managedContentPreviewUrl } from '../../shared/workbench/managedContentLocator'
import { creativeFingerprint } from '../creative/CreativeStore'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { probeLocalVideoFile } from '../videos/LocalVideoMediaService'
import { localVideoInput, runLocalVideoFfmpeg } from '../videos/localVideoFfmpeg'
import type { SequenceRenderResult, SequenceRenderSpec } from '../videos/SequenceRenderService'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { checkEditSourceCount } from './EditAgentAssembly'
import { readDeliveries, saveDeliveries } from './EditDeliveries'
import type { EditProjectMedia } from './EditProjectMedia'
import type { EditProjectService } from './EditProjectService'

export type EditDeliveryPorts = {
  directory: string; projects: EditProjectService; media: EditProjectMedia
  library: WorkbenchLibraryService; store: WorkbenchStorePort
}

type Phase = 'preview' | 'final'
type Report = { width: number; height: number; durationMs: number; frameCount: number; hasAudio: boolean
  decoded: true; warnings: string[]; contentReview: 'human_required' | 'human_approved_preview' }
type Original = { contentId: string; report: Report }
type Receipt = { entryId: string; entryRevision: number; placementId: string; placementRevision: number }
type Job = { previewId: string; phase: Phase; operationId: string; spec: SequenceRenderSpec; state: 'started' | 'failed' | 'retained' | 'published'
  original?: Original; receipt?: Receipt; approvedPreviewHash?: string }

function inspectTimeline(project: EditProject) {
  checkEditSourceCount(project.sequence)
  const tracks = project.sequence.tracks
  const pictures = tracks.filter(t => t.kind === 'video' && !t.hidden).flatMap(t => t.clips).sort((a,b) => a.startMs - b.startMs)
  if (!pictures.length) throw new Error('editing_no_visible_picture')
  const warnings: string[] = []
  const fps = project.sequence.settings?.frameRate ?? DEFAULT_EDIT_SETTINGS.frameRate
  let end = 0
  for (const clip of pictures) {
    if (editSequenceFrameAt(clip.startMs, fps) >= editSequenceFrameAt(editSequenceClipEnd(clip), fps))
      throw new Error('editing_clip_shorter_than_frame')
    if (clip.startMs > end) warnings.push('picture_gap_ms:' + end + '-' + clip.startMs)
    end = Math.max(end, editSequenceClipEnd(clip))
  }
  const audio = new Set<string>()
  for (const track of tracks) {
    if (!track.hidden && track.cues?.some(cue => cue.endMs > end)) throw new Error('editing_subtitle_outside_picture')
    if (track.muted) continue
    for (const clip of track.clips) {
      if (clip.muted || clip.gain === 0) continue
      if (track.kind === 'audio' && editSequenceClipEnd(clip) > end) warnings.push('audio_past_picture_ms:' + end)
      if (track.kind === 'video' && !project.assets?.find(a => a.id === clip.source.assetId)?.hasAudio) continue
      const id = [clip.source.contentHash, clip.inMs, clip.outMs, clip.startMs].join(':')
      if (audio.has(id)) warnings.push('duplicate_audio_ms:' + clip.startMs)
      audio.add(id)
    }
  }
  return warnings.slice(0, 32)
}

async function inspectMedia(output: SequenceRenderResult, warnings: string[], phase: Phase, signal: AbortSignal): Promise<Report> {
  const { video, durationMs, spec, hasAudio, frameCount } = output
  const facts = await probeLocalVideoFile(video.filePath, signal)
  const frameMs = 1000 * spec.frameRate.denominator / spec.frameRate.numerator
  if (facts.kind !== 'video' || !facts.durationMs || facts.width !== spec.width || facts.height !== spec.height ||
      facts.hasAudio !== hasAudio || Math.abs(facts.durationMs - durationMs) > frameMs + 50)
    throw new Error('editing_encoded_media_mismatch')
  let frames = 0
  await runLocalVideoFfmpeg(['-v','info','-xerror','-progress','pipe:2', ...localVideoInput(video.filePath),
    '-map','0:v:0','-vf','blackdetect=d=0.25:pic_th=0.99',
    ...(hasAudio ? ['-map','0:a:0','-af','silencedetect=noise=-55dB:d=0.5,volumedetect'] : []),
    '-vsync','0','-f','null','-'], { signal, stderrLine(line) {
      const count = /^frame=\s*(\d+)$/u.exec(line)
      if (count) frames = Number(count[1])
      if (warnings.length >= 48) return
      const at = /(black_start|silence_start):\s*([0-9.]+)/u.exec(line)
      if (at) warnings.push(at[1] + '_ms:' + Math.round(Number(at[2]) * 1000))
      if (/max_volume:\s*-?0\.0 dB/u.test(line)) warnings.push('audio_peak_near_full_scale')
    } })
  if (frames !== frameCount) throw new Error('editing_decoded_frame_mismatch')
  return { width: spec.width, height: spec.height, durationMs, frameCount, hasAudio, decoded: true,
    warnings, contentReview: phase === 'preview' ? 'human_required' : 'human_approved_preview' }
}

async function readJob(path: string, id: string, phase: Phase) {
  const job: Job | undefined = await readFile(path, 'utf8').then(value => JSON.parse(value), (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (job && (job.previewId !== id || job.phase !== phase || !['started','failed','retained','published'].includes(job.state)))
    throw new Error('editing_job_invalid')
  return job
}

async function original(d: EditDeliveryPorts, job: Job) {
  if (!job.original || !/^[a-f0-9]{64}\.mp4$/u.test(job.original.contentId)) throw new Error('editing_original_missing')
  const { content } = await d.library.managed.resolve(job.original.contentId)
  if (content.id !== job.original.contentId || content.id !== content.sha256 + '.mp4' || content.contentKind !== 'video')
    throw new Error('editing_original_mismatch')
  return content
}

async function publish(d: EditDeliveryPorts, project: EditProject, job: Job): Promise<Receipt> {
  const content = await original(d, job), facts = job.original!.report
  const [source] = await d.store.workbench({ type: 'syncSources', input: { sources: [{
    creativeOutput: true, source: { kind: 'managed_file', fileId: content.id }, contentKind: 'video',
    title: project.name + (job.phase === 'preview' ? ' · 审片预览 r' : ' · 成片 r') + project.revision, createdAt: content.createdAt,
    metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes, width: facts.width,
      height: facts.height, durationMs: facts.durationMs, previewUrl: managedContentPreviewUrl(content.id) },
    placements: [{ scope: { kind: 'local' }, folderId: null }],
  }] } })
  const placement = source?.placements.find(p => !p.deletedAt && p.scope.kind === 'local')
  if (!source || !placement || source.entry.source.kind !== 'managed_file' || source.entry.source.fileId !== content.id)
    throw new Error('editing_publication_missing')
  if (job.phase === 'final') await saveDeliveries(d.directory, [{ editProjectId: project.id, revision: project.revision, contentId: content.id }])
  d.library.notifyContentPublished()
  return { entryId: source.entry.id, entryRevision: source.entry.revision, placementId: placement.id, placementRevision: placement.revision }
}

function binding(project: EditProject, scope: CreativeToolScope, spec: SequenceRenderSpec) {
  return creativeFingerprint([scope.projectId, scope.sessionId, project.id, project.revision, project.canvas ?? null, project.sequence, spec])
}

/** Read the persisted review target, including the exact preview approved for this render. */
export async function checkEditAgentPublication(directory: string, project: EditProject, scope: CreativeToolScope,
  tool: string, result: Record<string, unknown>) {
  const spec: SequenceRenderSpec = { ...(project.sequence.settings ?? DEFAULT_EDIT_SETTINGS), subtitleMode: 'burn' }
  const id = binding(project, scope, spec)
  if (id !== result.previewId || project.id !== result.editProjectId || project.revision !== result.revision) return false
  const job = (phase: Phase) => readJob(join(directory, 'edit-projects', 'agent-deliveries', id + '-' + phase + '.json'), id, phase)
  const preview = await job('preview')
  if (preview?.state !== 'published' || !preview.original?.report.decoded || !preview.receipt) return false
  if (tool === 'editing_review') return result.approved === true
  const published = tool === 'editing_render' ? await job('final') : preview
  if (published?.state !== 'published' || !published.original?.report.decoded || published.phase !== result.phase ||
    published.original.contentId !== result.contentId || published.receipt?.entryId !== result.entryId ||
    published.receipt?.placementId !== result.placementId || result.state !== 'published') return false
  if (published.phase === 'preview') return true
  return published.approvedPreviewHash + '.mp4' === preview.original.contentId &&
    (await readDeliveries(directory)).some(item => item.editProjectId === project.id && item.revision === project.revision && item.contentId === result.contentId)
}

/** No model-supplied approval or file path. Preview and final have separate jobs.
 * A persisted 'started' job with no receipt is indeterminate and must not restart. */
export async function editDelivery(d: EditDeliveryPorts, project: EditProject, scope: CreativeToolScope,
  action: Phase | 'status', requestedId: string | undefined, signal: AbortSignal, approved: boolean) {
  const spec: SequenceRenderSpec = { ...(project.sequence.settings ?? DEFAULT_EDIT_SETTINGS), subtitleMode: 'burn' }
  const previewId = binding(project, scope, spec)
  if (action !== 'preview' && requestedId !== previewId) throw new Error('editing_preview_stale')
  if (action === 'final' && !approved) throw new Error('editing_manual_approval_required')
  const folder = join(d.directory, 'edit-projects', 'agent-deliveries')
  const path = (phase: Phase) => join(folder, previewId + '-' + phase + '.json')
  await d.library.initialize()
  const current = async () => {
    signal.throwIfAborted()
    if (binding(await d.projects.get(project.id), scope, spec) !== previewId) throw new Error('editing_preview_stale')
  }
  const response = async (job: Job) => {
    if (job.state !== 'published' || !job.receipt || !job.original) throw new Error('editing_' + job.state)
    const content = await original(d, job)
    const { entryId, placementId } = job.receipt
    const source = await d.store.workbench({type:'getEntry',input:{entryId}})
    const placement = source?.placements.find(p => p.id === placementId && p.scope.kind === 'local' && !p.deletedAt)
    if (!placement || !source || source.entry.source.kind !== 'managed_file' || source.entry.source.fileId !== content.id)
      throw new Error('editing_publication_missing')
    await current()
    return { editProjectId: project.id, revision: project.revision, previewId, phase: job.phase, state: job.state,
      ...job.original, entryId, placementId, entryRevision: source.entry.revision, placementRevision: placement.revision,
      sha256: content.sha256, outputSpec: spec, previewUrl: managedContentPreviewUrl(content.id) }
  }
  if (action === 'status') {
    const job = await readJob(path('final'), previewId, 'final') ?? await readJob(path('preview'), previewId, 'preview')
    if (!job || job.state !== 'published') return { editProjectId: project.id, revision: project.revision, previewId,
      state: job?.state ?? 'missing', phase: job?.phase }
    return response(job)
  }
  await mkdir(folder, { recursive: true })
  return serializeJsonPathOperation(path(action), async () => {
    await current()
    let approvedPreviewHash: string | undefined
    if (action === 'final') {
      const preview = await readJob(path('preview'), previewId, 'preview')
      if (preview?.state !== 'published' || !preview.original?.report.decoded) throw new Error('editing_preview_required')
      approvedPreviewHash = (await response(preview)).sha256
    }
    const existing = await readJob(path(action), previewId, action)
    if (existing && existing.approvedPreviewHash !== approvedPreviewHash) throw new Error('editing_preview_stale')
    if (existing?.state === 'published') return response(existing)
    if (existing?.state === 'started') throw new Error('editing_outcome_unknown')
    if (existing?.state === 'failed' && existing.operationId === scope.operationId) throw new Error('editing_previous_attempt_failed')
    const job: Job = existing?.state === 'retained' ? existing : {
      previewId, phase: action, state: 'started', operationId: scope.operationId, ...(approvedPreviewHash ? { approvedPreviewHash } : {}),
      spec: action === 'final' ? spec : { ...spec, width: Math.max(2, 2 * Math.floor(spec.width / 4)),
        height: Math.max(2, 2 * Math.floor(spec.height / 4)) },
    }
    const save = () => atomicWriteJson(path(action), job)
    if (job.state !== 'retained') {
      const warnings = inspectTimeline(project)
      await save()
      try {
        await current()
        await d.media.renderManaged(project, job.spec, signal, async output => {
          const report = await inspectMedia(output, warnings, action, signal)
          await current()
          await withContentPublication(d.directory, async () => {
            const ownerId = 'editing-' + action + '-' + previewId
            const { content } = await d.library.managed.importFile(output.video.filePath, {
              ownerOperationId: ownerId, originalName: ownerId + '.mp4', expectedKind: 'video', signal,
            })
            await d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId, referenceId: 'original', contentId: content.id } })
            job.original = { contentId: content.id, report }
            job.state = 'retained'
            await save()
          })
        })
      } catch (error) {
        if (!job.original) { job.state = 'failed'; await save() }
        throw error
      }
    }
    await current()
    job.receipt = await publish(d, project, job)
    job.state = 'published'
    await save()
    return response(job)
  })
}
