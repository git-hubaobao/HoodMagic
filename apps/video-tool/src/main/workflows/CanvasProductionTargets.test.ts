import { expect, it } from 'vitest'
import { productionTargetOutputs } from './CanvasProductionOutputs'
import type { CanvasProductionStep } from './CanvasProductionPlan'

function image(nodeId: string, digest: string): CanvasProductionStep {
  return {
    nodeId, mediaKind: 'image', action: 'generate', role: 'generation', goal: 'Independent image', fingerprint: nodeId,
    target: { kind: 'canvas_node', id: nodeId }, state: 'succeeded',
    outputs: [{ nodeId, port: 'image', operationId: 'collect-' + nodeId, ref: { kind: 'generation_run', id: 'run-' + nodeId }, contentHash: digest.repeat(64) }],
  }
}

it('requires a complete, distinct original from each requested image node in plan order', () => {
  const a = image('a', '1'), b = image('b', '2')
  const check = (...steps: CanvasProductionStep[]) => productionTargetOutputs({ targets: ['b', 'a'], steps })
  expect(check(a, b)).toEqual([...a.outputs, ...b.outputs])
  expect(check(a)).toEqual([])
  expect(check(a, { ...b, outputs: [] })).toEqual([])
  expect(check(a, { ...b, state: 'failed' })).toEqual([])
  expect(check(a, image('b', '1'))).toEqual([])
  expect(check(a, image('b', ''))).toEqual([])
  expect(check(a, { ...b, outputs: a.outputs })).toEqual([])
})
