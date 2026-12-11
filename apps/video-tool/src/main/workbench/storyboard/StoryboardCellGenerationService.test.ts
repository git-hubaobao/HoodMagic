import { describe, expect, it, vi } from 'vitest'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import type { StoryboardCellVersion, StoryboardGenerationView } from '../../../shared/workbench/storyboardContracts'
import { StoryboardCellGenerationService, type StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import type { StartGenerationCommand } from '@hoodmagic/generation-core'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
const target = { bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' }
const prepared: StoryboardPreparedInvocation = { mediaKind: 'text', inputSnapshot: { prompt: 'prompt' }, configurationSnapshot: { modelConfigId: 'model' }, dependencyGuard: { cells: [{ cellId: 'cell', expectedValueRevision: 0, expectedDraftRevision: 0 }] }, contextToken: 'context', contentIds: [], diagnostics: [] }
const request = { commandId: 'command', target, expectedValueRevision: 0, expectedDraftRevision: 0, expectedContextToken: 'context' }
function fixture(bindForSubmission?: (command: StartGenerationCommand) => Promise<void>) {
  let record: { view: StoryboardGenerationView; executionScopeId: string; frozenInput: unknown } | undefined
  let adoptedVersionId: string | undefined
  const candidates: StoryboardCellVersion[] = []
  let beforeUpdate: (() => Promise<void>) | undefined
  let runUpdated: (run: GenerationRun) => void = () => {}
  const run = { id: 'run', commandId: 'command', workflowId: 'scope', nodeId: 'cell', owner: { kind: 'storyboard', ...target }, mediaKind: 'text', status: 'queued', artifactIds: [] } as unknown as GenerationRun
  const store = { workbench: vi.fn(async (call: { type: string; input: Record<string, unknown> }) => {
    if (call.type === 'getStoryboardGenerationRecord') return record
    if (call.type === 'prepareStoryboardGeneration') {
      record = { view: { commandId: 'command', target, state: 'preparing', versionIds: [] }, executionScopeId: 'scope', frozenInput: call.input.frozenInput }
      return record
    }
    if (call.type === 'updateStoryboardGeneration') {
      await beforeUpdate?.()
      record!.view = { ...record!.view, ...call.input } as StoryboardGenerationView
      return record!.view
    }
    if (call.type === 'recordStoryboardCandidates') {
      const versions = call.input.versions as StoryboardCellVersion[]
      const alreadySaved = record!.view.versionIds.length > 0
      candidates.push(...versions)
      record!.view = { ...record!.view, state: 'succeeded', versionIds: versions.map((version) => version.versionId) }
      // Model the persistence port's permitted empty-cell auto-adoption, so the test
      // detects an accidental opt-in even when the cell has no competing edits.
      if (call.input.allowAutoAdopt === true && versions.length === 1 && !alreadySaved) {
        adoptedVersionId = versions[0]!.versionId
        return { view: record!.view, receipt: { commandId: 'auto-adopt', bookId: target.bookId, sequence: 1, event: {} } }
      }
      return { view: record!.view }
    }
    if (call.type === 'listStoryboardGenerationRecords') return record ? [record] : []
    throw new Error('Unexpected store call: ' + call.type)
  }) } as unknown as WorkbenchStorePort
  const start = vi.fn(async () => run), cancel = vi.fn(async () => run), materialize = vi.fn(async (): Promise<StoryboardCellVersion> => { throw new Error('unavailable') })
  const reconcile = vi.fn(async (command: { commandId: string; sourceRunId: string }) => { Object.assign(run, { id: 'recovery-run', commandId: command.commandId, status: 'queued', submittedBy: 'recovery', retryMode: 'same_snapshot', retrySourceRunId: command.sourceRunId }); record!.view = { commandId: command.commandId, target, state: 'queued', versionIds: [], runId: run.id }; return run })
  const getArtifacts = vi.fn(async (): Promise<readonly GenerationArtifact[]> => [])
  const executionActionsFor = vi.fn(async () => ({ localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false }))
  const withModelResultAdoption = vi.fn(async <T>(_run: GenerationRun, operation: () => Promise<T>): Promise<T | undefined> => operation())
  const host = { readPartialTextOutput: vi.fn(async () => undefined), withModelResultAdoption, executionActionsFor, reconcileProviderResult: reconcile, registerRunUpdatedListener: (listener: (run: GenerationRun) => void) => { runUpdated=listener; return () => {} }, startStoryboard: start, cancel, queries: { getCommandRun: async () => undefined, getRun: async (runId: string) => runId === run.id ? structuredClone(run) : undefined, requireRun: async () => structuredClone(run), getArtifacts } } as unknown as GenerationRuntimeHost
  const prepare = vi.fn(async () => prepared), changed = vi.fn(), adopted = vi.fn()
  const service = new StoryboardCellGenerationService({ store, host, prepare, changed, adopted, materialize, ...(bindForSubmission ? { bindForSubmission } : {}) })
  return { service, start, cancel, reconcile, prepare, materialize, getArtifacts, executionActionsFor, withModelResultAdoption, adopted, candidates, getAdoptedVersionId: () => adoptedVersionId, getRecord: () => record, run, emitRun: () => runUpdated(structuredClone(run)), setBeforeUpdate: (hook: typeof beforeUpdate) => { beforeUpdate=hook } }
}
describe('Storyboard cell execution identity', () => {
  it('records deletion before admission as a local failure without inventing unknown provider acceptance', async () => {
    const f=fixture()
    f.start.mockRejectedValueOnce(new Error('provider_configuration_changed'))
    await expect(f.service.start(request)).rejects.toThrow('provider_configuration_changed')
    expect(f.getRecord()?.view).toMatchObject({state:'failed',errorCode:'storyboard_model_unavailable'})
    expect(f.getRecord()?.view.runId).toBeUndefined()
    expect(f.getArtifacts).not.toHaveBeenCalled()
    await f.service.dispose()
  })
  it('retains a late completed result only in its original history after model removal wins placement admission', async () => {
    const f = fixture()
    await f.service.start(request)
    f.withModelResultAdoption.mockImplementation(async () => undefined)
    f.materialize.mockResolvedValue({ versionId: 'late-result', cellId: target.cellId, origin: 'generation', text: 'Completed late', createdAt: '2026-10-21T00:00:00.000Z', sourceRunId: f.run.id, sourceArtifactId: 'artifact' })
    f.getArtifacts.mockResolvedValue([{ id: 'artifact', runId: f.run.id, nodeId: f.run.nodeId, workflowId: f.run.workflowId, mediaKind: 'text' } as GenerationArtifact])
    Object.assign(f.run, { status: 'succeeded', artifactIds: ['artifact'] })
    await f.service.get({ commandId: request.commandId, target })
    expect(f.candidates).toHaveLength(1)
    expect(f.getRecord()?.view.versionIds).toEqual(['late-result'])
    expect(f.getAdoptedVersionId()).toBeUndefined()
    expect(f.adopted).not.toHaveBeenCalled()
    expect(f.start).toHaveBeenCalledTimes(1)
    await f.service.dispose()
  })
  it('delivers completion even when it arrives during an older state write', async () => {
    const f=fixture()
    await f.service.start(request)
    let release!:()=>void, entered=false
    const gate=new Promise<void>(resolve=>{release=resolve})
    f.setBeforeUpdate(async()=>{entered=true;await gate})
    f.emitRun()
    await vi.waitFor(()=>expect(entered).toBe(true))
    f.materialize.mockResolvedValue({versionId:'race-result',cellId:target.cellId,origin:'generation',text:'Completed',createdAt:'2026-10-20T00:00:00.000Z',sourceRunId:f.run.id,sourceArtifactId:'artifact'})
    f.getArtifacts.mockResolvedValue([{id:'artifact',runId:f.run.id,nodeId:f.run.nodeId,workflowId:f.run.workflowId,mediaKind:'text'} as GenerationArtifact])
    Object.assign(f.run,{status:'succeeded',artifactIds:['artifact']})
    f.emitRun()
    f.setBeforeUpdate(undefined)
    release()
    await vi.waitFor(()=>expect(f.getAdoptedVersionId()).toBe('race-result'))
    expect(f.getRecord()?.view.state).toBe('succeeded')
    await f.service.dispose()
  })
  it('binds the explicit native cover preparation before provider admission and preserves it in the immutable recipe', async () => {
    const bind = vi.fn(async (_command: StartGenerationCommand) => {})
    const f = fixture(bind)
    f.prepare.mockResolvedValue({ ...prepared, mediaKind: 'audio' })
    const coverRequest = { ...request, coverPreparationOperationId: 'prepared-song-1' }
    await f.service.start(coverRequest)
    expect(bind).toHaveBeenCalledTimes(1)
    expect(bind.mock.calls[0]![0]).toMatchObject({ nodeId: 'cell', owner: { kind: 'storyboard', ...target }, inputSnapshot: { coverPreparationOperationId: 'prepared-song-1' } })
    expect(bind.mock.invocationCallOrder[0]).toBeLessThan(f.start.mock.invocationCallOrder[0]!)
    expect(f.getRecord()?.frozenInput).toMatchObject({ inputSnapshot: { coverPreparationOperationId: 'prepared-song-1' } })
    await f.service.start(coverRequest)
    expect(bind).toHaveBeenCalledTimes(1)
    await f.service.dispose()
  })
  it('fails an expired cover before admission instead of silently falling back or claiming an unknown provider call', async () => {
    const bind = vi.fn(async () => { throw new StoryboardInputError('storyboard_cover_expired', 'Preprocess again.') })
    const f = fixture(bind)
    f.prepare.mockResolvedValue({ ...prepared, mediaKind: 'audio' })
    await expect(f.service.start({ ...request, coverPreparationOperationId: 'expired-song' })).rejects.toMatchObject({ code: 'storyboard_cover_expired' })
    expect(f.start).not.toHaveBeenCalled()
    expect(f.getRecord()?.view).toMatchObject({ state: 'failed', errorCode: 'storyboard_cover_expired' })
    await f.service.dispose()
  })
  it.each(['text', 'image', 'audio', 'video'] as const)('publishes a new %s result into its cell while preserving the historical version', async (mediaKind) => {
    const f = fixture()
    f.prepare.mockResolvedValue({ ...prepared, mediaKind })
    Object.assign(f.run, { mediaKind })
    await f.service.start(request)
    const version: StoryboardCellVersion = {
      versionId: `candidate-${mediaKind}`, cellId: target.cellId, origin: 'generation',
      createdAt: '2026-10-17T00:00:00.000Z', sourceRunId: f.run.id, sourceArtifactId: 'artifact',
      ...(mediaKind === 'text' ? { text: 'Generated body' } : {
        mediaSource: { contentId: `content-${mediaKind}`, mediaKind, name: `Generated ${mediaKind}`, availability: 'available' as const },
      }),
    }
    const artifact = { id: 'artifact', runId: f.run.id, nodeId: f.run.nodeId, workflowId: f.run.workflowId, mediaKind } as unknown as GenerationArtifact
    f.materialize.mockResolvedValue(version)
    f.getArtifacts.mockResolvedValue([artifact])
    Object.assign(f.run, { status: 'succeeded', artifactIds: ['artifact'] })
    const result = await f.service.get({ commandId: request.commandId, target })
    expect(result).toMatchObject({ state: 'succeeded', versionIds: [version.versionId] })
    expect(f.candidates).toEqual([version])
    expect(f.getAdoptedVersionId()).toBe(version.versionId)
    expect(f.adopted).toHaveBeenCalledTimes(1)
    expect(f.start).toHaveBeenCalledTimes(1)
    await f.service.dispose()
  })
  it('historical recipes bypass current drafts and replay the same command without re-preparing', async () => {
    const f = fixture(), historical = vi.fn(async () => ({ ...prepared, inputSnapshot: { prompt: 'historical prompt' }, historySource: { sourceVersionId: 'v1', sourceRunId: 'old-run' } }))
    await f.service.startPrepared(request, historical, 'v1')
    await f.service.startPrepared(request, historical, 'v1')
    expect(historical).toHaveBeenCalledTimes(1); expect(f.prepare).not.toHaveBeenCalled(); expect(f.start).toHaveBeenCalledTimes(1)
    expect(f.getRecord()?.frozenInput).toMatchObject({ inputSnapshot: { prompt: 'historical prompt' }, historySource: { sourceVersionId: 'v1', sourceRunId: 'old-run' } })
    await expect(f.service.startPrepared(request, historical, 'v2')).rejects.toMatchObject({ code: 'storyboard_command_conflict' })
    await expect(f.service.start(request)).rejects.toMatchObject({ code: 'storyboard_command_conflict' })
    await f.service.dispose()
  })
  it('does not retroactively adopt a previously saved generation when its history is read', async () => {
    const f = fixture()
    await f.service.start(request)
    f.getRecord()!.frozenInput = { ...prepared }
    f.materialize.mockResolvedValue({ versionId:'old-candidate',cellId:target.cellId,origin:'generation',text:'Old result',createdAt:'2026-10-17T00:00:00.000Z',sourceRunId:f.run.id,sourceArtifactId:'artifact' })
    f.getArtifacts.mockResolvedValue([{ id:'artifact',runId:f.run.id,nodeId:f.run.nodeId,workflowId:f.run.workflowId,mediaKind:'text' } as GenerationArtifact])
    Object.assign(f.run,{status:'succeeded',artifactIds:['artifact']})
    await f.service.get({commandId:request.commandId,target})
    expect(f.adopted).not.toHaveBeenCalled()
    expect(f.candidates).toHaveLength(1)
    await f.service.dispose()
  })
  it('preview never creates a run or mutates the store', async () => {
    const f = fixture()
    expect(await f.service.preview(target)).toEqual({ contextToken: 'context', diagnostics: [] })
    expect(f.start).not.toHaveBeenCalled(); expect(f.getRecord()).toBeUndefined()
    await f.service.dispose()
  })
  it('simultaneous same command and replay create only one accepted run', async () => {
    const f = fixture()
    const [a,b] = await Promise.all([f.service.start(request), f.service.start(request)])
    expect(a).toEqual(b); expect(a.runId).toBe('run'); expect(f.start).toHaveBeenCalledTimes(1)
    await f.service.start(request); expect(f.start).toHaveBeenCalledTimes(1)
    const command = f.start.mock.calls[0]
    expect(command).toBeDefined()
    await f.service.dispose()
  })
  it('rejects changed context and command-ID reuse before submission', async () => {
    const f = fixture()
    await expect(f.service.start({ ...request, expectedContextToken: 'changed' })).rejects.toMatchObject({ code: 'storyboard_input_changed' })
    expect(f.start).not.toHaveBeenCalled()
    await f.service.start(request)
    await expect(f.service.start({ ...request, expectedDraftRevision: 1 })).rejects.toMatchObject({ code: 'storyboard_command_conflict' })
    expect(f.start).toHaveBeenCalledTimes(1); await f.service.dispose()
  })
  it('unknown acceptance retains the original command and does not regenerate on replay', async () => {
    const f = fixture(); f.start.mockRejectedValueOnce(new Error('lost receipt'))
    await expect(f.service.start(request)).rejects.toThrow('lost receipt')
    expect((await f.service.get({ commandId: 'command', target }))?.state).toBe('submission_unknown')
    expect((await f.service.start(request)).state).toBe('submission_unknown')
    expect(f.start).toHaveBeenCalledTimes(1); await f.service.dispose()
  })
  it('recovery queries accepted output but never starts another supplier attempt', async () => {
    const f = fixture(); await f.service.start(request)
    await f.service.recover({ commandId: 'command', target })
    expect(f.start).toHaveBeenCalledTimes(1); await f.service.dispose()
  })
  it('routes accepted audio save recovery to the shared recovery path without regenerating', async () => {
    const f = fixture(); await f.service.start(request)
    Object.assign(f.run, { mediaKind: 'audio', status: 'failed', revision: 3, error: { recoveryAvailable: true } })
    const view = await f.service.get({ commandId: 'command', target })
    expect(view).toMatchObject({ recoveryAvailable: true, execution: { localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false } })
    expect(await f.service.list(target)).toEqual(expect.arrayContaining([expect.objectContaining({ commandId: 'command', recoveryAvailable: true, execution: expect.objectContaining({ canRecoverLocal: true }) })]))
    const result = await f.service.recover({ commandId: 'command', target })
    expect(f.reconcile).toHaveBeenCalledTimes(1)
    expect(f.reconcile.mock.calls[0]?.[0]).toMatchObject({ type: 'reconcile_generation_result', sourceRunId: 'run' })
    expect(result.runId).toBe('recovery-run'); expect(result.commandId).toMatch(/^sb-save-/)
    expect(f.start).toHaveBeenCalledTimes(1); expect(f.cancel).not.toHaveBeenCalled()
    await f.service.dispose()
  })
  it.each([
    { mediaKind: 'audio', status: 'failed', recoveryAvailable: false, artifactIds: [] },
    { mediaKind: 'audio', status: 'failed', recoveryAvailable: true, artifactIds: ['already-saved-artifact'] },
    { mediaKind: 'audio', status: 'cancelled', recoveryAvailable: true, artifactIds: [] },
    { mediaKind: 'text', status: 'failed', recoveryAvailable: true, artifactIds: [] },
  ] as const)('does not project audio-only local recovery for $mediaKind $status with recoveryAvailable=$recoveryAvailable and artifacts=$artifactIds', async candidate => {
    const f = fixture(); await f.service.start(request)
    Object.assign(f.run, { mediaKind: candidate.mediaKind, status: candidate.status, artifactIds: [...candidate.artifactIds], error: { recoveryAvailable: candidate.recoveryAvailable } })
    const view = await f.service.get({ commandId: 'command', target })
    expect(view?.execution?.canRecoverLocal).toBe(false)
    expect(view?.recoveryAvailable).not.toBe(true)
    expect(f.reconcile).not.toHaveBeenCalled()
    await f.service.dispose()
  })
  it.each([
    { mediaKind: 'text', placement: 'cell', expectedAdoptions: 1 },
    { mediaKind: 'text', placement: 'history', expectedAdoptions: 0 },
    { mediaKind: 'text', placement: undefined, expectedAdoptions: 0 },
    { mediaKind: 'audio', placement: 'cell', expectedAdoptions: 0 },
  ] as const)('retains $mediaKind recovery placement $placement without another supplier attempt', async ({ mediaKind, placement, expectedAdoptions }) => {
    const f = fixture()
    f.prepare.mockResolvedValue({ ...prepared, mediaKind })
    Object.assign(f.run, { mediaKind })
    await f.service.start(request)
    f.getRecord()!.frozenInput = { ...prepared, mediaKind, ...(placement ? { resultPlacement: placement } : {}) }
    f.executionActionsFor.mockResolvedValue({ localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false })
    Object.assign(f.run, { status: 'failed', revision: 3, error: { recoveryAvailable: true } })
    const recovered = await f.service.recover({ commandId: 'command', target })
    expect(f.reconcile).toHaveBeenCalledTimes(1)
    expect(f.reconcile.mock.calls[0]?.[0]).toMatchObject({ sourceRunId: 'run' })
    f.materialize.mockResolvedValue({ versionId: 'recovered-candidate', cellId: target.cellId, origin: 'generation', text: 'Recovered body', createdAt: '2026-10-20T00:00:00.000Z', sourceRunId: f.run.id, sourceArtifactId: 'artifact' })
    f.getArtifacts.mockResolvedValue([{ id: 'artifact', runId: f.run.id, nodeId: f.run.nodeId, workflowId: f.run.workflowId, mediaKind } as GenerationArtifact])
    Object.assign(f.run, { status: 'succeeded', artifactIds: ['artifact'] })
    await f.service.get({ commandId: recovered.commandId, target })
    await f.service.recover({ commandId: recovered.commandId, target })
    expect(f.adopted).toHaveBeenCalledTimes(expectedAdoptions)
    expect(f.getAdoptedVersionId()).toBe(expectedAdoptions ? 'recovered-candidate' : undefined)
    expect(f.start).toHaveBeenCalledTimes(1)
    expect(f.reconcile).toHaveBeenCalledTimes(1)
    await f.service.dispose()
  })
  it('rejects a returned run from another cell', async () => {
    const f = fixture(); await f.service.start(request)
    Object.assign(f.run, { owner: { kind: 'storyboard', ...target, cellId: 'foreign' } })
    await expect(f.service.get({ commandId: 'command', target })).rejects.toMatchObject({ code: 'generation_owner_invalid' })
    await f.service.dispose()
  })
})
