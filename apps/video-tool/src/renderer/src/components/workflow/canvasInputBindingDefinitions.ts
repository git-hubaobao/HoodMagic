import type { AssetType, WorkflowTargetHandle } from '@hoodmagic/video-core'

export const canvasInputBindingDefinitions = [
  { mediaType: 'Image', targetHandle: 'referenceImages' },
  { mediaType: 'Video', targetHandle: 'referenceVideos' },
  { mediaType: 'Audio', targetHandle: 'referenceAudios' },
] as const satisfies readonly Readonly<{
  mediaType: AssetType
  targetHandle: WorkflowTargetHandle
}>[]
