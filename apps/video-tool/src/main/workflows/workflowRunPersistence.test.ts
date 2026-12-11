import type { WorkflowImageNodeRun, WorkflowInputReferenceSnapshot, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  WorkflowRunValidationError,
  createWorkflowRunEnvelope,
  parseWorkflowNodeRun,
  parseWorkflowRunRecord,
} from './workflowRunPersistence'

const references: WorkflowInputReferenceSnapshot[] = [
  {
    nodeId: 'image-node',
    assetId: 'image-asset',
    contentIdentity: 'asset://image-asset',
    resolvedUrl: 'https://cdn.example/image.png',
    order: 0,
    mediaType: 'Image',
    role: 'reference_image',
  },
  {
    nodeId: 'video-node',
    assetId: 'video-asset',
    contentIdentity: 'asset://video-asset',
    resolvedUrl: 'https://cdn.example/video.mp4',
    order: 0,
    mediaType: 'Video',
    role: 'reference_video',
  },
  {
    nodeId: 'audio-node',
    assetId: 'audio-asset',
    contentIdentity: 'asset://audio-asset',
    resolvedUrl: 'https://cdn.example/audio.mp3',
    order: 0,
    mediaType: 'Audio',
    role: 'reference_audio',
  },
]

const run: WorkflowNodeRun = {
  id: 'run-mixed',
  commandId: 'command-mixed',
  workflowId: 'workflow-mixed',
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'Use the references.',
    references,
    provider: 'hoodmagic',
    providerProfileFingerprint: 'profile',
    model: 'doubao-seedance-2-0-260128',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: 'fingerprint',
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'Use the references.',
    mode: 'reference',
    content: [
      { type: 'text', text: 'Use the references.' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/image.png' },
        role: 'reference_image',
      },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/video.mp4' },
        role: 'reference_video',
      },
      {
        type: 'audio_url',
        audio_url: { url: 'https://cdn.example/audio.mp3' },
        role: 'reference_audio',
      },
    ],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  createdAt: '2026-07-14T00:00:00.000Z',
  updatedAt: '2026-07-14T00:00:00.000Z',
}

const runReference: WorkflowInputReferenceSnapshot = {
  nodeId: 'video-upstream',
  source: { kind: 'node_run', workflowId: 'workflow-a', runId: 'run-upstream' },
  contentIdentity: 'workflow-run:workflow-a:run-upstream',
  resolvedUrl: 'https://cdn.example/upstream.mp4',
  order: 0,
  mediaType: 'Video',
  role: 'reference_video',
}

const runWithGeneratedReference: WorkflowNodeRun = {
  ...structuredClone(run),
  id: 'run-downstream',
  commandId: 'command-downstream',
  workflowId: 'workflow-a',
  inputSnapshot: {
    ...structuredClone(run.inputSnapshot),
    references: [runReference],
  },
  request: {
    ...structuredClone(run.request),
    content: [
      { type: 'text', text: 'Use the references.' },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/upstream.mp4' },
        role: 'reference_video',
      },
    ],
  },
}

const invalidGeneratedReferenceRun = (mutate: (reference: Record<string, unknown>) => void): WorkflowNodeRun => {
  const invalid = structuredClone(runWithGeneratedReference) as unknown as {
    inputSnapshot: { references: Array<Record<string, unknown>> }
  }
  mutate(invalid.inputSnapshot.references[0]!)
  return invalid as unknown as WorkflowNodeRun
}

