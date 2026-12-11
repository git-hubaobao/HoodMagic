import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { parsePortableVideoAnnotation } from '../../videos/VideoAnnotationPortable'
import type { ChatResultSource } from '../../../shared/ipc/chatResultCanvasTransfer'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { ChatResultRecipeMapper, chatResultSnapshot } from './ChatResultRecipeMapper'
import type {
  ChatResultDependency,
  ChatResultMediaKind,
  ChatResultOriginal,
  ChatResultSourceResolverDependencies,
  ResolvedChatResult,
} from './ChatResultTransferContracts'
export type { ResolvedChatResult, ChatResultSourceResolverDependencies } from './ChatResultTransferContracts'

const fail = (code: string, message: string): never => { throw new WorkbenchInputError(code, message) }
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const identity = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)
const hashOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? /^(?:sha256:)?([a-f0-9]{64})$/iu.exec(value)?.[1]?.toLowerCase() : undefined
const titleFor = (prompt: unknown, fallback: string): string =>
  typeof prompt === 'string' && prompt.trim() ? prompt.trim().split(/\r?\n/u)[0]!.slice(0, 120) : fallback
const sameDependencyIdentity = (reference: ChatResultDependency, primary: ChatResultDependency): boolean => {
  const value = record(reference.source.source) ? reference.source.source : reference.source
  const source = primary.source
  return value.kind === source.kind && (source.kind === 'asset' ? value.assetId === source.assetId :
    source.kind === 'video_task' ? value.taskId === source.taskId :
    source.kind === 'generation_artifact' ? value.runId === source.runId && value.artifactId === source.artifactId : false)
}

/** Identity-only request validation is repeated here even when IPC also validated it. */
const validateSource = (value: unknown): ChatResultSource => {
  if (!record(value) || !identity(value.workspaceItemId)) return fail('chat_result_source_invalid', 'The Chat result identity is invalid.')
  const keys = value.kind === 'image_artifact' ? ['kind', 'workspaceItemId', 'taskId', 'artifactId'] :
    value.kind === 'video_task' ? ['kind', 'workspaceItemId', 'taskId'] :
    value.kind === 'generation_artifact' ? ['kind', 'workspaceItemId', 'runId', 'artifactId', 'messageId'] : []
  if (!keys.length || Object.keys(value).some(key => !keys.includes(key)) ||
    keys.some(key => key !== 'kind' && key !== 'messageId' && !identity(value[key])) ||
    (value.messageId !== undefined && !identity(value.messageId))) return fail('chat_result_source_invalid', 'Only exact Chat result identities are accepted.')
  return { ...value } as ChatResultSource
}

/** Resolves accepted Main history only; does not create projects/files/runs or call a provider. */
export class ChatResultSourceResolver {
  constructor(readonly dependencies: ChatResultSourceResolverDependencies) {}

  async resolve(input: ChatResultSource): Promise<ResolvedChatResult> {
    const source = validateSource(input)
    const data = await this.dependencies.readData()
    if (!data.workspaceItems.some(item => item.id === source.workspaceItemId && item.kind === 'chat')) fail('chat_result_owner_missing', 'The originating Chat is no longer available.')
    switch (source.kind) {
      case 'image_artifact': return this.image(source, data)
      case 'video_task': return this.video(source, data)
      case 'generation_artifact': return this.generation(source)
    }
  }

  private async image(source: Extract<ChatResultSource, { kind: 'image_artifact' }>, data: VideoToolData): Promise<ResolvedChatResult> {
    const tasks = data.imageTasks.filter(task => task.id === source.taskId)
    const artifacts = data.imageArtifacts.filter(artifact => artifact.id === source.artifactId)
    const task = tasks[0], artifact = artifacts[0]
    if (tasks.length !== 1 || artifacts.length !== 1 || !task || !artifact ||
      task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== source.workspaceItemId ||
      artifact.taskId !== task.id || !task.result?.artifactIds.includes(artifact.id)) {
      fail('chat_result_owner_invalid', 'The selected image does not belong to this Chat task.')
    }
    const original = await this.verifiedOriginal(await this.dependencies.readImageOriginal(artifact!), 'image', {
      contentIdentity: artifact!.contentIdentity, contentHash: artifact!.contentHash,
      mimeType: artifact!.mimeType, sizeBytes: artifact!.sizeBytes,
    })
    // The reader must resolve this very artifact, not a display thumbnail or another output.
    if (await realpath(artifact!.filePath).catch(() => undefined) !== original.filePath) fail('chat_result_original_mismatch', 'The controlled image reader returned a different original.')
    const recipe = ChatResultRecipeMapper.image(task!)
    return this.finish(source, { ...recipe, mediaKind: 'image',
      title: titleFor(task!.request.prompt, 'Image'), sourceCreatedAt: artifact!.createdAt,
      original: { ...original, metadata: chatResultSnapshot({ ...original.metadata,
        ...(artifact!.width === undefined ? {} : { width: artifact!.width }),
        ...(artifact!.height === undefined ? {} : { height: artifact!.height }),
      }) },
    })
  }

