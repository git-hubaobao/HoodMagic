import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { VideoToolApi } from '../../../../../shared/video'

export type CanvasRunApi = Pick<VideoToolApi, 'preflightCanvasNodeGeneration' | 'startCanvasNodeGeneration'>

export type CanvasRunAutosave = Readonly<{
  flush: (workflow: WorkflowDocument) => Promise<WorkflowDocument>
  reportConflict: (error: unknown) => void
}>
