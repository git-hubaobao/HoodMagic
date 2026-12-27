import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import { STORYBOARD_DURATION_CATALOG, STORYBOARD_RESOLUTION_CATALOG, VIDEO_RATIO_CATALOG } from '../videoParameterCatalog'
import { STORYBOARD_SHOT_SIZES } from './storyboardColumnCategories'
import { STORYBOARD_COLUMN_WIDTH, STORYBOARD_ROW_HEIGHT } from './storyboardLayout'
import { sanitizeWorkflowImageAdvancedOptions } from '@hoodmagic/video-core'
import type { StoryboardDraftReference } from './storyboardContracts'
import { STORYBOARD_COLUMN_KINDS, STORYBOARD_PARAMETER_KEYS, STORYBOARD_PROMPT_ROLES, STORYBOARD_REFERENCE_ROLES, type StoryboardCellDraft, type StoryboardCellValue, type StoryboardColumnBinding, type StoryboardColumnDefinition, type StoryboardDefaults, type StoryboardMediaSlot, type StoryboardScalar, type StoryboardCellAddress, type StoryboardViewPreferences } from './storyboardContracts'

export class StoryboardInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'StoryboardInputError' }
}
export function storyboardRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) throw new StoryboardInputError('storyboard_input_invalid', 'Unexpected document fields.')
  return value as Record<string, unknown>
}
export function storyboardText(value: unknown, max = 100000): string {
  if (typeof value !== 'string' || value.length > max || /\u0000/u.test(value)) throw new StoryboardInputError('storyboard_input_invalid', 'Text exceeds the supported limit.')
  return value
}
export function storyboardIdentity(value: unknown): string {
  const result = storyboardText(value, 256)
  if (!result.trim() || result !== result.trim() || /[\u0000-\u001f\u007f]/u.test(result)) throw new StoryboardInputError('storyboard_input_invalid', 'A stable document identity is required.')
  return result
}
export function storyboardInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) throw new StoryboardInputError('storyboard_input_invalid', 'A non-negative integer is required.')
  return value
}
export function storyboardBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new StoryboardInputError('storyboard_input_invalid', 'A boolean is required.')
  return value
}
export function storyboardEnum<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) throw new StoryboardInputError('storyboard_input_invalid', 'Unsupported document value.')
  return value as T
}
export function storyboardArray<T>(value: unknown, parse: (item: unknown) => T, max = 20000): T[] {
  if (!Array.isArray(value) || value.length > max) throw new StoryboardInputError('storyboard_input_invalid', 'The batch exceeds the supported limit.')
  return value.map(parse)
}
export function storyboardScalar(value: unknown): StoryboardScalar {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') return storyboardText(value)
  throw new StoryboardInputError('storyboard_input_invalid', 'A finite scalar value is required.')
}
export function parseStoryboardAddress(value: unknown): StoryboardCellAddress {
  const r = storyboardRecord(value, ['bookId', 'rowId', 'columnId', 'cellId'])
  return { bookId: storyboardIdentity(r.bookId), rowId: storyboardIdentity(r.rowId), columnId: storyboardIdentity(r.columnId), cellId: storyboardIdentity(r.cellId) }
}
export function parseStoryboardBinding(value: unknown): StoryboardColumnBinding {
  const r = storyboardRecord(value, ['kind', 'role', 'semanticOrder', 'parameterKey'])
  if (r.kind === 'record_only' || r.kind === 'postproduction' || r.kind === 'linked_outputs') { storyboardRecord(value, ['kind']); return { kind: r.kind } }
  if (r.kind === 'parameter') { storyboardRecord(value, ['kind', 'parameterKey']); return { kind: r.kind, parameterKey: storyboardEnum(r.parameterKey, STORYBOARD_PARAMETER_KEYS) } }
  if (r.kind === 'prompt') { storyboardRecord(value, ['kind', 'role', 'semanticOrder']); return { kind: r.kind, role: storyboardEnum(r.role, STORYBOARD_PROMPT_ROLES), semanticOrder: storyboardInteger(r.semanticOrder, 10000) } }
  if (r.kind === 'reference') { storyboardRecord(value, ['kind', 'role', 'semanticOrder']); return { kind: r.kind, role: storyboardEnum(r.role, STORYBOARD_REFERENCE_ROLES), semanticOrder: storyboardInteger(r.semanticOrder, 10000) } }
  throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Unknown column purpose.')
}
export function parseStoryboardColumn(value: unknown): StoryboardColumnDefinition {
  const r = storyboardRecord(value, ['title', 'kind', 'binding', 'options'])
  const kind = storyboardEnum(r.kind, STORYBOARD_COLUMN_KINDS), binding = parseStoryboardBinding(r.binding)
  const options = storyboardArray(r.options, item => storyboardText(item, 256), 1000)
  if (new Set(options).size !== options.length) throw new StoryboardInputError('storyboard_input_invalid', 'Select options must be unique.')
  if (binding.kind === 'prompt' && binding.role === 'shot_size' &&
      (kind !== 'select' || options.length !== STORYBOARD_SHOT_SIZES.length || options.some((option,index) => option !== STORYBOARD_SHOT_SIZES[index]))) {
    throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Shot size requires the fixed shot size choices.')
  }
  if ((binding.kind === 'prompt' && binding.role !== 'shot_size' && kind !== 'text' && kind !== 'motion') ||
      (binding.kind === 'prompt' && ['storyboard_visual','storyboard_video','subject_prompt','scene_prompt','lighting_mood'].includes(binding.role) && kind !== 'text') ||
      (binding.kind === 'reference' && !['image', 'audio', 'video', 'motion'].includes(kind)) ||
      (binding.kind === 'parameter' && !['model', 'mode', 'parameter', 'select', 'number', 'boolean'].includes(kind)) ||
      (binding.kind === 'postproduction' && !['image', 'audio', 'video', 'motion'].includes(kind)) ||
      ((binding.kind === 'linked_outputs') !== (kind === 'linked_outputs'))) throw new StoryboardInputError('storyboard_cell_type_mismatch', 'The column type does not support this purpose.')
  if (binding.kind === 'reference') {
    const roleKind = binding.role === 'reference_audio' ? 'audio' : binding.role === 'reference_video' ? 'video' : binding.role === 'postproduction' ? kind : 'image'
    if (kind !== roleKind && kind !== 'motion') throw new StoryboardInputError('storyboard_cell_type_mismatch', 'The reference role does not match the media type.')
  }
  return { title: storyboardText(r.title, 256), kind, binding, options }
}
export function parseStoryboardSlot(value: unknown): StoryboardMediaSlot {
  const r = storyboardRecord(value, ['slotId', 'selectedVersionId', 'role', 'order', 'includedInVideoInput'])
  return { slotId: storyboardIdentity(r.slotId), ...(r.selectedVersionId === undefined ? {} : { selectedVersionId: storyboardIdentity(r.selectedVersionId) }), role: storyboardEnum(r.role, STORYBOARD_REFERENCE_ROLES), order: storyboardInteger(r.order, 10000), includedInVideoInput: storyboardBoolean(r.includedInVideoInput) }
}
export function parseStoryboardValue(value: unknown): StoryboardCellValue {
  const r = storyboardRecord(value, ['kind', 'text', 'slots', 'value'])
  if (r.kind === 'empty') { storyboardRecord(value, ['kind']); return { kind: 'empty' } }
  if (r.kind === 'text') { storyboardRecord(value, ['kind', 'text']); return { kind: 'text', text: storyboardText(r.text) } }
  if (r.kind === 'scalar') { storyboardRecord(value, ['kind', 'value']); return { kind: 'scalar', value: storyboardScalar(r.value) } }
  if (r.kind === 'inherited') {
    storyboardRecord(value, ['kind', 'value'])
    const v = storyboardRecord(r.value, ['mode', 'value'])
    if (v.mode === 'inherit' || v.mode === 'disabled') { storyboardRecord(r.value, ['mode']); return { kind: 'inherited', value: { mode: v.mode } } }
    if (v.mode === 'value') return { kind: 'inherited', value: { mode: 'value', value: storyboardScalar(v.value) } }
  }
  if (r.kind === 'media' || r.kind === 'motion') {
    storyboardRecord(value, r.kind === 'motion' ? ['kind', 'text', 'slots'] : ['kind', 'slots'])
    const slots = storyboardArray(r.slots, parseStoryboardSlot, 100)
    if (new Set(slots.map(slot => slot.slotId)).size !== slots.length) throw new StoryboardInputError('storyboard_input_invalid', 'Media slots must have unique identities.')
    return r.kind === 'motion' ? { kind: 'motion', text: storyboardText(r.text), slots } : { kind: 'media', slots }
  }
  throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Unsupported cell value.')
}
function validateStoryboardParameter(key: typeof STORYBOARD_PARAMETER_KEYS[number], value: StoryboardScalar): void {
  if (value === null) return
  if (['modelConfigId', 'mode', 'aspectRatio', 'resolution'].includes(key)) {
    if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value)) throw new StoryboardInputError('storyboard_parameter_invalid', 'This parameter requires a non-empty catalog value.')
    return
  }
  if (key === 'durationSeconds' && (typeof value !== 'number' || !Number.isSafeInteger(value) || value !== -1 && value <= 0)) throw new StoryboardInputError('storyboard_parameter_invalid', 'Duration must be positive whole seconds or -1 when the selected operation supports automatic duration.')
  if (key === 'generateAudio' && typeof value !== 'boolean') throw new StoryboardInputError('storyboard_parameter_invalid', 'Audio generation requires an explicit boolean.')
  if (key === 'seed' && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < -1)) throw new StoryboardInputError('storyboard_parameter_invalid', 'Seed must be a supported integer or -1 for random.')
}
export function isStoryboardParameterSupported(key: typeof STORYBOARD_PARAMETER_KEYS[number], value: StoryboardScalar): boolean {
  if (value === null) return true
  if (key === 'durationSeconds') return typeof value === 'number' && STORYBOARD_DURATION_CATALOG.includes(value)
  if (key === 'aspectRatio') return VIDEO_RATIO_CATALOG.some(item => item === value)
  if (key === 'resolution') return STORYBOARD_RESOLUTION_CATALOG.some(item => item === value)
  return true
}
export function validateStoryboardValue(column: StoryboardColumnDefinition, value: StoryboardCellValue, restoring = false): void {
  if (column.kind === 'linked_outputs') throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Linked results are read-only.')
  if (value.kind === 'empty') return
  if (column.binding.kind === 'parameter') {
    if (value.kind !== 'scalar' && value.kind !== 'inherited') throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Parameters require a scalar or inheritance choice.')
    if (value.kind === 'inherited' && value.value.mode === 'disabled' && !['generateAudio', 'seed'].includes(column.binding.parameterKey)) throw new StoryboardInputError('storyboard_parameter_invalid', 'This parameter cannot be disabled.')
    if (value.kind === 'scalar') validateStoryboardParameter(column.binding.parameterKey, value.value)
    else if (value.value.mode === 'value') validateStoryboardParameter(column.binding.parameterKey, value.value.value)
    const scalar = value.kind === 'scalar' ? value.value : value.value.mode === 'value' ? value.value.value : null
    if (!restoring && !isStoryboardParameterSupported(column.binding.parameterKey, scalar)) {
      throw new StoryboardInputError('storyboard_parameter_invalid', 'Choose a supported storyboard aspect ratio, resolution or duration (4–30 seconds).')
    }
  } else if ((column.kind === 'text' && value.kind !== 'text') || (column.kind === 'motion' && value.kind !== 'motion') || (['image', 'audio', 'video'].includes(column.kind) && value.kind !== 'media') || (['select', 'number', 'boolean'].includes(column.kind) && value.kind !== 'scalar')) {
    throw new StoryboardInputError('storyboard_cell_type_mismatch', 'The value does not match the column type.')
  }
  if (value.kind === 'scalar') {
    if (column.kind === 'number' && value.value !== null && typeof value.value !== 'number' || column.kind === 'boolean' && value.value !== null && typeof value.value !== 'boolean' || column.kind === 'select' && value.value !== null && !column.options.includes(String(value.value))) throw new StoryboardInputError('storyboard_cell_type_mismatch', 'The scalar value is not valid for this column.')
  }
}
export function parseStoryboardDraft(value: unknown): StoryboardCellDraft {
  const r = storyboardRecord(value, ['prompt', 'promptCleared', 'modelConfigId', 'mode', 'parameters', 'contextSelections', 'mediaSelections', 'references', 'imageAdvancedOptions', 'audioContent', 'audioParameterState', 'audioModeDrafts'])
  const p = storyboardRecord(r.parameters, ['aspectRatio', 'resolution', 'durationSeconds', 'seed', 'generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame', 'count', 'voiceId', 'lyrics', 'instrumental', 'speed', 'pitch', 'language', 'maxTokens', 'temperature', 'quality', 'outputFormat', 'musicInputMode', 'speechInstruction', 'asmrMode', 'duration', 'volume', 'sampleRate', 'format', 'videoProcessing', 'audioProcessing', 'transcriptionModelConfigId', 'videoStartSeconds', 'videoEndSeconds', 'videoMaxFrames', 'officialRegistrations'])
  const parameters: Record<string, StoryboardScalar | readonly import('@hoodmagic/video-core').OfficialRegistrationReference[]> = {}
  for (const [key, item] of Object.entries(p)) {
    if (key === 'officialRegistrations') {
      const parsed = parseVideoOperationParameters({ officialRegistrations: item })
      if (!parsed?.officialRegistrations) throw new StoryboardInputError('storyboard_parameter_invalid', 'Invalid official registration references.')
      parameters[key] = parsed.officialRegistrations
      continue
    }
    parameters[key] = ['asmrMode', 'generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'].includes(key) ? storyboardBoolean(item) : storyboardScalar(item)
  }
  const references = r.references === undefined ? undefined : storyboardArray(r.references, parseStoryboardDraftReference, 100)
  if (references && new Set(references.map(ref => ref.referenceId)).size !== references.length) throw new StoryboardInputError('storyboard_input_invalid', 'Draft references require unique identities.')
  let imageAdvancedOptions: StoryboardCellDraft['imageAdvancedOptions']
  try { if (r.imageAdvancedOptions !== undefined) imageAdvancedOptions = sanitizeWorkflowImageAdvancedOptions(r.imageAdvancedOptions) } catch (error) { throw new StoryboardInputError('storyboard_parameter_invalid', error instanceof Error ? error.message : 'Invalid image settings.') }
  let audioContent: StoryboardCellDraft['audioContent']
  if (r.audioContent !== undefined) {
    const a = storyboardRecord(r.audioContent, ['lyrics', 'instrumental', 'musicInputMode', 'speechInstruction', 'modePrompts'])
    let modePrompts: NonNullable<StoryboardCellDraft['audioContent']>['modePrompts']
    if (a.modePrompts !== undefined) { const prompts = storyboardRecord(a.modePrompts, ['speech', 'sound', 'music', 'video_to_sound', 'text_to_sound', 'legacySpeech']); modePrompts = Object.fromEntries(Object.entries(prompts).map(([key, item]) => [key, storyboardText(item, 12000)])) }
    audioContent = { lyrics: storyboardText(a.lyrics, 12000), instrumental: storyboardBoolean(a.instrumental), musicInputMode: storyboardEnum(a.musicInputMode, ['description', 'lyrics', 'auto_lyrics']), ...(a.speechInstruction === undefined ? {} : { speechInstruction: storyboardText(a.speechInstruction, 2000) }), ...(modePrompts ? { modePrompts } : {}) }
  }
  const audioParameterState = r.audioParameterState === undefined ? undefined : parseStoryboardAudioParameterState(r.audioParameterState)
  let audioModeDrafts: StoryboardCellDraft['audioModeDrafts']
  if (r.audioModeDrafts !== undefined) {
    const modes = storyboardRecord(r.audioModeDrafts, ['speech', 'music', 'video_to_sound', 'text_to_sound'])
    audioModeDrafts = Object.fromEntries(Object.entries(modes).map(([mode, value]) => {
      const d = storyboardRecord(value, ['prompt', 'providerId', 'model', 'modelConfigId', 'parameterState', 'voice', 'responseFormat', 'speed', 'audioReferenceAssets'])
      // Standalone cell references are the authority; Canvas recipe locators cannot enter this host.
      if (d.audioReferenceAssets !== undefined && (!Array.isArray(d.audioReferenceAssets) || d.audioReferenceAssets.length)) throw new StoryboardInputError('storyboard_input_invalid', 'Use cell draft references for audio inputs.')
      if (d.speed !== undefined && (typeof d.speed !== 'number' || !Number.isFinite(d.speed) || d.speed <= 0)) throw new StoryboardInputError('storyboard_parameter_invalid', 'Audio speed requires a positive finite number.')
      return [mode, { prompt: storyboardText(d.prompt, 12000), providerId: storyboardText(d.providerId, 256), model: storyboardText(d.model, 256), ...(d.modelConfigId === undefined ? {} : { modelConfigId: storyboardIdentity(d.modelConfigId) }), ...(d.parameterState === undefined ? {} : { parameterState: parseStoryboardAudioParameterState(d.parameterState) }), ...(d.voice === undefined ? {} : { voice: storyboardIdentity(d.voice) }), ...(d.responseFormat === undefined ? {} : { responseFormat: storyboardEnum(d.responseFormat, ['mp3', 'wav', 'aac', 'flac', 'opus', 'pcm']) }), ...(d.speed === undefined ? {} : { speed: d.speed }) }]
    })) as StoryboardCellDraft['audioModeDrafts']
  }
  return { prompt: storyboardText(r.prompt), ...(r.promptCleared === undefined ? {} : { promptCleared: storyboardBoolean(r.promptCleared) }), ...(r.modelConfigId === undefined ? {} : { modelConfigId: storyboardIdentity(r.modelConfigId) }), ...(r.mode === undefined ? {} : { mode: storyboardText(r.mode, 128) }), parameters, contextSelections: storyboardArray(r.contextSelections, storyboardIdentity, 200), mediaSelections: storyboardArray(r.mediaSelections, storyboardIdentity, 100), ...(references === undefined ? {} : { references }), ...(imageAdvancedOptions === undefined ? {} : { imageAdvancedOptions }), ...(audioContent === undefined ? {} : { audioContent }), ...(audioParameterState === undefined ? {} : { audioParameterState }), ...(audioModeDrafts === undefined ? {} : { audioModeDrafts }) }
}
export function parseStoryboardAudioParameterState(value: unknown): NonNullable<StoryboardCellDraft['audioParameterState']> {
  const r = storyboardRecord(value, ['schemaId', 'values'])
  if (!r.values || typeof r.values !== 'object' || Array.isArray(r.values) || Object.keys(r.values).length > 100) throw new StoryboardInputError('storyboard_input_invalid', 'Invalid audio parameter state.')
  const values: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(r.values)) { storyboardIdentity(key); const item = storyboardScalar(value); if (item === null) throw new StoryboardInputError('storyboard_parameter_invalid', 'Audio parameters cannot be null.'); values[key] = item }
  return { schemaId: storyboardIdentity(r.schemaId), values }
}
export function parseStoryboardDraftReference(value: unknown): StoryboardDraftReference {
  const r = storyboardRecord(value, ['referenceId', 'order', 'role', 'source'])
  const s = storyboardRecord(r.source, ['kind', 'contentId', 'mediaKind', 'name', 'entryId', 'placementId', 'cellId', 'slotId', 'textContentId'])
  let source: StoryboardDraftReference['source']
  if (s.kind === 'managed' || s.kind === 'library') {
    storyboardRecord(r.source, s.kind === 'library' ? ['kind', 'contentId', 'mediaKind', 'name', 'entryId', 'placementId'] : ['kind', 'contentId', 'mediaKind', 'name'])
    const media = { contentId: storyboardIdentity(s.contentId), mediaKind: storyboardEnum(s.mediaKind, ['image', 'video', 'audio']), name: storyboardText(s.name, 1024) }
    source = s.kind === 'library' ? { ...media, kind: 'library', entryId: storyboardIdentity(s.entryId), placementId: storyboardIdentity(s.placementId) } : { ...media, kind: 'managed' }
  } else if (s.kind === 'storyboard_media') { storyboardRecord(r.source, ['kind', 'cellId', 'slotId']); source = { kind: s.kind, cellId: storyboardIdentity(s.cellId), slotId: storyboardIdentity(s.slotId) } }
  else if (s.kind === 'storyboard_context') { storyboardRecord(r.source, ['kind', 'cellId']); source = { kind: s.kind, cellId: storyboardIdentity(s.cellId) } }
  else if (s.kind === 'document') { storyboardRecord(r.source,['kind','contentId','textContentId','name']);source={kind:'document',contentId:storyboardIdentity(s.contentId),textContentId:storyboardIdentity(s.textContentId),name:storyboardText(s.name,1024)} }
  else throw new StoryboardInputError('storyboard_input_invalid', 'Unsupported draft reference source.')
  return { referenceId: storyboardIdentity(r.referenceId), order: storyboardInteger(r.order, 10000), ...(r.role === undefined ? {} : { role: storyboardEnum(r.role, STORYBOARD_REFERENCE_ROLES) }), source }
}
export function parseStoryboardDefaults(value: unknown): StoryboardDefaults {
  const r = storyboardRecord(value, ['configuration', 'textModelConfigId', 'imageModelConfigId', 'audioModelConfigId'])
  const c = storyboardRecord(r.configuration, STORYBOARD_PARAMETER_KEYS)
  const configuration: StoryboardDefaults['configuration'] = Object.fromEntries(Object.entries(c).map(([key, item]) => { const value = storyboardScalar(item); validateStoryboardParameter(key as typeof STORYBOARD_PARAMETER_KEYS[number], value); return [key, value] }))
  return { configuration, ...(r.textModelConfigId === undefined ? {} : { textModelConfigId: storyboardIdentity(r.textModelConfigId) }), ...(r.imageModelConfigId === undefined ? {} : { imageModelConfigId: storyboardIdentity(r.imageModelConfigId) }), ...(r.audioModelConfigId === undefined ? {} : { audioModelConfigId: storyboardIdentity(r.audioModelConfigId) }) }
}
export function parseStoryboardViewPreferences(value: unknown): StoryboardViewPreferences {
  const r = storyboardRecord(value, ['columns', 'rowHeight', 'rowHeights', 'search', 'sort'])
  let rowHeights: Record<string, number> | undefined
  if (r.rowHeights !== undefined) {
    if (!r.rowHeights || typeof r.rowHeights !== 'object' || Array.isArray(r.rowHeights) || Object.keys(r.rowHeights).length > 20000) throw new StoryboardInputError('storyboard_input_invalid', 'Invalid row dimensions.')
    rowHeights = Object.fromEntries(Object.entries(r.rowHeights).map(([id, value]) => {
      const height = storyboardInteger(value, STORYBOARD_ROW_HEIGHT.max)
      if (height < STORYBOARD_ROW_HEIGHT.min) throw new StoryboardInputError('storyboard_input_invalid', 'Row height is too small.')
      return [storyboardIdentity(id), height]
    }))
  }
  return { ...(rowHeights === undefined ? {} : {rowHeights}), columns: storyboardArray(r.columns, item => { const c = storyboardRecord(item, ['columnId', 'width', 'hidden']); const width = storyboardInteger(c.width, STORYBOARD_COLUMN_WIDTH.max); if (width < STORYBOARD_COLUMN_WIDTH.min) throw new StoryboardInputError('storyboard_input_invalid', 'Column width is too small.'); return { columnId: storyboardIdentity(c.columnId), width, hidden: storyboardBoolean(c.hidden) } }, 200), rowHeight: storyboardEnum(r.rowHeight, ['compact', 'media']), search: storyboardText(r.search, 1000), sort: storyboardEnum(r.sort, ['manual', 'shot_ascending', 'shot_descending']) }
}
