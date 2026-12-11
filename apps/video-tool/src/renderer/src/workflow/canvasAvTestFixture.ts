import { createCanvasPrimaryWorkflow, type WorkflowDocument, type WorkflowEdge, type WorkflowNode } from '@hoodmagic/video-core'

const position = (x: number) => ({ x, y: 24 })
export const filmNodes = [
  { id: 'source', type: 'video_asset', position: position(0), data: { name: 'Source video', assetId: 'video', assetUrl: 'hoodmagic-media://artifact/video', namespace: 'hoodmagic', status: 'Active' } },
  { id: 'split', type: 'local_media_recipe', position: position(24), data: { name: 'Split source', recipe: { kind: 'separate_av' } } },
  { id: 'cut', type: 'edit_sequence', position: position(320), data: { name: 'Empty cut', sequence: { id: 'sequence', revision: 0, tracks: [{ id: 'picture', kind: 'video', clips: [] }] } } },
  { id: 'film', type: 'local_media_recipe', position: position(616), data: { name: 'Render timeline', recipe: { kind: 'render_sequence', width: 1920, height: 1080, frameRate: { numerator: 24, denominator: 1 } } } },
] satisfies WorkflowNode[]
export const filmLinks = [
  { id: 'source-split', sourceNodeId: 'source', sourceHandle: 'video', targetNodeId: 'split', targetHandle: 'localMedia', order: 0 },
  { id: 'cut-film', sourceNodeId: 'cut', sourceHandle: 'sequence', targetNodeId: 'film', targetHandle: 'localMedia', order: 0 },
] satisfies WorkflowEdge[]
export const filmRoutes = [
  { id: 'picture-route', sourceNodeId: 'split', sourceHandle: 'silentVideo', targetNodeId: 'cut', targetHandle: 'sequencePicture', order: 0 },
  { id: 'audio-route', sourceNodeId: 'split', sourceHandle: 'separatedAudio', targetNodeId: 'cut', targetHandle: 'sequenceAudio', order: 0 },
] satisfies WorkflowEdge[]
export const filmWorkflow: WorkflowDocument = {
  ...createCanvasPrimaryWorkflow('av-film-test'), revision: 7, nodes: filmNodes, edges: [...filmLinks, ...filmRoutes],
}
