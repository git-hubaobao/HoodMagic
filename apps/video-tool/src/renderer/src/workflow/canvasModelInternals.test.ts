import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { hasSameWorkflowPersistedContent } from './canvasModelInternals'

const sortedRoundtrip = <T>(value: T): T =>
  JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
        : item,
    ),
  )

describe('Canvas persisted intent equality', () => {
  it('accepts the canonical-sorted publication roundtrip as the same persisted graph', () => {
    const saved = createPrimaryWorkflow('recovery-roundtrip', '2026-10-05T07:58:40.836Z')
    const publication = sortedRoundtrip(saved)
    expect(JSON.stringify(publication.nodes)).not.toBe(JSON.stringify(saved.nodes))
    expect(JSON.stringify(publication.edges)).not.toBe(JSON.stringify(saved.edges))
    expect(hasSameWorkflowPersistedContent(publication, saved)).toBe(true)
  })

  it('does not treat server-owned revision and command receipts as editable intent', () => {
    const saved = createPrimaryWorkflow('recovery-metadata', '2026-10-05T07:58:40.836Z')
    const acknowledged: WorkflowDocument = {
      ...structuredClone(saved),
      revision: 6,
      updatedAt: '2026-10-05T07:58:43.662Z',
      appliedCanvasCommands: [
        {
          commandId: 'published-command',
          graphRevision: 6,
          changedNodeIds: ['video-1'],
          changedEdgeIds: [],
          appliedAt: '2026-10-05T07:58:43.662Z',
        },
      ],
    }
    expect(hasSameWorkflowPersistedContent(acknowledged, saved)).toBe(true)
  })

  it.each([
    [
      'identity',
      (draft: WorkflowDocument) => {
        draft.projectId = 'other-canvas'
      },
    ],
    [
      'name',
      (draft: WorkflowDocument) => {
        draft.name = 'Unsaved title'
      },
    ],
    [
      'prompt',
      (draft: WorkflowDocument) => {
        const node = draft.nodes[0]!
        if (node.type === 'prompt') node.data.text = 'Unsaved prompt'
      },
    ],
    [
      'position',
      (draft: WorkflowDocument) => {
        draft.nodes[0]!.position.x += 1
      },
    ],
    [
      'edge',
      (draft: WorkflowDocument) => {
        draft.edges[0]!.order = 1
      },
    ],
    [
      'group',
      (draft: WorkflowDocument) => {
        draft.groups = [{ id: 'unsaved-group', name: 'Unsaved group' }]
      },
    ],
    [
      'V1 selection',
      (draft: WorkflowDocument) => {
        const node = draft.nodes[1]!
        if (node.type === 'video_generation') node.data.selectedRunId = 'another-V1'
      },
    ],
    [
      'array order',
      (draft: WorkflowDocument) => {
        draft.nodes.reverse()
      },
    ],
    [
      'explicit field',
      (draft: WorkflowDocument) => {
        const node = draft.nodes[1]!
        if (node.type === 'video_generation') node.data.seed = 0
      },
    ],
  ] as const)('keeps %s differences significant', (_label, change) => {
    const saved = createPrimaryWorkflow('recovery-dirty', '2026-10-05T07:58:40.836Z')
    const draft = sortedRoundtrip(saved)
    change(draft)
    expect(hasSameWorkflowPersistedContent(draft, saved)).toBe(false)
  })
})
