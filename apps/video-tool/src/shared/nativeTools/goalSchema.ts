import { ANIMATION_MAX_FPS, ANIMATION_MAX_FRAMES } from '../animation/limits'
import { photoLastEdits, photoLayerBounds, photoTextColor } from './photoEditSchema'

type Schema = Readonly<Record<string, unknown>>

const id: Schema = { type: 'string', minLength: 1, maxLength: 500, pattern: '^[^\\s\\u0000-\\u001f]+$' }
const text: Schema = { type: 'string', maxLength: 16000 }
const positive: Schema = { type: 'integer', minimum: 1, maximum: 10000 }
const index: Schema = { type: 'integer', minimum: 0, maximum: 10000 }
const frame: Schema = { type: 'integer', minimum: 0, maximum: 1800 }
const hash: Schema = { type: 'string', pattern: '^[a-f0-9]{64}$' }
const obj = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const arr = (items: Schema, maxItems = 64, minItems = 0): Schema => ({ type: 'array', items, minItems, maxItems })
const choice = (values: readonly unknown[]): Schema => ({ enum: values })
const number: Schema = { type: 'number' }
const vector: Schema = { type: 'array', items: number, minItems: 3, maxItems: 3 }
const quaternion: Schema = { type: 'array', items: number, minItems: 4, maxItems: 4 }
const cameraKey = obj({ frame, position: vector, quaternion, target: vector, focalLengthMm: { type: 'number', minimum: 1 }, aspectRatio: { type: 'number', exclusiveMinimum: 0 } }, ['frame', 'position', 'quaternion', 'target', 'focalLengthMm'])
const animationFrame: Schema = { type: 'integer', minimum: 0, maximum: ANIMATION_MAX_FRAMES }
const animationLength: Schema = { type: 'integer', minimum: 1, maximum: ANIMATION_MAX_FRAMES }
const animationKey = obj({ frame: animationFrame, value: number, easing: choice(['linear', 'ease-in', 'ease-out', 'step']) })
const transform = obj({ x: number, y: number, scale: number, rotation: number, opacity: number })
const kinds = ['task', 'workflow', 'canvas_node', 'chat_message', 'storyboard', 'storyboard_cell', 'director_scene', 'director_export', 'library_entry', 'library_folder', 'asset', 'template', 'generation_run', 'image_task', 'video_task', 'animation', 'animation_render', 'photocraft']
const ref = obj({ kind: choice(kinds), id, parentId: id, revision: index }, ['kind', 'id'])
const slot = { oneOf: [
  obj({ id, kind: choice(kinds), source: { const: 'existing' }, ref }),
  obj({ id, kind: choice(kinds), source: { const: 'created' } }),
] }
const invocationBase = { role: choice(['image', 'mask']), order: index, contentIdentity: id }
const invocation: Schema = { oneOf: [
  obj({ ...invocationBase, kind: { const: 'asset' }, assetId: id }),
  obj({ ...invocationBase, kind: { const: 'generation_artifact' }, artifactId: id, runId: id, contentHash: hash }),
  obj({ ...invocationBase, kind: { const: 'legacy_artifact' }, legacyArtifactId: id, contentHash: hash }),
  obj({ ...invocationBase, kind: { const: 'managed_input' }, inputId: id, contentHash: hash, mimeType: choice(['image/png', 'image/jpeg', 'image/webp']), width: positive, height: positive, sizeBytes: positive }),
] }
const nodeData = obj({ text, prompt: text, documentText: text, functionMode: choice(['generate', 'image_editor', 'video_editor', 'video_extender']), providerProfileId: id, modelConfigId: id, size: text, quality: choice(['auto', 'low', 'medium', 'high', 'xhigh', 'max']), outputFormat: choice(['png', 'jpeg', 'webp']), count: positive, duration: { type: 'number', minimum: 0 }, ratio: text, resolution: text, generateAudio: { type: 'boolean' }, generationMode: text, assetId: id,
  imageEditorSource: obj({ sourceNodeId: id, edgeId: id, runId: id, artifactId: id, assetId: id }, ['sourceNodeId']), invocationInputs: arr(invocation, 2, 2),
}, [])
const node = obj({ key: id, type: choice(['prompt', 'text_generation', 'image_asset', 'video_asset', 'audio_asset', 'image_generation', 'video_generation', 'audio_generation', 'image_result']), data: nodeData })
const edge = obj({ source: id, sourceHandle: id, target: id, targetHandle: id, order: index })
const branch = (kind: string, fields: Record<string, Schema>, required = Object.keys(fields)): Schema => obj({ id, kind: { const: kind }, ...fields }, ['id', 'kind', ...required])
const requirement: Schema = { oneOf: [
  branch('canvas_graph', { targetSlot: id, exact: { type: 'boolean' }, nodes: arr(node, 24, 1), edges: arr(edge, 64) }),
  branch('storyboard_grid', { targetSlot: id, rowCount: positive, columns: arr(obj({ kind: choice(['text', 'image', 'audio', 'video', 'motion', 'select', 'number', 'boolean', 'model', 'mode', 'parameter', 'linked_outputs']), bindingKind: choice(['record_only', 'postproduction', 'linked_outputs', 'prompt', 'parameter', 'reference']), bindingRole: id }, ['kind', 'bindingKind']), 64, 1), cells: arr(obj({ row: index, column: index, valueKind: choice(['empty', 'text', 'media', 'motion', 'scalar', 'inherited']), text, scalar: { type: ['string', 'number', 'boolean', 'null'] }, draft: obj({ prompt: text, mode: id, modelConfigId: id }, ['prompt']) }, ['row', 'column', 'valueKind']), 256, 1) }),
  branch('director_structure', { targetSlot: id, fps: choice([24, 30]), frameCount: positive, objects: arr(obj({ kind: choice(['floor', 'wall', 'door', 'window', 'box', 'sphere', 'cylinder', 'person', 'chair', 'table', 'image_plane']), visible: { type: 'boolean' }, position: vector, quaternion, scale: vector, positionKeys: arr(obj({ frame, position: vector }), 1800) }), 256), cameras: arr(obj({ keyframes: arr(cameraKey, 1800, 1) }), 24, 1), shots: arr(obj({ cameraIndex: index, firstFrame: frame, lastFrame: frame }), 64, 1) }),
  branch('animation_structure', { targetSlot: id, width: positive, height: positive, fps: { type: 'integer', minimum: 1, maximum: ANIMATION_MAX_FPS }, frameCount: animationLength, layers: arr(obj({ kind: choice(['text', 'shape', 'image', 'video', 'code']), text, visible: { type: 'boolean' }, startFrame: animationFrame, endFrame: animationFrame, transform, assetSha256: hash, keyframes: obj({ x: arr(animationKey, 1800), y: arr(animationKey, 1800), scale: arr(animationKey, 1800), rotation: arr(animationKey, 1800), opacity: arr(animationKey, 1800) }, []) }, ['kind', 'visible', 'startFrame', 'endFrame', 'transform', 'keyframes']), 128), audio: arr(obj({ startFrame: animationFrame, durationFrames: animationLength, trimStartSeconds: { type: 'number', minimum: 0 }, volume: { type: 'number', minimum: 0.001, maximum: 1 }, assetSha256: hash }), 32) }),
  branch('photocraft_structure', { targetSlot: id, width: { type: 'integer', minimum: 1, maximum: 16384 }, height: { type: 'integer', minimum: 1, maximum: 16384 },
    lastEdit: choice(photoLastEdits),
    layers: arr({ ...obj({ id: { type: 'integer', minimum: 0 }, name: text, kind: text, visible: { type: 'boolean' }, opacity: { type: 'number', minimum: 0, maximum: 1 }, text, bounds: photoLayerBounds, size: number, color: photoTextColor }, []), minProperties: 1 }, 128),
  }, ['targetSlot', 'width', 'height', 'layers']),
  branch('text_exact', { targetSlot: id, text }),
  branch('task_terminal', { sourceSlot: id }),
  branch('originals', { sourceSlot: id, count: positive }),
  branch('adopted', { sourceSlot: id, candidateIndex: index, targetSlot: id }),
  branch('observed', { sourceSlot: id, candidateIndex: index, modality: choice(['image', 'video_frames', 'audio']), review: choice(['model']), frameTimesMs: arr({ type: 'integer', minimum: 0 }, 4, 1) }, ['sourceSlot', 'candidateIndex', 'modality', 'review']),
] }
// Publish the closed object at the root as well as the discriminated branches.
// Runtime clients must discover these fields without inventing a second wrapper.
export const creativeGoalProposalSchema: Schema = { ...obj({ purpose: choice(['goal_proposal']), intent: choice(['discussion', 'native']), slots: arr(slot), requirements: arr(requirement) }), oneOf: [
  obj({ purpose: choice(['goal_proposal']), intent: { const: 'discussion' }, slots: arr(slot, 0), requirements: arr(requirement, 0) }),
  obj({ purpose: choice(['goal_proposal']), intent: { const: 'native' }, slots: arr(slot, 64, 1), requirements: arr(requirement, 64, 1) }),
] }

