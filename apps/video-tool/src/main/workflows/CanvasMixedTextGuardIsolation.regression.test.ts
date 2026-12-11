import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  createCanvasPrimaryWorkflow,
  reduceCanvasOperations,
  type CanvasOperation,
  type WorkflowDocument,
  type WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import {
  acknowledgeCanvasHistory,
  commitHistory,
  createHistory,
  redoHistory,
  undoHistory,
} from '../../renderer/src/workflow/history'
import { WorkflowRepository } from './workflowRepository'
import { initializeWorkflowTextDocumentGuards, preserveMainTextDocumentGuards } from './workflowTextDocumentGuard'

const mixedWorkflow = (): WorkflowDocument => ({
  ...createCanvasPrimaryWorkflow('mixed-text-isolation', '2026-10-21T00:00:00.000Z'),
  nodes: [
    {
      id: 'text-1', type: 'text_generation', position: { x: 20, y: 40 },
      data: {
        label: 'Text', prompt: 'Retained instruction', generationPrompt: 'Summarize the references',
        documentText: 'Original body', modelConfigId: 'text-model', providerId: 'openai',
        model: 'gpt-6.1-sol', temperature: 0.3, maxTokens: 256,
        documentGuard: { instanceId: 'main-text-instance', bodyRevision: 4 },
      },
    },
    {
      id: 'image-1', type: 'image_generation', position: { x: 360, y: 40 },
      importedSelection: { mode: 'fallback', snapshotId: 'portable-image', outputId: 'image-output' },
      data: {
        label: 'Image', prompt: 'Keep image intent', providerProfileId: 'image-provider',
        modelConfigId: 'image-model', size: '1024x1024', quality: 'high', outputFormat: 'png', count: 2,
        selectedRunId: 'image-run-1', selectedOutputId: 'image-artifact-1', stale: false,
        selection: { policy: 'pinned', runId: 'image-run-1', artifactId: 'image-artifact-1',
          availability: 'available', hasNewerVersion: true, submissionSequence: 7 },
      },
    },
    {
      id: 'video-1', type: 'video_generation', position: { x: 700, y: 40 },
      importedSelection: { mode: 'pinned', snapshotId: 'portable-video', outputId: 'video-output' },
      data: {
        label: 'Video', prompt: 'Keep video intent', provider: 'hoodmagic', model: 'video-model',
        modelConfigId: 'video-config', resolution: '720p', ratio: '16:9', duration: 5,
        generateAudio: true, enableWebSearch: false, watermark: false, returnLastFrame: true,
        selectedRunId: 'video-run-1', stale: true,
        selection: { policy: 'auto_latest_success', runId: 'video-run-1', artifactId: 'video-artifact-1',
          availability: 'available', hasNewerVersion: false, submissionSequence: 8 },
      },
    },
    {
      id: 'audio-1', type: 'audio_generation', position: { x: 1040, y: 40 },
      importedSelection: { mode: 'pinned', snapshotId: 'portable-audio', outputId: 'audio-output' },
      data: {
        label: 'Audio', prompt: 'Keep audio intent', modelConfigId: 'audio-model', providerId: 'openai',
        model: 'speech-model', audioIntent: 'speech', voice: 'alloy', responseFormat: 'wav', speed: 1.1,
        outputAssetId: 'speech-output', outputUrl: 'asset://speech-output',
        audioContent: { lyrics: 'Retained lyrics', instrumental: false, musicInputMode: 'description' },
      },
    },
    {
      id: 'image-asset-1', type: 'image_asset', position: { x: 20, y: 420 },
      data: { assetId: 'image-source', assetUrl: 'asset://image-source', previewUrl: 'asset://image-preview',
        name: 'Original image.png', status: 'Active', namespace: 'hoodmagic', width: 1280, height: 720 },
    },
    {
      id: 'video-asset-1', type: 'video_asset', position: { x: 360, y: 420 },
      data: { assetId: 'video-source', assetUrl: 'asset://video-source',
        name: 'Original video.mp4', status: 'Processing', namespace: 'hoodmagic', width: 1920, height: 1080 },
    },
    {
      id: 'audio-asset-1', type: 'audio_asset', position: { x: 700, y: 420 },
      data: { assetId: 'audio-source', assetUrl: 'asset://audio-source',
        name: 'Original audio.wav', status: 'Active', namespace: 'hoodmagic' },
    },
  ],
  edges: [
    { id: 'text-image', sourceNodeId: 'text-1', sourceHandle: 'text', targetNodeId: 'image-1', targetHandle: 'prompt', order: 0 },
    { id: 'text-video', sourceNodeId: 'text-1', sourceHandle: 'text', targetNodeId: 'video-1', targetHandle: 'prompt', order: 0 },
    { id: 'text-audio', sourceNodeId: 'text-1', sourceHandle: 'text', targetNodeId: 'audio-1', targetHandle: 'prompt', order: 0 },
    { id: 'image-reference', sourceNodeId: 'image-asset-1', sourceHandle: 'image', targetNodeId: 'image-1', targetHandle: 'referenceImages', order: 0,
      binding: { mode: 'asset', sourceNodeId: 'image-asset-1', assetId: 'image-source' } },
    { id: 'image-video', sourceNodeId: 'image-1', sourceHandle: 'image', targetNodeId: 'video-1', targetHandle: 'referenceImages', order: 0,
      binding: { mode: 'pinned', sourceNodeId: 'image-1', runId: 'image-run-1', artifactId: 'image-artifact-1' } },
    { id: 'video-reference', sourceNodeId: 'video-asset-1', sourceHandle: 'video', targetNodeId: 'video-1', targetHandle: 'referenceVideos', order: 0,
      binding: { mode: 'asset', sourceNodeId: 'video-asset-1', assetId: 'video-source' } },
    { id: 'audio-reference', sourceNodeId: 'audio-asset-1', sourceHandle: 'audio', targetNodeId: 'video-1', targetHandle: 'referenceAudios', order: 0,
      binding: { mode: 'asset', sourceNodeId: 'audio-asset-1', assetId: 'audio-source' } },
  ],
})

