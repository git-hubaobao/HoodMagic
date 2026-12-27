import { storyboardRowIdFromHandle } from '@hoodmagic/video-core'
import { connectStoryboardCanvasRow } from '../../../workflow/storyboardCanvasConnections'
import { canvasVideoDerivedModel } from './canvasVideoDerivedModel'
import { canvasVideoSourceArtifact } from './canvasVideoSourceArtifact'
import type { VideoGenerationNodeViewDto } from '../../../../../shared/video'
import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import type { CanvasVideoDefaults } from '../CanvasVideoDefaults'
import {
  findReadyRuntimeCatalogModel,
  flattenReadyRuntimeCatalogModels,
  runtimeCatalogDefaultModelId,
  runtimeCatalogVideoCapabilities,
} from '../../../media/mediaCatalogModel'
import {
  type CanvasPoint,
  type CanvasPortCreationKind,
  canvasSourceHandleForNode,
  nodePositionForAnchor,
  portCreateOptionsFor,
  portCreateDisabledReasonsFor,
} from '../../../workflow/canvasCommandModel'
import {
  type AudioGenerationDefaults,
  addAudioGenerationNode,
  addImageGenerationNode,
  addTextGenerationNode,
  addVideoGenerationNode,
  connectWorkflowNodes,
} from '../../../workflow/canvasModel'
import { PORT_TARGET_HANDLE_BY_SOURCE } from '../../../workflow/canvasWorkflowLoader'
import { canvasImageDefaults } from '../../../../../shared/nativeTools/canvasDefaults'
import type { ImageCreationPreferences } from '../../../../../shared/imageCreationPreferences'
import { audioPortDestinationModel } from '../../../workflow/canvasAudioPortPolicy'
import { textPortDestinationModel } from '../../../workflow/canvasTextPortPolicy'

type StandardPortCreationKind = Exclude<CanvasPortCreationKind, 'image_editor' | 'video_editor' | 'video_extender'>

type CanvasPortCreationIntent = Readonly<{
  originNodeId: string
  handleId?: string
  handleType: 'source' | 'target'
  flowPoint: CanvasPoint
}>

type CreateCanvasPortNodeOptions = Readonly<{
  videoGenerationViews?: ReadonlyMap<string, VideoGenerationNodeViewDto>
  audioDefaults: AudioGenerationDefaults | undefined
  historicalRunNodeIds: ReadonlySet<string>
  intent: CanvasPortCreationIntent
  kind: StandardPortCreationKind
  language: 'en' | 'zh'
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  imagePreferences?: ImageCreationPreferences | undefined
  videoDefaults: CanvasVideoDefaults
  workflow: WorkflowDocument
}>

export type CreatedCanvasPortNode = Readonly<{
  createdNodeId: string
  workflow: WorkflowDocument
}>

