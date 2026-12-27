/** Static native capabilities, not a loader. No paths, renderer code or network grants. */
export const canvasPlugins = [
  { pluginId: 'storyboard', schemaVersion: 1, editorKey: 'storyboard', nodeType: 'storyboard_source', inputs: ['image','video','text'], outputs: ['shot','image','video'], permissions: ['document','media','canvas'] },
  { pluginId: 'editing', schemaVersion: 1, editorKey: 'videoEditing', nodeType: 'edit_sequence', inputs: ['image','video','audio','text'], outputs: ['video'], permissions: ['document','media','canvas'] },
  { pluginId: 'director', schemaVersion: 1, editorKey: 'director', nodeType: 'director_stage', inputs: ['image'], outputs: ['image','video'], permissions: ['document','media','canvas'] },
  { pluginId: 'photocraft', schemaVersion: 1, editorKey: 'photocraft', nodeType: 'photocraft_source', inputs: ['image'], outputs: ['image'], permissions: ['document','media','canvas'] },
  { pluginId: 'animation', schemaVersion: 1, editorKey: 'animation', nodeType: 'animation_source', inputs: ['image','audio'], outputs: ['image','video'], permissions: ['document','media','canvas'] },
] as const
export type PluginId = typeof canvasPlugins[number]['pluginId']
export type PluginDocument = Readonly<{ pluginId: PluginId; id: string; title: string; revision: number; attachable: boolean; preview?: string; graphRevision?: number; boardId?: string; nodeId?: string }>
export type PluginBoard = Readonly<{ id: string; title: string; revision: number }>
export type PluginCatalog = Readonly<{
  project?: { id: string; title: string }
  activeBoardId?: string
  available: readonly PluginId[]
  unavailable?: readonly PluginId[]
  documents: readonly PluginDocument[]
  boards: readonly PluginBoard[]
}>
export type PluginRequest = { type: 'canvasPlugin'; localSessionId?: string } & (
  | { action: 'list' }
  | { action: 'createBoard'; operationId: string; title: string }
  | { action: 'create'; pluginId: PluginId; operationId: string; title: string; boardId?: string; expectedGraphRevision?: number }
  | { action: 'read'; pluginId: PluginId; id: string }
  | { action: 'attach'; pluginId: PluginId; id: string; expectedRevision: number; boardId: string; expectedGraphRevision: number; operationId: string }
)

/** An adoption can only be reversed using the original native request. Main
 * derives both the permanent node and the exact post-publication revision. */
export type UndoPluginAdoption = {type: 'undoPluginAdoption'} & (
  | {pluginId: 'director'; request: import('../workbench/director').DirectorReferenceTarget}
  | {pluginId: 'animation'; request: import('../animation/adoption').AnimationAdoptionRequest}
)
