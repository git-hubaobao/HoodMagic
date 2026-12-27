import { createHash } from 'node:crypto'
import { compileWorkflowMaterialMentions, WorkflowMaterialMentionError, type GenerationPromptMaterialMentionSnapshot, type PromptMaterialMentionDialect } from '@hoodmagic/video-core'
import { storyboardMentionBindingId } from '../../../shared/workbench/storyboardMentions'
import { readFrozenStoryboardRecipe } from './StoryboardFrozenRecipe'
import type { StoryboardCellVersion, StoryboardDiagnostic, StoryboardDocument, StoryboardMediaSource, StoryboardParameterKey, StoryboardScalar, StoryboardShotPreview } from '../../../shared/workbench/storyboardContracts'
import { STORYBOARD_PROMPT_ROLES } from '../../../shared/workbench/storyboardContracts'
import { storyboardColumnCategory } from '../../../shared/workbench/storyboardColumnCategories'
import { compileStoryboardVideoPrompt, storyboardAssetRole } from './StoryboardPromptCompiler'
import { StoryboardInputError, storyboardIdentity } from '../../../shared/workbench/storyboardValidation'
import { canonicalWorkbenchJson } from '../SqliteWorkbenchRecords'

export const STORYBOARD_COMPILER_VERSION = 'storyboard-shot/4'
export type StoryboardNodeOverrides = Readonly<{
  configuration?: Readonly<Partial<Record<StoryboardParameterKey, StoryboardScalar>>>
  disabledParameters?: readonly StoryboardParameterKey[]
  prompt?: Readonly<{ mode: 'replace' | 'append'; text: string }>
}>
export type ResolvedStoryboardOriginal = Readonly<{
  contentId: string; sha256: string; mediaKind: 'image' | 'video' | 'audio'; mimeType: string; sizeBytes: number
  width?: number; height?: number; durationMs?: number
}>
export type FrozenStoryboardReference = Readonly<{
  cellId: string; columnId: string; slotId: string; versionId: string; role: string; order: number
  original: ResolvedStoryboardOriginal; source: StoryboardMediaSource
}>
export type StoryboardValidationReference = Readonly<{ role: string; original: Readonly<{ mediaKind: 'image' | 'video' | 'audio'; durationMs?: number }> }>
export type StoryboardCompiledShot = Readonly<{
  preview: StoryboardShotPreview
  promptSource?: string
  mentions?: readonly GenerationPromptMaterialMentionSnapshot[]
  mentionDialect?: PromptMaterialMentionDialect
  references: readonly FrozenStoryboardReference[]
  acceptedRevisions: Readonly<Record<string, number>>
  compilerVersion: typeof STORYBOARD_COMPILER_VERSION
  capabilityVersion: string
}>
export type StoryboardShotCompilerDependencies = Readonly<{
  getVersion(versionId: string): Promise<StoryboardCellVersion | undefined>
  resolveOriginal(contentId: string): Promise<ResolvedStoryboardOriginal | undefined>
  /** The application provides its exact current model/mode capability validator. */
  validateModel(input: { configuration: StoryboardShotPreview['configuration']; prompt: string; references: readonly StoryboardValidationReference[] }): Promise<{ capabilityVersion: string; mentionDialect?: PromptMaterialMentionDialect; diagnostics: readonly Omit<StoryboardDiagnostic, 'bookId' | 'rowId'>[] }>
}>
const hash = (value: unknown) => createHash('sha256').update(canonicalWorkbenchJson(value)).digest('hex')

/** Main-only pure orchestration: no provider requests, no renderer-authored source locators. */
export class StoryboardShotCompiler {
  constructor(private readonly dependencies: StoryboardShotCompilerDependencies) {}

  /** Source annotations are for the book preview only. They never enter a Canvas snapshot. */
  async previewShot(document: StoryboardDocument, rowId: string, overrides: StoryboardNodeOverrides = {}): Promise<StoryboardShotPreview> {
    const { preview } = await this.compile(document, rowId, overrides)
    try {
      const plan = compileStoryboardVideoPrompt(document, rowId)
      return { ...preview, segments: [...preview.segments, ...plan.segments] }
    } catch (error) {
      if (!(error instanceof StoryboardInputError)) throw error
      return { ...preview, diagnostics: [...preview.diagnostics, { bookId: document.book.bookId, rowId,
        severity: 'error', code: error.code, message: error.message }] }
    }
  }