export const createCanvasPortNode = ({
  audioDefaults,
  videoGenerationViews,
  historicalRunNodeIds,
  intent,
  kind,
  providerRuntimeCatalog,
  imagePreferences,
  videoDefaults,
  workflow,
}: CreateCanvasPortNodeOptions): CreatedCanvasPortNode | undefined => {
  const origin = workflow.nodes.find((node) => node.id === intent.originNodeId)
  const audioContext = { catalog: providerRuntimeCatalog, workflow }
  if (!origin || !portCreateOptionsFor(origin, intent.handleType, audioContext).includes(kind)) return undefined
  if (portCreateDisabledReasonsFor(origin, intent.handleType, audioContext, 'en')[kind]) return undefined
  const positionKind = kind === 'text' ? 'prompt' : kind === 'video' || kind === 'audio' ? 'video' : 'image'
  const position = nodePositionForAnchor(positionKind, intent.flowPoint)
  let next: WorkflowDocument
  if (kind === 'text') {
    const enabled = flattenReadyRuntimeCatalogModels(providerRuntimeCatalog, 'text', 'canvas')
    const sourceMedia = intent.handleType === 'source' ? canvasSourceHandleForNode(origin) : undefined
    const capable = sourceMedia && sourceMedia !== 'text' ? textPortDestinationModel(audioContext, sourceMedia) : undefined
    const selected =
      findReadyRuntimeCatalogModel(
        providerRuntimeCatalog,
        runtimeCatalogDefaultModelId(providerRuntimeCatalog, 'text'),
        'text',
        'canvas',
      ) ?? enabled[0]
    next = addTextGenerationNode(workflow, position, {
      modelConfigId: capable?.modelConfigId ?? selected?.model.modelConfigId ?? '',
      providerId: '',
      model: capable?.display.modelLabel ?? selected?.model.display.modelLabel ?? '',
    })
  } else if (kind === 'audio') {
    const sourceMedia = intent.handleType === 'source' ? canvasSourceHandleForNode(origin) : undefined
    const selected = sourceMedia === 'image' || sourceMedia === 'audio'
      ? audioPortDestinationModel(audioContext, sourceMedia) : undefined
    const schema = selected?.capabilities.parameterSchema
    next = addAudioGenerationNode(workflow, position, selected ? {
      modelConfigId: selected.modelConfigId, providerId: '', model: selected.display.modelLabel,
      ...(schema ? { parameterState: {
        schemaId: schema.schemaId,
        values: Object.fromEntries(schema.controls.map((control) => [control.key, control.defaultValue])),
      } } : {}),
    } : audioDefaults ?? { modelConfigId: '', providerId: '', model: '' })
  } else if (kind === 'image') {
    next = addImageGenerationNode(workflow, position,
      canvasImageDefaults(providerRuntimeCatalog, undefined, 'canvas', imagePreferences), historicalRunNodeIds)
  } else {
    const videoSource = intent.handleType === 'source' && canvasSourceHandleForNode(origin) === 'video'
    const selected = videoSource
      ? canvasVideoDerivedModel(
          providerRuntimeCatalog,
          'reference',
          origin.type === 'video_generation' ? origin.data.modelConfigId : undefined,
        )
      : findReadyRuntimeCatalogModel(
          providerRuntimeCatalog,
          runtimeCatalogDefaultModelId(providerRuntimeCatalog, 'video'),
          'video',
          'canvas',
        )
    const capabilities = selected ? runtimeCatalogVideoCapabilities(selected) : undefined
    const resolution = capabilities?.supportedResolutions.includes('720p')
      ? '720p'
      : (capabilities?.supportedResolutions[0] ?? videoDefaults.resolution)
    const ratio = capabilities?.supportedRatios.includes('adaptive')
      ? 'adaptive'
      : (capabilities?.supportedRatios[0] ?? videoDefaults.ratio)
    const duration =
      capabilities?.durationMin !== undefined && capabilities.durationMax !== undefined
        ? capabilities.durationMin <= 5 && capabilities.durationMax >= 5
          ? 5
          : capabilities.durationMin
        : videoDefaults.duration
    next = addVideoGenerationNode(
      workflow,
      position,
      {
        modelConfigId: selected?.model.modelConfigId ?? '',
        ...(videoSource ? { generationMode: 'reference' as const, functionMode: 'generate' as const } : {}),
        resolution,
        ratio,
        duration,
        generateAudio: capabilities
          ? capabilities.supportsAudio && videoDefaults.generateAudio
          : videoDefaults.generateAudio,
        enableWebSearch: capabilities
          ? capabilities.supportsWebSearch && videoDefaults.enableWebSearch
          : videoDefaults.enableWebSearch,
      },
      historicalRunNodeIds,
    )
  }

  const created = next.nodes.at(-1)
  if (!created) return undefined
  const source = intent.handleType === 'source' ? origin : created
  const target = intent.handleType === 'source' ? created : origin
  if (source.type === 'storyboard_source') {
    const rowId = storyboardRowIdFromHandle(intent.handleId)
    return rowId && target.type === 'video_generation' ? {createdNodeId:created.id,workflow:connectStoryboardCanvasRow(next,source.id,rowId,target.id)} : undefined
  }
  const sourceHandle = canvasSourceHandleForNode(source)
  if (!sourceHandle) return undefined
  const artifact = sourceHandle === 'video' ? canvasVideoSourceArtifact(source, videoGenerationViews) : undefined
  const bindingSourceId =
    source.type === 'video_result' && artifact && next.nodes.some((node) => node.id === artifact.nodeId)
      ? artifact.nodeId
      : source.id
  let connected = connectWorkflowNodes(next, {
    sourceNodeId: bindingSourceId,
    sourceHandle,
    targetNodeId: target.id,
    targetHandle: PORT_TARGET_HANDLE_BY_SOURCE[sourceHandle],
  })
  if (artifact)
    connected = {
      ...connected,
      edges: connected.edges.map((edge) =>
        edge.sourceNodeId === bindingSourceId && edge.targetNodeId === target.id
          ? {
              ...edge,
              binding: {
                mode: 'pinned' as const,
                sourceNodeId: bindingSourceId,
                runId: artifact.runId,
                artifactId: artifact.id,
              },
            }
          : edge,
      ),
    }
  return { createdNodeId: created.id, workflow: connected }
}
