import {
  storyboardColumnCategory, type StoryboardColumnCategory as Category,
} from '../../../shared/workbench/storyboardColumnCategories'
import type {
  StoryboardCell, StoryboardDocument, StoryboardMediaSlot, StoryboardPromptRole, StoryboardRow,
  StoryboardShotPreview,
} from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'

type Segment = StoryboardShotPreview['segments'][number]
type Asset = Pick<StoryboardMediaSlot, 'slotId' | 'role'> & {
  versionId: string; cellId: string; category: Category; columnId: string
}
type Field = { category: Category; cell: StoryboardCell; text: string }
export type StoryboardPromptPlan = {
  instruction: string
  segments: Segment[]
  assets: Asset[]
  dependencies: StoryboardCell[]
  previousRowId?: string | null
}

const mediaRoles = {
  storyboard_visual_reference: 'reference_image', subject_reference: 'subject', scene_reference: 'scene',
  audio_reference: 'reference_audio', video_reference: 'reference_video', camera_motion: 'reference_video',
} as const
export function storyboardAssetRole(category: Category) {
  return category in mediaRoles ? mediaRoles[category as keyof typeof mediaRoles] : undefined
}

function readFields(document: StoryboardDocument, rowId: string): Field[] {
  const cells = new Map(document.cells.filter(cell => cell.rowId === rowId).map(cell => [cell.columnId, cell]))
  return document.columns.flatMap(column => {
    const category = storyboardColumnCategory(column)
    if (!category || column.deletedAt) return []
    const cell = cells.get(column.columnId)
    if (column.bookId !== document.book.bookId || cell?.bookId !== document.book.bookId)
      throw new StoryboardInputError('storyboard_reference_missing', '镜头单元格缺失，请重新打开分镜本。')
    const value = cell.value
    const text = value.kind === 'text' || value.kind === 'motion' ? value.text.trim()
      : value.kind === 'scalar' ? String(value.value ?? '').trim()
      : value.kind === 'inherited' && value.value.mode === 'value' ? String(value.value.value ?? '').trim() : ''
    return [{ category, cell, text }]
  }).sort((a, b) => a.cell.columnId.localeCompare(b.cell.columnId))
}

function readAssets(fields: Field[]) {
  const assets: Asset[] = []
  const seen = new Set<string>()
  for (const category of Object.keys(mediaRoles) as (keyof typeof mediaRoles)[]) {
    for (const { cell } of fields.filter(field => field.category === category)) {
      if (cell.value.kind !== 'media' && cell.value.kind !== 'motion') continue
      for (const slot of [...cell.value.slots].sort((a, b) => a.order - b.order || a.slotId.localeCompare(b.slotId))) {
        if (!slot.includedInVideoInput || slot.role === 'postproduction') continue
        if (seen.has(slot.slotId) || !slot.selectedVersionId || slot.role !== mediaRoles[category])
          throw new StoryboardInputError('storyboard_reference_missing', '请重新选择与该列匹配的参考素材原件。')
        seen.add(slot.slotId)
        assets.push({ category, cellId: cell.cellId, columnId: cell.columnId, slotId: slot.slotId,
          versionId: slot.selectedVersionId, role: slot.role })
      }
    }
  }
  return assets
}

function lines(fields: Field[], categories: readonly Category[]) {
  return categories.flatMap(category => fields.filter(field => field.category === category && field.text))
}

