import type { AudioGenerationNodeViewDto } from '../../../../shared/video'
import type { AudioGenerationNodePatch, WorkflowAudioModelOption } from './audioGenerationController'

export type AudioWorkflowNodeActions = Readonly<{
  views: ReadonlyMap<string, AudioGenerationNodeViewDto>
  enabled: boolean
  availabilityReason?: 'available' | 'configuration_required' | 'feature_disabled'
  modelOptions: readonly WorkflowAudioModelOption[]
  onUpdate(nodeId: string, patch: AudioGenerationNodePatch): void
  onCancel(nodeId: string): void | Promise<void>
  onRecover?(nodeId: string): void | Promise<void>
  onRetry(nodeId: string): void | Promise<void>
}>