  private async video(source: Extract<ChatResultSource, { kind: 'video_task' }>, data: VideoToolData): Promise<ResolvedChatResult> {
    const tasks = data.tasks.filter(task => task.id === source.taskId), task = tasks[0]
    if (tasks.length !== 1 || !task || task.status !== 'succeeded' || task.origin?.kind === 'workflow') fail('chat_result_owner_invalid', 'The selected video is not a successful Chat result.')
    const owners = [task!.conversationId, task!.request?.conversationId, task!.origin?.kind === 'quick_generate' ? task!.origin.conversationId : undefined].filter(id => id !== undefined)
    if (owners.length === 0) {
      // Legacy history may predate explicit owner fields. Only one positive
      // Main-owned Chat membership can prove ownership; never infer a default.
      const memberships = data.workspaceItems.filter(item => item.kind === 'chat')
        .flatMap(item => item.taskIds.filter(id => id === task!.id).map(() => item.id))
      if (memberships.length !== 1 || memberships[0] !== source.workspaceItemId) fail('chat_result_owner_invalid', 'The historical video has no unique Chat owner.')
    } else if (owners.some(id => id !== source.workspaceItemId)) fail('chat_result_owner_invalid', 'The video belongs to another Chat.')
    // Legacy video_task has one persisted output. Reject any newer multi-output record.
    const raw = task as unknown as Record<string, unknown>
    if (Array.isArray(raw.artifactIds) && raw.artifactIds.length !== 1 || Array.isArray(raw.outputs) && raw.outputs.length !== 1) fail('chat_result_source_ambiguous', 'Select an exact video artifact for this multi-output task.')
    const original = await this.verifiedOriginal(await this.dependencies.readVideoOriginal(task!), 'video')
    if (!task!.localFilePath || await realpath(task!.localFilePath).catch(() => undefined) !== original.filePath) fail('chat_result_original_mismatch', 'The controlled video reader returned a different original.')
    const accepted = await this.dependencies.readAcceptedVideoOperation?.(task!)
    const recipe = ChatResultRecipeMapper.video(task!, accepted)
    return this.finish(source, { ...recipe, mediaKind: 'video', title: titleFor(recipe.inputSnapshot.prompt, 'Video'),
      sourceCreatedAt: task!.createdAt, original: { ...original, metadata: chatResultSnapshot({ ...original.metadata,
        ...(task!.outputDurationSeconds === undefined ? {} : { durationMs: task!.outputDurationSeconds * 1_000 }),
      }) } })
  }

  private assertOwner(source: Extract<ChatResultSource, { kind: 'generation_artifact' }>, run: GenerationRun): void {
    if (run.id !== source.runId || run.owner?.kind !== 'chat' ||
      run.owner.workspaceItemId !== source.workspaceItemId ||
      (source.messageId !== undefined && run.owner.messageId !== source.messageId) ||
      run.nodeId !== run.owner.messageId || !run.artifactIds.includes(source.artifactId) ||
      !['image', 'video', 'audio'].includes(run.mediaKind) || run.purpose === 'asset_adoption') {
      fail('chat_result_owner_invalid', 'The selected attempt belongs to another Chat or message.')
    }
  }

  private assertArtifact(run: GenerationRun, artifact: GenerationArtifact | undefined, source: Extract<ChatResultSource, { kind: 'generation_artifact' }>): asserts artifact is GenerationArtifact {
    if (!artifact || artifact.id !== source.artifactId || artifact.runId !== run.id || artifact.workflowId !== run.workflowId ||
      artifact.nodeId !== run.nodeId || artifact.mediaKind !== run.mediaKind || artifact.availability !== 'available' ||
      artifact.origin === 'uploaded_asset') fail('chat_result_artifact_unavailable', 'The exact historical artifact is not available.')
  }