const imageRun: WorkflowImageNodeRun = {
  mediaKind: 'image',
  id: 'image-run-1',
  commandId: 'image-command-1',
  workflowId: 'workflow-image',
  nodeId: 'image-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A safe image prompt.',
    references: [
      {
        nodeId: 'image-result-1',
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-image',
          runId: 'source-run-1',
          outputId: 'source-output-1',
          artifactId: 'source-artifact-1',
        },
        contentHash: 'sha256:source-artifact-1',
        order: 0,
      },
      {
        nodeId: 'image-asset-1',
        source: { kind: 'asset', assetId: 'remote-image-asset-1' },
        contentIdentity: 'sha256:remote-image-asset-1',
        order: 1,
      },
    ],
    providerProfileId: 'image-profile-1',
    modelConfigId: 'image-model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
  },
  inputFingerprint: 'workflow-image-v1-safe-fingerprint',
  taskId: 'image-task-1',
  output: {
    artifacts: [
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-image',
          runId: 'image-run-1',
          outputId: 'image-output-3',
          artifactId: 'image-artifact-3',
        },
        outputIndex: 3,
        contentHash: 'sha256:image-artifact-3',
        snapshot: {
          id: 'image-artifact-3',
          taskId: 'image-task-1',
          outputId: 'image-output-3',
          outputIndex: 3,
          fileUrl: 'hoodmagic-image://artifact/image-artifact-3',
          mimeType: 'image/png',
          width: 1024,
          height: 1024,
          sizeBytes: 4096,
          source: 'provider_base64',
          contentHash: 'sha256:image-artifact-3',
          contentIdentity: 'sha256:image-artifact-3',
          revisedPrompt: 'A revised safe prompt.',
          promotions: [],
          createdAt: '2026-07-17T10:00:03.000Z',
        },
      },
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-image',
          runId: 'image-run-1',
          outputId: 'image-output-7',
          artifactId: 'image-artifact-7',
        },
        outputIndex: 7,
        contentHash: 'sha256:image-artifact-7',
        snapshot: {
          id: 'image-artifact-7',
          taskId: 'image-task-1',
          outputId: 'image-output-7',
          outputIndex: 7,
          fileUrl: 'hoodmagic-image://artifact/image-artifact-7',
          mimeType: 'image/webp',
          sizeBytes: 8192,
          source: 'provider_url',
          contentHash: 'sha256:image-artifact-7',
          contentIdentity: 'sha256:image-artifact-7',
          promotions: [],
          createdAt: '2026-07-17T10:00:07.000Z',
        },
      },
    ],
    outputCount: 2,
    failedOutputCount: 1,
    warnings: [
      {
        code: 'image_output_persist_failed',
        message: 'Image output 8 could not be persisted.',
      },
    ],
    createdAt: '2026-07-17T10:00:08.000Z',
  },
  createdAt: '2026-07-17T10:00:00.000Z',
  updatedAt: '2026-07-17T10:00:08.000Z',
  completedAt: '2026-07-17T10:00:08.000Z',
}

