import type { StoryboardColumnDefinition, StoryboardPromptRole, StoryboardReferenceRole } from './storyboardContracts'

/** Each category has one business binding. Renaming or moving a column never changes it. */
export const STORYBOARD_COLUMN_CATEGORIES = [
  'duration', 'storyboard_visual_prompt', 'storyboard_visual_reference', 'shot_size',
  'lighting_mood', 'camera_motion', 'subject_prompt', 'subject_reference', 'scene_prompt',
  'scene_reference', 'sound_description', 'audio_reference', 'dialogue', 'video_reference',
  'aspect_ratio', 'resolution', 'storyboard_video_prompt',
] as const
export type StoryboardColumnCategory = typeof STORYBOARD_COLUMN_CATEGORIES[number]
export const STORYBOARD_COLUMN_CATEGORY_LABELS: Readonly<Record<StoryboardColumnCategory, string>> = {
  duration: '时长', storyboard_visual_prompt: '分镜画面提示词', storyboard_visual_reference: '分镜画面参考',
  shot_size: '景别', lighting_mood: '光影氛围', camera_motion: '运镜', subject_prompt: '主体提示词',
  subject_reference: '画面主体参考', scene_prompt: '场景提示词', scene_reference: '场景参考',
  sound_description: '音效描述', audio_reference: '音频参考', dialogue: '台词', video_reference: '视频参考',
  aspect_ratio: '比例', resolution: '分辨率', storyboard_video_prompt: '分镜视频提示词',
}
export const STORYBOARD_SHOT_SIZES = ['大远景', '远景', '中远景', '全景', '中景', '近景', '特写'] as const
type BoundColumn = Pick<StoryboardColumnDefinition, 'kind' | 'binding'>
const promptRoles = {
  storyboard_visual_prompt: 'storyboard_visual', storyboard_video_prompt: 'storyboard_video',
  camera_motion: 'camera', sound_description: 'sound', dialogue: 'dialogue', shot_size: 'shot_size',
  lighting_mood: 'lighting_mood', subject_prompt: 'subject_prompt', scene_prompt: 'scene_prompt',
} as const satisfies Partial<Record<StoryboardColumnCategory, StoryboardPromptRole>>
const referenceRoles = {
  storyboard_visual_reference: 'reference_image', subject_reference: 'subject', scene_reference: 'scene',
  audio_reference: 'reference_audio', video_reference: 'reference_video',
} as const satisfies Partial<Record<StoryboardColumnCategory, StoryboardReferenceRole>>
const legacyCategories = { camera: 'camera_motion', visual: 'storyboard_visual_prompt', storyboard_image: 'storyboard_visual_reference', subject_image: 'subject_reference' } as const

export function storyboardColumnDefinition(input: StoryboardColumnCategory | keyof typeof legacyCategories, title?: string, semanticOrder?: number): StoryboardColumnDefinition {
  const category = input in legacyCategories ? legacyCategories[input as keyof typeof legacyCategories] : input as StoryboardColumnCategory
  const base = { title: title ?? STORYBOARD_COLUMN_CATEGORY_LABELS[category], options: [] }
  if (category === 'aspect_ratio' || category === 'resolution' || category === 'duration') {
    const parameterKey = category === 'aspect_ratio' ? 'aspectRatio' : category === 'resolution' ? 'resolution' : 'durationSeconds'
    return { ...base, kind: 'parameter', binding: { kind: 'parameter', parameterKey } }
  }
  const order = semanticOrder ?? (STORYBOARD_COLUMN_CATEGORIES.indexOf(category) + 1) * 10
  if (category in promptRoles) {
    const role = promptRoles[category as keyof typeof promptRoles]
    const binding = { kind: 'prompt', role, semanticOrder: order } as const
    if (category === 'shot_size') return { ...base, kind: 'select', binding, options: STORYBOARD_SHOT_SIZES }
    return { ...base, kind: category === 'camera_motion' ? 'motion' : 'text', binding }
  }
  return { ...base, kind: category === 'video_reference' ? 'video' : category === 'audio_reference' ? 'audio' : 'image',
    binding: { kind: 'reference', role: referenceRoles[category as keyof typeof referenceRoles], semanticOrder: order } }
}

const categoriesByRole = new Map(STORYBOARD_COLUMN_CATEGORIES.map(category => {
  const { kind, binding } = storyboardColumnDefinition(category)
  const role = binding.kind === 'parameter' ? binding.parameterKey : 'role' in binding ? binding.role : ''
  return [kind + ':' + binding.kind + ':' + role, category] as const
}))
export function storyboardColumnCategory(column: BoundColumn): StoryboardColumnCategory | undefined {
  const b = column.binding
  if (b.kind === 'parameter') return b.parameterKey === 'aspectRatio' ? 'aspect_ratio' : b.parameterKey === 'resolution' ? 'resolution' : b.parameterKey === 'durationSeconds' ? 'duration' : undefined
  if (column.kind === 'audio' && b.kind === 'postproduction') return 'audio_reference'
  if (column.kind === 'text' && b.kind === 'prompt' && b.role === 'visual') return 'storyboard_visual_prompt'
  if (column.kind === 'text' && b.kind === 'prompt' && b.role === 'camera') return 'camera_motion'
  return 'role' in b ? categoriesByRole.get(column.kind + ':' + b.kind + ':' + b.role) : undefined
}
export const isStoryboardGeneratedColumn = (column: BoundColumn): boolean => storyboardColumnCategory(column) === 'storyboard_video_prompt'
export const isStoryboardRetiredVideoColumn = (column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): boolean => column.kind === 'model' || column.kind === 'mode' || column.binding.kind === 'parameter' && ['modelConfigId', 'mode'].includes(column.binding.parameterKey)
export const isStoryboardCompatibilityColumn = (column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): boolean => !isStoryboardRetiredVideoColumn(column) && storyboardColumnCategory(column) === undefined
export const isStoryboardLegacyPostproduction = (column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): boolean => column.kind === 'audio' && column.binding.kind === 'postproduction'
