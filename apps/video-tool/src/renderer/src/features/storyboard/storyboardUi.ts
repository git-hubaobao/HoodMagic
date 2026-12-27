import type {
  StoryboardCellValue,
  StoryboardColumn,
  StoryboardDocument,
  StoryboardOperation,
} from '../../../../shared/workbench/storyboardContracts'
import { STORYBOARD_DURATION_CATALOG, STORYBOARD_RESOLUTION_CATALOG, VIDEO_RATIO_CATALOG } from '../../../../shared/videoParameterCatalog'
import { isStoryboardGeneratedColumn } from '../../../../shared/workbench/storyboardColumnCategories'
import { parseStoryboardTsv } from './StoryboardEditorController'
export type StoryboardLanguage = 'zh' | 'en'
export const storyboardText =
  (language: StoryboardLanguage) =>
  (zh: string, en: string): string =>
    language === 'zh' ? zh : en
export function storyboardError(error: unknown, language: StoryboardLanguage): string {
  const t = storyboardText(language)
  const code =
    typeof error === 'object' && error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : error instanceof Error && /^storyboard_[a-z0-9_]+$/.test(error.message)
        ? error.message
        : 'storyboard_operation_unconfirmed'
  if (error instanceof StoryboardPasteError)
    return t('粘贴未提交，目标：镜头 ', 'Paste was not submitted. Target: shot ') +
      error.shotNumber + ' · ' + error.columnTitle + ' (' + error.rowIndex + ', ' + error.columnIndex + '). ' +
      (code === 'storyboard_clipboard_readonly' ? t('此格不支持表格粘贴。', 'This cell does not accept grid paste.') : t('请检查此格的可选值。', 'Check the allowed values for this cell.'))
  if (code === 'storyboard_preparation_interrupted')
    return t(
      '准备过程已中断且确认未提交。输入仍保留，可明确发起新的生成。',
      'Preparation was interrupted and confirmed not submitted. Input is retained; you may explicitly start a new generation.',
    )
  if (/revision_conflict|input_changed/.test(code))
    return t(
      '内容已在其他视图变化，本地输入仍保留。请核对后恢复。',
      'Content changed in another view. Local edits are retained; review before recovery.',
    )
  if (/column_settings_pending/.test(code))
    return t('请先保存或关闭当前列设置，再继续。','Save or close the current column settings before continuing.')
  if (/catalog_operation_unconfirmed/.test(code))
    return t('分镜本操作结果尚未确认，请恢复原操作。','The storyboard action is unconfirmed. Recover the original action.')
  if (/composition/.test(code))
    return t('请先完成输入法输入，再离开或生成。', 'Finish composing text before navigating or generating.')
  if (/model_required/.test(code))
    return t('请先选择此单元格的生成模型。', 'Choose a generation model for this cell first.')
  if (code === 'storyboard_document_invalid')
    return t('无法读取文档。请选择未加密、包含可读文字的 Word、PDF、Excel 或 UTF-8 文本；扫描 PDF 请先识别文字。单文件最多 30 MB、PDF 最多 50 页、提取文字最多 30 万字。', 'Unable to read this document. Choose an unencrypted Word, text PDF, Excel or UTF-8 file. Run OCR on scanned PDFs first. Limits: 30 MB, 50 PDF pages and 300,000 extracted characters.')
  if (/book_in_use|book_referenced|purge_canvas_referenced/.test(code))
    return t('此分镜本仍被画板引用，请先移除相关分镜节点和视频关联。', 'This storyboard is still used by a Canvas. Remove its source nodes and video bindings first.')
  if (/generation_pending|generation_active/.test(code))
    return t('此分镜本仍有生成任务，请等待任务结束后再彻底删除。', 'This storyboard has active generation. Wait for it to finish before deleting permanently.')
  if (/purge_canvas_unverified/.test(code))
    return t('暂时无法核实画板引用，请稍后重试删除，分镜内容仍保留。', 'Canvas references could not be verified. Retry later; the storyboard is retained.')
  if (/purge_requires_trash/.test(code))
    return t('请先将分镜本移入回收站，再彻底删除。', 'Move the storyboard to the recycle bin before deleting permanently.')
  if (/unconfirmed|unknown/.test(code))
    return t(
      '操作结果尚未确认。请查询或恢复原操作，不要重复提交。',
      'The outcome is unconfirmed. Recover the original operation instead of submitting again.',
    )
  return t('操作未完成，内容未丢弃：', 'The action did not complete; content is retained: ') + code
}
export function storyboardScalarInput(column: StoryboardColumn, text: string): StoryboardCellValue {
  if (isStoryboardGeneratedColumn(column)) throw new Error('storyboard_clipboard_readonly')
  if (column.binding.kind === 'parameter') {
    const key = column.binding.parameterKey, raw = text.trim()
    if (!raw) return { kind: 'empty' }
    if (key === 'durationSeconds') {
      if (!/^\d+$/.test(raw) || !STORYBOARD_DURATION_CATALOG.includes(Number(raw))) throw new Error('storyboard_clipboard_duration_invalid')
      return { kind: 'scalar', value: Number(raw) }
    }
    if (key === 'resolution' || key === 'aspectRatio') {
      const value = key === 'resolution' ? STORYBOARD_RESOLUTION_CATALOG.find(option => option === raw.toLowerCase())
        : VIDEO_RATIO_CATALOG.find(option => option === (raw === '自动' ? 'adaptive' : raw))
      if (!value) throw new Error('storyboard_clipboard_option_invalid')
      return { kind: 'scalar', value }
    }
  }
  if (column.kind === 'linked_outputs' || ['image', 'audio', 'video'].includes(column.kind))
    throw new Error('storyboard_clipboard_readonly')
  if (column.kind === 'text') return { kind: 'text', text }
  if (column.kind === 'motion') return { kind: 'motion', text, slots: [] }
  if (
    column.kind === 'number' ||
    (column.binding.kind === 'parameter' && ['durationSeconds', 'seed'].includes(column.binding.parameterKey))
  ) {
    if (!text.trim()) return { kind: 'empty' }
    const value = Number(text)
    if (!Number.isFinite(value)) throw new Error('storyboard_clipboard_number_invalid')
    return { kind: 'scalar', value }
  }
  if (
    column.kind === 'boolean' ||
    (column.binding.kind === 'parameter' && column.binding.parameterKey === 'generateAudio')
  ) {
    if (!['true', 'false', '1', '0', ''].includes(text.toLowerCase()))
      throw new Error('storyboard_clipboard_boolean_invalid')
    return text === '' ? { kind: 'empty' } : { kind: 'scalar', value: text === '1' || text.toLowerCase() === 'true' }
  }
  if (column.kind === 'select' && !column.options.includes(text) && text !== '')
    throw new Error('storyboard_clipboard_option_invalid')
  return text === '' ? { kind: 'empty' } : { kind: 'scalar', value: text }
}
export class StoryboardPasteError extends Error {
  constructor(
    readonly code: string,
    readonly rowId: string,
    readonly columnId: string,
    readonly cellId: string,
    readonly rowIndex: number,
    readonly columnIndex: number,
    readonly shotNumber: string,
    readonly columnTitle: string,
  ) {
    super(code)
    this.name = 'StoryboardPasteError'
  }
}
/** Validate the entire rectangle before sending one atomic Main command. No partial paste. */
export function storyboardPaste(
  document: StoryboardDocument,
  rowIds: readonly string[],
  columnIds: readonly string[],
  anchorCellId: string,
  clipboard: string,
): StoryboardOperation {
  const anchor = document.cells.find((c) => c.cellId === anchorCellId)
  if (!anchor) throw new Error('storyboard_cell_unavailable')
  const ri = rowIds.indexOf(anchor.rowId),
    ci = columnIds.indexOf(anchor.columnId),
    grid = parseStoryboardTsv(clipboard)
  if (ri < 0 || ci < 0 || ri + grid.length > rowIds.length || grid.some((row) => ci + row.length > columnIds.length))
    throw new Error('storyboard_clipboard_range_invalid')
  const values = grid.flatMap((row, y) =>
    row.map((text, x) => {
      const column = document.columns.find((c) => c.columnId === columnIds[ci + x])
      const cell = document.cells.find((c) => c.rowId === rowIds[ri + y] && c.columnId === columnIds[ci + x])
      if (!column || !cell) throw new Error('storyboard_cell_unavailable')
      try {
        const value=storyboardScalarInput(column,text)
        return { cellId: cell.cellId, value: value.kind==='motion'&&cell.value.kind==='motion'?{...value,slots:cell.value.slots}:value }
      } catch (error) {
        const code = error instanceof Error && /^storyboard_[a-z0-9_]+$/.test(error.message)
          ? error.message : 'storyboard_clipboard_value_invalid'
        throw new StoryboardPasteError(code, cell.rowId, cell.columnId, cell.cellId, ri + y + 1, ci + x + 1,
          document.rows.find((row) => row.rowId === cell.rowId)?.shotNumber ?? String(ri + y + 1), column.title)
      }
    }),
  )
  return { kind: 'batchSetValues', values }
}