  private async generation(source: Extract<ChatResultSource, { kind: 'generation_artifact' }>): Promise<ResolvedChatResult> {
    let run = await this.dependencies.getRun(source.runId)
    if (!run) fail('chat_result_owner_missing', 'The historical attempt is unavailable.')
    this.assertOwner(source, run!)
    let artifact: GenerationArtifact
    if (run!.mediaKind === 'audio') {
      // Deliberately NOT ChatAudioService.recipe/current message/latest selection.
      const exact = await this.dependencies.readAudioOutput({ workspaceItemId: source.workspaceItemId,
        messageId: run!.owner!.kind === 'chat' ? run!.owner!.messageId : '', runId: source.runId, artifactId: source.artifactId })
      run = exact.run
      this.assertOwner(source, run)
      artifact = exact.artifact
    } else {
      const matches = (await this.dependencies.getArtifacts(run!.id)).filter(item => item.id === source.artifactId)
      if (matches.length !== 1) fail('chat_result_artifact_unavailable', 'The exact historical artifact is unavailable or ambiguous.')
      artifact = matches[0]!
    }
    this.assertArtifact(run!, artifact, source)
    const original = await this.verifiedOriginal(await this.dependencies.readGenerationOriginal(artifact), run!.mediaKind as ChatResultMediaKind, {
      contentIdentity: artifact.contentIdentity,
      ...(typeof artifact.metadata.mimeType === 'string' ? { mimeType: artifact.metadata.mimeType } : {}),
      ...(typeof artifact.metadata.sizeBytes === 'number' ? { sizeBytes: artifact.metadata.sizeBytes } : {}),
    })
    const recipe = ChatResultRecipeMapper.generation(run!)
    return this.finish(source, { ...recipe, mediaKind: run!.mediaKind as ChatResultMediaKind,
      title: titleFor(recipe.inputSnapshot.prompt, run!.mediaKind === 'audio' && recipe.node.type === 'audio_generation' && recipe.node.data.audioIntent === 'music' ? 'Music' : run!.mediaKind),
      sourceCreatedAt: artifact.createdAt, original: { ...original, metadata: chatResultSnapshot({ ...artifact.metadata, ...original.metadata }) } })
  }

  private async finish(source: ChatResultSource, result: ResolvedChatResult): Promise<ResolvedChatResult> {
    const dependencies: ChatResultDependency[] = []
    const queue = [...result.dependencies]
    let inputSnapshot = result.inputSnapshot
    for (const dependency of queue) {
      try {
        const read = await this.dependencies.readDependency(dependency, source)
        if (!read) { dependencies.push(dependency); continue }
        const original = await this.verifiedOriginal(read, dependency.mediaKind, {
          ...(dependency.contentIdentity ? { contentIdentity: dependency.contentIdentity } : {}),
          ...(dependency.contentHash ? { contentHash: dependency.contentHash } : {}),
          ...(typeof dependency.source.mimeType === 'string' ? { mimeType: dependency.source.mimeType } : {}),
          ...(typeof dependency.source.size === 'number' ? { sizeBytes: dependency.source.size } : {}),
        })
        if (dependency.rewrite.strategy === 'annotation_document') {
          // Existing Main portable() verifies document/source/frame ownership.
          // Keep its complete annotation objects/timing, never frame URLs alone.
          let payload: ReturnType<typeof parsePortableVideoAnnotation>
          try { payload = parsePortableVideoAnnotation(original.metadata.payload) }
          catch { fail('chat_result_dependency_mismatch', 'The annotation reader returned invalid portable content.') }
          const primary = dependencies.find(item => item.key === 'video:primary')
          if (payload!.version !== dependency.source.version || payload!.sourceRevision !== dependency.source.sourceRevision ||
            (primary?.contentHash && payload!.sourceRevision !== primary.contentHash) ||
            !Array.isArray(original.metadata.frames) || original.metadata.frames.length > 30) {
            fail('chat_result_dependency_mismatch', 'The annotation reader returned a different document or primary-source revision.')
          }
          const originals = original.metadata.frames as readonly unknown[]
          await Promise.all(payload!.frames.map(async (frame) => {
            const descriptor = originals.find(item => record(item) && item.contentHash === frame.contentHash)
            if (!record(descriptor) || typeof descriptor.filePath !== 'string' || typeof descriptor.sizeBytes !== 'number') {
              return fail('chat_result_dependency_mismatch', 'A historical annotation frame original is unavailable.')
            }
            return this.verifiedOriginal({ filePath: descriptor.filePath, contentHash: frame.contentHash,
              contentIdentity: `sha256:${frame.contentHash}`, sizeBytes: descriptor.sizeBytes, mimeType: 'image/png',
              metadata: { width: frame.width, height: frame.height } }, 'image')
          }))
          inputSnapshot = chatResultSnapshot({ ...inputSnapshot, annotationDocumentContent: payload! })
          // Frames belong to this one portable dependency. prepare copies all
          // verified metadata.frames and installPortable rebinds the document;
          // no duplicate frame assets or retained-map keys are introduced.
        }
        dependencies.push({ ...dependency, ...original, status: 'available' })
      } catch {
        // A corrupt/expired historical INPUT may not destroy a valid selected V1.
        // Keep its exact descriptor and a blocking marker, rather than silently dropping it.
        // The port is Main-only and is forbidden from making supplier calls.
        // Any controlled input read/integrity failure remains a visible gap.
        // Selected-output reads occur outside finish and are never swallowed.
        dependencies.push(dependency)
      }
    }
    // task.request is Main's persisted effectiveRequest. Operation transport
    // content includes its primary video once; it must not become a second input.
    const primaryIndex = dependencies.findIndex(item => item.key === 'video:primary')
    if (primaryIndex >= 0) {
      const primary = dependencies[primaryIndex]!
      const mirror = dependencies.find(item => item.rewrite.strategy === 'video_reference' &&
        item.mediaKind === 'video' && item.status === 'available' && primary.status === 'available' &&
        item.contentHash === primary.contentHash &&
        (sameDependencyIdentity(item, primary) || (item.key.startsWith('video:content:') && item.filePath === primary.filePath)))
      if (mirror) {
        dependencies[primaryIndex] = { ...primary, order: mirror.order, rewrite: { ...primary.rewrite,
          inputPaths: [...primary.rewrite.inputPaths, ...mirror.rewrite.inputPaths] } }
        dependencies.splice(dependencies.indexOf(mirror), 1)
      }
    }
    if (['image_generation', 'video_generation', 'audio_generation'].includes(result.node.type) && 'transferRecipe' in result.node.data) {
      const node = { ...result.node, data: { ...result.node.data,
        transferRecipe: { ...result.node.data.transferRecipe!, inputs: dependencies.map(item => ({
          key: item.key, mediaKind: item.mediaKind, role: item.role, order: item.order,
          state: item.status === 'available' ? 'unretained' as const : 'missing' as const,
        })) },
      } } as ResolvedChatResult['node']
      return { ...result, node, dependencies, inputSnapshot }
    }
    return { ...result, dependencies, inputSnapshot }
  }

