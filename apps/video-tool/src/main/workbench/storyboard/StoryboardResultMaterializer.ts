import { matchesCanvasRun } from './StoryboardCanvasOwnership'
import type { StoryboardGenerationRecord } from './StoryboardStoreContracts'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { StoryboardCellVersion } from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { managedContentUrl } from '../library/ManagedContentStore'
import type { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { inspectVideoInputFile, type VideoInputMediaFacts } from '../../assets/VideoInputMediaFacts'
import { inspectVideoDisplayFacts, type VideoDisplayFacts } from '../../videos/videoDisplayFacts'

export class StoryboardResultMaterializer {
  constructor(private readonly d: { library: WorkbenchLibraryService; host: GenerationRuntimeHost; audio: AudioArtifactStore; readImage(artifact: GenerationArtifact): Promise<Uint8Array>; readVideo?(artifact: GenerationArtifact): Promise<import('../../features/generation/video/VideoArtifactMaterializer').MaterializedVideoArtifactFile | undefined> }) {}
  async materialize(run: GenerationRun, artifact: GenerationArtifact, record?: StoryboardGenerationRecord): Promise<StoryboardCellVersion> {
    const cellId = record && matchesCanvasRun(record, run) ? record.view.target.cellId :
      run.owner?.kind === 'storyboard' && run.nodeId === run.owner.cellId ? run.owner.cellId : undefined
    if (!cellId || artifact.runId !== run.id || artifact.workflowId !== run.workflowId || artifact.nodeId !== run.nodeId || !run.artifactIds.includes(artifact.id) || artifact.availability !== 'available' || artifact.mediaKind !== run.mediaKind) throw new StoryboardInputError('storyboard_result_unavailable', 'The original output is not available for this cell.')
    const common = { versionId: 'sbv-' + createHash('sha256').update(run.id + ':' + artifact.id).digest('hex'), cellId, origin: 'generation' as const, createdAt: run.updatedAt, sourceRunId: run.id, sourceArtifactId: artifact.id, frozenInputId: run.commandId }
    if (artifact.mediaKind === 'text') {
      const text = artifact.locator.kind === 'inline_text' ? artifact.locator.text : await this.d.host.resolveTextArtifact(artifact)
      if (text === undefined) throw new StoryboardInputError('storyboard_result_save_pending', 'The text original is not yet available.')
      return { ...common, text }
    }
    await this.d.library.initialize()
    const ownerOperationId = 'storyboard-result:' + artifact.id
    let filePath: string, temporary = false, durationMs: number | undefined, expectedSha256: string | undefined, expectedSizeBytes: number | undefined
    let videoFacts: VideoInputMediaFacts | undefined
    let displayFacts: VideoDisplayFacts | undefined
    if (artifact.mediaKind === 'image') {
      const directory = join(this.d.library.managed.directory, 'staging')
      await mkdir(directory, { recursive: true })
      filePath = join(directory, 'storyboard-' + randomUUID() + '.image')
      await writeFile(filePath, await this.d.readImage(artifact), { flag: 'wx' }); temporary = true
    } else if (artifact.mediaKind === 'audio') {
      const original = await this.d.audio.get(artifact.id)
      if (!original || original.runId !== run.id || original.contentIdentity !== artifact.contentIdentity) throw new StoryboardInputError('storyboard_result_save_pending', 'The audio original is not yet available.')
      filePath = original.filePath; durationMs = original.metadata.durationMs
    } else if (artifact.mediaKind === 'video') {
      const original = await this.d.readVideo?.(artifact)
      if (!original || original.artifactId !== artifact.id || artifact.locator.kind !== 'controlled_local' ||
        original.locator.url !== artifact.locator.url || original.contentIdentity !== artifact.contentIdentity ||
        original.contentIdentity !== 'sha256:' + original.sha256 || !Number.isSafeInteger(original.sizeBytes) || original.sizeBytes <= 0)
        throw new StoryboardInputError('storyboard_result_save_pending', 'The video original is not yet available.')
      filePath = original.filePath; expectedSha256 = original.sha256; expectedSizeBytes = original.sizeBytes
      // Result originals are already integrity checked by the video materializer.
      // Input admission limits and optional container metadata must not discard a valid output.
      videoFacts = await inspectVideoInputFile(filePath, 'Video').catch(() => undefined)
      displayFacts = await inspectVideoDisplayFacts(filePath, original.sha256)
      if (videoFacts && videoFacts.sizeBytes !== original.sizeBytes) throw new StoryboardInputError('storyboard_result_save_pending', 'The saved video size changed.')
      if (videoFacts?.durationSeconds !== undefined) durationMs = Math.round(videoFacts.durationSeconds * 1000)
    } else throw new StoryboardInputError('storyboard_generation_unsupported', 'The output kind is unsupported.')
    try {
      const originalName = artifact.id + (artifact.mediaKind === 'image' ? '.png' : artifact.mediaKind === 'video' ? extname(filePath) || '.mp4' : '.wav')
      const imported = await this.d.library.managed.importFile(filePath, { ownerOperationId, originalName })
      if (imported.content.contentKind !== artifact.mediaKind || expectedSha256 && imported.content.sha256 !== expectedSha256 || expectedSizeBytes !== undefined && imported.content.sizeBytes !== expectedSizeBytes) throw new StoryboardInputError('storyboard_result_save_pending', 'Output bytes do not match the expected media kind or identity.')
      const width = displayFacts?.displayWidth ?? videoFacts?.displayWidth ?? videoFacts?.width ?? imported.facts.width
      const height = displayFacts?.displayHeight ?? videoFacts?.displayHeight ?? videoFacts?.height ?? imported.facts.height
      // Shared bytes retain their first blob name; each candidate names its own artifact.
      return { ...common, mediaSource: { contentId: imported.content.id, mediaKind: artifact.mediaKind, name: originalName, availability: 'available', previewUrl: managedContentUrl(imported.content.id), sourceRunId: run.id, sourceArtifactId: artifact.id, ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }), ...(durationMs === undefined ? {} : { durationMs }) } }
    } finally { if (temporary) await unlink(filePath).catch(() => {}) }
  }
}
