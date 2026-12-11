import { type GenerationRun, immutableJsonSnapshot, type JsonObject } from '@hoodmagic/generation-core'
import type { ImageTask } from '@hoodmagic/image-core'
import type {
  VideoTask,
  WorkflowAudioGenerationNode,
  WorkflowImageGenerationNode,
  WorkflowNode,
  WorkflowRecipeReferenceAsset,
  WorkflowTransferRecipeState,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { sanitizeVideoTaskAcceptedRecipe } from '@hoodmagic/video-core'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type {
  ChatResultDependency,
  ChatResultJsonPath,
  ChatResultMediaKind,
  ResolvedChatResult,
  RetainedChatResultDependency,
} from './ChatResultTransferContracts'

type Recipe = Readonly<{
  node: WorkflowNode
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  dependencies: readonly ChatResultDependency[]
}>
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
/** Removes only undefined; false, 0, -1, null and empty strings remain distinct. */
export const chatResultSnapshot = (value: unknown): JsonObject =>
  immutableJsonSnapshot(JSON.parse(JSON.stringify(value)) as Record<string, unknown>)
const pick = (value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]))
const own = (value: Record<string, unknown>, key: string): boolean => Object.hasOwn(value, key)
const base = (mediaKind: ChatResultMediaKind) => ({ id: `chat-result-${mediaKind}-draft`, position: { x: 0, y: 0 } })
const marker = (
  missingFields: readonly string[],
  dependencies: readonly ChatResultDependency[],
): WorkflowTransferRecipeState => ({
  version: 1,
  source: 'chat_result',
  missingFields,
  inputs: dependencies.map((dependency) => ({
    key: dependency.key,
    mediaKind: dependency.mediaKind,
    role: dependency.role,
    order: dependency.order,
    state: dependency.status === 'missing' ? 'missing' : 'unretained',
  })),
})
const dependency = (
  key: string,
  mediaKind: ChatResultDependency['mediaKind'],
  role: string,
  order: number,
  source: unknown,
  strategy: ChatResultDependency['rewrite']['strategy'],
  inputPaths: readonly ChatResultJsonPath[] = [],
  configurationPaths: readonly ChatResultJsonPath[] = [],
  nodePaths: readonly ChatResultJsonPath[] = [],
): ChatResultDependency => {
  const descriptor = object(source)
  return {
    key,
    mediaKind,
    role,
    order,
    source: chatResultSnapshot(descriptor),
    status: 'missing',
    originalName: typeof descriptor.name === 'string' ? descriptor.name.split(/[\\/]/u).at(-1)! : `${key}.${mediaKind}`,
    ...(typeof descriptor.contentIdentity === 'string' ? { contentIdentity: descriptor.contentIdentity } : {}),
    ...(typeof descriptor.contentHash === 'string' ? { contentHash: descriptor.contentHash } : {}),
    metadata: {},
    rewrite: { strategy, inputPaths, configurationPaths, nodePaths },
  }
}
const safeField = <T>(record: Record<string, unknown>, key: string, placeholder: T, missing: string[]): T => {
  if (record[key] !== undefined && record[key] !== null) return record[key] as T
  missing.push(key)
  return placeholder
}
const asMedia = (value: unknown, fallback: ChatResultMediaKind): ChatResultMediaKind =>
  value === 'image' || value === 'video' || value === 'audio' ? value : fallback
const sameVideoSource = (left: Record<string, unknown>, right: Record<string, unknown>): boolean =>
  left.kind === right.kind &&
  (left.kind === 'asset'
    ? left.assetId === right.assetId
    : left.kind === 'video_task'
      ? left.taskId === right.taskId
      : left.kind === 'generation_artifact'
        ? left.runId === right.runId && left.artifactId === right.artifactId
        : false)
