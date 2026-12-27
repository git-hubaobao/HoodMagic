import { MAX_PROJECT_SOURCE } from '../../../shared/animation/remotionProject'
import { ANIMATION_MAX_FRAMES, ANIMATION_MAX_FPS, ANIMATION_MAX_DIMENSION } from '../../../shared/animation/limits'
import { STORYBOARD_OVERRIDE_PARAMETERS, sanitizeStoryboardOverrides } from '@hoodmagic/video-core'
import { parseAnimationContent } from '../../../shared/animation/model'
import { DIRECTOR_OBJECT_KINDS } from '../../../shared/workbench/director'
import { parseDirectorExportRequest, parseDirectorSceneContent } from '../../../shared/workbench/directorValidation'
import { parseStoryboardCommand } from '../../../shared/workbench/storyboardCommandValidation'
import { STORYBOARD_COLUMN_KINDS, STORYBOARD_PARAMETER_KEYS, STORYBOARD_PROMPT_ROLES, STORYBOARD_REFERENCE_ROLES } from '../../../shared/workbench/storyboardContracts'
import { deskVariants } from './DirectorDeskEdits'
import { KnownToolRejectionError } from '../CreativeToolRejection'

export type NativeDomainJsonSchema = Readonly<Record<string, unknown>>
type Schema = NativeDomainJsonSchema
const str = (maxLength: number, minLength = 0): Schema => ({ type: 'string', minLength, maxLength })
const id = str(256, 1), text = str(100000), revision: Schema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, bool: Schema = { type: 'boolean' }
const num = (minimum: number, maximum: number, integer = false): Schema => ({ type: integer ? 'integer' : 'number', minimum, maximum })
const enumeration = (values: readonly (string | number)[]): Schema => ({ enum: values })
const obj = (properties: Readonly<Record<string, Schema>>, required: readonly string[] = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const arr = (items: Schema, maxItems: number, minItems = 0): Schema => ({ type: 'array', items, minItems, maxItems })
const union = (...oneOf: readonly Schema[]): Schema => ({ oneOf })
const literal = (value: string | number): Schema => ({ const: value })
const scalar: Schema = { type: ['string', 'number', 'boolean', 'null'] }
const dictionary = (values: Schema, maxProperties: number): Schema => ({ type: 'object', additionalProperties: values, maxProperties })
const operation = (kind: string, fields: Readonly<Record<string, Schema>> = {}, required: readonly string[] = Object.keys(fields)): Schema => obj({ kind: literal(kind), ...fields }, ['kind', ...required])
const edit = (type: string, fields: Readonly<Record<string, Schema>> = {}, required: readonly string[] = Object.keys(fields)): Schema => obj({ type: literal(type), ...fields }, ['type', ...required])

export const creativeStoryboardTargetSchema = obj({ bookId: id, rowId: id, columnId: id, cellId: id })
export const creativeStoryboardGuardSchema = obj({ bookRevision: revision, structureRevision: revision, defaultsRevision: revision, cells: arr(obj({ cellId: id, expectedValueRevision: revision, expectedDraftRevision: revision }, ['cellId']), 20000), rows: arr(obj({ rowId: id, expectedRevision: revision }), 20000) }, [])
const slot = obj({ slotId: id, selectedVersionId: id, role: enumeration(STORYBOARD_REFERENCE_ROLES), order: num(0, 10000, true), includedInVideoInput: bool }, ['slotId', 'role', 'order', 'includedInVideoInput'])
// Inherited values use `mode`, whereas cell values and operations use `kind`.
const inherited = union(obj({ mode: literal('inherit') }), obj({ mode: literal('disabled') }), obj({ mode: literal('value'), value: scalar }))
const storyboardValue = union(operation('empty'), operation('text', { text }), operation('media', { slots: arr(slot, 100) }), operation('motion', { text, slots: arr(slot, 100) }), operation('scalar', { value: scalar }), operation('inherited', { value: inherited }))
export const creativeStoryboardValueSchema = storyboardValue
const referenceMedia = { contentId: id, mediaKind: enumeration(['image', 'video', 'audio']), name: str(1024) }
const draftReference = obj({ referenceId: id, order: num(0, 10000, true), role: enumeration(STORYBOARD_REFERENCE_ROLES), source: union(operation('managed', referenceMedia), operation('library', { ...referenceMedia, entryId: id, placementId: id }), operation('storyboard_media', { cellId: id, slotId: id }), operation('storyboard_context', { cellId: id }), operation('document', { contentId: id, textContentId: id, name: str(1024) })) }, ['referenceId', 'order', 'source'])
const officialRegistration = operation('official_registration', { registrationId: id, mediaKind: enumeration(['image', 'video', 'audio']), role: enumeration(['reference_image', 'reference_video', 'reference_audio']) })
const parameterNames = ['aspectRatio', 'resolution', 'durationSeconds', 'seed', 'generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame', 'count', 'voiceId', 'lyrics', 'instrumental', 'speed', 'pitch', 'language', 'maxTokens', 'temperature', 'quality', 'outputFormat', 'musicInputMode', 'speechInstruction', 'asmrMode', 'duration', 'volume', 'sampleRate', 'format', 'videoProcessing', 'audioProcessing', 'transcriptionModelConfigId', 'videoStartSeconds', 'videoEndSeconds', 'videoMaxFrames'] as const
const draftParameters = obj({ ...Object.fromEntries(parameterNames.map(name => [name, ['asmrMode', 'generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'].includes(name) ? bool : scalar])), officialRegistrations: arr(officialRegistration, 100) }, [])
const imageOptions = obj({
  ...Object.fromEntries(['stream', 'layerDecomposition', 'sketchExtraction', 'watermark', 'promptOptimizer', 'promptExtend', 'thinking', 'sequential'].map(key => [key, bool])),
  ...Object.fromEntries(['partialImages', 'expansionUp', 'expansionDown', 'expansionLeft', 'expansionRight', 'sketchWeight', 'seed', 'outputCompression', 'styleWeight', 'imageFidelity', 'humanFidelity', 'sceneReferenceIndex', 'styleReferenceIndex'].map(key => [key, { type: 'number' }])),
  videoInputReceipt: id, elements: arr(obj({ receiptId: id, alias: str(64, 1) }), 10), layerResolution: enumeration(['auto', '1K', '1.5K', '2K']), boundingBoxes: arr(arr(arr({ type: 'integer', minimum: 0, maximum: 8000, }, 4, 4), 2), 9, 1), colorPalette: arr(obj({ hex: { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' }, ratio: num(0.01, 100) }), 10, 3), artStyle: enumeration(['auto', '3d cartoon', 'anime', 'oil painting', 'watercolor', 'sketch', 'chinese painting', 'flat illustration']), sketchColors: str(256), background: enumeration(['auto', 'opaque', 'transparent']), inputFidelity: enumeration(['high', 'low']), moderation: enumeration(['auto', 'low']), styleType: enumeration(['漫画', '元气', '中世纪', '水彩']), promptOptimizeMode: enumeration(['standard', 'fast']), negativePrompt: str(12000), promptExtendMode: enumeration(['direct', 'agent']), thinkingLevel: enumeration(['minimal', 'high']), imageOperation: enumeration(['standard', 'multi_reference']), imageReference: enumeration(['subject', 'face']), resultType: enumeration(['single', 'series']),
}, [])
export const creativeImageAdvancedOptionsSchema = imageOptions
const audioParameterState = obj({ schemaId: id, values: dictionary({ type: ['number', 'string', 'boolean'] }, 100) })
const audioContent = obj({ lyrics: str(12000), instrumental: bool, musicInputMode: enumeration(['description', 'lyrics', 'auto_lyrics']), speechInstruction: str(2000), modePrompts: obj(Object.fromEntries(['speech', 'sound', 'music', 'video_to_sound', 'text_to_sound', 'legacySpeech'].map(key => [key, str(12000)])), []) }, ['lyrics', 'instrumental', 'musicInputMode'])
const audioModeDraft = obj({ prompt: str(12000), providerId: str(256), model: str(256), modelConfigId: id, parameterState: audioParameterState, voice: id, responseFormat: enumeration(['mp3', 'wav', 'aac', 'flac', 'opus', 'pcm']), speed: { type: 'number', exclusiveMinimum: 0 }, audioReferenceAssets: arr({ type: 'null' }, 0) }, ['prompt', 'providerId', 'model'])
export const creativeStoryboardDraftSchema = obj({ prompt: text, modelConfigId: id, mode: str(128), parameters: draftParameters, contextSelections: arr(id, 200), mediaSelections: arr(id, 100), references: arr(draftReference, 100), imageAdvancedOptions: imageOptions, audioContent, audioParameterState, audioModeDrafts: obj(Object.fromEntries(['speech', 'music', 'video_to_sound', 'text_to_sound'].map(key => [key, audioModeDraft])), []) }, ['prompt', 'parameters', 'contextSelections', 'mediaSelections'])
const binding = union(operation('record_only'), operation('postproduction'), operation('linked_outputs'), operation('parameter', { parameterKey: enumeration(STORYBOARD_PARAMETER_KEYS) }), operation('prompt', { role: enumeration(STORYBOARD_PROMPT_ROLES), semanticOrder: num(0, 10000, true) }), operation('reference', { role: enumeration(STORYBOARD_REFERENCE_ROLES), semanticOrder: num(0, 10000, true) }))
const column = obj({ title: str(256), kind: enumeration(STORYBOARD_COLUMN_KINDS), binding, options: arr(str(256), 1000) })
const defaults = obj({ configuration: obj(Object.fromEntries(STORYBOARD_PARAMETER_KEYS.map(key => [key, scalar])), []), textModelConfigId: id, imageModelConfigId: id, audioModelConfigId: id }, ['configuration'])
export const creativeStoryboardColumnSchema = column
export const creativeStoryboardDefaultsSchema = defaults
export const creativeStoryboardOverridesSchema = obj({
  configuration: obj(Object.fromEntries(STORYBOARD_OVERRIDE_PARAMETERS.map(key => [key, { ...scalar, maxLength: 500 }])), []),
  disabledParameters: { ...arr(enumeration(STORYBOARD_OVERRIDE_PARAMETERS), STORYBOARD_OVERRIDE_PARAMETERS.length), uniqueItems: true },
  prompt: obj({ mode: enumeration(['replace', 'append']), text: str(20000), contextEdit: obj({ sourceText: str(20000), text: str(20000) }) }, ['mode', 'text']),
}, [])
const uniqueIdentities = (maxItems: number, minItems = 0): Schema => ({ ...arr(id, maxItems, minItems), uniqueItems: true })
export const creativeStoryboardOperationSchema = union(
  operation('setCameraMotionText', { cellId: id, text }),
  operation('setCellValue', { cellId: id, value: storyboardValue }), operation('saveCellDraft', { cellId: id, draft: creativeStoryboardDraftSchema }), operation('setColumnGenerationDefaults', { columnId: id, draft: creativeStoryboardDraftSchema }), operation('batchSetValues', { values: arr(obj({ cellId: id, value: storyboardValue }), 20000) }), operation('insertRows', { count: num(1, 1000, true), afterRowId: id }, ['count']),
  ...['copyRows', 'moveRows', 'deleteRows', 'restoreRows'].map(kind => operation(kind, { rowIds: arr(id, 10000) })), operation('renameRow', { rowId: id, title: str(256), shotNumber: str(64) }), operation('insertColumn', { column }), operation('updateColumn', { columnId: id, column, preserveIncompatible: bool }), ...['deleteColumn', 'restoreColumn'].map(kind => operation(kind, { columnId: id })), operation('setDefaults', { defaults, globalContext: text }), operation('renameBook', { title: str(256) }), operation('adoptCellVersion', { cellId: id, versionId: id, slotId: id }, ['cellId', 'versionId']),
)

const vector = arr(num(-1000, 1000), 3, 3), quaternion = arr(num(-1.000001, 1.000001), 4, 4), color = { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' }, frame = num(0, 1799, true)
const positionKey = obj({ frame, position: vector })
const directorActor = obj({ version: literal(1), body: str(32, 1), pose: str(32, 1), gait: enumeration(['still', 'walk', 'run']), joints: { type: 'object', additionalProperties: num(-160, 160) } })
const directorMesh = obj({ version: literal(1), source: enumeration(['obj', 'fbx']), triangles: arr(num(-10, 10), 90000, 9) })
const objectPatch = obj({ groupId: id, actor: directorActor, name: str(240, 1), position: vector, quaternion, scale: arr(num(0.02, 100), 3, 3), color, visible: bool, locked: bool, positionKeys: arr(positionKey, 240, 1) }, [])
const cameraPatch = obj({ name: str(240, 1), sensorWidthMm: num(12, 70), orientation: enumeration(['target', 'quaternion']), interpolation: enumeration(['linear', 'smooth']) }, [])
const cameraKeyFields = { position: vector, quaternion, target: vector, focalLengthMm: num(12, 200), aspectRatio: num(0.5, 2) }
const cameraKey = obj({ frame, ...cameraKeyFields }, ['frame', 'position', 'quaternion', 'target', 'focalLengthMm'])
export const creativeDirectorEditsSchema = arr(union(
  ...deskVariants,
  edit('slow_push_in', { shotId: id }),
  edit('add_object', { kind: enumeration(DIRECTOR_OBJECT_KINDS.filter(kind => kind !== 'image_plane')), language: enumeration(['zh', 'en']) }, ['kind']), edit('change_object', { objectId: id, patch: objectPatch, frame }, ['objectId', 'patch']), edit('delete_object', { objectId: id }), edit('duplicate_object', { objectId: id }), edit('add_camera'), edit('delete_camera', { cameraId: id }), edit('change_camera', { cameraId: id, patch: cameraPatch }), edit('set_camera_keyframe', { cameraId: id, frame, patch: obj(cameraKeyFields, []) }), edit('move_camera_keyframe', { cameraId: id, from: frame, to: frame }), edit('delete_camera_keyframe', { cameraId: id, frame }), edit('set_position_keyframe', { objectId: id, frame, position: vector }, ['objectId', 'frame']), edit('delete_position_keyframe', { objectId: id, frame }), edit('bind_target', { cameraId: id, objectId: id, frame, offset: vector, travelWithTarget: bool }, ['cameraId', 'frame']),
), 200, 1)
export const creativeDirectorSpecSchema = obj({ resolution: enumeration(['720p', '1080p']), aspect: enumeration(['16:9', '9:16', '1:1']), fps: enumeration([24, 30]) })
export const creativeDirectorTrajectorySchema = union(operation('top'), operation('side'), operation('editor', { position: vector, target: vector }))
const directorObject = obj({ ...(objectPatch.properties as Record<string, Schema>), id, kind: enumeration(DIRECTOR_OBJECT_KINDS), textureAssetId: id, mesh: directorMesh }, ['id', 'name', 'kind', 'position', 'quaternion', 'scale', 'color', 'visible', 'locked'])
const directorCamera = obj({ ...(cameraPatch.properties as Record<string, Schema>), id, keyframes: arr(cameraKey, 240, 1), targetObjectId: id, targetOffset: vector, travelWithTarget: bool }, ['id', 'name', 'sensorWidthMm', 'orientation', 'keyframes'])
const directorTexture = obj({ id, contentId: str(80, 1), sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' }, mimeType: enumeration(['image/png', 'image/jpeg', 'image/webp']), sizeBytes: num(1, 16 * 1024 ** 2, true), name: str(240, 1) })
const deskSummary = obj({format:literal('agentic-3d-director/v1'),project:obj({
  objects:arr(obj({id,name:str(512),kind:str(32),visible:bool,locked:bool,position:arr(num(-1e6,1e6),3,3),rotation:arr(num(-1e6,1e6),3,3),scale:arr(num(-1e6,1e6),3,3),linkedCameraId:id,geometryType:str(40),color},['id','name','kind','visible','locked','position','rotation','scale']),512),
  cameras:arr(obj({id,name:str(512),fov:num(-1e6,1e6),target:arr(num(-1e6,1e6),3,3)}),128),activeCameraId:id,
  durationSec:num(0,600),fps:num(1,120),cuts:arr(obj({cameraId:id,firstFrame:revision}),128),
  tracks:arr(obj({objectId:id,source:str(32),enabled:bool,keyCount:revision,motion:str(32),subjectId:id,firstSec:num(-1e6,1e6),lastSec:num(-1e6,1e6)},['objectId','source','enabled','keyCount','motion']),512)
},['objects','cameras','durationSec','fps','cuts','tracks'])})
export const creativeDirectorContentSchema = obj({ desk:deskSummary, stage: obj({ format: literal('hoodmagic.director'), version: literal(2) }), panoramaId: id, version: literal(1), title: str(240, 1), unit: literal('meter'), upAxis: literal('Y'), objects: arr(directorObject, 256), cameras: arr(directorCamera, 24, 1), shots: arr(obj({ id, name: str(240, 1), cameraId: id, firstFrame: frame, lastFrame: frame }), 64, 1), activeShotId: id, timeline: obj({ fps: enumeration([24, 30]), frameCount: num(1, 1800, true) }), environment: obj({ background: color, ambientIntensity: num(0, 4), keyLightIntensity: num(0, 8), keyLightPosition: vector, shadows: bool }), assetReferences: arr(directorTexture, 16), exportPreset: creativeDirectorSpecSchema, pendingCameraPose: obj({ cameraId: id, pose: cameraKey }) }, ['version', 'title', 'unit', 'upAxis', 'objects', 'cameras', 'shots', 'activeShotId', 'timeline', 'environment', 'assetReferences'])

const animationFrame = num(0, ANIMATION_MAX_FRAMES - 1, true)
const animationColor = { type: 'string', pattern: '^#[a-fA-F0-9]{6}([a-fA-F0-9]{2})?$' }
const transformFields = { x: num(-10000, 10000), y: num(-10000, 10000), scale: num(0, 100), rotation: num(-36000, 36000), opacity: num(0, 1) }
const transformKeys = obj(Object.fromEntries(Object.keys(transformFields).map(key => [key, arr(obj({ frame: animationFrame, value: key === 'scale' ? num(0, 100) : key === 'opacity' ? num(0, 1) : num(-36000, 36000), easing: enumeration(['linear', 'ease-in', 'ease-out', 'step']) }), 500)])), [])
const parameterBase = { key: id, label: str(120), min: num(-100000, 100000), max: num(-100000, 100000) }
const animationParameter = union(obj({ ...parameterBase, type: literal('number'), default: num(-100000, 100000) }, ['key', 'label', 'type', 'default']), obj({ ...parameterBase, type: literal('string'), default: str(2000) }, ['key', 'label', 'type', 'default']), obj({ ...parameterBase, type: literal('color'), default: animationColor }, ['key', 'label', 'type', 'default']))
const animationLayerBase = { id, name: str(180), visible: bool, startFrame: animationFrame, endFrame: num(1, ANIMATION_MAX_FRAMES, true), transform: obj(transformFields), text: str(8000), color: animationColor, width: num(1, 10000), height: num(1, 10000), fontSize: num(8, 500), keyframes: transformKeys }
const animationLayer = union(...['text', 'shape', 'code', 'image', 'video'].map(kind => obj({ ...animationLayerBase, kind: literal(kind), assetId: id }, [...Object.keys(animationLayerBase), 'kind', ...(['image', 'video'].includes(kind) ? ['assetId'] : [])])))
const animationAsset = obj({ id, contentId: id, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' }, mimeType: enumeration(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/ogg']), name: str(240) })
const audioTrack = obj({ id, assetId: id, startFrame: animationFrame, trimStartSeconds: num(0, 86400), durationFrames: num(1, ANIMATION_MAX_FRAMES, true), volume: num(0, 4) })
export const creativeAnimationContentSchema = obj({ title: str(180), width: { ...num(2, ANIMATION_MAX_DIMENSION, true), multipleOf: 2 }, height: { ...num(2, ANIMATION_MAX_DIMENSION, true), multipleOf: 2 }, fps: num(1, ANIMATION_MAX_FPS, true), frameCount: num(1, ANIMATION_MAX_FRAMES, true), background: animationColor, seed: num(0, 0xffffffff, true), source: str(MAX_PROJECT_SOURCE), parameters: arr(animationParameter, 64), values: dictionary({ type: ['number', 'string'] }, 64), layers: arr(animationLayer, 128), assets: arr(animationAsset, 128), audio: arr(audioTrack, 32) })
export const creativeAnimationEditSchema = union(edit('set_remotion_scene',{tsx:str(511900,1)}),
  edit('update_remotion_files', { entry:str(256,1), composition:str(180,1), files:arr(obj({path:str(256,1),source:str(512000)}),64,1) }, ['files']),
  edit('set_title_fade_in', { layerId: { ...str(180, 1), pattern: '^[\\w:.-]+$' }, durationSeconds: { ...num(0.1, 60) } }))
const animationTarget = union(operation('canvas', { workspaceItemId: id, expectedGraphRevision: revision, x: { type: 'number' }, y: { type: 'number' } }, ['workspaceItemId', 'expectedGraphRevision']), operation('storyboard', { target: creativeStoryboardTargetSchema, expectedValueRevision: revision, role: enumeration(STORYBOARD_REFERENCE_ROLES), slotId: id }, ['target', 'expectedValueRevision', 'role']))

/** One field source is consumed by the internal adapter, MCP and the validator. */
export const creativeDomainToolFields: Readonly<Record<string, Readonly<Record<string, Schema>>>> = {
  storyboard_apply: { guard: creativeStoryboardGuardSchema, operation: creativeStoryboardOperationSchema },
  storyboard_compile_shot: { overrides: creativeStoryboardOverridesSchema },
  storyboard_add_canvas: { rowIds: uniqueIdentities(500, 1) },
  storyboard_excel_export: { rowIds: uniqueIdentities(10000, 1), columnOrder: uniqueIdentities(10000) },
  storyboard_generate: { target: creativeStoryboardTargetSchema }, storyboard_generation_read: { target: creativeStoryboardTargetSchema }, storyboard_cancel: { target: creativeStoryboardTargetSchema }, storyboard_recover: { target: creativeStoryboardTargetSchema }, storyboard_attach_library: { target: creativeStoryboardTargetSchema, role: enumeration(STORYBOARD_REFERENCE_ROLES) }, storyboard_attach_director: { target: creativeStoryboardTargetSchema, role: enumeration(STORYBOARD_REFERENCE_ROLES) },
  storyboard_draft_attach_library: { target: creativeStoryboardTargetSchema }, storyboard_version_preflight: { target: creativeStoryboardTargetSchema }, storyboard_version_retry: { target: creativeStoryboardTargetSchema }, storyboard_draft_document: { target: creativeStoryboardTargetSchema },
  director_save: { content: creativeDirectorContentSchema }, director_edit: { edits: creativeDirectorEditsSchema }, director_render: { spec: creativeDirectorSpecSchema, trajectory: creativeDirectorTrajectorySchema }, director_attach: { target: operation('canvas', { workspaceItemId: id, expectedGraphRevision: revision }) },
  animation_create: { title: str(180), template: enumeration(['blank', 'title', 'product', 'information', 'remotion-title']), fps: num(1, ANIMATION_MAX_FPS, true), width: { ...num(2, ANIMATION_MAX_DIMENSION, true), multipleOf: 2 }, height: { ...num(2, ANIMATION_MAX_DIMENSION, true), multipleOf: 2 }, frameCount: num(1, ANIMATION_MAX_FRAMES, true) }, animation_save: { content: creativeAnimationContentSchema, edit: creativeAnimationEditSchema }, animation_render: { format: enumeration(['png', 'mp4']), frame: animationFrame }, animation_adopt: { target: animationTarget },
}

export class CreativeDomainInputError extends KnownToolRejectionError {
  readonly category = 'parameter' as const
  readonly effect = 'none' as const
  readonly recovery = 'after_correction' as const
  constructor(readonly path: string, message: string) { super('native_parameter_invalid', `${path}: ${message}`, 'not_executed', [{ code: 'native_parameter_invalid', category: 'parameter', messageZh: `字段 ${path} 的参数无效，请按工具结构修正。`, messageEn: `${path}: ${message}`, effect: 'none', path, recovery: 'after_correction' }]) }
}

/** A deliberately bounded JSON Schema subset; it validates the exact structures
 * above instead of maintaining a second handwritten parameter parser. Native
 * parsers below additionally enforce cross-field and semantic constraints. */
export function validateNativeDomainSchema(schema: Schema, value: unknown, path = '$'): void {
  if (Array.isArray(schema.oneOf)) {
    const branches = schema.oneOf as Schema[]
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const input = value as Record<string, unknown>
      const matching = branches.filter(branch => Object.entries((branch.properties ?? {}) as Record<string, Schema>).some(([key, field]) => Object.hasOwn(field, 'const') && field.const === input[key]))
      if (matching.length === 1) { validateNativeDomainSchema(matching[0]!, value, path); return }
    }
    let accepted = 0
    for (const branch of branches) { try { validateNativeDomainSchema(branch, value, path); accepted++ } catch (error) { if (!(error instanceof CreativeDomainInputError)) throw error } }
    if (accepted !== 1) throw new CreativeDomainInputError(path, 'Use exactly one supported variant with its required fields.')
    return
  }
  const fail = (message: string): never => { throw new CreativeDomainInputError(path, message) }
  if (Object.hasOwn(schema, 'const') && value !== schema.const) fail(`Expected ${String(schema.const)}.`)
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) fail('Choose a supported enum value.')
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  if (types.length && !types.includes(actual) && !(types.includes('integer') && typeof value === 'number' && Number.isSafeInteger(value))) fail(`Expected ${types.join(' or ')}.`)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('Use a finite number.')
    if (typeof schema.minimum === 'number' && value < schema.minimum || typeof schema.maximum === 'number' && value > schema.maximum || typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) fail('The number is outside the supported range.')
    if (typeof schema.multipleOf === 'number' && value % schema.multipleOf !== 0) fail(`Use a multiple of ${schema.multipleOf}.`)
  }
  if (typeof value === 'string' && (typeof schema.minLength === 'number' && value.length < schema.minLength || typeof schema.maxLength === 'number' && value.length > schema.maxLength || typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value))) fail('The text does not match the supported length or format.')
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems || typeof schema.maxItems === 'number' && value.length > schema.maxItems) fail('The list exceeds its supported bounds.')
    if (schema.uniqueItems === true && new Set(value.map(item => JSON.stringify(item))).size !== value.length) fail('Choose unique list entries.')
    if (schema.items) value.forEach((item, index) => validateNativeDomainSchema(schema.items as Schema, item, `${path}[${index}]`))
  } else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>, properties = (schema.properties ?? {}) as Record<string, Schema>
    if (typeof schema.maxProperties === 'number' && Object.keys(record).length > schema.maxProperties) fail('The object exceeds its supported field count.')
    for (const key of (schema.required ?? []) as string[]) if (!Object.hasOwn(record, key)) throw new CreativeDomainInputError(`${path}.${key}`, 'This field is required.')
    for (const [key, item] of Object.entries(record)) {
      if (Object.hasOwn(properties, key)) validateNativeDomainSchema(properties[key]!, item, `${path}.${key}`)
      else if (schema.additionalProperties === false) throw new CreativeDomainInputError(`${path}.${key}`, 'This field is not supported by this variant.')
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') validateNativeDomainSchema(schema.additionalProperties as Schema, item, `${path}.${key}`)
    }
  }
}

