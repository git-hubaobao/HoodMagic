import type { CanvasCatalogModelCapability, GenerationInputSnapshot } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  validateCanvasGenerationSnapshot,
  decodeCanvasGenerationIdentity,
  decodeCanvasGenerationStartIdentity,
} from './CanvasGenerationSnapshotValidation'

it('waives a video prompt only for the exact Main catalog capability, not a saved or spoofed flag', () => {
  const identity = { workflowId: 'w', nodeId: 'n', expectedWorkflowRevision: 1 }
  const snapshot: GenerationInputSnapshot = {
    workflowId: 'w', workflowRevision: 1, targetNodeId: 'n', outputMediaKind: 'video',
    model: { providerId: 'bailian-profile', modelId: 'emo-v1', modelConfigId: 'emo-config' },
    prompt: { sourceNodeId: 'n', contentIdentity: 'inline:1:n', text: '' }, references: [], invocationInputs: [],
    configuration: { generationMode: 'avatar', videoPromptRequirement: 'none' },
  }
  const capability: CanvasCatalogModelCapability = {
    providerId: 'bailian-profile', modelId: 'emo-v1', modelConfigId: 'emo-config',
    outputMediaKind: 'video', acceptedInputMediaKinds: ['image', 'audio'], videoPromptRequirement: 'none',
  }
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity, capability)).not.toThrow()
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity)).toThrow()
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity, { ...capability, providerId: 'other' })).toThrow()
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity, { ...capability, modelConfigId: 'other' })).toThrow()
  expect(() => validateCanvasGenerationSnapshot({ ...snapshot, outputMediaKind: 'image' }, identity, capability)).toThrow()
  const { videoPromptRequirement: _, ...ordinary } = capability
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity, ordinary)).toThrow()
})


it.each(['optional', 'none'] as const)('allows exact image %s services only with one image and the reviewed prompt contract', (imagePromptRequirement) => {
  const identity = { workflowId: 'w', nodeId: 'n', expectedWorkflowRevision: 1 }
  const snapshot: GenerationInputSnapshot = {
    workflowId: 'w', workflowRevision: 1, targetNodeId: 'n', outputMediaKind: 'image',
    model: { providerId: 'kling-profile', modelId: 'image-service', modelConfigId: 'service-config' },
    prompt: { sourceNodeId: 'n', contentIdentity: 'inline:1:n', text: '' },
    references: [{
      sourceNodeId: 'source', sourcePortId: 'image', targetPortId: 'referenceImages', source: { kind: 'asset', assetId: 'image-asset' },
      origin: 'uploaded_asset', mediaKind: 'image', contentIdentity: 'asset:image-asset', contentHash: 'a'.repeat(64), role: 'reference', order: 0,
    }],
    invocationInputs: [], configuration: { imagePromptRequirement },
  }
  const capability: CanvasCatalogModelCapability = {
    ...snapshot.model, outputMediaKind: 'image', acceptedInputMediaKinds: ['image'], imagePromptRequirement,
  }
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity, capability)).not.toThrow()
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity)).toThrow()
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity, { ...capability, modelConfigId: 'other' })).toThrow()
  expect(() => validateCanvasGenerationSnapshot({ ...snapshot, references: [] }, identity, capability)).toThrow()
  expect(() => validateCanvasGenerationSnapshot({ ...snapshot, references: [...snapshot.references, ...snapshot.references] }, identity, capability)).toThrow()
  const withText = { ...snapshot, prompt: { ...snapshot.prompt, text: 'retained prompt' } }
  if (imagePromptRequirement === 'none') expect(() => validateCanvasGenerationSnapshot(withText, identity, capability)).toThrow()
  else expect(() => validateCanvasGenerationSnapshot(withText, identity, capability)).not.toThrow()
  expect(() => validateCanvasGenerationSnapshot({ ...withText, references: [] }, identity, capability)).toThrow()
})

describe('Canvas generation identity contract', () => {
  it('accepts only the documented preflight identity', () => {
    expect(
      decodeCanvasGenerationIdentity({ workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 4 }),
    ).toEqual({ workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 4 })
  })

  it.each([
    { prompt: 'injected' },
    { model: 'injected' },
    { provider: 'injected' },
    { url: 'https://example.invalid' },
    { contentIdentity: 'sha256:injected' },
    { credential: 'injected' },
  ])('rejects renderer generation claim %j', (claim) => {
    expect(() =>
      decodeCanvasGenerationStartIdentity({
        commandId: 'command-1',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedWorkflowRevision: 4,
        ...claim,
      }),
    ).toThrow()
  })
})

it('allows an empty overall prompt only for an exact annotated video edit snapshot pending document resolution', () => {
  const identity = { workflowId: 'workflow-1', nodeId: 'video-1', expectedWorkflowRevision: 4 }
  const snapshot: GenerationInputSnapshot = {
    workflowId: identity.workflowId, targetNodeId: identity.nodeId, workflowRevision: 4, outputMediaKind: 'video',
    model: { providerId: 'provider', modelId: 'model' }, prompt: { sourceNodeId: 'video-1', contentIdentity: 'inline:4:video-1', text: '' },
    references: [], invocationInputs: [],
    configuration: { generationMode: 'edit', primarySource: { kind: 'asset', assetId: 'original' }, annotationDocument: { id: 'a'.repeat(64), version: 1, sourceRevision: 'b'.repeat(64) } },
  }
  expect(() => validateCanvasGenerationSnapshot(snapshot, identity)).not.toThrow()
  expect(() => validateCanvasGenerationSnapshot({ ...snapshot, configuration: {} }, identity)).toThrow()
  expect(() => validateCanvasGenerationSnapshot({ ...snapshot, outputMediaKind: 'image' }, identity)).toThrow()
  expect(() => validateCanvasGenerationSnapshot(snapshot, { ...identity, nodeId: 'another' })).toThrow()
})
