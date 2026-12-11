import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { WorkflowNode } from '@hoodmagic/video-core'
import type { VideoGenerationNodeViewDto } from '../../../../../shared/video'

/** Result snapshots must resolve exactly; never substitute the first artifact of a multi-output run. */
export function canvasVideoSourceArtifact(
  source: WorkflowNode,
  views?: ReadonlyMap<string, VideoGenerationNodeViewDto>,
): GenerationArtifact | undefined {
  if (source.type === 'video_generation') {
    const view = views?.get(source.id)
    const selection = view?.selection
    return selection?.availability === 'available'
      ? view?.artifacts.find((item) => item.id === selection.artifactId && item.runId === selection.runId)
      : undefined
  }
  if (source.type !== 'video_result' || source.data.source.kind !== 'node_run') return undefined
  const runId = source.data.source.runId
  const candidates = [...(views?.values() ?? [])]
    .flatMap((view) => view.artifacts)
    .filter((item) => item.runId === runId && item.mediaKind === 'video')
  const urls = [source.data.snapshot.localFileUrl, source.data.snapshot.videoUrl].filter(Boolean)
  const exact = candidates.filter((item) => 'url' in item.locator && urls.includes(item.locator.url))
  if (exact.length === 1) return exact[0]
  return urls.length === 0 && candidates.length === 1 ? candidates[0] : undefined
}