/** Labels only. Persisted binding identities and user-written titles remain unchanged. */
export function storyboardReferenceLabel(value:string,language:StoryboardLanguage):string {
  const labels:Record<string,[string,string]>={first_frame:['首帧','First frame'],last_frame:['尾帧','Last frame'],reference_image:['参考图','Reference image'],subject:['主体','Subject'],scene:['场景','Scene'],style:['风格','Style'],reference_video:['参考视频','Reference video'],reference_audio:['参考音频','Reference audio'],postproduction:['仅后期使用','Postproduction only']}
  const label=labels[value];return label?storyboardText(language)(...label):value
}
export function storyboardColumnLabel(value:string,language:StoryboardLanguage):string {
  const labels:Record<string,[string,string]>={storyboard_visual:['分镜画面提示词','Visual prompt'],storyboard_video:['分镜视频提示词','Video prompt'],subject_prompt:['主体提示词','Subject prompt'],scene_prompt:['场景提示词','Scene prompt'],shot_size:['景别','Shot size'],lighting_mood:['光影氛围','Lighting and atmosphere'],text:['文本','Text'],image:['图片','Image'],audio:['音频','Audio'],video:['视频','Video'],motion:['运镜','Camera motion'],select:['选项','Choice'],number:['数字','Number'],boolean:['开关','On or off'],model:['模型','Model'],mode:['模式','Mode'],parameter:['参数','Parameter'],linked_outputs:['关联输出','Linked outputs'],record_only:['记录内容','Record only'],postproduction:['仅后期使用','Postproduction only'],prompt:['生成正文','Prompt content'],reference:['素材引用','Media reference'],visual:['画面描述','Visual'],action:['动作','Action'],composition:['构图','Composition'],camera:['运镜','Camera'],dialogue:['台词','Dialogue'],sound:['声音描述','Sound'],additional:['补充说明','Additional'],modelConfigId:['视频模型','Video model'],aspectRatio:['比例','Aspect ratio'],resolution:['分辨率','Resolution'],durationSeconds:['时长','Duration'],generateAudio:['视频音轨','Video audio'],seed:['随机种子','Seed']}
  const label=labels[value];return label?storyboardText(language)(...label):storyboardReferenceLabel(value,language)
}
export function storyboardVideoModeLabel(value:string,language:StoryboardLanguage):string {
  const labels:Record<string,[string,string]>={text:['文生视频','Text to video'],text_only:['文生视频','Text to video'],first_frame:['首帧生视频','First frame to video'],last_frame:['尾帧生视频','Last frame to video'],first_last_frame:['首尾帧','First and last frames'],reference:['全能参考','Omni reference'],multi_reference:['多参考生视频','Multiple references'],edit:['视频编辑','Video edit'],extend:['视频延长','Video extension']}
  const label=labels[value];return label?storyboardText(language)(...label):value
}

