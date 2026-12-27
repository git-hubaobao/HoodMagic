import { matchesCanvasRun } from './StoryboardCanvasOwnership'
import { immutableJsonSnapshot, sameGenerationOwner } from '@hoodmagic/generation-core'
import type {
  StoryboardApi,
  StoryboardCellAddress,
  StoryboardGenerationRequest,
  StoryboardWriteGuard,
} from '../../../shared/workbench/storyboardContracts'
import {
  parseStoryboardAddress,
  StoryboardInputError,
  storyboardIdentity,
  storyboardInteger,
  storyboardRecord,
} from '../../../shared/workbench/storyboardValidation'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { StoryboardCellGenerationService, StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import type { StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { assertStoryboardVideoBindingIdentity } from './StoryboardVideoBindingIdentity'
import { resolveVideoV5GatewayBinding } from '../../features/generation/video/VideoV5RuntimeBinding'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { parseVideoGenerationInputSnapshot } from '../../features/generation/video/VideoGenerationInputReferences'

/** Explicit historical execution: no draft recompilation, no implicit model rebinding, no auto adoption. */
export class StoryboardVersionRetryService {
  constructor(
    private readonly d: StoryboardInvocationDependencies & { host: GenerationRuntimeHost },
    private readonly generations: StoryboardCellGenerationService,
  ) {}
  readonly preview: StoryboardApi['previewStoryboardVersionRetry'] = async (input) => {
    storyboardRecord(input, ['target', 'versionId'])
    const prepared = await this.prepare(parseStoryboardAddress(input.target), storyboardIdentity(input.versionId))
    const prompt = prepared.inputSnapshot.prompt
    return {
      sourceRunId: prepared.historySource!.sourceRunId,
      mediaKind: prepared.mediaKind,
      promptSummary: typeof prompt === 'string' ? prompt.slice(0, 2000) : '',
      contextToken: prepared.contextToken,
      diagnostics: prepared.diagnostics,
    }
  }
  readonly retry: StoryboardApi['retryStoryboardCellVersion'] = (input) => {
    storyboardRecord(input, [
      'commandId',
      'target',
      'versionId',
      'expectedValueRevision',
      'expectedDraftRevision',
      'expectedContextToken',
    ])
    const target = parseStoryboardAddress(input.target),
      versionId = storyboardIdentity(input.versionId)
    const request: StoryboardGenerationRequest = {
      commandId: storyboardIdentity(input.commandId),
      target,
      expectedValueRevision: storyboardInteger(input.expectedValueRevision),
      expectedDraftRevision: storyboardInteger(input.expectedDraftRevision),
      expectedContextToken: storyboardIdentity(input.expectedContextToken),
    }
    return this.generations.startPrepared(request, () => this.prepare(target, versionId), versionId)
  }
  private async prepare(target: StoryboardCellAddress, versionId: string): Promise<StoryboardPreparedInvocation> {
    const version = await this.d.store.workbench({
      type: 'getStoryboardVersion',
      input: { versionId, cellId: target.cellId },
    })
    if (
      !version ||
      version.cellId !== target.cellId ||
      version.origin !== 'generation' ||
      version.foreignHistory ||
      !version.sourceRunId
    )
      throw new StoryboardInputError(
        'storyboard_history_unavailable',
        'This version has no locally executable frozen recipe.',
      )
    const run = await this.d.host.queries.requireRun(version.sourceRunId)
    if (
      run.owner?.kind !== 'canvas' && (!run.owner || !sameGenerationOwner(run.owner, { kind: 'storyboard', ...target }) || run.nodeId !== target.cellId)
    )
      throw new StoryboardInputError('storyboard_owner_invalid', 'The historical recipe belongs to another cell.')
    if (!['succeeded', 'failed', 'cancelled', 'interrupted'].includes(run.status))
      throw new StoryboardInputError('storyboard_generation_active', 'Wait for the original invocation to finish.')
    const record = await this.d.store.workbench({
      type: 'getStoryboardGenerationRecord',
      input: { target, commandId: run.commandId },
    })
    if (!record || record.view.runId !== run.id || record.executionScopeId !== run.workflowId)
      throw new StoryboardInputError('storyboard_history_unavailable', 'The original accepted recipe is unavailable.')
    const canvas = run.owner?.kind === 'canvas'
    if (canvas && !matchesCanvasRun(record, run)) throw new StoryboardInputError('storyboard_owner_invalid', 'The Canvas output belongs to another invocation.')
    const frozen = record.frozenInput as StoryboardPreparedInvocation
    if (
      !frozen ||
      !['text', 'image', 'audio', 'video'].includes(frozen.mediaKind) ||
      frozen.mediaKind !== run.mediaKind ||
      !canvas && workbenchFingerprint(frozen.inputSnapshot) !== workbenchFingerprint(run.inputSnapshot) ||
      !canvas && workbenchFingerprint(frozen.configurationSnapshot) !== workbenchFingerprint(run.configurationSnapshot) ||
      !Array.isArray(frozen.contentIds)
    )
      throw new StoryboardInputError(
        'storyboard_snapshot_mismatch',
        'The historical recipe differs from its accepted run.',
      )
    const document = await this.d.store.workbench({ type: 'getStoryboardBook', input: { bookId: target.bookId } })
    const cell = document.cells.find(
      (item) => item.cellId === target.cellId && item.rowId === target.rowId && item.columnId === target.columnId,
    )
    const column = document.columns.find((item) => item.columnId === target.columnId && !item.deletedAt)
    const row = document.rows.find((item) => item.rowId === target.rowId && !item.deletedAt)
    if (!cell || !column || !row || document.book.deletedAt)
      throw new StoryboardInputError('storyboard_deleted', 'The original cell is unavailable.')
    if ((column.kind === 'motion' ? 'text' : column.kind) !== frozen.mediaKind)
      throw new StoryboardInputError(
        'storyboard_cell_type_mismatch',
        'The historical output no longer matches this column.',
      )
    const config = frozen.configurationSnapshot,
      catalog = await this.d.catalog()
    const model = catalog.mediaModelConfigs.find((item) => item.id === config.modelConfigId)
    const connection = model && catalog.providerConnections.find((item) => item.id === model.providerConnectionId)
    const profile = connection && catalog.providerProfiles.find((item) => item.id === connection.providerProfileId)
    if (
      !model?.enabled ||
      !connection?.enabled ||
      !profile?.enabled ||
      model.mediaKind !== frozen.mediaKind ||
      (model.runtimeReadiness && model.runtimeReadiness.state !== 'ready') ||
      (config.contractVersion !== undefined && config.contractVersion !== model.contractVersion) ||
      (config.adapterId !== undefined && config.adapterId !== model.adapterId) ||
      (config.upstreamModel !== undefined && config.upstreamModel !== model.upstreamModel) ||
      (config.providerConnectionId !== undefined && config.providerConnectionId !== connection.id) ||
      (config.providerProfileId !== undefined && config.providerProfileId !== profile.id)
    )
      throw new StoryboardInputError(
        'storyboard_model_unavailable',
        'The original model binding is no longer executable. It was not replaced with the current draft model.',
      )
    if (frozen.mediaKind === 'video') {
      const capability = resolveGenerationCatalogCapabilityForIdentity({ mediaKind: 'video', modelConfigId: model.id,
        providerId: profile.id, modelId: model.upstreamModel }, catalog)
      if (!capability) throw new StoryboardInputError('storyboard_model_unavailable', 'The historical video model is no longer executable.')
      const promptOnly = config.generationMode === 'text_only' && frozen.videoProductMode === 'reference' &&
        capability.videoInputRules?.promptOnly === true && !frozen.contentIds.length &&
        Array.isArray(frozen.inputSnapshot.references) && !frozen.inputSnapshot.references.length &&
        !config.officialRegistrations
      if (capability.videoOperations?.reference !== 'ready' || (config.generationMode !== 'reference' && !promptOnly))
        throw new StoryboardInputError('storyboard_mode_unsupported', 'Historical video operations are read-only.')
      const binding = await this.d.resolveVideoBinding(model.id)
      assertStoryboardVideoBindingIdentity(frozen.videoBindingIdentity, binding)
      if (config.providerId !== binding.providerProfileId || config.modelId !== binding.upstreamModel)
        throw new StoryboardInputError('storyboard_snapshot_mismatch', 'The historical video model identity differs from its accepted binding.')
      resolveVideoV5GatewayBinding(binding)
    }
    await this.d.library.initialize()
    const originals = await Promise.all(frozen.contentIds.map(contentId => this.d.library.managed.resolve(storyboardIdentity(contentId))))
    if (frozen.mediaKind === 'video') {
      const input = parseVideoGenerationInputSnapshot(frozen.inputSnapshot)
      if (!input || input.references.some(reference => {
        if (reference.kind !== 'storyboard_cell_content' || reference.role !== 'reference_' + reference.mediaKind ||
          reference.bookId !== target.bookId || reference.rowId !== target.rowId ||
          reference.columnId !== target.columnId || reference.cellId !== target.cellId) return true
        const original = originals.find(item => item.content.id === reference.contentId)
        return !original || original.content.contentKind !== reference.mediaKind || original.content.sha256 !== reference.contentHash ||
          original.content.sizeBytes !== reference.sizeBytes || reference.contentIdentity !== 'sha256:' + original.content.sha256
      })) throw new StoryboardInputError('storyboard_snapshot_mismatch', 'The historical video references differ from their retained cell originals.')
    }
    const dependencyGuard: StoryboardWriteGuard = {
      structureRevision: document.book.structureRevision,
      rows: [{ rowId: row.rowId, expectedRevision: row.revision }],
      cells: [
        { cellId: cell.cellId, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision },
      ],
    }
    const historySource = { sourceVersionId: versionId, sourceRunId: run.id }
    const inputSnapshot = immutableJsonSnapshot(frozen.inputSnapshot),
      configurationSnapshot = immutableJsonSnapshot(frozen.configurationSnapshot)
    return {
      mediaKind: frozen.mediaKind,
      inputSnapshot,
      configurationSnapshot,
      dependencyGuard,
      contentIds: [...frozen.contentIds],
      ...(frozen.imageContentIds ? { imageContentIds: frozen.imageContentIds } : {}),
      historySource,
      ...(frozen.mediaKind === 'video' ? { videoProductMode: 'reference' as const } : {}),
      ...(frozen.videoBindingIdentity ? { videoBindingIdentity: frozen.videoBindingIdentity } : {}),
      diagnostics: [],
      contextToken: workbenchFingerprint({
        target,
        historySource,
        dependencyGuard,
        inputSnapshot,
        configurationSnapshot,
        ...(frozen.videoBindingIdentity ? { videoBindingIdentity: frozen.videoBindingIdentity } : {}),
      }),
    }
  }
}