const imageModeDependencies = (input: JsonObject): ChatResultDependency[] => {
  const mode = object(input.mode),
    dependencies: ChatResultDependency[] = []
  const first = mode.image ?? mode.input
  if (first)
    dependencies.push(
      dependency(
        'image:0',
        'image',
        'image',
        0,
        first,
        'image_input',
        [['mode', own(mode, 'image') ? 'image' : 'input']],
        [],
        [['data', 'invocationInputs', 0]],
      ),
    )
  else if (mode.type === 'image_to_image')
    dependencies.push(
      dependency(
        'image:0',
        'image',
        'image',
        0,
        {},
        'image_input',
        [['mode', 'input']],
        [],
        [['data', 'imageReferenceAssets', 0]],
      ),
    )
  const extras = Array.isArray(mode.additionalImages)
    ? mode.additionalImages
    : Array.isArray(mode.additionalInputs)
      ? mode.additionalInputs
      : []
  extras.forEach((item, index) => {
    dependencies.push(
      dependency(
        `image:${index + 1}`,
        'image',
        'image',
        index + 1,
        item,
        'image_input',
        [['mode', own(mode, 'additionalImages') ? 'additionalImages' : 'additionalInputs', index]],
        [],
        [['data', 'invocationInputs', index + 1]],
      ),
    )
  })
  if (mode.mask)
    dependencies.push(
      dependency(
        'image:mask',
        'image',
        'mask',
        dependencies.length,
        mode.mask,
        'image_input',
        [['mode', 'mask']],
        [],
        [['data', 'invocationInputs', dependencies.length]],
      ),
    )
  return dependencies
}

/** Pure historical mapping. Never reads catalogs/defaults or writes files/graphs/runs. */
export class ChatResultRecipeMapper {
  static image(task: ImageTask): Recipe {
    const request = object(task.request)
    const input = chatResultSnapshot(
      pick(request, ['prompt', 'origin', 'editMode', 'referenceImages', 'mask', 'referenceImageCount']),
    )
    const configuration = chatResultSnapshot(
      pick(request, [
        'providerProfileId',
        'modelConfigId',
        'runtimeBinding',
        'upstreamModelSnapshot',
        'configurationFingerprint',
        'size',
        'quality',
        'outputFormat',
        'count',
        'parameterSelection',
        'editSizeOverride',
        'editMode',
      ]),
    )
    const dependencies = (Array.isArray(request.referenceImages) ? request.referenceImages : []).map((source, index) =>
      dependency(
        `image:${index}`,
        'image',
        'image',
        index,
        source,
        'image_input',
        [['referenceImages', index]],
        [],
        [['data', 'invocationInputs', index]],
      ),
    )
    // Old safe records sometimes saved the count but not any identity. Keep the gap.
    const count = typeof request.referenceImageCount === 'number' ? request.referenceImageCount : dependencies.length
    for (let index = dependencies.length; index < count; index++)
      dependencies.push(
        dependency(
          `image:${index}`,
          'image',
          'image',
          index,
          {},
          'image_input',
          [['referenceImages', index]],
          [],
          [['data', 'invocationInputs', index]],
        ),
      )
    if (task.type === 'image_edit' && dependencies.length === 0)
      dependencies.push(
        dependency(
          'image:0',
          'image',
          'image',
          0,
          {},
          'image_input',
          [['referenceImages', 0]],
          [],
          [['data', 'invocationInputs', 0]],
        ),
      )
    const masked = request.editMode === 'masked_edit' || Boolean(request.mask)
    if (masked)
      dependencies.push(
        dependency(
          'image:mask',
          'image',
          'mask',
          dependencies.length,
          request.mask ?? {},
          'image_input',
          [['mask']],
          [],
          [['data', 'invocationInputs', dependencies.length]],
        ),
      )
    const mode = masked ? 'image_editor' : 'generate'
    return this.imageSnapshots(input, configuration, dependencies, mode)
  }

