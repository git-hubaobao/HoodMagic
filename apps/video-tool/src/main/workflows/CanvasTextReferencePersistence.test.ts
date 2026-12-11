import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  createCanvasPrimaryWorkflow,
  type AssetItem,
  type GenerationInputSnapshot,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'
import { validateCanvasReferenceModels } from './CanvasReferenceModelValidation'
import { WorkflowRepository } from './workflowRepository'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { TextGenerationRuntime } from '../features/generation/text/TextGenerationRuntime'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const assetNode = (
  id: string,
  assetId: string,
  kind: 'image' | 'video' | 'audio',
): WorkflowNode => ({
  id,
  type: `${kind}_asset` as 'image_asset' | 'video_asset' | 'audio_asset',
  position: { x: 0, y: 0 },
  data: {
    assetId,
    assetUrl: `asset://${assetId}`,
    name: assetId,
    status: 'Active',
    namespace: 'hoodmagic',
  },
})

const textNode = (modelConfigId: string): WorkflowNode => ({
  id: 'text-target',
  type: 'text_generation',
  position: { x: 400, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Describe the selected materials.',
    providerId: 'profile',
    model: modelConfigId,
    modelConfigId,
    temperature: 0.2,
    maxTokens: 200,
  },
})

const referenceEdge = (
  id: string,
  sourceNodeId: string,
  sourceHandle: 'image' | 'video' | 'audio',
  assetId: string,
  order: number,
): WorkflowEdge => ({
  id,
  sourceNodeId,
  sourceHandle,
  targetNodeId: 'text-target',
  targetHandle:
    sourceHandle === 'image'
      ? 'referenceImages'
      : sourceHandle === 'video'
        ? 'referenceVideos'
        : 'referenceAudios',
  order,
  binding: { mode: 'asset', sourceNodeId, assetId },
})

