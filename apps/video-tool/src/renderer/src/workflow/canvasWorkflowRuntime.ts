import type { WorkflowNode } from '@hoodmagic/video-core'
import { useCallback, useEffect, useRef } from 'react'

import type {
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../shared/video'
import { useWorkflowRuntime } from './useWorkflowRuntime'
import {
  projectImageGenerationView,
  projectTextGenerationView,
  projectVideoGenerationView,
} from './workflowRuntimeProjection'
import type { WorkflowRuntimeState } from './workflowRuntimeState'

type TextViews = ReadonlyMap<string, TextGenerationNodeViewDto>
type ImageViews = ReadonlyMap<string, ImageGenerationNodeViewDto>
type VideoViews = ReadonlyMap<string, VideoGenerationNodeViewDto>
type TextViewEntries = readonly (readonly [string, TextGenerationNodeViewDto])[]
type ImageViewEntries = readonly (readonly [string, ImageGenerationNodeViewDto])[]
type VideoViewEntries = readonly (readonly [string, VideoGenerationNodeViewDto])[]

export type CanvasWorkflowRuntimeViewsOptions = Readonly<{
  workflowId: string
  nodes: readonly WorkflowNode[]
  setTextViews: (update: (current: TextViews) => TextViews) => void
  setImageViews: (update: (current: ImageViews) => ImageViews) => void
  setVideoViews: (update: (current: VideoViews) => VideoViews) => void
}>

export type CanvasWorkflowRuntimeViews = Readonly<{
  runtimeState: WorkflowRuntimeState
  projectLoadedTextViews: (nodeIds: readonly string[], entries: TextViewEntries) => TextViews
  projectLoadedImageViews: (nodeIds: readonly string[], entries: ImageViewEntries) => ImageViews
  projectLoadedVideoViews: (nodeIds: readonly string[], entries: VideoViewEntries) => VideoViews
}>

const textNodeIds = (nodes: readonly WorkflowNode[]): readonly string[] =>
  nodes.filter((node) => node.type === 'text_generation').map((node) => node.id)

const imageNodeIds = (nodes: readonly WorkflowNode[]): readonly string[] =>
  nodes.filter((node) => node.type === 'image_generation').map((node) => node.id)

const videoNodeIds = (nodes: readonly WorkflowNode[]): readonly string[] =>
  nodes.filter((node) => node.type === 'video_generation').map((node) => node.id)

export const useCanvasWorkflowRuntimeViews = (
  options: CanvasWorkflowRuntimeViewsOptions,
): CanvasWorkflowRuntimeViews => {
  const { state: runtimeState } = useWorkflowRuntime(options.workflowId)
  const runtimeStateRef = useRef(runtimeState)
  runtimeStateRef.current = runtimeState

  const projectLoadedTextViews = useCallback((nodeIds: readonly string[], entries: TextViewEntries): TextViews => {
    const loaded = new Map(entries)
    const state = runtimeStateRef.current
    if (state.status !== 'ready') return loaded
    return new Map(nodeIds.map((nodeId) => [nodeId, projectTextGenerationView(state, nodeId, loaded.get(nodeId))]))
  }, [])

  const projectLoadedImageViews = useCallback((nodeIds: readonly string[], entries: ImageViewEntries): ImageViews => {
    const loaded = new Map(entries)
    const state = runtimeStateRef.current
    if (state.status !== 'ready') return loaded
    return new Map(nodeIds.map((nodeId) => [nodeId, projectImageGenerationView(state, nodeId, loaded.get(nodeId))]))
  }, [])

  const projectLoadedVideoViews = useCallback((nodeIds: readonly string[], entries: VideoViewEntries): VideoViews => {
    const loaded = new Map(entries)
    const state = runtimeStateRef.current
    if (state.status !== 'ready') return loaded
    return new Map(nodeIds.map((nodeId) => [nodeId, projectVideoGenerationView(state, nodeId, loaded.get(nodeId))]))
  }, [])

  useEffect(() => {
    if (runtimeState.status !== 'ready') return
    const currentTextNodeIds = textNodeIds(options.nodes)
    const currentImageNodeIds = imageNodeIds(options.nodes)
    const currentVideoNodeIds = videoNodeIds(options.nodes)
    options.setTextViews(
      (current) =>
        new Map(
          currentTextNodeIds.map((nodeId) => [
            nodeId,
            projectTextGenerationView(runtimeState, nodeId, current.get(nodeId)),
          ]),
        ),
    )
    options.setImageViews(
      (current) =>
        new Map(
          currentImageNodeIds.map((nodeId) => [
            nodeId,
            projectImageGenerationView(runtimeState, nodeId, current.get(nodeId)),
          ]),
        ),
    )
    options.setVideoViews(
      (current) =>
        new Map(
          currentVideoNodeIds.map((nodeId) => [
            nodeId,
            projectVideoGenerationView(runtimeState, nodeId, current.get(nodeId)),
          ]),
        ),
    )
  }, [options.nodes, options.setImageViews, options.setTextViews, options.setVideoViews, runtimeState])

  return Object.freeze({ runtimeState, projectLoadedTextViews, projectLoadedImageViews, projectLoadedVideoViews })
}