  static imageSnapshots(
    input: JsonObject,
    configuration: JsonObject,
    dependencies = imageModeDependencies(input),
    functionMode?: 'generate' | 'image_editor',
  ): Recipe {
    const values = object(configuration),
      missing: string[] = []
    const selection = object(configuration.parameterSelection)
    const mode = object(input.mode)
    const aspectRatio = values.aspectRatio ?? selection.aspectRatio
    const resolutionTier = values.resolutionTier ?? selection.resolutionTier
    const masked = functionMode === 'image_editor' || mode.type === 'edit' || values.editMode === 'masked_edit'
    if (masked && !dependencies.some((item) => item.role === 'image'))
      dependencies = [
        ...dependencies,
        dependency(
          'image:0',
          'image',
          'image',
          0,
          {},
          'image_input',
          [['mode', 'image']],
          [],
          [['data', 'invocationInputs', 0]],
        ),
      ]
    if (masked && !dependencies.some((item) => item.role === 'mask'))
      dependencies = [
        ...dependencies,
        dependency(
          'image:mask',
          'image',
          'mask',
          1,
          {},
          'image_input',
          [['mode', 'mask']],
          [],
          [['data', 'invocationInputs', 1]],
        ),
      ]
    if (!masked)
      dependencies = dependencies.map((item) => ({
        ...item,
        rewrite: { ...item.rewrite, nodePaths: [['data', 'imageReferenceAssets', item.order]] },
      }))
    const data: WorkflowImageGenerationNode['data'] = {
      label: 'Image',
      labelMode: 'default',
      ...(input.prompt === undefined ? {} : { prompt: input.prompt as string }),
      providerProfileId: safeField(values, 'providerProfileId', '', missing),
      modelConfigId: safeField(values, 'modelConfigId', '', missing),
      size: safeField(values, 'size', 'auto', missing),
      quality: safeField(values, 'quality', 'auto', missing),
      outputFormat: safeField(values, 'outputFormat', 'png', missing),
      count: safeField(values, 'count', 1, missing),
      ...(selection.aspectRatio === undefined
        ? {}
        : { aspectRatio: selection.aspectRatio as NonNullable<WorkflowImageGenerationNode['data']['aspectRatio']> }),
      ...(selection.resolutionTier === undefined
        ? {}
        : {
            resolutionTier: selection.resolutionTier as NonNullable<
              WorkflowImageGenerationNode['data']['resolutionTier']
            >,
          }),
      ...(values.aspectRatio === undefined
        ? {}
        : { aspectRatio: values.aspectRatio as NonNullable<WorkflowImageGenerationNode['data']['aspectRatio']> }),
      ...(values.resolutionTier === undefined
        ? {}
        : {
            resolutionTier: values.resolutionTier as NonNullable<WorkflowImageGenerationNode['data']['resolutionTier']>,
          }),
      ...(aspectRatio !== undefined && resolutionTier === undefined
        ? { resolutionTier: safeField(values, 'resolutionTier', '2k', missing) }
        : {}),
      ...(resolutionTier !== undefined && aspectRatio === undefined
        ? { aspectRatio: safeField(values, 'aspectRatio', 'smart', missing) }
        : {}),
      ...(values.editSizeOverride === undefined ? {} : { editSizeOverride: values.editSizeOverride as string }),
      functionMode: masked ? 'image_editor' : 'generate',
      transferRecipe: marker(missing, dependencies),
    }
    if (input.prompt === undefined) missing.push('prompt')
    return {
      node: { ...base('image'), type: 'image_generation', data },
      inputSnapshot: input,
      configurationSnapshot: configuration,
      dependencies,
    }
  }

