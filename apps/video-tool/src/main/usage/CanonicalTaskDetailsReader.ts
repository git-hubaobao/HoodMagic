import { access } from 'node:fs/promises'
import { type GenerationArtifact, sameGenerationOwner } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import {
  type CanonicalTaskDetails,
  type CanonicalTaskTarget,
  parseCanonicalTaskTarget,
} from '../../shared/usage/canonicalTaskDetails'
import { CanonicalUsageError } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import { projectCanonicalTaskDetails, projectTaskOutputFacts } from './CanonicalTaskDetailProjection'
import { type CanonicalVideoFactsProbe, readCanonicalVideoOutputFacts } from './CanonicalTaskVideoFacts'
import type { CanonicalUsageStorePort } from './CanonicalUsageStoreContracts'

function missing(): never {
  throw new CanonicalUsageError('usage_task_unavailable', 'The exact task history record is unavailable.')
}
function mismatch(): never {
  throw new CanonicalUsageError('usage_source_mismatch', 'The task history identity does not belong to this project.')
}

/** Exact alias resolution is independent of page size, active Chat and the current filters. */
export async function readCanonicalTaskDetails(
  targetValue: CanonicalTaskTarget,
  dependencies: Readonly<{
    store: CanonicalUsageStorePort
    readData(): Promise<VideoToolData>
    getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
    includeAttempts?: boolean
    inspectVideoFacts?: CanonicalVideoFactsProbe
  }>,
): Promise<CanonicalTaskDetails> {
  const target = parseCanonicalTaskTarget(targetValue),
    { store } = dependencies
  const matchesTarget = (candidate: CanonicalUsageRecord): boolean => Boolean(candidate.owner && (candidate.owner.kind === 'storyboard' ? candidate.owner.bookId === target.bookId && candidate.owner.cellId === target.cellId : candidate.owner.workspaceItemId === target.workspaceItemId))
  let record: CanonicalUsageRecord | undefined
  if (target.attemptId) record = await store.canonicalUsage({ type: 'get', input: { attemptId: target.attemptId } })
  else if (target.runId)
    record = await store.canonicalUsage({ type: 'findAlias', input: { alias: { kind: 'run', id: target.runId } } })
  else if (target.taskId) {
    const taskId = target.taskId
    const candidates = await Promise.all(
      (['legacy_image_task', 'legacy_video_task'] as const).map((kind) =>
        store.canonicalUsage({ type: 'findAlias', input: { alias: { kind, id: taskId } } }),
      ),
    )
    const matches = candidates.filter(
      (candidate): candidate is CanonicalUsageRecord => Boolean(candidate && matchesTarget(candidate)),
    )
    const ids = new Set(matches.map((candidate) => candidate.attemptId))
    if (ids.size > 1) mismatch()
    record = matches[0]
  }
  if (!record) missing()
  if (!record.owner || !matchesTarget(record)) mismatch()
  const owner = record.owner
  if (target.runId && record.runId !== target.runId) mismatch()
  const aliases = await store.canonicalUsage({ type: 'getAliases', input: { attemptId: record.attemptId } })
  if (
    target.taskId &&
    !(owner.kind === 'chat' && owner.messageId === target.taskId) &&
    !aliases.some(
      (alias) =>
        (alias.kind === 'legacy_image_task' || alias.kind === 'legacy_video_task') && alias.id === target.taskId,
    )
  )
    mismatch()
  const run = record.runId ? await store.canonicalUsage({ type: 'getRun', input: { runId: record.runId } }) : undefined
  if (run?.owner && !sameGenerationOwner(run.owner, owner)) mismatch()
  const data = await dependencies.readData()
  const imageAlias = aliases.find((alias) => alias.kind === 'legacy_image_task')
  const videoAlias = aliases.find((alias) => alias.kind === 'legacy_video_task')
  const imageTask = imageAlias ? data.imageTasks.find((task) => task.id === imageAlias.id) : undefined
  const videoTask = videoAlias ? data.tasks.find((task) => task.id === videoAlias.id) : undefined
  const videoChat =
    videoTask?.conversationId ??
    videoTask?.request?.conversationId ??
    (videoTask?.origin?.kind === 'quick_generate' ? videoTask.origin.conversationId : undefined)
  if (owner.kind === 'chat' && videoChat && videoChat !== owner.workspaceItemId) mismatch()
  if (
    owner.kind === 'chat' &&
    imageTask?.request.origin.kind === 'chat' &&
    imageTask.request.origin.workspaceItemId !== owner.workspaceItemId
  )
    mismatch()
  const imageArtifacts = imageTask
    ? data.imageArtifacts.filter((artifact) => artifact.taskId === imageTask.id).slice(0, 100)
    : []
  const artifacts = run ? await dependencies.getArtifacts(run.id) : []
  // The logical task is stored in ledger search text; exact equality and owner checks follow.
  const related = dependencies.includeAttempts === false ? { items: [record], nextCursor: undefined } : await store.canonicalUsage({
    type: 'query',
    input: {
      timezone: 'UTC',
      ...(target.bookId !== undefined ? { bookId: target.bookId } : { workspaceItemId: target.workspaceItemId }),
      search: record.logicalTaskId,
      limit: 100,
    },
  })
  const attempts = related.items.filter(
    (candidate) =>
      candidate.logicalTaskId === record.logicalTaskId &&
      candidate.owner &&
      sameGenerationOwner(candidate.owner, owner),
  )
  if (!attempts.some((candidate) => candidate.attemptId === record.attemptId)) attempts.unshift(record)
  const detail = projectCanonicalTaskDetails({
    record,
    run,
    artifacts,
    imageTask,
    videoTask,
    imageArtifacts,
    attempts,
    attemptsTruncated: Boolean(related.nextCursor) || attempts.length > 100,
  })
  const missingImages = new Set<number>()
  await Promise.all(
    (run ? [] : imageArtifacts).map(async (artifact) => {
      try {
        await access(artifact.filePath)
      } catch {
        missingImages.add(artifact.outputIndex)
      }
    }),
  )
  let videoMissing = false
  let videoFacts: ReturnType<typeof projectTaskOutputFacts> = {}
  if (!run && videoTask?.localFilePath) {
    try {
      await access(videoTask.localFilePath)
    } catch {
      videoMissing = true
    }
    if (!videoMissing) {
      const facts = await (dependencies.inspectVideoFacts ?? readCanonicalVideoOutputFacts)(
        videoTask.localFilePath,
      ).catch(() => undefined)
      videoFacts = projectTaskOutputFacts(facts)
    }
  }
  return {
    ...detail,
    outputs: detail.outputs.map((output) => {
      const actual = !run && videoTask ? { ...output, ...videoFacts } : output
      return missingImages.has(output.outputIndex) || videoMissing ? { ...actual, state: 'missing' } : actual
    }),
  }
}
