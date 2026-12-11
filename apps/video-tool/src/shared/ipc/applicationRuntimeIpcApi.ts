import type { CanvasCommandIpcApi } from './canvasCommands'
import type { CanvasLocalMediaIpcApi } from './canvasLocalMedia'
import type { WorkflowInstanceIpcApi } from './workflowInstance'
import type { CanvasMaterialMentionIpcApi, CanvasNodeGenerationIpcApi } from './canvasNodeGeneration'
import type { CanvasRuntimeViewsIpcApi } from './canvasRuntimeViews'
import type { DiagnosticsIpcApi } from './diagnostics'
import type { GenerationStorageMaintenanceIpcApi } from './generationStorageMaintenance'
import type { WorkflowRuntimeIpcApi } from './workflowRuntime'

export type ApplicationRuntimeIpcApi = DiagnosticsIpcApi &
  GenerationStorageMaintenanceIpcApi &
  CanvasCommandIpcApi &
  CanvasLocalMediaIpcApi &
  WorkflowInstanceIpcApi &
  WorkflowRuntimeIpcApi &
  CanvasNodeGenerationIpcApi &
  CanvasMaterialMentionIpcApi &
  CanvasRuntimeViewsIpcApi