  static video(
    task: VideoTask,
    accepted?: Readonly<{ inputSnapshot: JsonObject; configurationSnapshot: JsonObject }>,
  ): Recipe {
    if (accepted)
      return this.videoSnapshots(
        chatResultSnapshot(accepted.inputSnapshot),
        chatResultSnapshot(accepted.configurationSnapshot),
      )
    const persisted = sanitizeVideoTaskAcceptedRecipe(task.acceptedRecipe)
    if (persisted)
      return this.videoSnapshots(
        chatResultSnapshot(persisted.inputSnapshot),
        chatResultSnapshot(persisted.configurationSnapshot),
      )
    const request = object(task.request)
    // Task presentation fields and current provider defaults are NOT a recipe.
    const input = chatResultSnapshot(pick(request, ['prompt', 'content']))
    const configuration = chatResultSnapshot({
      ...pick(request, [
        'modelConfigId',
        'provider',
        'model',
        'resolution',
        'ratio',
        'duration',
        'generateAudio',
        'watermark',
        'returnLastFrame',
        'seed',
        'primarySource',
        'annotationDocument',
        'annotationPrompt',
        'attachments',
        'outputFormat',
        'extendDirection',
        'editRange',
      ]),
      ...(request.mode === undefined ? {} : { generationMode: request.mode }),
      ...(request.tools === undefined
        ? {}
        : {
            enableWebSearch:
              Array.isArray(request.tools) && request.tools.some((tool) => object(tool).type === 'web_search'),
          }),
    })
    return this.videoSnapshots(input, configuration)
  }

