import type { WorkflowImageEditorSource, WorkflowImageInvocationInput } from '@hoodmagic/video-core'
import type { DirectorVector3, DirectorQuaternion, DirectorCameraKeyframe, DirectorPositionKeyframe } from '../workbench/director'
import type { AnimationTransform, AnimationKeyframe } from '../animation/contracts'
import type { CreativeObjectRef } from './tools'

/** Public finite goal proposal. Main owns confirmation, binding and evaluation. */
export type GoalNativeRef = Readonly<{
  kind: CreativeObjectRef['kind'] | 'storyboard_cell' | 'animation_render'
  id: string; parentId?: string; revision?: number
}>
export type GoalSlot = Readonly<{
  id: string; kind: GoalNativeRef['kind']; source: 'existing' | 'created'; ref?: GoalNativeRef
}>
export type GoalSlotBinding = Readonly<{
  ref: GoalNativeRef; sourceOperationId?: string; creationOrdinal?: number
}>
export type GoalNodeData = Readonly<Partial<{
  text: string; prompt: string; documentText: string; functionMode: 'generate' | 'image_editor' | 'video_editor' | 'video_extender'
  providerProfileId: string; modelConfigId: string; size: string; quality: string; outputFormat: string
  count: number; duration: number; ratio: string; resolution: string; generateAudio: boolean
  generationMode: string; assetId: string
  imageEditorSource: WorkflowImageEditorSource; invocationInputs: readonly WorkflowImageInvocationInput[]
}>>
export type GoalRequirement = Readonly<{ id: string }> & (
  | Readonly<{ kind: 'canvas_graph'; targetSlot: string; exact: boolean
      nodes: readonly Readonly<{ key: string; type: string; data: GoalNodeData }>[]
      edges: readonly Readonly<{ source: string; sourceHandle: string; target: string; targetHandle: string; order: number }>[] }>
  | Readonly<{ kind: 'storyboard_grid'; targetSlot: string; rowCount: number
      columns: readonly Readonly<{ kind: string; bindingKind: string; bindingRole?: string }>[]
      cells: readonly Readonly<{ row: number; column: number; valueKind: string; text?: string; scalar?: string | number | boolean | null
        draft?: Readonly<{ prompt: string; mode?: string; modelConfigId?: string }> }>[] }>
  | Readonly<{ kind: 'director_structure'; targetSlot: string; fps: 24 | 30; frameCount: number
      objects: readonly Readonly<{ kind: string; visible: boolean; position: DirectorVector3; quaternion: DirectorQuaternion; scale: DirectorVector3; positionKeys: readonly DirectorPositionKeyframe[] }>[]
      cameras: readonly Readonly<{ keyframes: readonly DirectorCameraKeyframe[] }>[]
      shots: readonly Readonly<{ cameraIndex: number; firstFrame: number; lastFrame: number }>[] }>
  | Readonly<{ kind: 'photocraft_structure'; targetSlot: string; width: number; height: number
      lastEdit?: import('../photo-editor').PhotoEdit['type'] | 'library' | 'place'; layers: readonly Partial<import('../photo-editor').PhotoLayer>[] }>
  | Readonly<{ kind: 'animation_structure'; targetSlot: string; width: number; height: number; fps: number; frameCount: number
      layers: readonly Readonly<{ kind: string; text?: string; visible: boolean; startFrame: number; endFrame: number
        transform: AnimationTransform; assetSha256?: string
        keyframes: Readonly<Partial<Record<'x' | 'y' | 'scale' | 'rotation' | 'opacity', readonly AnimationKeyframe[]>>> }>[]
      audio: readonly Readonly<{ startFrame: number; durationFrames: number; trimStartSeconds: number; volume: number; assetSha256: string }>[] }>
  | Readonly<{ kind: 'text_exact'; targetSlot: string; text: string }>
  | Readonly<{ kind: 'task_terminal'; sourceSlot: string }>
  | Readonly<{ kind: 'originals'; sourceSlot: string; count: number }>
  | Readonly<{ kind: 'adopted'; sourceSlot: string; candidateIndex: number; targetSlot: string }>
  | Readonly<{ kind: 'observed'; sourceSlot: string; candidateIndex: number
      modality: 'image' | 'video_frames' | 'audio'; review: 'model'
      frameTimesMs?: readonly number[] }>
)
export type GoalProposal = Readonly<{
  purpose: 'goal_proposal'; intent: 'discussion' | 'native'; slots: readonly GoalSlot[]; requirements: readonly GoalRequirement[]
}>
export type GoalRef = Readonly<{ rootTurnId: string; hash: string; generation: number }>
export type GoalScope = GoalRef & Readonly<{ requirementIds: readonly string[] }>
