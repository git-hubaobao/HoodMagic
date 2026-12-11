import { join } from 'node:path'
import type { ImageTask } from '@hoodmagic/image-core'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { inspectCreativeLocalOriginal } from './CreativeLocalOriginal'

/** Both delivery and preview read the same native candidates, not a recent
 * file, arbitrary link, provider URL, or mutable presentation ordering. */
export async function readCreativeChatImageOriginals(
  core: Pick<MainCoreRuntime, 'getVideoToolDataDir' | 'lookupImageArtifact'>,
  task: ImageTask,
) {
  const ids = task.result?.artifactIds ?? []
  const requestedCount = Math.max(Number.isSafeInteger(task.request.count) ? task.request.count : 1, ids.length + (task.result?.failedOutputCount ?? 0))
  const root = core.getVideoToolDataDir()
  const roots = [join(root, 'generated-results', 'images'), join(root, 'image-artifacts')]
  const candidates = await Promise.all([...new Set(ids)].map(async id => {
    try {
      const artifact = await core.lookupImageArtifact(id)
      if (!artifact || artifact.id !== id || artifact.taskId !== task.id || !Number.isSafeInteger(artifact.outputIndex) || artifact.outputIndex < 0 || !/^[a-f0-9]{64}$/u.test(artifact.contentHash)) return undefined
      const proof = await inspectCreativeLocalOriginal(id, artifact.filePath, { roots, sha256: artifact.contentHash, sizeBytes: artifact.sizeBytes })
      return { proof, outputIndex: artifact.outputIndex }
    } catch { return undefined }
  }))
  const verified = candidates.filter(candidate => candidate !== undefined)
  const counts = new Map<number, number>()
  for (const { outputIndex } of verified) counts.set(outputIndex, (counts.get(outputIndex) ?? 0) + 1)
  const originals = verified.filter(({ outputIndex }) => counts.get(outputIndex) === 1).sort((a, b) => a.outputIndex - b.outputIndex)
  return { requestedCount, originals }
}
