import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { filmWorkflow } from '../../workflow/canvasAvTestFixture'
import { resolveSequenceTemplateSelection } from './resolveSequenceTemplateSelection'

const at = { x: 0, y: 0 }
const graph: WorkflowDocument = { ...createCanvasPrimaryWorkflow('recipe'), nodes: [
  { id: 'edit', type: 'edit_sequence', position: at, data: { name: 'Edit', sequence: { id: 'seq', revision: 0, tracks: [] } } },
  { id: 'other', type: 'edit_sequence', position: at, data: { name: 'Other', sequence: { id: 'other-seq', revision: 0, tracks: [] } } },
  { id: 'render', type: 'local_media_recipe', position: at, data: { name: 'Export', recipe: { kind: 'render_sequence', width: 640,
    height: 360, frameRate: { numerator: 24, denominator: 1 } } } },
  { id: 'frame', type: 'local_media_recipe', position: at, data: { name: 'Frame', recipe: { kind: 'extract_frame', frame: { mode: 'first' } } } },
], edges: [{ id: 'render-in', sourceNodeId: 'edit', sourceHandle: 'sequence', targetNodeId: 'render', targetHandle: 'localMedia', order: 0 }] }

describe('recipe capture target', () => {
  it('uses a selected render output and implicitly includes its linked timeline', () => {
    expect(resolveSequenceTemplateSelection(graph, ['render'])).toEqual({ outputNodeId: 'edit', nodeIds: ['render', 'edit'] })
    expect(resolveSequenceTemplateSelection(graph, ['edit', 'render'])).toEqual({ outputNodeId: 'edit', nodeIds: ['edit', 'render'] })
    expect(resolveSequenceTemplateSelection(graph, ['edit'])).toEqual({ outputNodeId: 'edit', nodeIds: ['edit'] })
  })
  it('selects an adopted timeline through the timeline or a linked named render and accepts its selected splitter', () => {
    const adopted: WorkflowDocument = { ...filmWorkflow, nodes: filmWorkflow.nodes.map(node => node.type === 'edit_sequence'
      ? { ...node, data: { ...node.data, sequence: { ...node.data.sequence, tracks: [{ id: 'picture', kind: 'video', clips: [{
        id: 'adopted', startMs: 2000, inMs: 2000, outMs: 5000, muted: true,
        source: { nodeId: 'split', assetId: 'original', contentHash: 'a'.repeat(64), durationMs: 6000,
          output: { port: 'silentVideo', operationId: 'adoption' } },
      }] }] } } } : node) }
    expect(resolveSequenceTemplateSelection(adopted, ['cut'])).toEqual({ outputNodeId: 'cut', nodeIds: ['cut'] })
    expect(resolveSequenceTemplateSelection(adopted, ['film'])).toEqual({ outputNodeId: 'cut', nodeIds: ['film', 'cut'] })
    expect(resolveSequenceTemplateSelection(adopted, ['split', 'film'])).toEqual({ outputNodeId: 'cut', nodeIds: ['split', 'film', 'cut'] })
    expect(resolveSequenceTemplateSelection(filmWorkflow, ['split', 'film'])).toBeUndefined()
  })
  it('does not substitute another timeline, invent links or silently drop selected processing steps', () => {
    expect(resolveSequenceTemplateSelection(graph, ['other', 'render'])).toBeUndefined()
    expect(resolveSequenceTemplateSelection(graph, ['edit', 'other'])).toBeUndefined()
    expect(resolveSequenceTemplateSelection(graph, ['edit', 'frame'])).toBeUndefined()
    expect(resolveSequenceTemplateSelection({ ...graph, edges: [] }, ['render'])).toBeUndefined()
  })
})
