import { StoryboardSourceWorkflowNode } from '../../features/canvas/storyboard/StoryboardSourceWorkflowNode'
import { LocalMediaRecipeNode } from '../../features/canvas/components/LocalMediaRecipeNode'
import { SequenceNode } from '../../features/canvas/components/SequenceNode'
import { CompatibilityWorkflowNode } from './CompatibilityWorkflowNode'
import type { NodeTypes } from '@xyflow/react'
import { ImportedResultWorkflowNode } from '../../features/projects/ImportedResultWorkflowNode'
import { AudioGenerationWorkflowNode, AudioResultWorkflowNode } from './AudioWorkflowNodes'
import { TextGenerationWorkflowNode } from './TextGenerationWorkflowNode'
import {
  AudioAssetWorkflowNode,
  ImageAssetWorkflowNode,
  ImageGenerationWorkflowNode,
  ImageResultWorkflowNode,
  PromptWorkflowNode,
  VideoAssetWorkflowNode,
  VideoGenerationWorkflowNode,
  VideoResultWorkflowNode,
} from './WorkflowNodes'

export const canvasNodeTypes = {
  edit_sequence: SequenceNode,
  local_media_recipe: LocalMediaRecipeNode,
  storyboard_source: StoryboardSourceWorkflowNode,
  compatibility: CompatibilityWorkflowNode,
  imported_result: ImportedResultWorkflowNode,
  image_asset: ImageAssetWorkflowNode,
  video_asset: VideoAssetWorkflowNode,
  audio_asset: AudioAssetWorkflowNode,
  prompt: PromptWorkflowNode,
  text_generation: TextGenerationWorkflowNode,
  audio_generation: AudioGenerationWorkflowNode,
  audio_result: AudioResultWorkflowNode,
  video_generation: VideoGenerationWorkflowNode,
  video_result: VideoResultWorkflowNode,
  image_generation: ImageGenerationWorkflowNode,
  image_result: ImageResultWorkflowNode,
} satisfies NodeTypes