describe('workflow run snapshot reference parsing', () => {
  it('accepts and round-trips all three exact media/role pairs', () => {
    expect(parseWorkflowNodeRun(run).inputSnapshot.references).toEqual(references)
  })

  it('backfills a legacy reference missing both fields as Image/reference_image', () => {
    const legacy = structuredClone(run) as unknown as {
      inputSnapshot: { references: Array<Record<string, unknown>> }
    }
    legacy.inputSnapshot.references = legacy.inputSnapshot.references
      .slice(0, 1)
      .map(({ mediaType: _mediaType, role: _role, ...reference }) => reference)

    expect(parseWorkflowNodeRun(legacy).inputSnapshot.references).toEqual([
      {
        nodeId: 'image-node',
        assetId: 'image-asset',
        contentIdentity: 'asset://image-asset',
        resolvedUrl: 'https://cdn.example/image.png',
        order: 0,
        mediaType: 'Image',
        role: 'reference_image',
      },
    ])
  })

  it('round-trips an exact generated-run reference through its version-1 JSON envelope', () => {
    const envelope = createWorkflowRunEnvelope(runWithGeneratedReference, {
      commandSignature: 'generated-reference-command',
    })
    const serialized = JSON.stringify(envelope)

    expect(JSON.parse(serialized)).toEqual({
      version: 1,
      run: runWithGeneratedReference,
      private: { commandSignature: 'generated-reference-command' },
    })
    expect(parseWorkflowRunRecord(JSON.parse(serialized))).toEqual({
      envelope: {
        version: 1,
        run: runWithGeneratedReference,
        private: { commandSignature: 'generated-reference-command' },
      },
      legacy: false,
    })
  })

  it('round-trips catalog model identity and credential-free routing snapshots', () => {
    const catalogRun = structuredClone(run)
    catalogRun.inputSnapshot = {
      ...catalogRun.inputSnapshot,
      modelConfigId: 'video-model-config-1',
      routingSnapshot: {
        providerProfileId: 'video-provider-1',
        providerBaseUrl: 'https://video.example.test/v1',
        protocol: 'volcengine-seedance',
        upstreamModel: catalogRun.inputSnapshot.model,
        legacyProvider: 'hoodmagic',
      },
    }
    catalogRun.request = {
      ...catalogRun.request,
      modelConfigId: 'video-model-config-1',
    }

    const envelope = createWorkflowRunEnvelope(catalogRun)
    const parsed = parseWorkflowRunRecord(JSON.parse(JSON.stringify(envelope))).envelope.run

    expect(parsed).toEqual(catalogRun)
    expect(JSON.stringify(parsed)).not.toContain('apiKey')
    expect(JSON.stringify(parsed)).not.toContain('credentialId')
  })

  it('loads legacy catalog-model records without applying built-in model capability limits', () => {
    const legacyCatalogRun = structuredClone(run)
    legacyCatalogRun.inputSnapshot = {
      ...legacyCatalogRun.inputSnapshot,
      model: 'vendor-custom-video-model',
      modelConfigId: 'video-model-config-custom',
      duration: 37,
    }
    legacyCatalogRun.request = {
      ...legacyCatalogRun.request,
      model: 'vendor-custom-video-model',
      modelConfigId: 'video-model-config-custom',
      duration: 37,
    }

    expect(parseWorkflowNodeRun(legacyCatalogRun)).toEqual(legacyCatalogRun)
  })

  it.each([
    [
      'mixed asset and run fields',
      (reference: Record<string, unknown>) => {
        reference.assetId = 'must-not-coexist'
      },
    ],
    [
      'unknown run-reference field',
      (reference: Record<string, unknown>) => {
        reference.unknown = true
      },
    ],
    [
      'non-Video run reference',
      (reference: Record<string, unknown>) => {
        reference.mediaType = 'Image'
        reference.role = 'reference_image'
      },
    ],
    [
      'invalid run-reference role pair',
      (reference: Record<string, unknown>) => {
        reference.role = 'reference_audio'
      },
    ],
    [
      'nested source unknown key',
      (reference: Record<string, unknown>) => {
        ;(reference.source as Record<string, unknown>).unknown = true
      },
    ],
    [
      'non-node-run source kind',
      (reference: Record<string, unknown>) => {
        ;(reference.source as Record<string, unknown>).kind = 'video_task'
      },
    ],
    [
      'missing nested run id',
      (reference: Record<string, unknown>) => {
        delete (reference.source as Record<string, unknown>).runId
      },
    ],
    [
      'source present but undefined',
      (reference: Record<string, unknown>) => {
        reference.source = undefined
      },
    ],
  ] as const)('rejects a %s', (_name, mutate) => {
    expect(() => parseWorkflowNodeRun(invalidGeneratedReferenceRun(mutate))).toThrow(WorkflowRunValidationError)
  })

  it('rejects a generated-run reference from another workflow', () => {
    const invalid = invalidGeneratedReferenceRun((reference) => {
      ;(reference.source as Record<string, unknown>).workflowId = 'workflow-other'
    })

    expect(() => parseWorkflowNodeRun(invalid)).toThrow(WorkflowRunValidationError)
  })

  it('rejects an undeclared field on an asset reference', () => {
    const invalid = structuredClone(run) as unknown as {
      inputSnapshot: { references: Array<Record<string, unknown>> }
    }
    invalid.inputSnapshot.references[0]!.unknown = true

    expect(() => parseWorkflowNodeRun(invalid)).toThrow(WorkflowRunValidationError)
  })

  it.each([
    ['mediaType only', 'Video', undefined],
    ['role only', undefined, 'reference_video'],
    ['mismatched pair', 'Video', 'reference_audio'],
    ['unknown pair', 'Document', 'reference_document'],
  ] as const)('rejects a %s snapshot reference', (_name, mediaType, role) => {
    const invalid = structuredClone(run) as unknown as {
      inputSnapshot: { references: Array<Record<string, unknown>> }
    }
    invalid.inputSnapshot.references = [
      {
        ...invalid.inputSnapshot.references[0],
        ...(mediaType === undefined ? {} : { mediaType }),
        ...(role === undefined ? {} : { role }),
      },
    ]

    expect(() => parseWorkflowNodeRun(invalid)).toThrow(WorkflowRunValidationError)
  })
})