  static videoSnapshots(input: JsonObject, configuration: JsonObject): Recipe {
    const config = object(configuration),
      missing: string[] = [],
      dependencies: ChatResultDependency[] = []
    const references = Array.isArray(input.references) ? input.references : []
    const primaryMirrors: { index: number; entry: Record<string, unknown> }[] = []
    references.forEach((reference, index) => {
      const entry = object(reference)
      const mediaKind = asMedia(entry.mediaKind, 'image')
      const source = object(entry.source)
      if (
        mediaKind === 'video' &&
        config.primarySource &&
        sameVideoSource(Object.keys(source).length ? source : entry, object(config.primarySource))
      ) {
        primaryMirrors.push({ index, entry })
        return
      }
      const mode = config.generationMode ?? config.mode
      const role =
        entry.role === 'source_asset'
          ? mediaKind === 'image' && (mode === 'first_frame' || mode === 'last_frame')
            ? mode
            : `reference_${mediaKind}`
          : typeof entry.role === 'string'
            ? entry.role
            : `reference_${mediaKind}`
      dependencies.push(
        dependency(
          `video:reference:${index}`,
          mediaKind,
          role,
          typeof entry.order === 'number' ? entry.order : index,
          entry,
          'video_reference',
          [['references', index]],
          [],
          [['data', 'operationReferenceAssets', index]],
        ),
      )
    })
    const content = Array.isArray(input.content) ? input.content : []
    content.forEach((item, index) => {
      const entry = object(item)
      if (entry.type === 'text') return
      const mediaKind = entry.type === 'video_url' ? 'video' : entry.type === 'audio_url' ? 'audio' : 'image'
      dependencies.push(
        dependency(
          `video:content:${index}`,
          mediaKind,
          typeof entry.role === 'string' ? entry.role : `reference_${mediaKind}`,
          index,
          entry,
          'video_reference',
          [['content', index]],
          [],
          [['data', 'operationReferenceAssets', dependencies.length]],
        ),
      )
    })
    const mode = config.generationMode ?? config.mode
    if (config.primarySource)
      dependencies.push(
        dependency(
          'video:primary',
          'video',
          'primary',
          typeof primaryMirrors[0]?.entry.order === 'number' ? primaryMirrors[0].entry.order : 0,
          {
            ...object(config.primarySource),
            ...(primaryMirrors[0]?.entry.contentHash === undefined
              ? {}
              : { contentHash: primaryMirrors[0].entry.contentHash }),
            ...(primaryMirrors[0]?.entry.name === undefined ? {} : { name: primaryMirrors[0].entry.name }),
          },
          'video_primary',
          primaryMirrors.map((item) => ['references', item.index]),
          [['primarySource']],
          [['data', 'primarySource']],
        ),
      )
    else if (mode === 'edit' || mode === 'extend')
      dependencies.push(
        dependency(
          'video:primary',
          'video',
          'primary',
          0,
          {},
          'video_primary',
          [],
          [['primarySource']],
          [['data', 'primarySource']],
        ),
      )
    if (config.annotationDocument)
      dependencies.push(
        dependency(
          'video:annotation',
          'document',
          'annotation',
          0,
          config.annotationDocument,
          'annotation_document',
          [],
          [['annotationDocument']],
          [['data', 'annotationDocument']],
        ),
      )
    const attachments = Array.isArray(config.attachments) ? config.attachments : []
    attachments.forEach((attachment, index) => {
      const entry = object(attachment)
      if (entry.kind === 'document_asset')
        dependencies.push(
          dependency(
            `video:attachment:${index}`,
            'document',
            'attachment',
            index,
            entry,
            'document_attachment',
            [],
            [['attachments', index]],
            [['data', 'attachments', index]],
          ),
        )
    })
    const provider = config.provider ?? config.providerId,
      model = config.model ?? config.modelId
    const data: WorkflowVideoGenerationNode['data'] = {
      label: 'Video',
      labelMode: 'default',
      ...(input.prompt === undefined ? {} : { prompt: input.prompt as string }),
      ...(config.modelConfigId === undefined ? {} : { modelConfigId: config.modelConfigId as string }),
      ...(['hoodmagic', 'volcengine', 'minimax', 'bailian', 'kling', 'google', 'moyu'].includes(String(provider)) &&
      typeof model === 'string' &&
      model
        ? { provider: provider as NonNullable<WorkflowVideoGenerationNode['data']['provider']>, model }
        : {}),
      resolution: safeField(config, 'resolution', '720p', missing),
      ratio: safeField(config, 'ratio', 'adaptive', missing),
      duration: safeField(config, 'duration', -1, missing),
      generateAudio: safeField(config, 'generateAudio', false, missing),
      enableWebSearch: safeField(config, 'enableWebSearch', false, missing),
      watermark: safeField(config, 'watermark', false, missing),
      returnLastFrame: safeField(config, 'returnLastFrame', false, missing),
      ...(mode === undefined
        ? {}
        : { generationMode: mode as NonNullable<WorkflowVideoGenerationNode['data']['generationMode']> }),
      ...(config.functionMode === undefined
        ? {}
        : { functionMode: config.functionMode as NonNullable<WorkflowVideoGenerationNode['data']['functionMode']> }),
      ...(mode === 'edit'
        ? { functionMode: 'video_editor' as const }
        : mode === 'extend'
          ? { functionMode: 'video_extender' as const }
          : {}),
      ...pick(config, [
        'seed',
        'primarySource',
        'annotationDocument',
        'annotationPrompt',
        'attachments',
        'outputFormat',
        'extendDirection',
        'editRange',
        'draft',
        'avatar',
        'motionControl',
      ]),
      ...(config.lipSync && typeof config.lipSync === 'object' ? { lipSync: Object.fromEntries(Object.entries(config.lipSync).filter(([key]) => !['detectionId', 'faceId'].includes(key))) } : {}),
      transferRecipe: marker(missing, dependencies),
    }
    if (input.prompt === undefined) missing.push('prompt')
    if (mode === undefined) missing.push('generationMode')
    if (config.modelConfigId === undefined && model === undefined) missing.push('modelConfigId')
    return {
      node: { ...base('video'), type: 'video_generation', data },
      inputSnapshot: input,
      configurationSnapshot: configuration,
      dependencies,
    }
  }

