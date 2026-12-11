import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CreativeTarget } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeConversationArtifacts, creativeConversationArtifactLayout } from './CreativeConversationArtifacts'
import { CreativeConversationMessages } from './CreativeConversationMessages'

const workflow = (id: string, revision = 1): CreativeTarget => ({ kind: 'workflow', id, revision })
const node = (id: string, parentId?: string, revision = 1): CreativeTarget & { parentId?: string } => ({ kind: 'canvas_node', id, revision, ...(parentId ? { parentId } : {}) })
const task = (id: string): CreativeTarget => ({ kind: 'task', id })
const api = { creative: vi.fn() } as unknown as VideoToolApi
const render = (targets: readonly CreativeTarget[]) => renderToStaticMarkup(<CreativeConversationArtifacts targets={targets} api={api} projectId="P" language="en" onOpen={() => {}} />)

describe('conversation final native artifacts', () => {
  it('keeps one main Canvas card and retains its actual node and task references in closed disclosures', () => {
    const graph = workflow('graph'), nodes = [node('reference', 'graph'), node('prompt', 'graph'), node('generation', 'graph')], nativeTask = task('native-task')
    const layout = creativeConversationArtifactLayout([nativeTask, graph, ...nodes])
    expect(layout.results).toEqual([{ target: graph, nodes }]); expect(layout.tasks).toEqual([nativeTask])
    const html = render([nativeTask, graph, ...nodes])
    expect(html.match(/class="creative-artifact-card"/g)).toHaveLength(1)
    expect(html.match(/data-testid="creative-result-objects"/g)).toHaveLength(2)
    expect(html).toContain('Canvas nodes <span>(3)</span>'); expect(html).toContain('Workspace work <span>(1)</span>')
    expect(html).not.toContain('class="creative-artifact-locator"'); expect(api.creative).not.toHaveBeenCalled()
  })
  it('does not merge independent workflows, same-title tasks, documents or real media', () => {
    const first = workflow('first'), second = workflow('second'), tasks = [task('native-first'), task('unrelated-native')]
    const independent: CreativeTarget[] = [{ kind: 'document', id: 'script', revision: 2 }, { kind: 'library_entry', id: 'actual-image' }, { kind: 'generation_run', id: 'actual-video' }, { kind: 'image_task', id: 'chat-image' }, { kind: 'director_export', id: 'actual-render' }]
    const layout = creativeConversationArtifactLayout([...tasks, first, node('n1', 'first'), second, node('n2', 'second'), ...independent])
    expect(layout.results.map(result => result.target)).toEqual([first, second, ...independent]); expect(layout.tasks).toEqual(tasks)
    const html = render([...tasks, first, second, ...independent])
    expect(html.match(/data-object-id=/g)).toHaveLength(7)
    expect(html).toContain('class="creative-image-status" data-object-kind="image_task" data-object-id="chat-image"')
  })
  it('refines the unversioned create receipt to the unique captured apply revision without changing native references', () => {
    const created: CreativeTarget = { kind: 'workflow', id: 'actual-workflow' }, applied = workflow('actual-workflow'), nativeTask = task('actual-task')
    const nodes = [node('image-1', applied.id), node('node-1', applied.id), node('image-2', applied.id)]
    const refs = [nativeTask, created, applied, ...nodes], original = structuredClone(refs)
    for (const targets of [refs, [nativeTask, applied, created, ...nodes]]) {
      expect(creativeConversationArtifactLayout(targets)).toEqual({ results: [{ target: applied, nodes }], tasks: [nativeTask] })
      const html = render(targets)
      expect(html.match(/class="creative-artifact-card"/g)).toHaveLength(1)
      expect(html).toContain('data-object-revision="1"')
      expect(html).toContain('Canvas nodes <span>(3)</span>')
    }
    expect(refs).toEqual(original)
  })
  it('retains ambiguous concrete versions, different parent identities and unproven node ownership', () => {
    const created: CreativeTarget = { kind: 'workflow', id: 'same-graph' }, first = workflow('same-graph', 1), second = workflow('same-graph', 2)
    const captured = node('captured-node', first.id, 1), orphan = node('orphan'), otherKind: CreativeTarget = { kind: 'document', id: first.id }
    const versions = [created, first, second, captured, orphan, otherKind]
    expect(creativeConversationArtifactLayout(versions)).toEqual({ results: versions.map(target => ({ target, nodes: [] })), tasks: [] })
    const ownerA = { ...created, parentId: 'native-A' }, ownerB = { ...first, parentId: 'native-B' }
    expect(creativeConversationArtifactLayout([ownerA, ownerB, captured])).toEqual({ results: [ownerA, ownerB, captured].map(target => ({ target, nodes: [] })), tasks: [] })
    const exactOwnerA = { ...first, parentId: 'native-A' }
    expect(creativeConversationArtifactLayout([ownerA, exactOwnerA, orphan, otherKind])).toEqual({ results: [exactOwnerA, orphan, otherKind].map(target => ({ target, nodes: [] })), tasks: [] })
  })
  it('relates same-ID nodes only to their exact recorded parent, retaining orphan and ambiguous versions', () => {
    const first = workflow('first'), second = workflow('second'), firstNode = node('shared-id', 'first'), secondNode = node('shared-id', 'second'), orphan = node('orphan'), mismatch = node('old-node', 'first', 0)
    const layout = creativeConversationArtifactLayout([first, second, firstNode, secondNode, orphan, mismatch])
    expect(layout.results).toEqual([{ target: first, nodes: [firstNode] }, { target: second, nodes: [secondNode] }, { target: orphan, nodes: [] }, { target: mismatch, nodes: [] }])
    const unversioned = { kind: 'canvas_node', id: 'no-version', parentId: 'first' }
    const versions = creativeConversationArtifactLayout([first, workflow('first', 2), unversioned])
    expect(versions.results).toHaveLength(3); expect(versions.results.every(result => result.nodes.length === 0)).toBe(true)
  })
  it('keeps standalone tasks and nodes complete when no workflow relationship is supplied', () => {
    const targets = [task('standalone'), node('standalone-node')]
    expect(creativeConversationArtifactLayout(targets)).toEqual({ results: targets.map(target => ({ target, nodes: [] })), tasks: [] })
    expect(render(targets).match(/class="creative-artifact-card"/g)).toHaveLength(2)
  })
  it('preserves role, body, unknown activity and user input cards while compacting only the assistant results', () => {
    const targets = [task('task'), workflow('graph'), node('node', 'graph')], at = '2026-11-11T00:00:00Z'
    const html = renderToStaticMarkup(<CreativeConversationMessages messages={[{ id: 'input', role: 'user', text: 'Use this work', createdAt: at, refs: targets, turnId: 'turn' }, { id: 'answer', role: 'assistant', text: 'The editable workflow is ready.', createdAt: at, refs: targets, turnId: 'turn' }]} events={[{ projectId: 'P', sessionId: 'A', turnId: 'turn', sequence: 1, partId: 'unknown-original', type: 'tool_summary', state: 'reconciliation_required', messageEn: 'Check the original write' }]} sessionId="A" projectId="P" language="en" api={api} onCopy={() => {}} onSave={() => {}} onOpen={() => {}} />)
    expect(html).toContain('class="creative-message user"'); expect(html).toContain('class="creative-message assistant"')
    expect(html).toContain('The editable workflow is ready.'); expect(html).toContain('Needs reconciliation'); expect(html).toContain('Check the original write')
    expect(html.match(/class="creative-artifact-card"/g)).toHaveLength(4)
    expect(html).toContain('data-message-id="answer"'); expect(html).toContain('data-session-id="A" data-turn-id="turn"')
  })
})
