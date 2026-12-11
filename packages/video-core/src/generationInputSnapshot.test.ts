import { describe, expect, it } from 'vitest'

import { sanitizeGenerationInputSnapshot } from './index'

type SnapshotFixture = Record<string, unknown> & {
  model: Record<string, unknown>
  prompt: Record<string, unknown>
  references: Record<string, unknown>[]
  configuration: Record<string, unknown>
}

const validSnapshot = (): SnapshotFixture => ({
  workflowId: 'workflow-1',
  workflowRevision: 7,
  targetNodeId: 'video-1',
  outputMediaKind: 'video',
  model: {
    providerId: 'provider-1',
    modelId: 'model-1',
    modelConfigId: 'config-1',
  },
  prompt: {
    sourceNodeId: 'text-1',
    contentIdentity: 'sha256:prompt',
    text: 'Create a short clip',
    artifactId: 'artifact-text',
    runId: 'run-text',
  },
  references: [
    {
      sourceNodeId: 'image-1',
      sourcePortId: 'image',
      targetPortId: 'referenceImages',
      source: { kind: 'generation_artifact', runId: 'run-image', artifactId: 'artifact-image' },
      origin: 'provider_generation',
      mediaKind: 'image',
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      contentHash: 'a'.repeat(64),
      role: 'first_frame',
      order: 0,
      edgeId: 'edge-1',
      artifactId: 'artifact-image',
      runId: 'run-image',
    },
    {
      sourceNodeId: 'audio-1',
      sourcePortId: 'audio',
      targetPortId: 'referenceAudios',
      source: { kind: 'asset', assetId: 'asset-audio' },
      origin: 'legacy_static_asset',
      mediaKind: 'audio',
      contentIdentity: `sha256:${'b'.repeat(64)}`,
      contentHash: 'b'.repeat(64),
      role: 'reference_audio',
      order: 1,
      edgeId: 'edge-2',
      assetId: 'asset-audio',
    },
  ],
  invocationInputs: [],
  configuration: {
    prompt: 'Create a short clip',
    duration: 5,
    generateAudio: true,
    nested: { modes: ['reference', null] },
  },
})