  compileStoryboardCanvasInput(...args: Parameters<StoryboardShotCompiler['compile']>) {
    return this.compile(...args)
  }

  async compile(document: StoryboardDocument, rowId: string, overrides: StoryboardNodeOverrides = {}, targetDefaults: StoryboardNodeOverrides['configuration'] = {}, additionalValidationReferences: readonly StoryboardValidationReference[] = []): Promise<StoryboardCompiledShot> {
    const { book } = document
    const row = document.rows.find(item => item.rowId === rowId && item.bookId === book.bookId)
    if (book.deletedAt || !row || row.deletedAt) throw new StoryboardInputError('storyboard_target_deleted', 'The originating storyboard or shot is unavailable.')
    const diagnostics: StoryboardDiagnostic[] = []
    const add = (code: string, message: string, location: { columnId?: string; cellId?: string } = {}, severity: 'error' | 'warning' = 'error') =>
      diagnostics.push({ code, message, severity, bookId: book.bookId, rowId,
        ...(location.columnId ? { columnId: location.columnId } : {}), ...(location.cellId ? { cellId: location.cellId } : {}) })
    const configuration = { ...book.defaults.configuration, ...targetDefaults }
    // Legacy model/mode columns and book defaults remain archival data. Every new
    // shot obtains its model from the target node and uses the reference operation.
    delete configuration.modelConfigId
    configuration.mode = 'reference'
    const acceptedRevisions: Record<string, number> = { structure: book.structureRevision, defaults: book.defaultsRevision }
    const segments: { columnId: string; role: typeof STORYBOARD_PROMPT_ROLES[number]; text: string; order: number }[] = []
    const selectedSlots = new Set<string>()
    const references: FrozenStoryboardReference[] = []
    const parameterColumns = new Set<StoryboardParameterKey>()
    const cells = new Map(document.cells.filter(cell => cell.rowId === rowId).map(cell => [cell.columnId, cell]))
    for (const column of document.columns.filter(item => !item.deletedAt)) {
      const category = storyboardColumnCategory(column)
      if (!category) continue
      const assetRole = storyboardAssetRole(category)
      if (!assetRole && category !== 'storyboard_video_prompt' && column.binding.kind !== 'parameter') continue
      if (column.bookId !== book.bookId) throw new StoryboardInputError('storyboard_owner_invalid', 'A column belongs to another book.')
      const cell = cells.get(column.columnId)
      if (!cell || cell.bookId !== book.bookId || cell.rowId !== rowId) { add('storyboard_reference_missing', 'The shot cell is missing.', { columnId: column.columnId }); continue }
      const binding = column.binding, value = cell.value
      // Legacy audio columns may contain both preserved postproduction slots and
      // newly uploaded/adopted reference_audio slots. Their stable slot role is
      // authoritative; changing the title never promotes an old postproduction slot.
      if (binding.kind === 'record_only' || binding.kind === 'postproduction' && column.kind !== 'audio' || binding.kind === 'linked_outputs') continue
      acceptedRevisions[cell.cellId] = cell.valueRevision
      if (binding.kind === 'parameter') {
        if (parameterColumns.has(binding.parameterKey)) add('storyboard_parameter_invalid', 'More than one column controls this parameter.', cell)
        parameterColumns.add(binding.parameterKey)
        if (value.kind === 'scalar') configuration[binding.parameterKey] = value.value
        else if (value.kind === 'inherited' && value.value.mode === 'value') configuration[binding.parameterKey] = value.value.value
        else if (value.kind === 'inherited' && value.value.mode === 'disabled') delete configuration[binding.parameterKey]
        continue
      }
      if (category === 'storyboard_video_prompt' && binding.kind === 'prompt' && value.kind === 'text' && value.text.trim())
        segments.push({ columnId: column.columnId, role: binding.role, text: value.text.trim(), order: binding.semanticOrder })
      if (!assetRole) continue
      if (value.kind !== 'media' && value.kind !== 'motion') continue
      for (const slot of [...value.slots].sort((a, b) => a.order - b.order || a.slotId.localeCompare(b.slotId))) {
        if (!slot.includedInVideoInput || slot.role === 'postproduction') continue
        if (slot.role !== assetRole || selectedSlots.has(slot.slotId)) {
          add('storyboard_reference_role_conflict', '请检查此镜头中重复或类型不匹配的素材槽位。', cell)
          continue
        }
        selectedSlots.add(slot.slotId)
        if (!slot.selectedVersionId) { add('storyboard_reference_missing', 'A selected media slot has no adopted content.', cell); continue }
        const version = await this.dependencies.getVersion(slot.selectedVersionId)
        if (!version || version.versionId !== slot.selectedVersionId || version.cellId !== cell.cellId || !version.mediaSource) { add('storyboard_reference_missing', 'The adopted media version is unavailable or belongs to another cell.', cell); continue }
        const source = version.mediaSource
        const original = await this.dependencies.resolveOriginal(source.contentId)
        // Availability on an immutable version records its import-time state. The
        // current Main resolver verifies whether those same bytes were restored.
        if (!original || original.contentId !== source.contentId) { add('storyboard_reference_missing', '请恢复参考素材原件后再生成。', cell); continue }
        const role = binding.kind === 'reference' ? binding.role : slot.role
        const expectedMedia = role === 'reference_audio' ? 'audio' : role === 'reference_video' ? 'video' : 'image'
        if (source.mediaKind !== expectedMedia || original.mediaKind !== expectedMedia) { add('storyboard_cell_type_mismatch', 'The original media does not match its explicit input role.', cell); continue }
        references.push({ cellId: cell.cellId, columnId: column.columnId, slotId: slot.slotId, versionId: version.versionId, role, order: binding.kind === 'reference' ? binding.semanticOrder * 1000 + slot.order : 400000 + slot.order, original, source })
      }
    }
    for (const [key, value] of Object.entries(overrides.configuration ?? {})) configuration[key as StoryboardParameterKey] = value
    for (const key of overrides.disabledParameters ?? []) delete configuration[key]
    configuration.mode = 'reference'
    if (typeof configuration.resolution === 'string' && configuration.resolution.toLowerCase() === '1080p')
      add('storyboard_parameter_invalid', '保留了旧分辨率 1080P，请在分镜或节点中重新选择分辨率。')
    segments.sort((a, b) => STORYBOARD_PROMPT_ROLES.indexOf(a.role) - STORYBOARD_PROMPT_ROLES.indexOf(b.role) || a.order - b.order || a.columnId.localeCompare(b.columnId))
    references.sort((a, b) => a.order - b.order || a.columnId.localeCompare(b.columnId) || a.slotId.localeCompare(b.slotId))
    for (const role of ['first_frame', 'last_frame']) if (references.filter(ref => ref.role === role).length > 1) add('storyboard_reference_role_conflict', 'Only one adopted original may occupy a first or last frame role.')
    const seenReferences = new Set<string>()
    for (const reference of references) {
      // Reusing one original in distinct roles (especially first/last frame) is intentional.
      const identity = `${reference.role}:${reference.original.mediaKind}:${reference.original.sha256}`
      if (seenReferences.has(identity)) add('storyboard_reference_duplicate', 'The same original is used more than once for this input role. Remove a duplicate slot if it is not intentional.', { columnId: reference.columnId, cellId: reference.cellId }, 'warning')
      seenReferences.add(identity)
    }
    let prompt = segments.map(segment => segment.text).join('\n\n')
    if (overrides.prompt) prompt = overrides.prompt.mode === 'replace' ? overrides.prompt.text : [prompt, overrides.prompt.text].filter(Boolean).join('\n\n')
    if (!prompt.trim()) add('storyboard_prompt_invalid', '请先生成并采用此镜头的分镜视频提示词，或在视频节点中填写覆盖提示词。')
    return this.finish({ bookId: book.bookId, rowId, configuration, promptSource: prompt,
      segments: segments.map(({ order: _order, ...segment }) => segment), references, acceptedRevisions }, diagnostics, additionalValidationReferences)
  }

