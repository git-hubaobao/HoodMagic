import { describe, expect, it, vi } from 'vitest'
import { createCreativeGoalReader, type CreativeGoalReaderPorts } from './createCreativeGoalReader'
import type { GoalAdoptionSnapshot, GoalDeliverySnapshot, GoalNativeRef, GoalReadContext } from './CreativeGoalTypes'

const context: GoalReadContext = { projectId: 'project', sessionId: 'session', rootTurnId: 'root', hash: 'goal-hash', assessmentId: 'assessment' }
const deliveryRef: GoalNativeRef = { kind: 'generation_run', id: 'run', parentId: 'workflow', revision: 1 }
const targetRef: GoalNativeRef = { kind: 'canvas_node', id: 'node', parentId: 'workflow', revision: 2 }

function fixture() {
  let authorized = true
  let delivery: GoalDeliverySnapshot = { token: 'delivery-before', sourceOperationId: 'generation-operation', sourceRef: deliveryRef, nativeStates: [], proofs: [] }
  let adoption: GoalAdoptionSnapshot = { token: 'adoption-before', targetRef, selections: [] }
  const authorizeRead = vi.fn(async (_context: GoalReadContext, _ref: GoalNativeRef) => {
    if (!authorized) throw new Error('native_goal_read_permission_revoked')
  })
  const saveBarrier = vi.fn(async () => {})
  const readDelivery = vi.fn(async () => delivery)
  const readAdoption = vi.fn(async () => adoption)
  const unused = async (): Promise<never> => { throw new Error('unexpected_native_domain_read') }
  const ports: CreativeGoalReaderPorts = {
    authorizeRead, saveBarrier, readDelivery, readAdoption,
    workflow: unused, storyboard: unused, director: unused, animation: unused,
    text: unused, template: unused, resolveSourceOperation: unused, created: unused,
    readObservations: unused,
  }
  return {
    reader: createCreativeGoalReader(ports), authorizeRead, saveBarrier, readDelivery, readAdoption,
    revoke() { authorized = false },
    permit() { authorized = true },
    changeTokens() { delivery = { ...delivery, token: 'delivery-after' }; adoption = { ...adoption, token: 'adoption-after' } },
  }
}

describe('goal assessment rereads retain current Main read authorization', () => {
  it('rejects a revoked delivery permission before re-reading private native delivery facts', async () => {
    const f = fixture(), binding = { ref: deliveryRef, sourceOperationId: 'generation-operation' }
    const first = await f.reader.delivery(context, binding)
    expect(first.token).toBe('delivery-before')
    f.revoke()

    await expect(f.reader.versions(context, [{ key: 'delivery:generation-operation', token: first.token }])).rejects.toThrow('native_goal_read_permission_revoked')
    expect(f.authorizeRead).toHaveBeenCalledTimes(2)
    expect(f.authorizeRead).toHaveBeenNthCalledWith(2, context, deliveryRef)
    expect(f.readDelivery).toHaveBeenCalledTimes(1)
    expect(f.saveBarrier).not.toHaveBeenCalled()

    // The failed assessment consumes its ephemeral readers. Restoring authority
    // alone cannot reuse a proof from the failed assessment without a fresh read.
    f.permit()
    await expect(f.reader.versions(context, [{ key: 'delivery:generation-operation', token: first.token }])).rejects.toThrow('native_goal_version_reader_missing')
    expect(f.readDelivery).toHaveBeenCalledTimes(1)
  })

  it('rejects a revoked adoption permission before its save barrier or selection reread', async () => {
    const f = fixture(), first = await f.reader.adoption(context, targetRef)
    expect(first.token).toBe('adoption-before')
    expect(f.saveBarrier).toHaveBeenCalledTimes(1)
    f.revoke()

    await expect(f.reader.versions(context, [{ key: 'adoption:canvas_node:workflow:node', token: first.token }])).rejects.toThrow('native_goal_read_permission_revoked')
    expect(f.authorizeRead).toHaveBeenCalledTimes(2)
    expect(f.authorizeRead).toHaveBeenNthCalledWith(2, context, targetRef)
    expect(f.readAdoption).toHaveBeenCalledTimes(1)
    expect(f.saveBarrier).toHaveBeenCalledTimes(1)
  })

  it('rereads changed native tokens under retained authority and isolates assessment identities', async () => {
    const f = fixture()
    const firstDelivery = await f.reader.delivery(context, { ref: deliveryRef, sourceOperationId: 'generation-operation' })
    const firstAdoption = await f.reader.adoption(context, targetRef)
    const reads = [
      { key: 'delivery:generation-operation', token: firstDelivery.token },
      { key: 'adoption:canvas_node:workflow:node', token: firstAdoption.token },
    ]
    f.changeTokens()

    await expect(f.reader.versions({ ...context, assessmentId: 'another-assessment' }, reads)).rejects.toThrow('native_goal_version_reader_missing')
    expect(f.readDelivery).toHaveBeenCalledTimes(1)
    expect(f.readAdoption).toHaveBeenCalledTimes(1)
    await expect(f.reader.versions(context, reads)).resolves.toEqual({
      'delivery:generation-operation': 'delivery-after',
      'adoption:canvas_node:workflow:node': 'adoption-after',
    })
    expect(f.authorizeRead).toHaveBeenCalledTimes(4)
    expect(f.readDelivery).toHaveBeenCalledTimes(2)
    expect(f.readAdoption).toHaveBeenCalledTimes(2)
    expect(f.saveBarrier).toHaveBeenCalledTimes(2)
  })
})