  static audio(run: GenerationRun): Recipe {
    const input = chatResultSnapshot(run.inputSnapshot),
      configuration = chatResultSnapshot(run.configurationSnapshot)
    const creation = object(input.creation),
      config = object(configuration),
      missing: string[] = []
    const references = Array.isArray(input.references) ? input.references : []
    const dependencies = references.map((reference, index) => {
      const entry = object(reference)
      const mediaKind = asMedia(entry.mediaKind, 'audio')
      return dependency(
        `audio:reference:${index}`,
        mediaKind,
        typeof entry.role === 'string' ? entry.role : `reference_${mediaKind}`,
        typeof entry.order === 'number' ? entry.order : index,
        entry,
        'audio_reference',
        [['references', index]],
        [],
        [['data', 'audioReferenceAssets', index]],
      )
    })
    const intent = creation.intent === 'music' ? 'music' : 'speech'
    if (creation.intent === undefined) missing.push('audioIntent')
    const parameterState = own(object(input), 'parameterState') ? input.parameterState : config.parameterState
    const recordedParameters = parameterState !== undefined && parameterState !== null
    const data: WorkflowAudioGenerationNode['data'] = {
      label: intent === 'music' ? 'Music' : 'Speech',
      labelMode: 'default',
      prompt: safeField(object(input), 'prompt', '', missing),
      modelConfigId: safeField(config, 'modelConfigId', '', missing),
      providerId: '',
      model: '',
      audioIntent: intent,
      ...(intent === 'music' ||
      Object.keys(creation).some((key) =>
        ['lyrics', 'instrumental', 'musicInputMode', 'speechInstruction'].includes(key),
      )
        ? {
            audioContent: {
              lyrics:
                intent === 'music' && creation.musicInputMode === 'lyrics' && creation.instrumental !== true
                  ? safeField(creation, 'lyrics', '', missing)
                  : typeof creation.lyrics === 'string'
                    ? creation.lyrics
                    : '',
              instrumental: intent === 'music' ? safeField(creation, 'instrumental', false, missing) : false,
              musicInputMode:
                intent === 'music'
                  ? safeField<NonNullable<WorkflowAudioGenerationNode['data']['audioContent']>['musicInputMode']>(
                      creation,
                      'musicInputMode',
                      'description',
                      missing,
                    )
                  : 'description',
              ...(creation.speechInstruction === undefined
                ? {}
                : { speechInstruction: creation.speechInstruction as string }),
            },
          }
        : {}),
      ...(!recordedParameters
        ? {}
        : {
            parameterState: parameterState as unknown as NonNullable<
              WorkflowAudioGenerationNode['data']['parameterState']
            >,
          }),
      transferRecipe: marker(missing, dependencies),
    }
    if (!recordedParameters) missing.push('parameterState')
    return {
      node: { ...base('audio'), type: 'audio_generation', data },
      inputSnapshot: input,
      configurationSnapshot: configuration,
      dependencies,
    }
  }

  static generation(run: GenerationRun): Recipe {
    if (run.mediaKind === 'audio') return this.audio(run)
    if (run.mediaKind === 'image')
      return this.imageSnapshots(chatResultSnapshot(run.inputSnapshot), chatResultSnapshot(run.configurationSnapshot))
    if (run.mediaKind === 'video')
      return this.videoSnapshots(chatResultSnapshot(run.inputSnapshot), chatResultSnapshot(run.configurationSnapshot))
    throw new WorkbenchInputError(
      'chat_result_media_invalid',
      'Only image, video and audio results can be transferred.',
    )
  }

