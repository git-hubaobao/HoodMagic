import { generationOwnerForExecution, type GenerationRun, type GenerationPreSubmitValidationResult, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { ChatAudioOwnerGuard } from '../../features/generation/GenerationRuntimeHost'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { canonicalWorkbenchJson } from '../SqliteWorkbenchRecords'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Service'
import { parseVideoGenerationInputSnapshot } from '../../features/generation/video/VideoGenerationInputReferences'
import { assertStoryboardVideoBindingIdentity } from './StoryboardVideoBindingIdentity'

/** Validates the durable accepted cell recipe. Later edits/deletion never mutate an accepted input. */
export class StoryboardGenerationOwnerGuard implements ChatAudioOwnerGuard {
  constructor(private readonly store: WorkbenchStorePort, private readonly resolveVideoBinding?: (modelConfigId: string) => Promise<MainOnlyResolvedProviderRuntimeBinding>) {}
  async validateCommand(command: StartGenerationCommand): Promise<void> {
    const owner = generationOwnerForExecution(command.owner, command)
    if (owner.kind !== 'storyboard' || command.nodeId !== owner.cellId || command.graphSnapshot !== undefined || command.submittedBy !== 'user') throw new StoryboardInputError('generation_owner_invalid', 'A Main-authored cell invocation is required.')
    const record = await this.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: command.commandId, target: { bookId: owner.bookId, rowId: owner.rowId, columnId: owner.columnId, cellId: owner.cellId } } })
    if (!record || record.executionScopeId !== command.workflowId) throw new StoryboardInputError('generation_owner_invalid', 'The cell execution partition does not match.')
    const frozen = record.frozenInput as { inputSnapshot?: unknown; configurationSnapshot?: unknown; mediaKind?: unknown }
    if (frozen.mediaKind !== command.mediaKind || canonicalWorkbenchJson(frozen.inputSnapshot) !== canonicalWorkbenchJson(command.inputSnapshot) || canonicalWorkbenchJson(frozen.configurationSnapshot) !== canonicalWorkbenchJson(command.configurationSnapshot)) throw new StoryboardInputError('storyboard_input_changed', 'The invocation differs from its durable accepted recipe.')
    if (command.mediaKind === 'video') await this.validateVideo(command, record.frozenInput)
  }
  async validateRun(run: GenerationRun): Promise<GenerationPreSubmitValidationResult> {
    try {
      const owner = generationOwnerForExecution(run.owner, run)
      if (owner.kind !== 'storyboard' || run.nodeId !== owner.cellId || run.graphSnapshot !== undefined) return this.invalid()
      const record = await this.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: run.commandId, target: { bookId: owner.bookId, rowId: owner.rowId, columnId: owner.columnId, cellId: owner.cellId } } })
      if (!record || record.executionScopeId !== run.workflowId || record.view.runId && record.view.runId !== run.id) return this.invalid()
      const frozen = record.frozenInput as { inputSnapshot?: unknown; configurationSnapshot?: unknown; mediaKind?: unknown }
      if (frozen.mediaKind !== run.mediaKind || canonicalWorkbenchJson(frozen.inputSnapshot) !== canonicalWorkbenchJson(run.inputSnapshot) || canonicalWorkbenchJson(frozen.configurationSnapshot) !== canonicalWorkbenchJson(run.configurationSnapshot)) return this.invalid()
      if (run.mediaKind === 'video') await this.validateVideo(run, record.frozenInput)
      return { ok: true }
    } catch (error) {
      if (error instanceof StoryboardInputError) return this.invalid()
      throw error
    }
  }
  private async validateVideo(command: Pick<StartGenerationCommand, 'owner' | 'nodeId' | 'inputSnapshot' | 'configurationSnapshot'>, frozen: unknown): Promise<void> {
    const owner = command.owner, input = parseVideoGenerationInputSnapshot(command.inputSnapshot)
    if (owner?.kind !== 'storyboard' || !input || input.mentions.length ||
      input.references.some(reference => reference.kind !== 'storyboard_cell_content' ||
        reference.bookId !== owner.bookId || reference.rowId !== owner.rowId || reference.columnId !== owner.columnId || reference.cellId !== owner.cellId))
      throw new StoryboardInputError('generation_owner_invalid', 'A cell may only execute its accepted original references.')
    const modelConfigId = command.configurationSnapshot.modelConfigId
    if (typeof modelConfigId !== 'string' || !this.resolveVideoBinding)
      throw new StoryboardInputError('storyboard_model_unavailable', 'The exact video model is unavailable.')
    try {
      const binding = await this.resolveVideoBinding(modelConfigId)
      assertStoryboardVideoBindingIdentity((frozen as { videoBindingIdentity?: unknown }).videoBindingIdentity, binding)
      if (binding.providerProfileId !== command.configurationSnapshot.providerId || binding.upstreamModel !== command.configurationSnapshot.modelId)
        throw new StoryboardInputError('storyboard_input_changed', 'The video model identity changed after acceptance.')
    } catch (error) {
      if (error instanceof StoryboardInputError) throw error
      throw new StoryboardInputError('storyboard_model_unavailable', 'The accepted video model is no longer executable.')
    }
  }
  private invalid(): GenerationPreSubmitValidationResult {
    return { ok: false, error: { code: 'generation_owner_invalid', message: 'The durable storyboard invocation could not be verified.', retryable: false } }
  }
}