describe('image workflow run persistence', () => {
  it('round-trips the exact image discriminant, ordered outputs, controlled URLs, and partial metadata', () => {
    const envelope = createWorkflowRunEnvelope(imageRun, {
      commandSignature: 'private-image-command-signature',
    })

    expect(envelope).toEqual({
      version: 1,
      run: imageRun,
      private: { commandSignature: 'private-image-command-signature' },
    })
    expect(parseWorkflowRunRecord(JSON.parse(JSON.stringify(envelope)))).toEqual({
      envelope,
      legacy: false,
    })
    expect((envelope.run as WorkflowImageNodeRun).output?.artifacts.map((item) => item.outputIndex)).toEqual([3, 7])
  })

  it('writes an explicit video discriminant while remaining compatible with legacy missing mediaKind', () => {
    expect(parseWorkflowNodeRun(run)).toEqual(run)
    expect(createWorkflowRunEnvelope({ ...run, mediaKind: 'video' }).run).toMatchObject({
      mediaKind: 'video',
    })
  })

  it.each([
    [
      'mismatched controlled URL',
      (value: Record<string, unknown>) => {
        const output = value.output as { artifacts: Array<{ snapshot: Record<string, unknown> }> }
        output.artifacts[0]!.snapshot.fileUrl = 'hoodmagic-image://artifact/different-artifact'
      },
    ],
    [
      'duplicate output identity',
      (value: Record<string, unknown>) => {
        const output = value.output as { artifacts: Array<Record<string, unknown>> }
        output.artifacts[1] = structuredClone(output.artifacts[0]!)
      },
    ],
    [
      'duplicate output ID at a distinct increasing index',
      (value: Record<string, unknown>) => {
        const output = value.output as {
          artifacts: Array<{ source: Record<string, unknown>; snapshot: Record<string, unknown> }>
        }
        output.artifacts[1]!.source.outputId = output.artifacts[0]!.source.outputId
        output.artifacts[1]!.snapshot.outputId = output.artifacts[0]!.snapshot.outputId
      },
    ],
    [
      'duplicate artifact ID at a distinct increasing index',
      (value: Record<string, unknown>) => {
        const output = value.output as {
          artifacts: Array<{ source: Record<string, unknown>; snapshot: Record<string, unknown> }>
        }
        output.artifacts[1]!.source.artifactId = output.artifacts[0]!.source.artifactId
        output.artifacts[1]!.snapshot.id = output.artifacts[0]!.snapshot.id
        output.artifacts[1]!.snapshot.fileUrl = output.artifacts[0]!.snapshot.fileUrl
      },
    ],
    [
      'secret credential field',
      (value: Record<string, unknown>) => {
        ;(value.inputSnapshot as Record<string, unknown>).credentialId = 'credential-secret'
      },
    ],
    [
      'transport URL field',
      (value: Record<string, unknown>) => {
        ;(value.inputSnapshot as Record<string, unknown>).resolvedUrl = 'https://provider.example/signed'
      },
    ],
    [
      'local path field',
      (value: Record<string, unknown>) => {
        const output = value.output as { artifacts: Array<{ snapshot: Record<string, unknown> }> }
        output.artifacts[0]!.snapshot.filePath = 'C:\\private\\artifact.png'
      },
    ],
    [
      'provider bytes field',
      (value: Record<string, unknown>) => {
        const output = value.output as { artifacts: Array<{ snapshot: Record<string, unknown> }> }
        output.artifacts[0]!.snapshot.bytes = 'base64-private-body'
      },
    ],
    [
      'internal promotion identity',
      (value: Record<string, unknown>) => {
        const output = value.output as { artifacts: Array<{ snapshot: { promotions: unknown[] } }> }
        output.artifacts[0]!.snapshot.promotions = [
          {
            targetKind: 'public_url',
            status: 'ready',
            updatedAt: '2026-07-17T10:00:00.000Z',
            targetKey: 'private-object-key',
          },
        ]
      },
    ],
    [
      'unknown warning field',
      (value: Record<string, unknown>) => {
        const output = value.output as { warnings: Array<Record<string, unknown>> }
        output.warnings[0]!.cause = { path: 'C:\\private' }
      },
    ],
    [
      'own undefined image error code',
      (value: Record<string, unknown>) => {
        value.error = { code: undefined, message: 'Safe failure.' }
      },
    ],
    [
      'unknown image error field',
      (value: Record<string, unknown>) => {
        value.error = { message: 'Safe failure.', providerResponse: 'private' }
      },
    ],
    [
      'invalid image/video discriminant',
      (value: Record<string, unknown>) => {
        value.mediaKind = 'video'
      },
    ],
    [
      'own undefined optional field',
      (value: Record<string, unknown>) => {
        value.error = undefined
      },
    ],
  ] as const)('rejects %s recursively', (_name, mutate) => {
    const invalid = structuredClone(imageRun) as unknown as Record<string, unknown>
    mutate(invalid)
    expect(() => parseWorkflowNodeRun(invalid)).toThrow(WorkflowRunValidationError)
  })

  it('returns deep safe copies that cannot mutate a later persisted envelope', () => {
    const parsed = parseWorkflowNodeRun(imageRun) as WorkflowImageNodeRun
    const mutated = parsed as unknown as {
      inputSnapshot: { references: Array<Record<string, unknown>> }
      output: { artifacts: Array<{ snapshot: Record<string, unknown> }> }
    }
    mutated.inputSnapshot.references[0]!.resolvedUrl = 'https://provider.example/private'
    mutated.output.artifacts[0]!.snapshot.filePath = 'C:\\private\\artifact.png'

    const fresh = createWorkflowRunEnvelope(imageRun).run
    expect(JSON.stringify(fresh)).not.toContain('provider.example')
    expect(JSON.stringify(fresh)).not.toContain('C:\\private')
  })

  it('loads legacy arbitrary diagnostic prose as fallbacks and re-saves without the source text', () => {
    const legacyError = 'Legacy error prose with persistence-error-sentinel.'
    const legacyWarning = 'Legacy warning prose with persistence-warning-sentinel.'
    const record = {
      version: 1,
      run: {
        ...structuredClone(imageRun),
        status: 'failed',
        error: { message: legacyError },
        output: {
          ...structuredClone(imageRun.output!),
          warnings: [{ code: 'legacy_warning', message: legacyWarning }],
        },
      },
      private: {},
    }

    const parsedRecord = parseWorkflowRunRecord(record)
    const parsed = parsedRecord.envelope.run as WorkflowImageNodeRun
    expect(parsed.error).toEqual({
      code: 'image_task_failed',
      message: 'Image workflow task failed.',
    })
    expect(parsed.output?.warnings).toEqual([
      {
        code: 'image_partial_output_failed',
        message: 'One or more requested image outputs could not be completed.',
      },
    ])

    const resaved = createWorkflowRunEnvelope(parsed)
    expect(JSON.stringify(resaved)).not.toMatch(/persistence-error-sentinel|persistence-warning-sentinel/)
  })

  it('regenerates a known catalog message and discards a tampered persisted message', () => {
    const source = {
      code: 'image_provider_request_failed',
      message: 'https://provider.example/private/persistence-known-sentinel',
    }
    const parsed = parseWorkflowNodeRun({
      ...imageRun,
      status: 'failed',
      error: source,
    }) as WorkflowImageNodeRun

    expect(parsed.error).toEqual({
      code: 'image_provider_request_failed',
      message: 'Image provider request failed; upstream acceptance and charging may be unknown.',
    })
    expect(parsed.error).not.toBe(source)
    expect(JSON.stringify(parsed)).not.toContain('persistence-known-sentinel')
  })
})