export function validateCreativeDomainToolInput(name: string, input: Readonly<Record<string, unknown>>): void {
  for (const [field, schema] of Object.entries(creativeDomainToolFields[name] ?? {})) if (Object.hasOwn(input, field)) validateNativeDomainSchema(schema, input[field], `$.${field}`)
  try {
    if (name === 'storyboard_compile_shot' && input.overrides !== undefined && !sanitizeStoryboardOverrides(input.overrides)) throw new CreativeDomainInputError('$.overrides', 'Invalid native Storyboard overrides.')
    if (name === 'storyboard_apply') parseStoryboardCommand({ commandId: 'schema-validation', clientId: 'schema-validation', bookId: input.bookId, guard: input.guard, operation: input.operation })
    if (name === 'director_save') parseDirectorSceneContent(input.content)
    if (name === 'director_render') parseDirectorExportRequest({ ...input, operationId: 'schema-validation' })
    if (name === 'director_edit' && Array.isArray(input.edits) && input.edits.length > 1 && input.edits.some(value => value?.type === 'slow_push_in')) throw new CreativeDomainInputError('$.edits', 'Use slow_push_in as the only edit.')
    if (name === 'animation_save') {
      if (Object.hasOwn(input, 'content') === Object.hasOwn(input, 'edit')) throw new CreativeDomainInputError('$.edit', 'Provide exactly one of content or edit.')
      if (Object.hasOwn(input, 'content')) parseAnimationContent(input.content)
    }
  } catch (error) {
    if (error instanceof CreativeDomainInputError) throw error
    // Only synchronous, imported native parser errors are handled here. No I/O
    // has occurred; arbitrary transport errors never enter this boundary.
    throw new CreativeDomainInputError(name === 'storyboard_apply' ? '$.operation' : name === 'director_render' ? '$.spec' : '$.content', error instanceof Error ? error.message : 'Invalid native input.')
  }
}