  /** Returns fresh objects. The source Chat recipe and selected output are never modified. */
  static applyRetainedDependencies(
    result: ResolvedChatResult,
    retained: ReadonlyMap<string, RetainedChatResultDependency>,
  ): ResolvedChatResult {
    const node = JSON.parse(JSON.stringify(result.node)) as WorkflowNode
    const input = JSON.parse(JSON.stringify(result.inputSnapshot)) as Record<string, unknown>
    const configuration = JSON.parse(JSON.stringify(result.configurationSnapshot)) as Record<string, unknown>
    const recipe = 'transferRecipe' in node.data ? node.data.transferRecipe : undefined
    if (!recipe) throw new WorkbenchInputError('chat_result_recipe_invalid', 'The transfer recipe marker is missing.')
    const inputs = recipe.inputs.map((item) => ({ ...item }))
    for (const dependency of result.dependencies) {
      const copy = retained.get(dependency.key)
      if (!copy) continue
      if (
        dependency.status !== 'available' ||
        !/^[a-f0-9]{64}$/u.test(copy.contentHash) ||
        !copy.contentId ||
        !copy.contentId.startsWith(`${copy.contentHash}.`) ||
        copy.contentHash !== dependency.contentHash ||
        copy.mimeType !== dependency.mimeType ||
        copy.sizeBytes !== dependency.sizeBytes
      ) {
        throw new WorkbenchInputError(
          'chat_result_dependency_mismatch',
          'A retained input does not match its verified historical original.',
        )
      }
      const canonical = {
        source: { kind: 'workbench_content', contentId: copy.contentId },
        mediaKind: dependency.mediaKind,
        role: dependency.role,
        order: dependency.order,
        contentIdentity: `sha256:${copy.contentHash}`,
        contentHash: copy.contentHash,
        origin: 'uploaded_asset',
      }
      let replacement: unknown = canonical
      let native = true
      switch (dependency.rewrite.strategy) {
        case 'image_input':
          native =
            node.type === 'image_generation' &&
            (node.data.functionMode === 'image_editor' ? Boolean(copy.imageInput) : Boolean(copy.asset))
          if (node.type === 'image_generation' && node.data.functionMode !== 'image_editor' && copy.asset) {
            const nativeReference: WorkflowRecipeReferenceAsset = {
              ...copy.asset,
              mediaType: 'Image',
              role: 'reference_image',
              order: dependency.order,
            }
            node.data.imageReferenceAssets = [
              ...(node.data.imageReferenceAssets ?? []).filter((item) => item.order !== dependency.order),
              nativeReference,
            ].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
            replacement = { ...canonical, source: { kind: 'asset', assetId: copy.asset.assetId } }
          } else if (node.type === 'image_generation' && copy.imageInput) {
            if (
              copy.imageInput.contentIdentity !== canonical.contentIdentity ||
              copy.imageInput.role !== dependency.role ||
              copy.imageInput.order !== dependency.order
            )
              throw new WorkbenchInputError(
                'chat_result_dependency_mismatch',
                'The target image input identity does not match the retained original.',
              )
            node.data.invocationInputs = [
              ...(node.data.invocationInputs ?? []).filter(
                (item) => item.role !== dependency.role || item.order !== dependency.order,
              ),
              copy.imageInput,
            ].sort((left, right) => left.order - right.order)
          }
          break
        case 'video_primary':
          native = Boolean(copy.asset)
          if (copy.asset && node.type === 'video_generation') {
            replacement = { kind: 'asset', assetId: copy.asset.assetId }
            node.data.primarySource = { kind: 'asset', assetId: copy.asset.assetId }
            // This is the original primary INPUT, never the selected Chat output.
            node.data.sourceAsset = copy.asset
          }
          break
        case 'video_reference':
          if (dependency.role === 'annotation_frame') {
            // Frames are retained document resources, not generation references.
            // The publishing service re-registers these with annotationDocument.
            break
          }
          native = Boolean(copy.asset)
          if (copy.asset && node.type === 'video_generation') {
            const nativeReference: WorkflowRecipeReferenceAsset = {
              ...copy.asset,
              mediaType:
                dependency.mediaKind === 'video' ? 'Video' : dependency.mediaKind === 'audio' ? 'Audio' : 'Image',
              role: dependency.role as NonNullable<WorkflowRecipeReferenceAsset['role']>,
              order: dependency.order,
            }
            node.data.operationReferenceAssets = [
              ...(node.data.operationReferenceAssets ?? []).filter(
                (item) => item.role !== dependency.role || item.order !== dependency.order,
              ),
              nativeReference,
            ].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
            replacement = { ...canonical, kind: 'asset', assetId: copy.asset.assetId, origin: 'uploaded_asset' }
          }
          break
        case 'document_attachment':
          native = Boolean(copy.asset)
          if (copy.asset) replacement = { kind: 'document_asset', assetId: copy.asset.assetId }
          break
        case 'annotation_document':
          native = Boolean(copy.annotationDocument)
          if (copy.annotationDocument) replacement = copy.annotationDocument
          if (copy.annotationPrompt && node.type === 'video_generation') {
            node.data.annotationPrompt = copy.annotationPrompt
            configuration.annotationPrompt = copy.annotationPrompt
          }
          break
        case 'audio_reference':
          native =
            Boolean(copy.asset) &&
            node.type === 'audio_generation' &&
            (dependency.mediaKind === 'image' || dependency.mediaKind === 'audio')
          if (
            copy.asset &&
            node.type === 'audio_generation' &&
            (dependency.mediaKind === 'image' || dependency.mediaKind === 'audio')
          ) {
            const nativeReference: WorkflowRecipeReferenceAsset = {
              ...copy.asset,
              mediaType: dependency.mediaKind === 'image' ? 'Image' : 'Audio',
              role: dependency.mediaKind === 'image' ? 'reference_image' : 'reference_audio',
              order: dependency.order,
            }
            node.data.audioReferenceAssets = [
              ...(node.data.audioReferenceAssets ?? []).filter(
                (item) => item.role !== dependency.role || item.order !== dependency.order,
              ),
              nativeReference,
            ].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
            replacement = { ...canonical, source: { kind: 'asset', assetId: copy.asset.assetId } }
          }
          break
      }
      // Incomplete native registration never fabricates a supported node binding.
      for (const path of dependency.rewrite.inputPaths)
        setPath(
          input,
          path,
          dependency.rewrite.strategy === 'video_primary' && copy.asset
            ? { ...canonical, source: { kind: 'asset', assetId: copy.asset.assetId }, role: 'reference_video' }
            : dependency.role === 'annotation_frame'
              ? { ...object(getPath(input, path)), ...object(replacement) }
              : replacement,
        )
      for (const path of dependency.rewrite.configurationPaths) setPath(configuration, path, replacement)
      if (
        native &&
        (dependency.rewrite.strategy === 'annotation_document' || dependency.rewrite.strategy === 'document_attachment')
      ) {
        for (const path of dependency.rewrite.nodePaths)
          setPath(node as unknown as Record<string, unknown>, path, replacement)
      }
      const index = inputs.findIndex((item) => item.key === dependency.key)
      if (index >= 0) {
        const { contentId: _id, contentIdentity: _identity, assetId: _asset, ...identityFree } = inputs[index]!
        inputs[index] = {
          ...identityFree,
          state: native ? 'retained' : 'unretained',
          ...(native
            ? {
                contentId: copy.contentId,
                contentIdentity: canonical.contentIdentity,
                ...(copy.asset ? { assetId: copy.asset.assetId } : {}),
              }
            : {}),
        }
      }
    }
    if ('transferRecipe' in node.data) node.data.transferRecipe = { ...recipe, inputs }
    return {
      ...result,
      node,
      inputSnapshot: chatResultSnapshot(input),
      configurationSnapshot: chatResultSnapshot(configuration),
    }
  }

  static rewriteDependencies(
    result: ResolvedChatResult,
    retained: ReadonlyMap<string, RetainedChatResultDependency>,
  ): ResolvedChatResult {
    return this.applyRetainedDependencies(result, retained)
  }
}

const getPath = (root: Record<string, unknown>, path: ChatResultJsonPath): unknown =>
  path.reduce<unknown>(
    (value, key) =>
      value !== null && typeof value === 'object' ? (value as Record<string | number, unknown>)[key] : undefined,
    root,
  )

const setPath = (root: Record<string, unknown>, path: ChatResultJsonPath, value: unknown): void => {
  let cursor: Record<string | number, unknown> = root
  for (let index = 0; index < path.length; index++) {
    const key = path[index]!
    if (['__proto__', 'constructor', 'prototype'].includes(String(key)))
      throw new WorkbenchInputError('chat_result_recipe_invalid', 'An input rewrite path is invalid.')
    if (index === path.length - 1) {
      cursor[key] = JSON.parse(JSON.stringify(value))
      return
    }
    const next = cursor[key]
    if (next === null || typeof next !== 'object') cursor[key] = typeof path[index + 1] === 'number' ? [] : {}
    cursor = cursor[key] as Record<string | number, unknown>
  }
}
