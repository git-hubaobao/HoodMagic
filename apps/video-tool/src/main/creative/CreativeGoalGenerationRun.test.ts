import { describe, expect, it, vi } from 'vitest'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { CreativeProjectService } from './CreativeProjectService'
import { createProductionCreativeGoalReader } from './createProductionCreativeGoalReader'

const context = { projectId: 'project', sessionId: 'session', rootTurnId: 'input', hash: 'goal' }
const sourceOperationId = 'canvas-submission'
const scope = { projectId: context.projectId, sessionId: context.sessionId, operationId: sourceOperationId }
const ref = { kind: 'generation_run', id: 'canvas-image-run', revision: 0 } as const
const receipt: CreativeToolReceipt = {
  ...scope, tool: 'canvas_generate', phase: 'accepted', targets: [], artifacts: [ref], readVersions: [], warnings: [], nextActions: [],
  result: { id: ref.id, status: 'accepted' },
}

function fixture(status: string, overrides: { id?: string; commandId?: string; error?: { code: string } } = {}) {
  const projects = {
    get: async () => ({ id: sourceOperationId, projectId: scope.projectId, revision: 1, value: { phase: 'completed', tool: receipt.tool, scope, receipt } }),
    requireProject: async () => {}, session: async () => ({ projectId: scope.projectId }),
  } as unknown as CreativeProjectService
  const getGenerationRun = vi.fn(async () => ({ id: ref.id, commandId: sourceOperationId, status, ...overrides }))
  const collect = vi.fn(async () => ({ ...receipt, tool: 'delivery_collect', result: { proofs: [{ ref, state: 'accepted' }] } }))
  const forbidden = async (): Promise<never> => { throw Error('unexpected operation') }
  const authorizeRead = vi.fn(async () => {})
  const reader = createProductionCreativeGoalReader({
    projects, ports: { getGenerationRun }, animation: {} as never, authorizeRead, saveBarrier: forbidden,
    verifier: { verify: forbidden, aggregate: forbidden, collect },
  })
  return { read: () => reader.delivery(context, { ref, sourceOperationId }), authorizeRead, getGenerationRun, collect }
}

describe('Canvas generation goal progress during receipt binding', () => {
  it.each(['prepared', 'submitting', 'finalizing'])('keeps %s pending on the original submission', async status => {
    const f = fixture(status)
    await expect(f.read()).resolves.toMatchObject({ sourceOperationId, sourceRef: ref, nativeStates: [{ ref, state: 'running' }], proofs: [{ ref, state: 'accepted' }] })
    expect(f.authorizeRead).toHaveBeenCalledWith(context, ref)
    expect(f.getGenerationRun).toHaveBeenCalledWith({ runId: ref.id, scope })
    expect(f.collect).toHaveBeenCalledTimes(1)
  })

  it('preserves an unknown provider outcome even during submission', async () => {
    await expect(fixture('submitting', { error: { code: 'submission_unknown' } }).read())
      .resolves.toMatchObject({ nativeStates: [{ ref, state: 'outcome_unknown' }] })
  })

  it.each([
    ['prepared', { id: 'other-run' }, 'native_goal_terminal_identity_changed'],
    ['submitting', { commandId: 'other-command' }, 'native_goal_run_original_command_changed'],
    ['unrecognized', {}, 'native_goal_terminal_state_unsupported'],
  ] as const)('rejects %s with invalid identity or status before collection', async (status, overrides, reason) => {
    const f = fixture(status, overrides)
    await expect(f.read()).rejects.toThrow(reason)
    expect(f.collect).not.toHaveBeenCalled()
  })
})
