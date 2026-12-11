import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import { sanitizeImageAdvancedOptions } from '@hoodmagic/image-core'
import { sanitizeChatVideoDraft } from '@hoodmagic/storage'
import { creativeImageAdvancedOptionsSchema, CreativeDomainInputError, validateNativeDomainSchema, type NativeDomainJsonSchema as Schema } from './CreativeDomainToolContract'

const text = (maxLength = 100000, minLength = 0): Schema => ({ type: 'string', minLength, maxLength })
const id = text(256, 1), bool: Schema = { type: 'boolean' }, revision: Schema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
const num = (minimum: number, maximum: number, integer = false): Schema => ({ type: integer ? 'integer' : 'number', minimum, maximum })
const e = (values: readonly (string | number)[]): Schema => ({ enum: values })
const obj = (properties: Record<string, Schema>, required: readonly string[] = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const arr = (items: Schema, maxItems: number, minItems = 0): Schema => ({ type: 'array', items, minItems, maxItems })
const variant = (kind: string, fields: Record<string, Schema>, required = Object.keys(fields)): Schema => obj({ kind: { const: kind }, ...fields }, ['kind', ...required])
const union = (...oneOf: Schema[]): Schema => ({ oneOf })
const role = e(['first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio'])
const mediaKind = e(['image', 'video', 'audio']), quality = e(['auto', 'low', 'medium', 'high', 'xhigh', 'max']), format = e(['png', 'jpeg', 'webp'])
const aspectRatio = e(['smart', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16', '1:4', '1:8', '4:1', '4:5', '5:4', '8:1'])
const resolutionTier = e(['512px', '1k', '2k', '4k'])
export const nativeChatStagedImageHandleSchema = obj({ source: { const: 'staged_file' }, referenceId: id })
const stagedImage = obj({ source: { const: 'staged_file' }, referenceId: id, name: text(1024), mimeType: e(['image/png', 'image/jpeg', 'image/webp']), size: num(1, 50 * 1024 * 1024, true), width: num(1, 100000, true), height: num(1, 100000, true), expiresAt: text(64, 1), retention: { const: 'chat_draft' } }, ['source', 'referenceId', 'name', 'mimeType', 'size', 'width', 'height', 'expiresAt'])
const promptBinding = obj({ bindingId: id, entryId: id, frameId: id, sourceRevision: id, timestamp: num(0, 86400) })
const element = obj({ receiptId: id, alias: text(64, 1) })
const primarySource = union(variant('asset', { assetId: id }), variant('video_task', { taskId: id }), variant('generation_artifact', { artifactId: id, runId: id }))
const referenceIndex = num(0, 100, true)

/** Shared identity-only native video options. Provider-resolved snapshots and transport URLs are deliberately absent. */
export const nativeChatVideoOperationFields: Readonly<Record<string, Schema>> = {
  officialRegistrations: arr(variant('official_registration', { registrationId: id, mediaKind, role: e(['reference_image', 'reference_video', 'reference_audio']) }), 100),
  providerResources: arr(variant('provider_resource', { receiptId: id, scope: id, version: id, mediaKind }), 100),
  minimax: obj({ promptExpansionMode: e(['disabled', 'balanced', 'quality']), videoAgent: obj({ templateId: id }) }, []),
  kling: obj({ editSession: obj({ receiptId: id, selectionRevision: revision, editMode: e(['addition', 'swap', 'removal']), quality: e(['std', 'pro']), negativePrompt: text(2500) }, ['receiptId', 'selectionRevision', 'editMode', 'quality']), multiShot: bool, audio: e(['native', 'original', 'off']), elements: arr(element, 10) }, []),
  bailian: obj({
    animateAnyone: obj({ templateReceiptId: id, useReferenceImageBackground: bool, videoRatio: e(['9:16', '3:4']) }, ['templateReceiptId']), emojiPreset: text(256), emo: obj({ styleLevel: e(['normal', 'calm', 'active']) }, []),
    livePortrait: obj({ template: e(['normal', 'calm', 'active']), eyeMoveFrequency: num(0, 10000), framesPerSecond: num(1, 120), mouthMoveStrength: num(0, 10000), pasteBack: bool, headMoveStrength: num(0, 10000) }, []),
    promptExtend: bool, negativePrompt: text(12000), shotType: e(['single', 'multi']), audioSetting: e(['auto', 'origin']),
    style: obj({ id: num(0, 100000, true), framesPerSecond: num(1, 120), animateEmotion: bool, superResolution: bool }, ['id']),
    reference: obj({ firstFrameImageIndex: referenceIndex, voices: arr(obj({ mediaKind: e(['image', 'video']), referenceIndex, audioIndex: referenceIndex }), 100) }, []),
    vace: obj({ function: e(['image_reference', 'video_repainting', 'video_edit', 'video_extension', 'video_outpainting']), imageRoles: arr(e(['obj', 'bg']), 100), controlCondition: e(['posebodyface', 'posebody', 'depth', 'scribble']), strength: num(0, 1), mask: obj({ kind: e(['image', 'video']), referenceIndex, frameId: num(0, 100000, true) }, ['kind', 'referenceIndex']), maskType: e(['tracking', 'fixed']), expandRatio: num(0, 100), expandMode: e(['hull', 'bbox', 'original']), outpaint: obj({ top: num(0, 10000), bottom: num(0, 10000), left: num(0, 10000), right: num(0, 10000) }, []), extensionFrames: arr(obj({ kind: e(['first_frame', 'last_frame']), referenceIndex }), 100), extensionMedia: arr(obj({ kind: e(['first_clip', 'last_clip', 'control_video']), referenceIndex }), 100) }, ['function']),
    retalk: obj({ extendVideo: bool, faceMatchThreshold: num(0, 1) }, []),
  }, []),
  draft: bool, avatar: obj({ quality: e(['std', 'pro']) }, []), lipSync: obj({ detectionId: id, faceId: id, audioStartMs: num(0, 86400000), audioEndMs: num(0, 86400000), insertAtMs: num(0, 86400000), soundVolume: num(0, 100), originalAudioVolume: num(0, 100) }, []), motionControl: obj({ orientation: e(['image', 'video']), keepOriginalSound: bool, quality: e(['std', 'pro']) }, []),
  annotationPrompt: obj({ schemaVersion: { const: 1 }, bindings: arr(promptBinding, 30) }), annotationDocument: obj({ id, version: num(1, Number.MAX_SAFE_INTEGER, true), sourceRevision: id }),
  attachments: arr(union(variant('web_link', { url: text(8192, 1) }), variant('document_asset', { assetId: id })), 30),
  outputFormat: e(['mp4', 'mov']), primarySource, extendDirection: e(['forward', 'backward']), editRange: obj({ startSeconds: num(0, 86400), endSeconds: num(0, 86400) }),
}
export const nativeChatComposerDraftSchema = obj({ videoPrompt: text(), videoReferences: arr(obj({ assetId: id, selectionId: id, role }, ['assetId', 'role']), 100), imagePrompt: text(), image: obj({ advancedOptions: creativeImageAdvancedOptionsSchema, modelConfigId: text(256), providerProfileId: text(256), size: text(64), aspectRatio, resolutionTier, explicitPixels: bool, quality, outputFormat: format, count: num(1, 100, true), references: arr(stagedImage, 100) }, ['modelConfigId', 'providerProfileId', 'size', 'aspectRatio', 'resolutionTier', 'explicitPixels', 'quality', 'outputFormat', 'count', 'references']) })
const videoDraftFields = { ...nativeChatVideoOperationFields, composer: nativeChatComposerDraftSchema, videoGenerationMode: e(['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'reference', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control']), modelConfigId: text(256), resolution: e(['360p', '540p', '480p', '720p', '768p', '1080p', '2k', '4k']), ratio: e(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9']), duration: e([-1, ...Array.from({ length: 299 }, (_, i) => i + 2)]), generateAudio: bool, useWebSearch: bool, returnLastFrame: bool, watermark: bool, seed: text(32) }
export const nativeChatMediaDraftSchema = obj(videoDraftFields, ['videoGenerationMode', 'modelConfigId', 'resolution', 'ratio', 'duration', 'generateAudio', 'useWebSearch', 'returnLastFrame', 'watermark', 'seed'])
const audioMode = obj({ prompt: text(), modelConfigId: { type: ['string', 'null'], maxLength: 256 }, parameterState: obj({ schemaId: id, values: { type: 'object', maxProperties: 100, additionalProperties: { type: ['boolean', 'number', 'string'] } } }), references: arr(obj({ entryId: id, placementId: id, expectedRevision: revision }), 100), lyrics: text(), instrumental: bool, musicInputMode: e(['description', 'lyrics', 'auto_lyrics']), speechInstruction: text() }, ['prompt', 'modelConfigId', 'references', 'lyrics', 'instrumental', 'musicInputMode', 'speechInstruction'])
export const nativeChatAudioDraftSchema = obj({ version: e([1, 2]), mode: e(['speech', 'music', 'video_to_sound', 'text_to_sound']), speech: audioMode, music: audioMode, video_to_sound: audioMode, text_to_sound: audioMode })
export const nativeChatResultSourceSchema = union(variant('image_artifact', { workspaceItemId: id, taskId: id, artifactId: id }), variant('video_task', { workspaceItemId: id, taskId: id }), variant('generation_artifact', { workspaceItemId: id, messageId: id, runId: id, artifactId: id }, ['workspaceItemId', 'runId', 'artifactId']))
export const nativeChatResultTargetSchema = union(variant('existing', { workspaceItemId: id, expectedGraphRevision: revision }), variant('new', { title: text(180, 1), folderId: id }, ['title']))
const imageCommon = { modelConfigId: id, prompt: text(100000, 1), size: text(64, 1), quality, outputFormat: format, count: num(1, 16, true), advancedOptions: creativeImageAdvancedOptionsSchema, parameterSelection: obj({ aspectRatio, resolutionTier }) }
/** Main resolves provider and defaults; references are previously staged handles, never paths/URLs. */
export const nativeChatImageRequestSchema = union(obj({ ...imageCommon, editMode: e(['reference']), referenceImages: arr(nativeChatStagedImageHandleSchema, 16) }, ['prompt']), obj({ ...imageCommon, editMode: { const: 'masked_edit' }, referenceImages: arr(nativeChatStagedImageHandleSchema, 1, 1), mask: nativeChatStagedImageHandleSchema, editSizeOverride: text(64, 1) }, ['prompt', 'editMode', 'referenceImages', 'mask']))
export const nativeChatVideoRequestSchema = obj({ ...nativeChatVideoOperationFields, modelConfigId: id, prompt: text(100000, 1), mode: videoDraftFields.videoGenerationMode, references: arr(obj({ assetId: id, role, expectedContentHash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }), 100), resolution: e(['360p', '540p', '480p', '512p', '720p', '768p', '1080p', '2k', '4k']), ratio: videoDraftFields.ratio, duration: videoDraftFields.duration, generateAudio: bool, useWebSearch: bool, seed: num(-1, 2147483647, true), watermark: bool, returnLastFrame: bool }, ['prompt'])

export const nativeChatToolFields: Readonly<Record<string, Readonly<Record<string, Schema>>>> = {
  chat_audio_save_draft: { draft: nativeChatAudioDraftSchema }, chat_media_save_draft: { draft: nativeChatMediaDraftSchema }, chat_result_to_canvas: { source: nativeChatResultSourceSchema, target: nativeChatResultTargetSchema }, chat_image_generate: { request: nativeChatImageRequestSchema }, chat_video_generate: { request: nativeChatVideoRequestSchema }, chat_video_recover: { expectedProviderTaskId: id, expectedUpdatedAt: { type: 'string', minLength: 1, maxLength: 64 } },
}
/** Strict schema first; imported native parsers own cross-field validation. No I/O occurs here. */
export function validateNativeChatToolInput(name: string, input: Readonly<Record<string, unknown>>): void {
  for (const [key, schema] of Object.entries(nativeChatToolFields[name] ?? {})) if (Object.hasOwn(input, key)) validateNativeDomainSchema(schema, input[key], `$.${key}`)
  try {
    if (name === 'chat_media_save_draft') {
      const draft = input.draft as Record<string, unknown>
      const sanitized = sanitizeChatVideoDraft(draft)
      if (!sanitized || draft.composer !== undefined && !sanitized.composer) throw new Error('Invalid native Chat image/video draft.')
    }
    if (name === 'chat_image_generate') sanitizeImageAdvancedOptions((input.request as Record<string, unknown>).advancedOptions)
    if (name === 'chat_video_generate' && !parseVideoOperationParameters(input.request as Record<string, unknown>)) throw new Error('Invalid native video operation parameters.')
  } catch (error) {
    if (error instanceof CreativeDomainInputError) throw error
    throw new CreativeDomainInputError(name.endsWith('save_draft') ? '$.draft' : '$.request', error instanceof Error ? error.message : 'Invalid native Chat input.')
  }
}