export function storyboardStateLabel(value:string,language:StoryboardLanguage):string {
  const labels:Record<string,[string,string]>={ready:['就绪','Ready'],incompatible:['输入不兼容','Incompatible'],unconfigured:['未配置','Unconfigured'],preparing:['准备中','Preparing'],queued:['排队中','Queued'],running:['生成中','Generating'],submission_unknown:['提交结果未确认','Submission unconfirmed'],materialization_pending:['等待保存结果','Result saving pending'],succeeded:['已完成','Completed'],failed:['未完成','Failed'],cancelled:['已停止等待','Waiting stopped'],manual:['编辑','Edited'],import:['上传','Uploaded'],generation:['生成','Generated'],restore:['恢复','Restored'],available:['可用','Available'],missing:['原件缺失','Original missing'],pending:['待恢复','Pending recovery']}
  const label=labels[value];return label?storyboardText(language)(...label):value
}
export function storyboardGenerationParameterSummary(parameters:Readonly<Record<string,unknown>>,language:StoryboardLanguage):string {
  const t=storyboardText(language)
  return Object.entries(parameters).filter(([,value])=>value!==undefined&&value!==null&&value!=='').slice(0,3).map(([key,value])=>{
    if(typeof value==='boolean')return t(value?'开启':'关闭',value?'On':'Off')
    if(value===-1)return key==='seed'?t('随机种子','Random seed'):t('自动时长','Automatic duration')
    if(['duration','durationSeconds'].includes(key))return String(value)+t('秒',' s')
    return String(value)
  }).join(' · ')
}
