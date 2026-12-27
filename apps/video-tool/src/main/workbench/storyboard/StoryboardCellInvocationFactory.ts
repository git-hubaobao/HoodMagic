import { applyStoryboardTextProcessing } from './StoryboardTextProcessing'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { validateStoryboardAudioOriginals } from './StoryboardAudioPreflight'
import { immutableJsonSnapshot, type JsonObject } from '@hoodmagic/generation-core'
import { decodeImageGenerationCapabilities, sanitizeImageAdvancedOptions, imageAdvancedOptionKeys } from '@hoodmagic/image-core'
import type { WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import type { StoryboardCellAddress, StoryboardCell, StoryboardMediaSource, StoryboardReferenceRole, StoryboardWriteGuard } from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { resolveStoryboardCellModelId } from '../../../shared/workbench/storyboardCellModelSelection'
import { isStoryboardContextCell, storyboardContextText } from '../../../shared/workbench/storyboardContext'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { TextGenerationRuntime } from '../../features/generation/text/TextGenerationRuntime'
import type { ImageGenerationRuntime } from '../../features/generation/image/ImageGenerationRuntime'
import { decodeImagePreparationConfiguration, decodeImagePreparationInput } from '../../features/generation/image/ImageGenerationRequestPreparerSnapshot'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import type { MainOnlyResolvedProviderRuntimeBinding, ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { mainImageAdapterContract } from '../../media/imageSizingCapabilities'
import { compileMainImageSizeIntent } from '../../images/imageGenerationIntent'
import { audioAdapterModelFromRuntimeBinding, audioIntentForAdapter, isAudioAdapterId, type AudioRuntimeBindingResolver, type ProviderAudioReferenceResolver } from '../../features/generation/audio/AudioProviderAdapter'
import { createAudioParameterSchemaRegistry } from '../../features/generation/audio/AudioParameterSchema'
import { freezeAudioCreation } from '../../features/generation/audio/AudioCreationContent'
import { audioCapabilityFingerprint } from '../../features/generation/audio/AudioGenerationInvocation'
import type { StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import { prepareStoryboardVideoCellInvocation } from './StoryboardVideoCellInvocation'
import { storyboardReferencePrompt } from '../../../shared/workbench/storyboardReferencePrompt'
import { storyboardColumnCategory } from '../../../shared/workbench/storyboardColumnCategories'
import { compileStoryboardVisualPrompt, compileStoryboardVideoPrompt } from './StoryboardPromptCompiler'

export type StoryboardInvocationDependencies = Readonly<{
  store: WorkbenchStorePort; library: WorkbenchLibraryService
  text: TextGenerationRuntime; image: ImageGenerationRuntime
  catalog(): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
  resolveAudioBinding: AudioRuntimeBindingResolver; validateAudioReferences: ProviderAudioReferenceResolver
  resolveVideoBinding(modelConfigId: string): Promise<MainOnlyResolvedProviderRuntimeBinding>
}>
/** Compiles acknowledged cell drafts. No fabricated graph or hidden workspace exists. */
export class StoryboardCellInvocationFactory {
  constructor(private readonly d: StoryboardInvocationDependencies) {}
  async prepare(target: StoryboardCellAddress): Promise<StoryboardPreparedInvocation> {
    return this.compile(target, false)
  }
  /** Authoring uses the exact saved owner/model/originals before lyrics or a description exists. */
  async prepareCover(target: StoryboardCellAddress): Promise<StoryboardPreparedInvocation> {
    return this.compile(target, true)
  }
  private async compile(target: StoryboardCellAddress, coverAuthoring: boolean): Promise<StoryboardPreparedInvocation> {
    const document = await this.d.store.workbench({ type: 'getStoryboardBook', input: { bookId: target.bookId } })
    const cell = document.cells.find(item => item.cellId === target.cellId && item.rowId === target.rowId && item.columnId === target.columnId)
    const column = document.columns.find(item => item.columnId === target.columnId && !item.deletedAt)
    const row = document.rows.find(item => item.rowId === target.rowId && !item.deletedAt)
    if (!cell || !column || !row || document.book.deletedAt) throw new StoryboardInputError('storyboard_deleted', 'The cell is unavailable.')
    const mediaKind = column.kind === 'motion' ? 'text' : column.kind
    if (coverAuthoring && mediaKind !== 'audio') throw new StoryboardInputError('storyboard_cover_unavailable', 'Cover preprocessing requires an audio cell.')
    if (mediaKind !== 'text' && mediaKind !== 'image' && mediaKind !== 'audio' && mediaKind !== 'video') throw new StoryboardInputError('storyboard_generation_unsupported', 'This column does not support cell generation.')
    // v20 materializes legacy active defaults in the visible cell draft once.
    // Retained book/column compatibility records cannot steer a new task invisibly.
    const inherited = storyboardReferencePrompt(cell, column, document)
    const draft = inherited ? { ...cell.draft, prompt: inherited.prompt } : cell.draft
    const catalog = await this.d.catalog()
    const defaults = catalog.defaults ?? {}
    const projectedDefaults = {
      ...(defaults.defaultTextModelId ? { text: defaults.defaultTextModelId } : {}),
      ...(defaults.defaultImageModelId ? { image: defaults.defaultImageModelId } : {}),
      ...(defaults.defaultVideoModelId ? { video: defaults.defaultVideoModelId } : {}),
      ...(defaults.defaultAudioModelId ? { audio: defaults.defaultAudioModelId } : {}),
      ...(defaults.defaultSpeechModelId ? { speech: defaults.defaultSpeechModelId } : {}),
      ...(defaults.defaultMusicModelId ? { music: defaults.defaultMusicModelId } : {}),
      ...(defaults.defaultVideoToSoundModelId ? { video_to_sound: defaults.defaultVideoToSoundModelId } : {}),
      ...(defaults.defaultTextToSoundModelId ? { text_to_sound: defaults.defaultTextToSoundModelId } : {}),
    }
    // Match the public catalog's reviewed-intent projection of pre-mode audio defaults.
    const legacyAudio = catalog.mediaModelConfigs.find(model => model.id === defaults.defaultAudioModelId && model.mediaKind === 'audio')
    if (legacyAudio && isAudioAdapterId(legacyAudio.adapterId)) projectedDefaults[audioIntentForAdapter(legacyAudio.adapterId)] ??= legacyAudio.id
    const modelConfigId = resolveStoryboardCellModelId(draft, mediaKind, projectedDefaults)
    if (typeof modelConfigId !== 'string' || !modelConfigId) throw new StoryboardInputError('storyboard_model_required', 'Choose a model for this cell.')
    const selected = new Map<string, StoryboardCell>([[cell.cellId, cell]])
    const selectedRows = new Map([[row.rowId, row]])
    const includeSource = (source: StoryboardCell | undefined): StoryboardCell => {
      const sourceRow = source && document.rows.find(item => item.rowId === source.rowId && !item.deletedAt)
      if (!source || !sourceRow || !document.columns.some(item => item.columnId === source.columnId && !item.deletedAt)) throw new StoryboardInputError('storyboard_reference_missing', 'A selected context source is unavailable in this book.')
      selected.set(source.cellId, source)
      selectedRows.set(sourceRow.rowId, sourceRow)
      return source
    }
    // Visual book guidance is not spoken dialogue, lyrics, or an audio production prompt.
    const category = column.binding && storyboardColumnCategory(column)
    const plan = category === 'storyboard_visual_prompt' ? compileStoryboardVisualPrompt(document, target.rowId)
      : category === 'storyboard_video_prompt' ? compileStoryboardVideoPrompt(document, target.rowId) : undefined
    if (inherited) includeSource(inherited.source)
    for (const source of plan?.dependencies ?? []) includeSource(source)
    const context: string[] = plan ? plan.segments.map(segment => segment.text)
      : mediaKind !== 'audio' && document.book.globalContext.trim() ? [document.book.globalContext.trim()] : []
    const explicitReferences = [...draft.references ?? []].sort((a, b) => a.order - b.order || a.referenceId.localeCompare(b.referenceId))
    const documentContentIds:string[]=[]
    const contextSelections = [...new Set([...draft.contextSelections, ...explicitReferences.flatMap(ref => ref.source.kind === 'storyboard_context' ? [ref.source.cellId] : [])])]
    for (const cellId of contextSelections) {
      const source = includeSource(document.cells.find(item => item.cellId === cellId))
      const sourceColumn = document.columns.find(item => item.columnId === source.columnId)
      if (!isStoryboardContextCell(source, sourceColumn)) throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Context must reference adopted text or shot duration.')
      const sourceText = storyboardContextText(source, sourceColumn, document.book)
      if (!sourceText) throw new StoryboardInputError('storyboard_reference_missing', 'A selected context cell has no adopted value.')
      if (!plan?.dependencies.some(dependency => dependency.cellId === cellId)) context.push(sourceText)
    }
    const media: StoryboardMediaSource[] = []
    const mediaRoles: StoryboardReferenceRole[] = []
    const orderedInputs: ({ kind: 'media'; index: number } | { kind: 'document'; source: Extract<NonNullable<typeof draft.references>[number]['source'], { kind: 'document' }> })[] = []
    const boundSlots = new Set<string>()
    const appendBookReference = async (reference: { slotId: string; cellId?: string; role?: StoryboardReferenceRole }) => {
      const slotId = reference.slotId
      const matches = document.cells.filter(item => (item.value.kind === 'media' || item.value.kind === 'motion') && item.value.slots.some(slot => slot.slotId === slotId))
      if (matches.length !== 1) throw new StoryboardInputError('storyboard_reference_missing', 'A selected reference slot must identify one source in this book.')
      const source = includeSource(matches[0])
      if ('cellId' in reference && reference.cellId !== source.cellId) throw new StoryboardInputError('storyboard_owner_invalid', 'The draft reference slot belongs to another cell.')
      if (source.value.kind !== 'media' && source.value.kind !== 'motion') throw new StoryboardInputError('storyboard_reference_missing', 'A selected reference slot is unavailable.')
      const slot = source.value.slots.find(item => item.slotId === slotId)!
      if (!slot.selectedVersionId) throw new StoryboardInputError('storyboard_reference_missing', 'Select a version in each referenced slot.')
      const version = await this.d.store.workbench({ type: 'getStoryboardVersion', input: { versionId: slot.selectedVersionId, cellId: source.cellId } })
      // Historical availability is immutable; managed.resolve below verifies the
      // current original, including a later restoration of the same content ID.
      if (!version?.mediaSource || version.versionId !== slot.selectedVersionId || version.cellId !== source.cellId) throw new StoryboardInputError('storyboard_reference_missing', 'The selected original is unavailable.')
      const role = reference.role ?? slot.role
      const expected = role === 'reference_audio' ? 'audio' : role === 'reference_video' ? 'video' : 'image'
      if (role !== 'postproduction' && version.mediaSource.mediaKind !== expected)
        throw new StoryboardInputError('storyboard_cell_type_mismatch', '请核对参考素材类型。')
      if (boundSlots.has(slotId)) return
      selected.set(source.cellId, source); orderedInputs.push({ kind: 'media', index: media.length }); media.push(version.mediaSource); mediaRoles.push(reference.role ?? slot.role)
    }
    // The automatic attachments have stable ordinals in the compiled text. Explicit
    // selections of the same slot still validate ownership, but only attach once.
    for (const asset of plan?.assets ?? []) {
      await appendBookReference(asset)
      boundSlots.add(asset.slotId)
    }
    // Every explicit source kind shares the material strip's stable order,
    // including the first image input. Legacy selections follow in stored order.
    for (const reference of explicitReferences) {
      const source = reference.source
      if (source.kind === 'document') {
        if (mediaKind !== 'text') throw new StoryboardInputError('storyboard_reference_unsupported', 'Document references require a text generation model.')
        orderedInputs.push({ kind: 'document', source })
        continue
      }
      if (source.kind === 'storyboard_media') {
        await appendBookReference({ slotId: source.slotId, cellId: source.cellId, ...(reference.role ? { role: reference.role } : {}) })
        continue
      }
      if (source.kind !== 'managed' && source.kind !== 'library') continue
      orderedInputs.push({ kind: 'media', index: media.length })
      media.push({ contentId: source.contentId, mediaKind: source.mediaKind, name: source.name, availability: 'available' })
      mediaRoles.push(reference.role ?? (source.mediaKind === 'audio' ? 'reference_audio' : source.mediaKind === 'video' ? 'reference_video' : 'reference_image'))
    }
    for (const slotId of draft.mediaSelections) await appendBookReference({ slotId })
    if (new Set(draft.mediaSelections).size !== draft.mediaSelections.length || new Set(draft.contextSelections).size !== draft.contextSelections.length) throw new StoryboardInputError('storyboard_input_invalid', 'References cannot repeat.')
    const guard: StoryboardWriteGuard = { structureRevision: document.book.structureRevision, defaultsRevision: document.book.defaultsRevision, rows: [...selectedRows.values()].map(item => ({ rowId: item.rowId, expectedRevision: item.revision })), cells: [...selected.values()].map(item => ({ cellId: item.cellId, expectedValueRevision: item.valueRevision, ...(item.cellId === cell.cellId ? { expectedDraftRevision: item.draftRevision } : {}) })) }
    const model = catalog.mediaModelConfigs.find(item => item.id === modelConfigId && item.mediaKind === mediaKind)
    const connection = model && catalog.providerConnections.find(item => item.id === model.providerConnectionId)
    const capability = model && connection && resolveGenerationCatalogCapabilityForIdentity({ mediaKind, providerId: connection.providerProfileId, modelId: model.upstreamModel, modelConfigId }, catalog)
    if (!model || !capability || capability.executionConfiguration?.state === 'retired') throw new StoryboardInputError('storyboard_model_unavailable', 'The exact model is not currently executable.')
    await this.d.library.initialize()
    const originals = await Promise.all(media.map(async source => {
      const original = await this.d.library.managed.resolve(source.contentId)
      const explicitSpeechDependency = mediaKind === 'text' && source.mediaKind === 'audio' && draft.parameters.audioProcessing === 'transcription-required' && typeof draft.parameters.transcriptionModelConfigId === 'string' && draft.parameters.transcriptionModelConfigId.trim().length > 0
      if (original.content.contentKind !== source.mediaKind || !capability.acceptedInputMediaKinds.includes(source.mediaKind) && !explicitSpeechDependency) throw new StoryboardInputError('storyboard_reference_unsupported', 'The model does not accept this original media kind.')
      return original
    }))
    const p = draft.parameters, prompt = [context.join('\n\n'), draft.prompt].filter(Boolean).join('\n\n')
    let snapshots: Pick<StoryboardPreparedInvocation, 'inputSnapshot' | 'configurationSnapshot' | 'videoBindingIdentity' | 'videoProductMode'>
    if (mediaKind === 'text') {
      const attachments: WorkflowTextGenerationAttachment[] = []
      for (const input of orderedInputs) {
        if (input.kind === 'document') {
          const original = await this.d.library.managed.resolve(input.source.contentId)
          const extracted = await this.d.library.managed.resolve(input.source.textContentId)
          if (extracted.content.contentKind !== 'text') throw new StoryboardInputError('storyboard_reference_missing', 'The document reference is unavailable.')
          const imported = await this.d.text.importInput({ kind: 'document', bytes: await readBoundedRegularFile(original.filePath, 30 * 1024 ** 2), name: input.source.name, mimeType: original.content.mimeType })
          attachments.push(imported)
          documentContentIds.push(original.content.id, extracted.content.id)
          continue
        }
        const original = originals[input.index]!
        const kind = original.content.contentKind
        if (kind !== 'image' && kind !== 'audio' && kind !== 'video') throw new StoryboardInputError('storyboard_reference_unsupported', 'Unsupported text reference.')
        const imported = await this.d.text.importInput({ kind, bytes: await readBoundedRegularFile(original.filePath, kind === 'video' ? 200 * 1024 ** 2 : 30 * 1024 ** 2), name: original.content.originalName, mimeType: original.content.mimeType })
        attachments.push(applyStoryboardTextProcessing(imported, p))
      }
      const instruction = plan ? [plan.instruction, draft.prompt.trim()].filter(Boolean).join('\n\n') : draft.prompt
      snapshots = await this.d.text.prepareStandalone({ modelConfigId, prompt: instruction, documentText: context.join('\n\n'), attachments, ...(p.maxTokens === undefined ? {} : { maxTokens: p.maxTokens as number }), ...(p.temperature === undefined ? {} : { temperature: p.temperature as number }) })
    } else if (mediaKind === 'image') {
      const bindings = await Promise.all(originals.map(async original => {
        const mime = original.content.mimeType
        if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') throw new StoryboardInputError('storyboard_reference_unsupported', 'Unsupported image original.')
        return this.d.image.persistInput({ kind: 'bytes', bytes: await readBoundedRegularFile(original.filePath, 30 * 1024 ** 2), expectedMimeType: mime })
      }))
      const execution = capability.executionConfiguration!
      const capabilities = decodeImageGenerationCapabilities(execution.capabilities)
      const mode = bindings.length ? { type: 'image_to_image' as const, input: bindings[0]!, ...(bindings.length > 1 ? { additionalInputs: bindings.slice(1) } : {}) } : { type: 'text_to_image' as const }
      if (!capabilities[mode.type]) throw new StoryboardInputError('storyboard_mode_unsupported', 'This model does not support the selected image mode.')
      const contract = mainImageAdapterContract(String(execution.adapterId), model.upstreamModel), sizing = capability.imageSizing
      if (!contract) throw new StoryboardInputError('storyboard_model_unavailable', 'The image adapter contract is unavailable.')
      const layerDecomposition = execution.adapterId === 'volcengine.ark-images' &&
        ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'].includes(model.upstreamModel) &&
        draft.imageAdvancedOptions?.layerDecomposition === true
      const promptPolicy = layerDecomposition ? 'optional' : capability.imagePromptRequirement ?? 'required'
      if (promptPolicy === 'none' && prompt.trim() || promptPolicy === 'required' && !prompt.trim() || promptPolicy !== 'required' && bindings.length !== 1) throw new StoryboardInputError('storyboard_prompt_invalid', 'The prompt or original count does not match this image operation.')
      const count = p.count ?? 1
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > contract.maxOutputCount || bindings.length > contract.maxReferenceImages) throw new StoryboardInputError('storyboard_parameter_invalid', 'The image count or reference count exceeds the exact model contract.')
      let sizeFields: JsonObject
      if (contract.sourceDefinedOutput) {
        if (p.aspectRatio !== undefined || p.resolution !== undefined) throw new StoryboardInputError('storyboard_parameter_invalid', 'This operation derives output geometry from its original; remove fixed size overrides.')
        sizeFields = { size: '1024x1024' }
      } else {
        if (!sizing?.supportedSizes.length) throw new StoryboardInputError('storyboard_parameter_invalid', 'The model has no reviewed size contract.')
        const size = compileMainImageSizeIntent({ aspectRatio: String(p.aspectRatio ?? 'smart'), resolutionTier: String(p.resolution ?? '2k') }, sizing.supportedSizes, String(execution.adapterId), model.upstreamModel, sizing)
        if (!size.ok) throw new StoryboardInputError('storyboard_parameter_invalid', size.error.message)
        sizeFields = { ...size.value, size: size.value.providerSize }
      }
      if (p.quality !== undefined && !contract.supportedQualities.includes(p.quality as 'auto') || p.outputFormat !== undefined && !contract.supportedFormats.includes(p.outputFormat as 'png')) throw new StoryboardInputError('storyboard_parameter_invalid', 'The image service does not expose this encoding or quality option.')
      const advancedOptions = draft.imageAdvancedOptions === undefined ? undefined : sanitizeImageAdvancedOptions(draft.imageAdvancedOptions)
      if (advancedOptions) {
        const supported = imageAdvancedOptionKeys(String(execution.adapterId), model.upstreamModel, bindings.length > 0)
        if (Object.keys(advancedOptions).some(key => !supported.includes(key as keyof typeof advancedOptions))) throw new StoryboardInputError('storyboard_parameter_invalid', 'The selected image model does not support one of the saved advanced settings.')
        // These receipt types belong to a Canvas-specific source host until a native standalone importer exists.
        if (advancedOptions.videoInputReceipt || advancedOptions.elements?.length) throw new StoryboardInputError('storyboard_reference_unsupported', 'Use cell draft originals for this image input.')
      }
      snapshots = { inputSnapshot: immutableJsonSnapshot({ prompt, mode }), configurationSnapshot: immutableJsonSnapshot({ ...execution, ...sizeFields, quality: p.quality ?? 'auto', outputFormat: p.outputFormat ?? contract.supportedFormats[0] ?? 'png', count, ...(advancedOptions ? { advancedOptions } : {}) }) }
      decodeImagePreparationInput(snapshots.inputSnapshot, promptPolicy !== 'required'); decodeImagePreparationConfiguration(snapshots.configurationSnapshot)
    } else if (mediaKind === 'video') {
      const binding = await this.d.resolveVideoBinding(modelConfigId)
      if (binding.mediaKind !== 'video' || binding.modelConfigId !== model.id || binding.upstreamModel !== model.upstreamModel ||
        binding.providerConnectionId !== model.providerConnectionId || binding.providerProfileId !== connection?.providerProfileId ||
        binding.adapterId !== model.adapterId || binding.contractVersion !== model.contractVersion || binding.capabilitySchemaId !== model.capabilitySchemaId ||
        workbenchFingerprint(binding.capabilityValues) !== workbenchFingerprint(model.capabilityValues))
        throw new StoryboardInputError('storyboard_model_unavailable', 'The video model binding changed during preparation.')
      snapshots = await prepareStoryboardVideoCellInvocation({ target, draft, defaults: { configuration: {} }, prompt, binding, capability,
        originals: originals.map((original, index) => ({ original, role: mediaRoles[index]! })) })
    } else {
      const binding = await this.d.resolveAudioBinding(modelConfigId), audio = audioAdapterModelFromRuntimeBinding(binding)
      const mode = audioIntentForAdapter(audio.adapterId)
      if (draft.mode && draft.mode !== mode) throw new StoryboardInputError('storyboard_mode_unsupported', 'The audio model does not support this mode.')
      if (coverAuthoring && (audio.adapterId !== 'minimax.music' || audio.upstreamModel !== 'music-cover' || draft.audioContent?.instrumental === true || p.instrumental === true)) throw new StoryboardInputError('storyboard_cover_unavailable', 'Choose music-cover and turn off instrumental mode before preprocessing.')
      const creation = coverAuthoring ? undefined : freezeAudioCreation({ audioIntent: mode, audioContent: draft.audioContent ?? { lyrics: String(p.lyrics ?? ''), instrumental: p.instrumental === true, musicInputMode: (p.musicInputMode ?? 'description') as 'description', ...(typeof p.speechInstruction === 'string' ? { speechInstruction: p.speechInstruction } : {}) } }, audio.adapterId, prompt, audio.upstreamModel)
      const values = Object.fromEntries(Object.entries(p).filter(([key]) => !['lyrics', 'instrumental', 'musicInputMode', 'speechInstruction'].includes(key)))
      const parameterState = createAudioParameterSchemaRegistry().validateForModel(draft.audioParameterState ?? { schemaId: audio.capabilities.parameterSchemaId, values }, audio)
      const references = originals.map((original, order) => ({ source: { kind: 'workbench_content', contentId: original.content.id }, origin: 'uploaded_asset', mediaKind: original.content.contentKind, contentIdentity: 'sha256:' + original.content.sha256, contentHash: original.content.sha256, order }))
      await validateStoryboardAudioOriginals(originals, audio.capabilities.referencePolicy)
      const identity = { modelConfigId: audio.id, providerConnectionId: audio.providerConnectionId, adapterId: audio.adapterId, contractVersion: audio.contractVersion, upstreamModel: audio.upstreamModel }
      const capabilityFingerprint = audioCapabilityFingerprint(identity, audio.capabilities, parameterState.schemaId)
      snapshots = { inputSnapshot: immutableJsonSnapshot({ version: 4, prompt, ...(creation ? { creation } : {}), ...identity, capabilityFingerprint, parameterState, references }), configurationSnapshot: immutableJsonSnapshot({ ...identity, capabilityFingerprint, parameterSchemaId: parameterState.schemaId, parameterState, capabilities: audio.capabilities }) }
    }
    const contentIds = [...new Set([...originals.map(item => item.content.id),...documentContentIds])]
    const adoptionColumnSemantics = [...new Set([...selected.values()].map(item => item.columnId))].map(columnId => {
      const sourceColumn = document.columns.find(item => item.columnId === columnId)!
      return { columnId, fingerprint: workbenchFingerprint({ kind: sourceColumn.kind, binding: sourceColumn.binding, options: sourceColumn.options }) }
    })
    const provenance = plan ? { promptAssets: plan.assets, ...(plan.previousRowId !== undefined ? { previousRowId: plan.previousRowId } : {}) } : {}
    return { mediaKind, ...snapshots, ...provenance, ...(mediaKind === 'image' ? { imageContentIds: originals.map(item => item.content.id) } : {}), dependencyGuard: guard, adoptionColumnSemantics, contentIds, contextToken: workbenchFingerprint({ target, guard, snapshots, contentIds, ...provenance }), diagnostics: [] }
  }
}