function promptPlan(document: StoryboardDocument, rowId: string, video: boolean): StoryboardPromptPlan {
  const rows = document.rows.filter(row => !row.deletedAt && row.bookId === document.book.bookId)
    .sort((a, b) => a.orderKey - b.orderKey || (a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0))
  const index = rows.findIndex(row => row.rowId === rowId)
  if (index < 0 || document.book.deletedAt)
    throw new StoryboardInputError('storyboard_target_deleted', '此镜头已不可用。')
  const previous: StoryboardRow | undefined = video ? rows[index - 1] : undefined
  const fields = readFields(document, rowId).filter(field => field.category !== 'storyboard_video_prompt' &&
    (video || !['duration', 'aspect_ratio', 'resolution', 'video_reference'].includes(field.category)))
  const prior = previous ? readFields(document, previous.rowId).filter(field =>
    ['storyboard_video_prompt', 'storyboard_visual_prompt', 'subject_prompt', 'scene_prompt', 'camera_motion',
      'shot_size', 'lighting_mood', 'sound_description', 'dialogue'].includes(field.category)) : []
  const assets = readAssets(fields)
  const segments: Segment[] = []
  function add(role: StoryboardPromptRole, label: string, values: Field[], extra: string[] = []) {
    const body = [...values.map(field => field.text), ...extra].filter(Boolean).join('，')
    if (body) segments.push({ columnId: values[0]?.cell.columnId ?? '', role, text: label + '：' + body })
  }
  const refs = (category: Category) => assets.filter(asset => asset.category === category)
    .map(asset => '素材' + (assets.indexOf(asset) + 1) + '（' + asset.slotId + '）')
  const subject = lines(fields, ['subject_prompt'])
  const scene = lines(fields, ['scene_prompt', 'lighting_mood'])
  const size = lines(fields, ['shot_size'])
  const visual = lines(fields, ['storyboard_visual_prompt'])
  const camera = lines(fields, ['camera_motion'])
  const dialogue = lines(fields, ['dialogue'])
  const sound = lines(fields, ['sound_description'])
  if (video) {
    add('action', '出场角色', subject, refs('subject_reference'))
    add('composition', '背景场景', [...scene, ...size], refs('scene_reference'))
    add('additional', '参考图使用规则', [], [
      ...refs('storyboard_visual_reference').map(ref => ref + '用于画面构图'),
      ...refs('subject_reference').map(ref => ref + '用于保持角色一致'),
      ...refs('scene_reference').map(ref => ref + '用于保持环境一致'),
    ])
    const priorPrompt = lines(prior, ['storyboard_video_prompt'])
    const summary = priorPrompt.length ? priorPrompt : lines(prior, ['shot_size', 'scene_prompt', 'lighting_mood',
      'subject_prompt', 'storyboard_visual_prompt', 'camera_motion', 'dialogue', 'sound_description'])
    add('additional', '前一镜描述', [], summary.map(field => field.text))
    add('visual', '当前镜分镜描述', visual, [
      ...camera.map(field => '运镜：' + field.text), ...refs('camera_motion').map(ref => '运镜参考' + ref),
      ...dialogue.map(field => '台词：' + field.text), ...sound.map(field => '音效：' + field.text),
      ...refs('audio_reference').map(ref => '音频参考' + ref), ...refs('video_reference').map(ref => '视频参考' + ref),
    ])
    add('additional', '输出约束', [], [
      ...lines(fields, ['duration']).map(field => '时长' + field.text + '秒'),
      ...lines(fields, ['aspect_ratio']).map(field => '比例' + field.text),
      ...lines(fields, ['resolution']).map(field => '分辨率' + field.text),
      '保持人物与镜头动作连续，遵守全本禁用项',
    ])
  } else {
    add('composition', '景别与视角', size)
    add('composition', '环境与光影', scene)
    add('visual', '主体、动作与方位', [...subject, ...visual],
      dialogue.length ? ['将对白转写为可见的口型和表情'] : [])
    add('camera', '运镜对静态构图的影响', camera)
    add('sound', '独立音频通道', sound, refs('audio_reference'))
    add('dialogue', '独立对白通道', dialogue)
    add('additional', '参考资产', [], [
      ...refs('storyboard_visual_reference').map(ref => '画面' + ref),
      ...refs('subject_reference').map(ref => '主体' + ref), ...refs('scene_reference').map(ref => '环境' + ref),
      ...refs('camera_motion').map(ref => '运镜' + ref),
    ])
  }
  add('style', '视觉风格与约束', [], [document.book.globalContext.trim()])
  return {
    instruction: video
      ? '根据以下分镜资料编写一段可直接交给视频模型的时间轴提示词，按给定顺序组织，按实际素材序号引用，省略内部 ID，不编造缺失的参考。只输出正文。'
      : '根据以下资料编写单帧静态画面提示词。将参考主体与动作转写为画面语言，只保留运镜对构图的影响。音频和对白仅供理解，不写入画面段。不要输出素材名或内部 ID，只输出正文，末尾保留视觉风格与约束。',
    segments, assets, dependencies: [...fields, ...prior].map(field => field.cell),
    ...(video ? { previousRowId: previous?.rowId ?? null } : {}),
  }
}

export function compileStoryboardVisualPrompt(document: StoryboardDocument, rowId: string) {
  return promptPlan(document, rowId, false)
}

export function compileStoryboardVideoPrompt(document: StoryboardDocument, rowId: string) {
  return promptPlan(document, rowId, true)
}
