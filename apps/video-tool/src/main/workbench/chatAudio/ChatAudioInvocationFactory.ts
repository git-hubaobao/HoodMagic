import { supportsAudioVoiceClone, supportsAudioVoiceDesign, canListAudioVoices } from '../../features/generation/audio/VoiceResourceCapabilities'
import { musicCreationContract, musicDescriptionIsDormant } from '../../../shared/musicCreationFields'
import { createHash } from 'node:crypto'
import { immutableJsonSnapshot, type GenerationOwner, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { ChatAudioDraftRecord, ChatAudioModel, ChatAudioModeDraft, ChatAudioScopeState } from '../../../shared/workbench/chatAudio'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { freezeAudioCreation } from '../../features/generation/audio/AudioCreationContent'
import { audioCapabilityFingerprint } from '../../features/generation/audio/AudioGenerationInvocation'
import { createAudioParameterSchemaRegistry } from '../../features/generation/audio/AudioParameterSchema'
import { audioAdapterModelFromRuntimeBinding, audioIntentForAdapter, type AudioRuntimeBindingResolver, type ProviderAudioReferenceResolver } from '../../features/generation/audio/AudioProviderAdapter'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'

export type ChatAudioInvocationDependencies = Readonly<{
  resolveBinding: AudioRuntimeBindingResolver
  getLibrary(): WorkbenchLibraryService
  validateReferences: ProviderAudioReferenceResolver
}>
export const chatAudioCommandRoot = (commandId: string) => `chat-audio-command:${createHash('sha256').update(commandId).digest('hex')}`

/** Compiles acknowledged Chat data directly. It does not create or borrow a WorkflowDocument. */
export class ChatAudioInvocationFactory {
  private readonly schemas = createAudioParameterSchemaRegistry()
  constructor(readonly dependencies: ChatAudioInvocationDependencies) {}
  async describe(modelConfigId: string, name: string): Promise<ChatAudioModel> {
    const binding = await this.dependencies.resolveBinding(modelConfigId)
    const model = audioAdapterModelFromRuntimeBinding(binding)
    const mode = audioIntentForAdapter(model.adapterId), capabilities = model.capabilities
    const music = musicCreationContract(model.adapterId, model.upstreamModel)
    return {
      id: model.id, name, providerConnectionId: model.providerConnectionId, upstreamModel: model.upstreamModel, mode,
      parameters: { modelConfigId: model.id, ...this.schemas.projectForModel(capabilities.parameterSchemaId, model) },
      maxInputChars: capabilities.maxInputChars,
      creation: {
        promptMax: Math.min(capabilities.maxInputChars, music?.promptMax ?? 9999),
        promptMin: music?.promptMin ?? 1,
        lyricsMax: music?.lyricsMax ?? 0, lyricsMin: music?.lyricsMin ?? 0,
        ...(music?.hanLyricsMax ? { hanLyricsMax: music.hanLyricsMax } : {}),
        musicInputModes: music?.musicInputModes ?? [],
        supportsInstrumental: music?.supportsInstrumental ?? false,
        supportsSpeechInstruction: model.adapterId === 'google.tts', vocalLyricsRequired: false,
      },
      references: { acceptedMedia: [...capabilities.referencePolicy.acceptedMedia], maxAudio: capabilities.maxAudioReferences, maxImage: capabilities.maxImageReferences, maxVideo: capabilities.referencePolicy.maxByMedia.video ?? 0, maxTotal: capabilities.maxAudioReferences + capabilities.maxImageReferences + (capabilities.referencePolicy.maxByMedia.video ?? 0), allowsMixed: capabilities.allowsMixedReferences },
      supportsLyrics: music?.manualLyrics ?? false, supportsLyricsGeneration: music?.standaloneLyrics ?? false, supportsCoverPreparation: model.adapterId === 'minimax.music' && model.upstreamModel === 'music-cover', requiresCoverPreparation: false, supportsVoiceClone: supportsAudioVoiceClone(model.adapterId, model.upstreamModel),
      supportsVoiceDesign: supportsAudioVoiceDesign(model.adapterId, model.upstreamModel, binding.endpointSchemaId),
      canListVoices: canListAudioVoices(model.adapterId, model.upstreamModel),
    }
  }
  async compile(input: { commandId: string; messageId: string; state: ChatAudioScopeState; signal: AbortSignal; coverPreparationOperationId?: string }): Promise<StartGenerationCommand> {
    const { commandId, messageId, state, signal } = input
    const draft = state.draft.draft, active = draft[draft.mode]
    if (!active.modelConfigId) throw new WorkbenchInputError('chat_audio_model_required', 'Choose an audio model for this mode.')
    signal.throwIfAborted()
    const binding = await this.dependencies.resolveBinding(active.modelConfigId)
    const model = audioAdapterModelFromRuntimeBinding(binding)
    if (model.id !== active.modelConfigId || audioIntentForAdapter(model.adapterId) !== draft.mode) throw new WorkbenchInputError('chat_audio_model_mode_mismatch', 'The selected model does not support this audio mode.')
    if (!musicDescriptionIsDormant(model.capabilities.parameterSchemaId, model.upstreamModel, active) && active.prompt.length > model.capabilities.maxInputChars) throw new WorkbenchInputError('chat_audio_prompt_too_long', 'The prompt exceeds this audio model’s supported length.')
    const creation = freezeAudioCreation({
      audioIntent: draft.mode,
      audioContent: {
        lyrics: active.lyrics,
        instrumental: active.instrumental,
        musicInputMode: active.musicInputMode,
        speechInstruction: active.speechInstruction,
      },
    }, model.adapterId, active.prompt, model.upstreamModel)
    const parameterState = this.schemas.validateForModel(active.parameterState ?? { schemaId: model.capabilities.parameterSchemaId, values: {} }, model)
    if (draft.mode === 'video_to_sound' && active.references.length !== 1)
      throw new WorkbenchInputError('chat_audio_reference_invalid', 'Video-to-sound requires exactly one video before generation.')
    if (active.references.length > model.capabilities.maxAudioReferences + model.capabilities.maxImageReferences + (model.capabilities.referencePolicy.maxByMedia.video ?? 0)) throw new WorkbenchInputError('audio_reference_invalid', 'The selected audio model does not accept this many reference materials.')
    const references = await this.freezeReferences(state.draft, active, chatAudioCommandRoot(commandId), signal)
    // A text-only speech request does not resolve a reference policy. Keep the
    // model's intentionally empty capability instead of inventing a permissive one.
    if (references.length) await this.dependencies.validateReferences({ workflowId: state.scope.id, references, referencePolicy: model.capabilities.referencePolicy, adapterId: model.adapterId, signal })
    signal.throwIfAborted()
    if (input.coverPreparationOperationId && (model.adapterId !== 'minimax.music' || model.upstreamModel !== 'music-cover' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(input.coverPreparationOperationId))) throw new WorkbenchInputError('chat_audio_cover_invalid', 'Cover preparation is only available for the matching music-cover model.')
    const coverPreparation = input.coverPreparationOperationId ? { coverPreparationOperationId: input.coverPreparationOperationId } : {}
    const identity = { modelConfigId: model.id, providerConnectionId: model.providerConnectionId, adapterId: model.adapterId, contractVersion: model.contractVersion, upstreamModel: model.upstreamModel }
    const capabilityFingerprint = audioCapabilityFingerprint(identity, model.capabilities, parameterState.schemaId)
    const owner: GenerationOwner = { kind: 'chat', workspaceItemId: state.scope.workspaceItemId, messageId }
    return Object.freeze({
      type: 'start_generation', commandId, workflowId: state.scope.id, nodeId: messageId, mediaKind: 'audio', owner,
      inputSnapshot: immutableJsonSnapshot({ version: 4, prompt: active.prompt, creation, ...identity, capabilityFingerprint, parameterState, references, ...coverPreparation }),
      configurationSnapshot: immutableJsonSnapshot({ ...identity, capabilityFingerprint, parameterSchemaId: parameterState.schemaId, parameterState, capabilities: model.capabilities }),
      submittedBy: 'user', expectedNodeRevision: state.draft.revision,
    })
  }
  async freezeReferences(record: ChatAudioDraftRecord, active: ChatAudioModeDraft, ownerOperationId: string, signal: AbortSignal): Promise<readonly Record<string, unknown>[]> {
    const library = this.dependencies.getLibrary(); await library.initialize()
    const references: Record<string, unknown>[] = [], seen = new Set<string>()
    for (const selected of active.references) {
      signal.throwIfAborted()
      const stored = await library.sources.requireEntry(selected.entryId)
      const placement = stored.placements.find((item) => item.id === selected.placementId && !item.deletedAt)
      if (!placement || stored.entry.revision !== selected.expectedRevision || !['audio', 'image', 'video'].includes(stored.entry.contentKind)) throw new WorkbenchInputError('chat_audio_reference_changed', 'A selected reference changed or was removed. Select the current original before submitting.')
      const source = await library.sources.resolveLocal(stored.entry)
      if (!('filePath' in source)) throw new WorkbenchInputError('chat_audio_reference_invalid', 'Audio references must be actual image, audio or video originals.')
      const { content } = await library.managed.importFile(source.filePath, { originalName: source.originalName, ownerOperationId, signal })
      if (content.contentKind !== stored.entry.contentKind || seen.has(content.id)) throw new WorkbenchInputError('chat_audio_reference_invalid', 'A selected original has changed media kind or duplicates another reference.')
      seen.add(content.id)
      const origin = stored.entry.source.kind === 'generation_artifact' || stored.entry.source.kind === 'legacy_image_artifact' ? 'provider_generation' : stored.entry.source.kind === 'legacy_asset' || stored.entry.source.kind === 'imported_result' ? 'legacy_static_asset' : 'uploaded_asset'
      references.push({ source: { kind: 'workbench_content', contentId: content.id }, origin, mediaKind: content.contentKind, contentIdentity: `sha256:${content.sha256}`, contentHash: content.sha256, order: references.length })
    }
    return Object.freeze(references.map((reference) => Object.freeze(reference)))
  }
}
