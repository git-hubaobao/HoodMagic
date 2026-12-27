import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('creates a PhotoEditor source once at the pointer, guards the current board and resumes an incomplete attachment', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'photocraft-node', width: 800, height: 640,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useCanvasSourceCreation } from '/src/renderer/src/features/canvas/hooks/useCanvasSourceCreation.ts'
import { assertAudit as check, runRendererAudit } from '/src/test-support/rendererAuditClient.ts'

const ref = current => ({ current })
const board = { id: 'board', projectId: 'owner', nodes: [], edges: [], groups: [] }
const foundation = {
  historyRef: ref({ present: board }), persistenceRef: ref({ status: 'saved' }),
  mountedRef: ref(true), reloadingRef: ref(false), selectionInFlightRef: ref(false), languageRef: ref('zh'),
}
const requests = [], commits = [], errors = []
let create, complete
const props = {
  api: { photoEditor: { create: input => new Promise(resolve => { requests.push(input); complete = resolve }) } },
  onError: message => errors.push(message),
}
function Surface() {
  create = useCanvasSourceCreation('photocraft', props, foundation, (next, operations) => {
    commits.push({ next, operations })
    return true
  })
  return null
}
const root = createRoot(document.body.appendChild(document.createElement('main')))
runRendererAudit(async () => {
  flushSync(() => root.render(h(Surface)))
  const point = { x: 300, y: -42 }
  const original = { id: 'original', title: 'Poster', revision: 5, preview: 'redacted', layers: [] }
  const delayed = create(point)
  await create(point)
  check(requests.length === 1, 'No duplicate in-flight creation')
  foundation.persistenceRef.current.status = 'conflict'
  complete(original)
  await delayed
  check(errors.length === 1 && commits.length === 0, 'Conflict must stop attachment')
  foundation.persistenceRef.current.status = 'saved'
  const retry = create(point)
  check(requests[0].operationId === requests[1].operationId, 'Retry reused the original request')
  complete(original)
  await retry
  const stale = create(point)
  check(requests[2].operationId !== requests[1].operationId, 'Fresh creation cannot reuse a successful request')
  foundation.historyRef.current.present = { ...board, id: 'other' }
  complete(original)
  await stale
  check(commits.length === 1 && commits[0].operations[0].nodes[0] === commits[0].next.nodes[0], 'No cross-board commits')
  root.unmount()
  return commits[0].operations
})`,
  })
  expect(result).toEqual([{ type: 'add_nodes', nodes: [{
    type: 'photocraft_source', position: { x: 300, y: -42 }, id: expect.stringMatching(/^draft-photocraft-/),
    data: { documentId: 'original', label: 'Poster', sourceRevision: 5 },
  }] }])
}, 90_000)