describe('durable Main text reference admission', () => {
  it('saves image/video/audio edges, keeps them when switching to basic text, and blocks only at start', async () => {
    const directory = await mkdtemp(join(resolve('../../tmp/main-tests'), 'canvas-text-reference-'))
    temporaryDirectories.push(directory)
    const bytesByKind = {
      image: Buffer.from('image-original'),
      video: Buffer.from('video-original'),
      audio: Buffer.from('audio-original'),
    } as const
    const assets = new Map<string, AssetItem>()
    for (const [kind, bytes] of Object.entries(bytesByKind) as Array<
      ['image' | 'video' | 'audio', Buffer]
    >) {
      const assetId = `${kind}-asset`
      const filePath = join(directory, `${assetId}.${kind}`)
      await writeFile(filePath, bytes)
      assets.set(assetId, {
        id: assetId,
        name: assetId,
        assetType: kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio',
        status: 'Active',
        assetUrl: `asset://${assetId}`,
        localFilePath: filePath,
        mimeType: kind === 'image' ? 'image/png' : kind === 'video' ? 'video/mp4' : 'audio/wav',
        sizeBytes: bytes.length,
        contentHash: hash(bytes),
        originalAvailability: 'available',
        sourceType: 'local_file',
        libraryKind: 'local',
      })
    }

    const initial = createCanvasPrimaryWorkflow('canvas-text-reference')
    const workflow: WorkflowDocument = {
      ...initial,
      nodes: [
        textNode('visual-text'),
        assetNode('image-source', 'image-asset', 'image'),
        assetNode('video-source', 'video-asset', 'video'),
        assetNode('audio-source', 'audio-asset', 'audio'),
      ],
    }
    const catalog = {
      mediaModelConfigs: [
        {
          id: 'visual-text',
          providerConnectionId: 'connection',
          mediaKind: 'text',
          upstreamModel: 'reviewed-text',
          adapterId: 'openai.chat-completions',
          contractVersion: 1,
          capabilityValues: { textToText: true, supportsImageInput: true },
          enabled: true,
          buildStatus: { state: 'supported' },
        },
        {
          id: 'basic-text',
          providerConnectionId: 'connection',
          mediaKind: 'text',
          upstreamModel: 'basic-text',
          adapterId: 'openai.chat-completions',
          contractVersion: 1,
          textCompatibility: 'unverified',
          capabilityValues: { textToText: true, supportsImageInput: false },
          enabled: true,
          buildStatus: { state: 'supported' },
        },
      ],
      providerConnections: [{ id: 'connection', providerProfileId: 'profile', enabled: true }],
    }
    const dependencies: CanvasFrameInputValidationDependencies = {
      getRun: async () => undefined,
      getArtifacts: async () => [],
      getAsset: async (assetId) => assets.get(assetId),
      verifyAssetIdentity: async (_workflowId, assetId) => {
        const path = assets.get(assetId)?.localFilePath
        return path ? `sha256:${hash(await readFile(path))}` : undefined
      },
      verifyArtifactIdentity: async () => undefined,
      validateTargetReferences: async (next, targets, recovery) =>
        validateCanvasReferenceModels(next, targets, {
          getCatalog: async () => catalog as never,
          resolveAssetFacts: async (assetId) => ({
            identity: `sha256:${assets.get(assetId)?.contentHash ?? ''}`,
            ...(assetId === 'video-asset' ? { durationSeconds: 1 } : {}),
          }),
          resolveFacts: async (_next, edge) => ({
            identity: `sha256:${assets.get((edge.binding as { assetId: string }).assetId)?.contentHash ?? ''}`,
            ...(edge.sourceHandle === 'video' ? { durationSeconds: 1 } : {}),
          }),
          ...(recovery?.missingEdgeIds === undefined ? {} : { unavailableEdgeIds: recovery.missingEdgeIds }),
          ...(recovery?.missingAssetIds === undefined ? {} : { unavailableAssetIds: recovery.missingAssetIds }),
        }),
    }
    const open = () => new WorkflowRepository({ dataDirectory: directory, frameInputValidation: dependencies })
    let repository = open()
    await repository.getPrimaryWorkflow(workflow.projectId, () => workflow)
    const connect = async (commandId: string, operations: Parameters<WorkflowRepository['applyCanvasCommand']>[0]['operations']) => {
      const current = await repository.getWorkflow(workflow.id)
      return repository.applyCanvasCommand({
        commandId,
        workflowId: workflow.id,
        expectedGraphRevision: current.revision,
        operations,
      })
    }

    const edges = [
      referenceEdge('text-image-edge', 'image-source', 'image', 'image-asset', 0),
      referenceEdge('text-video-edge', 'video-source', 'video', 'video-asset', 1),
      referenceEdge('text-audio-edge', 'audio-source', 'audio', 'audio-asset', 2),
    ]
    const connected = await connect('connect-text-references', [{ type: 'connect_edges', edges }])
    expect(connected.workflow.edges).toEqual(edges)

    const savedBeforeModelSwitch = connected.workflow
    const basic = savedBeforeModelSwitch.nodes.find((node) => node.id === 'text-target')
    if (!basic || basic.type !== 'text_generation') throw new Error('Text target fixture missing.')
    const switched = await connect('switch-to-basic-text', [
      { type: 'replace_nodes', nodes: [{ ...basic, data: { ...basic.data, model: 'basic-text', modelConfigId: 'basic-text' } }] },
    ])
    expect(switched.workflow.edges).toEqual(edges)
    expect(switched.workflow.nodes.find((node) => node.id === 'image-source')).toEqual(
      savedBeforeModelSwitch.nodes.find((node) => node.id === 'image-source'),
    )
    expect(switched.workflow.nodes.find((node) => node.id === 'video-source')).toEqual(
      savedBeforeModelSwitch.nodes.find((node) => node.id === 'video-source'),
    )
    expect(switched.workflow.nodes.find((node) => node.id === 'audio-source')).toEqual(
      savedBeforeModelSwitch.nodes.find((node) => node.id === 'audio-source'),
    )

    repository = open()
    const reopened = await repository.getWorkflow(workflow.id)
    expect(reopened.edges).toEqual(edges)

    const runtimeHost = new GenerationRuntimeHost({
      dataDirectory: directory,
      getWorkflow: async () => reopened,
    })
    const imageAttachment = {
      kind: 'image' as const,
      inputId: assets.get('image-asset')!.contentHash!,
      contentHash: assets.get('image-asset')!.contentHash!,
      contentIdentity: `sha256:${assets.get('image-asset')!.contentHash}`,
      mimeType: 'image/png' as const,
      width: 1,
      height: 1,
      sizeBytes: bytesByKind.image.length,
    }
    const videoAttachment = {
      kind: 'video' as const,
      inputId: assets.get('video-asset')!.contentHash!,
      contentHash: assets.get('video-asset')!.contentHash!,
      contentIdentity: `sha256:${assets.get('video-asset')!.contentHash}`,
      name: 'video-asset',
      mimeType: 'video/mp4' as const,
      sizeBytes: bytesByKind.video.length,
      durationSeconds: 1,
      processing: { mode: 'frame-analysis' as const, startSeconds: 0, endSeconds: 1, maxFrames: 1 },
    }
    const runtime = new TextGenerationRuntime({
      host: runtimeHost,
      getWorkflow: async () => reopened,
      imageInputStore: { put: async () => imageAttachment, read: async () => bytesByKind.image },
      mediaInputStore: {
        put: async () => videoAttachment,
        read: async (attachment) => bytesByKind[attachment.kind],
      },
      resolveGraphReference: async (_workflowId, reference) =>
        reference.mediaKind === 'image' ? imageAttachment : videoAttachment,
      resolveModelConfig: async () => ({
        runtimeBinding: {
          modelConfigId: 'basic-text',
          providerProfileId: 'profile',
          providerConnectionId: 'connection',
          adapterId: 'openai.chat-completions',
          contractVersion: 1 as const,
          upstreamModel: 'basic-text',
        },
        supportsImageInput: false,
      }),
    })
    const beforeRejectedStart = await repository.getWorkflow(workflow.id)
    const graphSnapshot = {
      workflowId: workflow.id,
      workflowRevision: beforeRejectedStart.revision,
      targetNodeId: 'text-target',
      outputMediaKind: 'text',
      model: { providerId: 'profile', modelId: 'basic-text', modelConfigId: 'basic-text' },
      prompt: { sourceNodeId: 'text-target', contentIdentity: 'inline:prompt', text: 'Describe.' },
      references: [
        {
          sourceNodeId: 'image-source',
          sourcePortId: 'image',
          targetPortId: 'referenceImages',
          source: { kind: 'asset', assetId: 'image-asset' },
          origin: 'uploaded_asset',
          mediaKind: 'image',
          contentIdentity: imageAttachment.contentIdentity,
          contentHash: imageAttachment.contentHash,
          role: 'reference_image',
          order: 0,
        },
        {
          sourceNodeId: 'video-source',
          sourcePortId: 'video',
          targetPortId: 'referenceVideos',
          source: { kind: 'asset', assetId: 'video-asset' },
          origin: 'uploaded_asset',
          mediaKind: 'video',
          contentIdentity: videoAttachment.contentIdentity,
          contentHash: videoAttachment.contentHash,
          role: 'reference_video',
          order: 1,
        },
      ],
      invocationInputs: [],
      configuration: {},
    } as GenerationInputSnapshot
    await expect(
      runtime.start({
        commandId: 'basic-text-rejected-start',
        workflowId: workflow.id,
        nodeId: 'text-target',
        expectedNodeRevision: beforeRejectedStart.revision,
        compiledSnapshot: graphSnapshot,
      }),
    ).rejects.toThrow('does not support image input')
    expect(await repository.getWorkflow(workflow.id)).toEqual(beforeRejectedStart)
  })
})
