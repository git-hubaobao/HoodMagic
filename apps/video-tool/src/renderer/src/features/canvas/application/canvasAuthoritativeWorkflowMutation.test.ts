import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  adoptCanvasAuthoritativeWorkflow,
  performCanvasAuthoritativeWorkflowMutation,
  synchronizeCanvasAuthoritativeWorkflow,
} from './canvasAuthoritativeWorkflowMutation'

describe('Canvas authoritative workflow mutation coordination', () => {
  it('flushes pending local edits and gives the acknowledged revision to the Main mutation', async () => {
    const current = { ...createPrimaryWorkflow('workflow-1'), revision: 4 }
    const acknowledged = { ...current, revision: 5 }
    const order: string[] = []
    const mutate = vi.fn(async (base: typeof current) => {
      order.push(`mutate:${base.revision}`)
      return base.revision
    })

    const revision = await performCanvasAuthoritativeWorkflowMutation({
      currentWorkflow: current,
      flushWorkflow: async () => {
        order.push('flush')
        return acknowledged
      },
      mutate,
    })

    expect(revision).toBe(5)
    expect(mutate).toHaveBeenCalledWith(acknowledged)
    expect(order).toEqual(['flush', 'mutate:5'])
  })

  it('rejects a workflow switch instead of mutating the wrong Canvas', async () => {
    const current = createPrimaryWorkflow('workflow-1')
    const mutate = vi.fn()

    await expect(
      performCanvasAuthoritativeWorkflowMutation({
        currentWorkflow: current,
        flushWorkflow: async () => createPrimaryWorkflow('workflow-2'),
        mutate,
      }),
    ).rejects.toThrow('Canvas workflow changed')
    expect(mutate).not.toHaveBeenCalled()
  })

  it('advances both persistence coordinators only when the authoritative workflow is newer', () => {
    const workflow = { ...createPrimaryWorkflow('workflow-1'), revision: 7 }
    const reset = vi.fn()

    expect(synchronizeCanvasAuthoritativeWorkflow(workflow, { acceptRemote: () => true }, { reset })).toBe(true)
    expect(reset).toHaveBeenCalledWith(workflow)

    reset.mockClear()
    expect(synchronizeCanvasAuthoritativeWorkflow(workflow, { acceptRemote: () => false }, { reset })).toBe(false)
    expect(reset).not.toHaveBeenCalled()
  })

  it('synchronizes persistence before replacing the matching Canvas history projection', () => {
    const current = createPrimaryWorkflow('workflow-1')
    const authoritative = { ...current, revision: 1 }
    const history = { present: current, marker: 'kept' }
    const order: string[] = []
    const replace = vi.fn(() => order.push('replace'))
    const reconcile = vi.fn(() => order.push('reconcile'))

    expect(
      adoptCanvasAuthoritativeWorkflow(authoritative, {
        read: () => history,
        synchronize: () => order.push('synchronize'),
        replace,
        reconcile,
      }),
    ).toBe(true)
    expect(order).toEqual(['synchronize', 'replace', 'reconcile'])
    expect(replace).toHaveBeenCalledWith({ marker: 'kept', present: authoritative })
  })

  it('does not synchronize or replace a workflow belonging to another Canvas', () => {
    const current = createPrimaryWorkflow('workflow-1')
    const synchronize = vi.fn()
    const replace = vi.fn()
    const reconcile = vi.fn()

    expect(
      adoptCanvasAuthoritativeWorkflow(createPrimaryWorkflow('workflow-2'), {
        read: () => ({ present: current }),
        synchronize,
        replace,
        reconcile,
      }),
    ).toBe(false)
    expect(synchronize).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(reconcile).not.toHaveBeenCalled()
  })
})