  /** Explicit local model selection revalidates an immutable recipe, never the live document. */
  async rebindFrozen(frozen: unknown, modelConfigId: string, additionalValidationReferences: readonly StoryboardValidationReference[] = []): Promise<StoryboardCompiledShot> {
    const recipe = await readFrozenStoryboardRecipe(frozen, this.dependencies.resolveOriginal)
    return this.finish({ ...recipe, configuration: { ...recipe.configuration, modelConfigId: storyboardIdentity(modelConfigId) } }, [], additionalValidationReferences)
  }

  private async finish(
    input: Awaited<ReturnType<typeof readFrozenStoryboardRecipe>>,
    diagnostics: StoryboardDiagnostic[] = [],
    additionalValidationReferences: readonly StoryboardValidationReference[] = [],
  ): Promise<StoryboardCompiledShot> {
    const { bookId, rowId, configuration, promptSource, segments, references, acceptedRevisions } = input
    const add = (code: string, message: string) => diagnostics.push({ code, message, severity: 'error', bookId, rowId })
    let prompt = promptSource, capabilityVersion = 'unconfigured'
    let mentionDialect: PromptMaterialMentionDialect = 'unsupported'
    let mentions: readonly GenerationPromptMaterialMentionSnapshot[] = []
    if (!configuration.modelConfigId) add('storyboard_model_unavailable', 'Choose a video model before generating.')
    else {
      const checked = await this.dependencies.validateModel({ configuration, prompt, references: [...references,...additionalValidationReferences] })
      capabilityVersion = checked.capabilityVersion
      mentionDialect = checked.mentionDialect ?? 'unsupported'
      diagnostics.push(...checked.diagnostics.map(item => ({ ...item, bookId, rowId })))
    }
    try {
      const compiled = compileWorkflowMaterialMentions({
        text: promptSource, dialect: mentionDialect, allowLegacyAssetMarkers: false,
        references: references.map((ref, order) => ({
          bindingId: storyboardMentionBindingId(ref.slotId), mediaKind: ref.original.mediaKind, order,
          sourceNodeId: ref.cellId, contentIdentity: 'sha256:' + ref.original.sha256,
          contentHash: ref.original.sha256, bindingMode: 'direct',
        })),
      })
      prompt = compiled.text
      mentions = compiled.mentions
      if (mentions.length && configuration.mode !== 'reference')
        add('material_mention_model_unsupported', 'Material mentions require a supported reference operation.')
    } catch (error) {
      if (!(error instanceof WorkflowMaterialMentionError)) throw error
      add(error.code, error.code === 'material_mention_model_unsupported'
        ? 'This exact model does not support structured material mentions.'
        : 'A material mention is invalid or does not reference an adopted slot in this shot.')
    }
    // Identity/revisions stay separately traceable; only effective content determines staleness.
    const semanticHash = hash({ compilerVersion: STORYBOARD_COMPILER_VERSION, capabilityVersion, configuration, prompt,
      references: references.map(ref => ({ role: ref.role, contentHash: ref.original.sha256, mediaKind: ref.original.mediaKind })),
      ...(mentions.length ? { mentionDialect, mentions: mentions.map(({ mediaKind, ordinal, contentHash }) => ({ mediaKind, ordinal, contentHash })) } : {}),
    })
    const contextToken = hash({ bookId, rowId, acceptedRevisions, semanticHash })
    const errorCodes = diagnostics.filter(item => item.severity === 'error').map(item => item.code)
    const state: StoryboardShotPreview['state'] = !configuration.modelConfigId ? 'unconfigured' : errorCodes.includes('storyboard_reference_missing') ? 'preparing' : errorCodes.length ? 'incompatible' : 'ready'
    const preview: StoryboardShotPreview = { bookId, rowId, state, prompt, segments, configuration,
      references: references.map(ref => ({ cellId: ref.cellId, slotId: ref.slotId, versionId: ref.versionId, role: ref.role as StoryboardShotPreview['references'][number]['role'], order: ref.order, source: ref.source })),
      diagnostics, contextToken, semanticHash }
    return { preview, promptSource, references, acceptedRevisions, compilerVersion: STORYBOARD_COMPILER_VERSION, capabilityVersion,
      ...(mentions.length ? { mentions, mentionDialect } : {}) }
  }
}