  private async verifiedOriginal(value: ChatResultOriginal | undefined, mediaKind: ChatResultDependency['mediaKind'],
    expected: Partial<Pick<ChatResultOriginal, 'contentIdentity' | 'contentHash' | 'mimeType' | 'sizeBytes'>> = {}): Promise<ChatResultOriginal> {
    if (!value || !isAbsolute(value.filePath) || !hashOf(value.contentHash) ||
      hashOf(value.contentIdentity) !== hashOf(value.contentHash) || !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 1 ||
      !/^[a-z0-9.+_-]+\/[a-z0-9.+_-]+$/iu.test(value.mimeType) ||
      (mediaKind !== 'document' && !value.mimeType.startsWith(`${mediaKind}/`))) fail('chat_result_original_missing', 'The selected result has no verified controlled original.')
    try {
      const info = await lstat(value!.filePath)
      if (!info.isFile() || info.isSymbolicLink() || info.size !== value!.sizeBytes) fail('chat_result_original_mismatch', 'The controlled original failed its size or file check.')
      const filePath = await realpath(value!.filePath), hash = createHash('sha256')
      for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer)
      const contentHash = hash.digest('hex'), after = await lstat(filePath)
      if (contentHash !== hashOf(value!.contentHash) || info.size !== after.size || info.mtimeMs !== after.mtimeMs ||
        (expected.contentIdentity !== undefined && contentHash !== hashOf(expected.contentIdentity)) ||
        (expected.contentHash !== undefined && contentHash !== hashOf(expected.contentHash)) ||
        (expected.mimeType !== undefined && value!.mimeType !== expected.mimeType) ||
        (expected.sizeBytes !== undefined && value!.sizeBytes !== expected.sizeBytes)) fail('chat_result_original_mismatch', 'The controlled original failed its historical identity check.')
      return { ...value!, filePath, contentHash, contentIdentity: `sha256:${contentHash}`, metadata: chatResultSnapshot({
        ...value!.metadata, mimeType: value!.mimeType, sizeBytes: value!.sizeBytes,
      }) }
    } catch (error) {
      if (error instanceof WorkbenchInputError) throw error
      return fail('chat_result_original_missing', 'The controlled original cannot be read.')
    }
  }
}
