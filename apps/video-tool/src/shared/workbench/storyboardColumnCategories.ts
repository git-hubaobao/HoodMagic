import type { StoryboardColumnDefinition } from './storyboardContracts'

/** Stable business semantics. Titles and display order never identify generation input. */
export const STORYBOARD_COLUMN_CATEGORIES = ['aspect_ratio', 'resolution', 'duration', 'camera', 'visual', 'storyboard_image', 'subject_image', 'dialogue', 'sound_description', 'audio_reference', 'video_reference'] as const
export type StoryboardColumnCategory = typeof STORYBOARD_COLUMN_CATEGORIES[number]
export const STORYBOARD_COLUMN_CATEGORY_LABELS: Readonly<Record<StoryboardColumnCategory, string>> = {
  aspect_ratio: '比例', resolution: '分辨率', duration: '时长', camera: '运镜', visual: '画面描述', storyboard_image: '分镜画面', subject_image: '画面主体', dialogue: '台词', sound_description: '音效描述', audio_reference: '音频参考', video_reference: '视频参考',
}
export function storyboardColumnCategory(column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): StoryboardColumnCategory | undefined {
  const b = column.binding
  if (b.kind === 'parameter') return b.parameterKey === 'aspectRatio' ? 'aspect_ratio' : b.parameterKey === 'resolution' ? 'resolution' : b.parameterKey === 'durationSeconds' ? 'duration' : undefined
  if (b.kind === 'prompt' && (column.kind === 'text' || column.kind === 'motion')) return b.role === 'camera' ? 'camera' : b.role === 'visual' ? 'visual' : b.role === 'sound' ? 'sound_description' : b.role === 'dialogue' && column.kind === 'text' ? 'dialogue' : undefined
  if (b.kind === 'reference' && column.kind === 'image') return b.role === 'reference_image' ? 'storyboard_image' : b.role === 'subject' ? 'subject_image' : undefined
  if (column.kind === 'audio' && (b.kind === 'postproduction' || b.kind === 'reference' && b.role === 'reference_audio')) return 'audio_reference'
  if (column.kind === 'video' && b.kind === 'reference' && b.role === 'reference_video') return 'video_reference'
  return undefined
}
export function storyboardColumnDefinition(category: StoryboardColumnCategory, title = STORYBOARD_COLUMN_CATEGORY_LABELS[category], semanticOrder?: number): StoryboardColumnDefinition {
  const parameterKey = category === 'aspect_ratio' ? 'aspectRatio' : category === 'resolution' ? 'resolution' : category === 'duration' ? 'durationSeconds' : undefined
  if (parameterKey) return { title, kind: 'parameter', binding: { kind: 'parameter', parameterKey }, options: [] }
  const role = category === 'camera' ? 'camera' : category === 'visual' ? 'visual' : category === 'sound_description' ? 'sound' : category === 'dialogue' ? 'dialogue' : undefined
  if (role) return { title, kind: role === 'camera' ? 'motion' : 'text', binding: { kind: 'prompt', role, semanticOrder: semanticOrder ?? (role === 'visual' ? 100 : role === 'camera' ? 400 : role === 'dialogue' ? 500 : 600) }, options: [] }
  if (category === 'video_reference') return { title, kind: 'video', binding: { kind: 'reference', role: 'reference_video', semanticOrder: semanticOrder ?? 250 }, options: [] }
  return { title, kind: category === 'audio_reference' ? 'audio' : 'image', binding: { kind: 'reference', role: category === 'subject_image' ? 'subject' : category === 'audio_reference' ? 'reference_audio' : 'reference_image', semanticOrder: semanticOrder ?? (category === 'subject_image' ? 200 : category === 'audio_reference' ? 300 : 100) }, options: [] }
}
export const isStoryboardRetiredVideoColumn = (column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): boolean => column.kind === 'model' || column.kind === 'mode' || column.binding.kind === 'parameter' && ['modelConfigId', 'mode'].includes(column.binding.parameterKey)
export const isStoryboardCompatibilityColumn = (column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): boolean => !isStoryboardRetiredVideoColumn(column) && storyboardColumnCategory(column) === undefined
export const isStoryboardLegacyPostproduction = (column: Pick<StoryboardColumnDefinition, 'kind' | 'binding'>): boolean => column.kind === 'audio' && column.binding.kind === 'postproduction'