describe('sanitizeGenerationInputSnapshot', () => {
  it('defers annotated edit intent to Main without inventing a prompt and rejects malformed annotation exceptions', () => {
    const input = validSnapshot()
    input.prompt = { sourceNodeId: 'video-1', contentIdentity: 'inline:7:video-1', text: '' }
    input.configuration = { generationMode: 'edit', primarySource: { kind: 'asset', assetId: 'video' }, annotationDocument: { id: 'a'.repeat(64), version: 1, sourceRevision: 'b'.repeat(64) } }
    expect(sanitizeGenerationInputSnapshot(input)?.prompt.text).toBe('')
    expect(sanitizeGenerationInputSnapshot({ ...input, configuration: { ...input.configuration, generationMode: 'extend' } })).toBeUndefined()
    expect(sanitizeGenerationInputSnapshot({ ...input, configuration: { ...input.configuration, annotationDocument: { id: 'bad' } } })).toBeUndefined()
    expect(sanitizeGenerationInputSnapshot({ ...input, outputMediaKind: 'image' })).toBeUndefined()
  })

  it('retains an empty audio prompt for independently validated lyrics-only music, but not other media', () => {
    const input = validSnapshot()
    const empty = { ...input, prompt: { ...input.prompt, text: '' } }
    expect(sanitizeGenerationInputSnapshot(empty)).toBeUndefined()
    expect(sanitizeGenerationInputSnapshot({ ...empty, outputMediaKind: 'audio' })?.prompt.text).toBe('')
  })
  it('accepts the exact compiler shape and returns an isolated deep-frozen clone', () => {
    const input = validSnapshot()

    const result = sanitizeGenerationInputSnapshot(input)

    expect(result).toEqual(input)
    expect(result).not.toBe(input)
    expect(result?.model).not.toBe(input.model)
    expect(result?.prompt).not.toBe(input.prompt)
    expect(result?.references[0]).not.toBe(input.references[0])
    expect(result?.invocationInputs).not.toBe(input.invocationInputs)
    expect(result?.configuration).not.toBe(input.configuration)
    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result?.model)).toBe(true)
    expect(Object.isFrozen(result?.prompt)).toBe(true)
    expect(Object.isFrozen(result?.references)).toBe(true)
    expect(Object.isFrozen(result?.references[0])).toBe(true)
    expect(Object.isFrozen(result?.invocationInputs)).toBe(true)
    expect(Object.isFrozen(result?.configuration)).toBe(true)
    expect(Object.isFrozen((result?.configuration.nested as { modes: unknown[] }).modes)).toBe(true)
  })

  it('preserves a canonical semantic role on a static asset reference', () => {
    const snapshot = validSnapshot()
    const staticAsset = snapshot.references[1]
    expect(staticAsset).toBeDefined()
    if (!staticAsset) return
    snapshot.references[1] = { ...staticAsset, role: 'reference_audio' }

    expect(sanitizeGenerationInputSnapshot(snapshot)?.references[1]).toEqual(snapshot.references[1])
  })

  it('strips legacy transport URLs from the immutable snapshot', () => {
    const input = validSnapshot()
    input.references[0] = { ...input.references[0], resolvedUrl: 'https://signed.example/private?token=secret' }
    const result = sanitizeGenerationInputSnapshot(input)
    expect(result).toBeDefined()
    expect(result?.references[0]).not.toHaveProperty('resolvedUrl')
    expect(JSON.stringify(result)).not.toContain('signed.example')
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  it('accepts a canonical URL-free material Mention snapshot only when it exactly matches a current reference', () => {
    const snapshot = validSnapshot()
    const reference = snapshot.references[0]
    if (!reference) return
    snapshot.references[0] = {
      ...reference,
      bindingId: 'edge:edge-1',
      bindingMode: 'follow_active',
    }
    snapshot.prompt = {
      ...snapshot.prompt,
      dialect: 'seedance_at_material',
      mentions: [
        {
          bindingId: 'edge:edge-1',
          mediaKind: 'image',
          ordinal: 1,
          sourceNodeId: 'image-1',
          contentIdentity: `sha256:${'a'.repeat(64)}`,
          contentHash: 'a'.repeat(64),
          bindingMode: 'follow_active',
        },
      ],
    }

    const result = sanitizeGenerationInputSnapshot(snapshot)

    expect(result?.prompt).toEqual(snapshot.prompt)
    expect(JSON.stringify(result?.prompt.mentions)).not.toContain('https://')
    expect(JSON.stringify(result?.prompt.mentions)).not.toContain('Reference')
  })

  it.each([
    ['a missing reference binding', { bindingId: 'edge:missing' }],
    ['a media mismatch', { mediaKind: 'video' }],
    ['a non-positive ordinal', { ordinal: 0 }],
    ['a content identity mismatch', { contentIdentity: `sha256:${'b'.repeat(64)}` }],
    ['an unsupported display field', { displayName: 'Private material name' }],
  ])('rejects material mentions with %s', (_label, patch) => {
    const snapshot = validSnapshot()
    const reference = snapshot.references[0]
    if (!reference) return
    snapshot.references[0] = { ...reference, bindingId: 'edge:edge-1', bindingMode: 'follow_active' }
    snapshot.prompt = {
      ...snapshot.prompt,
      dialect: 'seedance_at_material',
      mentions: [
        {
          bindingId: 'edge:edge-1',
          mediaKind: 'image',
          ordinal: 1,
          sourceNodeId: 'image-1',
          contentIdentity: `sha256:${'a'.repeat(64)}`,
          contentHash: 'a'.repeat(64),
          bindingMode: 'follow_active',
          ...patch,
        },
      ],
    }

    expect(sanitizeGenerationInputSnapshot(snapshot)).toBeUndefined()
  })

  it.each([
    ['null snapshot', null],
    ['array snapshot', []],
    ['missing field', { ...validSnapshot(), workflowId: undefined }],
    ['unknown top-level field', { ...validSnapshot(), unexpected: true }],
    ['empty workflow identity', { ...validSnapshot(), workflowId: '  ' }],
    ['wrong target identity type', { ...validSnapshot(), targetNodeId: 1 }],
    ['invalid output media kind', { ...validSnapshot(), outputMediaKind: 'document' }],
  ])('rejects %s', (_label, value) => {
    expect(sanitizeGenerationInputSnapshot(value)).toBeUndefined()
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid workflow revision %s',
    (workflowRevision) => {
      expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), workflowRevision })).toBeUndefined()
    },
  )

  it.each([
    ['missing provider', { modelId: 'model-1' }],
    ['empty provider', { providerId: '', modelId: 'model-1' }],
    ['wrong model type', { providerId: 'provider-1', modelId: 42 }],
    ['empty optional configuration identity', { providerId: 'provider-1', modelId: 'model-1', modelConfigId: '' }],
    ['unknown model field', { providerId: 'provider-1', modelId: 'model-1', alias: 'latest' }],
  ])('rejects malformed model: %s', (_label, model) => {
    expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), model })).toBeUndefined()
  })

  it.each([
    ['blank text', { sourceNodeId: 'text-1', contentIdentity: 'hash', text: '' }],
    ['wrong identity type', { sourceNodeId: 'text-1', contentIdentity: 7, text: 'Prompt' }],
    [
      'unpaired artifact identity',
      { sourceNodeId: 'text-1', contentIdentity: 'hash', text: 'Prompt', artifactId: 'artifact-1' },
    ],
    ['unknown prompt field', { sourceNodeId: 'text-1', contentIdentity: 'hash', text: 'Prompt', extra: true }],
  ])('rejects malformed prompt: %s', (_label, prompt) => {
    expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), prompt })).toBeUndefined()
  })

  it.each([
    ['text media', { mediaKind: 'text', sourcePortId: 'text' }],
    ['unknown media', { mediaKind: 'binary', sourcePortId: 'binary' }],
    ['mismatched source port', { mediaKind: 'image', sourcePortId: 'video' }],
    ['mismatched target port', { mediaKind: 'image', targetPortId: 'referenceVideos' }],
    ['negative order', { order: -1 }],
    ['non-finite order', { order: Number.POSITIVE_INFINITY }],
    ['unpaired artifact', { runId: undefined }],
    ['asset and artifact identities', { assetId: 'asset-1' }],
    ['unknown reference field', { extra: true }],
  ])('rejects malformed reference: %s', (_label, patch) => {
    const snapshot = validSnapshot()
    snapshot.references = [{ ...snapshot.references[0], ...patch }]
    expect(sanitizeGenerationInputSnapshot(snapshot)).toBeUndefined()
  })

  it('rejects duplicate edges, unsorted references, sparse arrays, and excessive reference counts', () => {
    const duplicate = validSnapshot()
    duplicate.references[1] = { ...duplicate.references[1], edgeId: 'edge-1' }
    expect(sanitizeGenerationInputSnapshot(duplicate)).toBeUndefined()

    const unsorted = validSnapshot()
    unsorted.references[0] = { ...unsorted.references[0], order: 2 }
    expect(sanitizeGenerationInputSnapshot(unsorted)).toBeUndefined()

    const duplicateOrder = validSnapshot()
    duplicateOrder.references[1] = { ...duplicateOrder.references[1], order: 0 }
    expect(sanitizeGenerationInputSnapshot(duplicateOrder)).toBeUndefined()

    const sparse = validSnapshot()
    sparse.references = new Array(1)
    expect(sanitizeGenerationInputSnapshot(sparse)).toBeUndefined()

    const excessive = validSnapshot()
    excessive.references = Array.from({ length: 1_001 }, (_, index) => ({
      ...excessive.references[0],
      edgeId: `edge-${index}`,
      order: index,
    }))
    expect(sanitizeGenerationInputSnapshot(excessive)).toBeUndefined()
  })

  it('accepts strict managed edit invocation inputs and rejects identity tampering', () => {
    const inputId = 'a'.repeat(64)
    const snapshot = validSnapshot()
    snapshot.invocationInputs = [
      {
        kind: 'managed_input',
        role: 'image',
        order: 0,
        inputId,
        contentHash: inputId,
        contentIdentity: `sha256:${inputId}`,
        mimeType: 'image/png',
        width: 128,
        height: 96,
        sizeBytes: 4_096,
      },
    ]

    const accepted = sanitizeGenerationInputSnapshot(snapshot)
    expect(accepted?.invocationInputs).toEqual(snapshot.invocationInputs)
    expect(Object.isFrozen(accepted?.invocationInputs[0])).toBe(true)

    const tampered = structuredClone(snapshot)
    const tamperedInput = (tampered.invocationInputs as Record<string, unknown>[])[0]
    expect(tamperedInput).toBeDefined()
    if (!tamperedInput) return
    tamperedInput.contentIdentity = 'sha256:tampered'
    expect(sanitizeGenerationInputSnapshot(tampered)).toBeUndefined()
  })

  it.each([
    [
      'asset',
      {
        kind: 'asset',
        origin: 'uploaded_asset',
        role: 'image',
        order: 0,
        assetId: 'asset-1',
        contentHash: 'a'.repeat(64),
        contentIdentity: `sha256:${'a'.repeat(64)}`,
      },
    ],
    [
      'generation artifact',
      {
        kind: 'generation_artifact',
        origin: 'provider_generation',
        role: 'image',
        order: 0,
        artifactId: 'artifact-1',
        runId: 'run-1',
        contentHash: 'b'.repeat(64),
        contentIdentity: `sha256:${'b'.repeat(64)}`,
      },
    ],
    [
      'legacy artifact',
      {
        kind: 'legacy_artifact',
        role: 'image',
        order: 0,
        legacyArtifactId: 'legacy-1',
        contentHash: 'c'.repeat(64),
        contentIdentity: `sha256:${'c'.repeat(64)}`,
      },
    ],
  ])('accepts a strict %s invocation identity', (_label, invocationInput) => {
    const snapshot = validSnapshot()
    snapshot.invocationInputs = [invocationInput]

    expect(sanitizeGenerationInputSnapshot(snapshot)?.invocationInputs).toEqual([invocationInput])
  })

  it.each([
    [
      'missing origin',
      {
        kind: 'asset',
        role: 'image',
        order: 0,
        assetId: 'asset-1',
        contentHash: 'a'.repeat(64),
        contentIdentity: `sha256:${'a'.repeat(64)}`,
      },
    ],
    [
      'missing contentHash',
      {
        kind: 'generation_artifact',
        origin: 'provider_generation',
        role: 'image',
        order: 0,
        artifactId: 'artifact-1',
        runId: 'run-1',
        contentIdentity: `sha256:${'b'.repeat(64)}`,
      },
    ],
    [
      'hash and contentIdentity mismatch',
      {
        kind: 'generation_artifact',
        origin: 'provider_generation',
        role: 'image',
        order: 0,
        artifactId: 'artifact-1',
        runId: 'run-1',
        contentHash: 'b'.repeat(64),
        contentIdentity: `sha256:${'c'.repeat(64)}`,
      },
    ],
    [
      'asset origin tampering',
      {
        kind: 'asset',
        origin: 'provider_generation',
        role: 'image',
        order: 0,
        assetId: 'asset-1',
        contentHash: 'a'.repeat(64),
        contentIdentity: `sha256:${'a'.repeat(64)}`,
      },
    ],
    [
      'provider origin tampering',
      {
        kind: 'generation_artifact',
        origin: 'uploaded_asset',
        role: 'image',
        order: 0,
        artifactId: 'artifact-1',
        runId: 'run-1',
        contentHash: 'b'.repeat(64),
        contentIdentity: `sha256:${'b'.repeat(64)}`,
      },
    ],
  ])('rejects a canonical invocation identity with %s', (_label, invocationInput) => {
    const snapshot = validSnapshot()
    snapshot.outputMediaKind = 'image'
    snapshot.references = []
    snapshot.invocationInputs = [invocationInput]

    expect(sanitizeGenerationInputSnapshot(snapshot)).toBeUndefined()
  })

  it('preserves global image binding order when graph references and durable invocation inputs are mixed', () => {
    const snapshot = validSnapshot()
    snapshot.outputMediaKind = 'image'
    const firstReference = snapshot.references[0]
    expect(firstReference).toBeDefined()
    if (!firstReference) return
    snapshot.references = [firstReference]
    snapshot.invocationInputs = Array.from({ length: 15 }, (_, index) => {
      const contentHash = (index + 1).toString(16).padStart(64, '0')
      return {
        kind: 'asset',
        origin: 'uploaded_asset',
        role: 'image',
        order: index + 1,
        assetId: `asset-${index + 1}`,
        contentHash,
        contentIdentity: `sha256:${contentHash}`,
      }
    })

    const accepted = sanitizeGenerationInputSnapshot(snapshot)

    expect(accepted?.references[0]?.order).toBe(0)
    expect(accepted?.invocationInputs).toHaveLength(15)
    expect(accepted?.invocationInputs[0]?.order).toBe(1)
    expect(accepted?.invocationInputs.at(-1)?.order).toBe(15)
  })

  it('rejects more than the image protocol maximum of 16 invocation inputs', () => {
    const snapshot = validSnapshot()
    snapshot.outputMediaKind = 'image'
    snapshot.references = []
    snapshot.invocationInputs = Array.from({ length: 17 }, (_, index) => {
      const contentHash = index.toString(16).padStart(64, '0')
      return {
        kind: 'asset',
        origin: 'uploaded_asset',
        role: 'image',
        order: index,
        assetId: `asset-${index}`,
        contentHash,
        contentIdentity: `sha256:${contentHash}`,
      }
    })

    expect(sanitizeGenerationInputSnapshot(snapshot)).toBeUndefined()
  })

  it.each([
    ['array root', []],
    ['non-finite number', { duration: Number.NaN }],
    ['undefined value', { duration: undefined }],
    ['function value', { callback: () => undefined }],
    ['date value', { createdAt: new Date() }],
    ['oversized string', { prompt: 'x'.repeat(20_001) }],
    ['sparse nested array', { values: new Array(1) }],
  ])('rejects malformed configuration: %s', (_label, configuration) => {
    expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), configuration })).toBeUndefined()
  })

  it('rejects cyclic, excessively deep, and excessively large configurations', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), configuration: cyclic })).toBeUndefined()

    let deep: Record<string, unknown> = {}
    for (let index = 0; index < 34; index += 1) deep = { child: deep }
    expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), configuration: deep })).toBeUndefined()

    const large = Object.fromEntries(Array.from({ length: 10_001 }, (_, index) => [`key-${index}`, index]))
    expect(sanitizeGenerationInputSnapshot({ ...validSnapshot(), configuration: large })).toBeUndefined()
  })
})