const textNode = (workflow: WorkflowDocument): WorkflowTextGenerationNode => {
  const node = workflow.nodes.find(candidate => candidate.id === 'text-1')
  if (node?.type !== 'text_generation') throw new Error('Mixed fixture lost its text node.')
  return node
}
const nonTextNodes = (workflow: WorkflowDocument) => workflow.nodes.filter(node => node.type !== 'text_generation')
const expectMediaUnchanged = (actual: WorkflowDocument, expected: WorkflowDocument) => {
  // Full nodes include data, position, imported selections, runtime output selection and original asset identity.
  expect(nonTextNodes(actual)).toEqual(nonTextNodes(expected))
  expect(actual.edges).toEqual(expected.edges)
}
const bodyOperation = (documentText: string): readonly CanvasOperation[] => [
  { type: 'edit_text_document', nodeId: 'text-1', documentText },
]
const withTextBody = (workflow: WorkflowDocument, documentText: string) => {
  const operations = bodyOperation(documentText)
  const reduced = reduceCanvasOperations(workflow, operations).workflow
  return preserveMainTextDocumentGuards(workflow, reduced, operations)
}

describe('mixed Canvas text guard isolation', () => {
  it('initializes a legacy text guard without touching media nodes, output selections or edge bindings', () => {
    const legacy = mixedWorkflow()
    delete textNode(legacy).data.documentGuard
    const initialized = initializeWorkflowTextDocumentGuards(legacy)
    expect(textNode(initialized).data.documentGuard).toEqual({ instanceId: expect.any(String), bodyRevision: 0 })
    expect(textNode(legacy).data.documentGuard).toBeUndefined()
    expectMediaUnchanged(initialized, legacy)
    nonTextNodes(initialized).forEach((node, index) => expect(node).toBe(nonTextNodes(legacy)[index]))
    expect(initializeWorkflowTextDocumentGuards(initialized)).toBe(initialized)
  })

  it('applies only the body edit and ignores a forged Renderer guard in a mixed graph', () => {
    const before = mixedWorkflow()
    const operations = bodyOperation('Edited body while media stays selected')
    const requested = reduceCanvasOperations(before, operations).workflow
    textNode(requested).data.documentGuard = { instanceId: 'renderer-forged', bodyRevision: 900 }
    const saved = preserveMainTextDocumentGuards(before, requested, operations)
    expect(textNode(saved).data.documentText).toBe('Edited body while media stays selected')
    expect(textNode(saved).data.documentGuard).toEqual({ instanceId: 'main-text-instance', bodyRevision: 5 })
    expect(textNode(before).data.documentText).toBe('Original body')
    expectMediaUnchanged(saved, before)
  })

  it('undoes and redoes text content while preserving newer image/video selections and media availability', () => {
    const before = mixedWorkflow()
    const operations = bodyOperation('Edited body')
    const edited = commitHistory(createHistory(before), withTextBody(before, 'Edited body'), operations)
    const latest = structuredClone(edited.present)
    textNode(latest).data.documentGuard = { instanceId: 'main-text-instance', bodyRevision: 9 }
    for (const node of latest.nodes) {
      if (node.type === 'image_generation') {
        node.data.selectedRunId = 'image-run-2'
        node.data.selectedOutputId = 'image-artifact-2'
        node.data.selection = { policy: 'auto_latest_success', runId: 'image-run-2', artifactId: 'image-artifact-2',
          availability: 'available', hasNewerVersion: false, submissionSequence: 12 }
        node.data.stale = true
      }
      if (node.type === 'video_generation') {
        node.data.selectedRunId = 'video-run-2'
        node.data.selection = { policy: 'pinned', runId: 'video-run-2', artifactId: 'video-artifact-2',
          availability: 'available', hasNewerVersion: false, submissionSequence: 13 }
        node.data.stale = false
      }
      if (node.type === 'video_asset') node.data.status = 'Active'
      if (node.type === 'audio_asset') node.data.status = 'Failed'
    }
    const undone = undoHistory({ ...edited, present: latest })
    expect(textNode(undone.present).data.documentText).toBe('Original body')
    expect(textNode(undone.present).data.documentGuard).toEqual(textNode(latest).data.documentGuard)
    expectMediaUnchanged(undone.present, latest)
    const redone = redoHistory(undone)
    expect(textNode(redone.present).data.documentText).toBe('Edited body')
    expect(textNode(redone.present).data.documentGuard).toEqual(textNode(latest).data.documentGuard)
    expectMediaUnchanged(redone.present, latest)
  })

  it('does not add undo history for a Main guard-only acknowledgement in the mixed graph', () => {
    const before = mixedWorkflow()
    const authoritative = structuredClone(before)
    authoritative.revision += 1
    textNode(authoritative).data.documentGuard = { instanceId: 'main-text-instance', bodyRevision: 7 }
    const acknowledged = acknowledgeCanvasHistory(createHistory(before), authoritative, [])
    const committed = commitHistory(acknowledged, authoritative)
    expect(committed.past).toHaveLength(0)
    expect(committed.future).toHaveLength(0)
    expect(textNode(committed.present).data.documentGuard?.bodyRevision).toBe(7)
    expectMediaUnchanged(committed.present, before)
  })

  it('retains a newer media edit and layout when an older graph acknowledges a newer text guard', () => {
    const before = mixedWorkflow()
    const local = structuredClone(before)
    for (const node of local.nodes) {
      if (node.type === 'image_generation') { node.position.x = 1234; node.data.prompt = 'New image instruction' }
      if (node.type === 'audio_generation') { node.position.y = 678; node.data.speed = 0.8 }
    }
    const localHistory = commitHistory(createHistory(before), local)
    const authoritative = structuredClone(before)
    authoritative.revision += 1
    textNode(authoritative).data.documentGuard = { instanceId: 'main-text-instance', bodyRevision: 6 }
    const acknowledged = acknowledgeCanvasHistory(localHistory, authoritative, [])
    expect(acknowledged.past).toHaveLength(1)
    expect(acknowledged.present.revision).toBe(authoritative.revision)
    expect(textNode(acknowledged.present).data.documentGuard?.bodyRevision).toBe(6)
    expectMediaUnchanged(acknowledged.present, local)
    const undone = undoHistory(acknowledged)
    expectMediaUnchanged(undone.present, before)
    expect(textNode(undone.present).data.documentGuard?.bodyRevision).toBe(6)
  })

  it('persists and reopens a text command without changing media data, selections or connections', async () => {
    const parent = resolve('..', '..', 'tmp', 'canvas-mixed-text-isolation')
    await mkdir(parent, { recursive: true })
    const dataDirectory = await mkdtemp(resolve(parent, 'case-'))
    const repository = new WorkflowRepository({ dataDirectory, generationRuntimeV2: true })
    const before = await repository.getPrimaryWorkflow('mixed-text-isolation', mixedWorkflow)
    const saved = await repository.applyCanvasCommand({
      commandId: 'mixed-text-body-edit', workflowId: before.id, expectedGraphRevision: before.revision,
      operations: bodyOperation('Durably edited mixed Canvas body'),
    })
    expect(textNode(saved.workflow).data.documentText).toBe('Durably edited mixed Canvas body')
    expect(textNode(saved.workflow).data.documentGuard).toEqual({ instanceId: 'main-text-instance', bodyRevision: 5 })
    expectMediaUnchanged(saved.workflow, before)
    const reopened = await new WorkflowRepository({ dataDirectory, generationRuntimeV2: true }).getWorkflow(before.id)
    expect(textNode(reopened).data).toEqual(textNode(saved.workflow).data)
    expect(reopened.revision).toBe(saved.graphRevision)
    expectMediaUnchanged(reopened, before)
  })
})
