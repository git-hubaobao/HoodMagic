import type {
  ImageModelConfig,
  ImageProviderProfilePublicDto,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildCreateImageTaskRequest, type GenerationMediaKind, type ImageComposerState } from './imageComposerModel'

const NOW = '2026-07-17T08:00:00.000Z'
const FUTURE = '2026-07-17T08:05:00.000Z'
const DEFAULT_FIXTURE_TTL_MS = 30 * 60 * 1000

const modelFixture = (overrides: Partial<ImageModelConfig> = {}): ImageModelConfig => ({
  id: 'model-1',
  label: 'Ordinary opaque configuration',
  upstreamModel: 'vendor/arbitrary-value',
  enabled: true,
  capabilities: {
    textToImage: true,
    referenceImage: true,
    maskedEdit: false,
  },
  supportedSizes: ['1024x1024', '1536x1024'],
  supportedQualities: ['auto', 'medium', 'high'],
  supportedFormats: ['png', 'jpeg', 'webp'],
  maxOutputCount: 4,
  maxReferenceImages: 2,
  ...overrides,
})

const profileFixture = (overrides: Partial<ImageProviderProfilePublicDto> = {}): ImageProviderProfilePublicDto => ({
  id: 'provider-1',
  name: 'Provider One',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.invalid/v1',
  defaultModelConfigId: 'model-1',
  modelConfigs: [modelFixture()],
  timeoutMs: 30_000,
  concurrency: 2,
  sendOutputFormat: true,
  sendResponseFormat: false,
  enabled: true,
  hasApiKey: true,
  ...overrides,
})

const referenceFixture = (
  referenceId: string,
  overrides: Partial<StagedImageReferencePublicDto> = {},
): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: 128,
  width: 64,
  height: 64,
  expiresAt: new Date(Date.now() + DEFAULT_FIXTURE_TTL_MS).toISOString(),
  ...overrides,
})

const stateFixture = (overrides: Partial<ImageComposerState> = {}): ImageComposerState => ({
  prompt: '  Preserve this prompt verbatim.  ',
  providerProfileId: 'provider-1',
  modelConfigId: 'model-1',
  size: '1024x1024',
  quality: 'auto',
  outputFormat: 'png',
  count: 1,
  referenceImages: [],
  providerProfiles: [profileFixture()],
  ...overrides,
})

const recursivelyCollectKeys = (value: unknown, seen = new Set<object>()): string[] => {
  if (typeof value !== 'object' || value === null || seen.has(value)) return []
  seen.add(value)

  return Object.keys(value).flatMap((key) => [
    key,
    ...recursivelyCollectKeys((value as Record<string, unknown>)[key], seen),
  ])
}

afterEach(() => {
  vi.useRealTimers()
})

describe('buildCreateImageTaskRequest', () => {
  it.each([
    '2016x864',
    '2048x1152',
    '2016x1344',
    '2048x1536',
    '2048x2048',
    '1536x2048',
    '1344x2016',
    '1152x2048',
    '3808x1632',
    '3840x2160',
    '3840x2560',
    '3840x2880',
    '3840x3840',
    '2880x3840',
    '2560x3840',
    '2160x3840',
  ])('preserves public image2 size %s through the Chat submission boundary', (size) => {
    const providerProfiles = [profileFixture({ modelConfigs: [modelFixture({ supportedSizes: [size] })] })]
    expect(buildCreateImageTaskRequest(stateFixture({ size, providerProfiles }), 'workspace-1')).toMatchObject({
      ok: true,
      request: { size },
    })
  })

  it.each(['auto', 'low', 'medium', 'high'] as const)(
    'preserves quality %s for each supported format and count boundary',
    (quality) => {
      const providerProfiles = [
        profileFixture({
          modelConfigs: [
            modelFixture({
              supportedQualities: ['auto', 'low', 'medium', 'high'],
              maxOutputCount: 10,
            }),
          ],
        }),
      ]
      for (const outputFormat of ['png', 'jpeg', 'webp'] as const) {
        for (const count of [1, 2, 10]) {
          expect(
            buildCreateImageTaskRequest(
              stateFixture({ quality, outputFormat, count, providerProfiles }),
              'workspace-1',
            ),
          ).toMatchObject({ ok: true, request: { quality, outputFormat, count } })
        }
      }
    },
  )

  it('supports compile-time image and video media kinds', () => {
    const mediaKinds: readonly GenerationMediaKind[] = ['image', 'video']

    expect(mediaKinds).toEqual(['image', 'video'])
  })

  it.each(['', '   ', '\n\t'])('rejects an empty prompt %j', (prompt) => {
    expect(buildCreateImageTaskRequest(stateFixture({ prompt }), 'workspace-1')).toEqual({
      ok: false,
      code: 'prompt_required',
    })
  })

  it.each(['', '   ', '\n\t'])('rejects a blank workspace ID %j', (workspaceItemId) => {
    expect(buildCreateImageTaskRequest(stateFixture(), workspaceItemId)).toEqual({
      ok: false,
      code: 'workspace_required',
    })
  })

  it.each([
    ['blank', ' ', [profileFixture()]],
    ['missing', 'provider-missing', [profileFixture()]],
    ['disabled', 'provider-1', [profileFixture({ enabled: false })]],
  ] as const)('rejects a %s provider selection', (_case, providerProfileId, providerProfiles) => {
    expect(buildCreateImageTaskRequest(stateFixture({ providerProfileId, providerProfiles }), 'workspace-1')).toEqual({
      ok: false,
      code: 'provider_required',
    })
  })

  it('does not emit hasApiKey or provider configuration into a successful task request', () => {
    const result = buildCreateImageTaskRequest(stateFixture(), 'workspace-1')

    expect(result).toEqual({
      ok: true,
      request: {
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        prompt: '  Preserve this prompt verbatim.  ',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        origin: { kind: 'chat', workspaceItemId: 'workspace-1' },
      },
    })
    expect(recursivelyCollectKeys(result)).not.toContain('hasApiKey')
    expect(recursivelyCollectKeys(result)).not.toContain('baseUrl')
  })

  it.each([
    ['blank', ' ', [profileFixture()]],
    ['missing', 'model-missing', [profileFixture()]],
    ['disabled', 'model-1', [profileFixture({ modelConfigs: [modelFixture({ enabled: false })] })]],
  ] as const)('rejects a %s model selection', (_case, modelConfigId, providerProfiles) => {
    expect(buildCreateImageTaskRequest(stateFixture({ modelConfigId, providerProfiles }), 'workspace-1')).toEqual({
      ok: false,
      code: 'model_required',
    })
  })

  it('rejects a model ID owned only by another profile', () => {
    const selected = profileFixture({
      id: 'selected-provider',
      modelConfigs: [modelFixture({ id: 'selected-model' })],
    })
    const other = profileFixture({
      id: 'other-provider',
      modelConfigs: [modelFixture({ id: 'cross-profile-model' })],
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          providerProfileId: 'selected-provider',
          modelConfigId: 'cross-profile-model',
          providerProfiles: [selected, other],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'model_required' })
  })

  it('does not infer text-to-image capability from an image-sounding label or upstream model', () => {
    const deceptiveModel = modelFixture({
      label: 'Ultimate Image Generator',
      upstreamModel: 'gpt-image-ultra-edit',
      capabilities: { textToImage: false, referenceImage: true, maskedEdit: true },
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          providerProfiles: [profileFixture({ modelConfigs: [deceptiveModel] })],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'model_required' })
  })

  it('accepts text-to-image from explicit capability with arbitrary opaque names', () => {
    const opaqueModel = modelFixture({
      label: 'unrelated words',
      upstreamModel: 'opaque://not-a-capability-signal',
      capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          providerProfiles: [profileFixture({ modelConfigs: [opaqueModel] })],
        }),
        'workspace-1',
      ),
    ).toMatchObject({ ok: true })
  })

  it('allows non-selectable native quality and format placeholders without claiming those controls are supported', () => {
    const nativeModel = modelFixture({
      capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
      supportedQualities: [],
      supportedFormats: [],
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          quality: 'high',
          outputFormat: 'webp',
          providerProfiles: [profileFixture({ modelConfigs: [nativeModel] })],
        }),
        'workspace-1',
      ),
    ).toMatchObject({
      ok: true,
      request: { quality: 'high', outputFormat: 'webp' },
    })
  })

  it('does not infer reference capability from edit-sounding model names', () => {
    const deceptiveModel = modelFixture({
      label: 'Reference Image Editor',
      upstreamModel: 'images/edits/reference',
      capabilities: { textToImage: true, referenceImage: false, maskedEdit: true },
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          referenceImages: [referenceFixture('ref-1')],
          providerProfiles: [profileFixture({ modelConfigs: [deceptiveModel] })],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'model_required' })
  })

  it('keeps the default staged reference fixture ahead of the active test clock', () => {
    expect(Date.parse(referenceFixture('ref-clock').expiresAt)).toBeGreaterThan(Date.now())
  })

  it('accepts references from explicit capability with arbitrary opaque names', () => {
    const opaqueModel = modelFixture({
      label: 'plain configuration',
      upstreamModel: 'vendor/value-8472',
      capabilities: { textToImage: false, referenceImage: true, maskedEdit: false },
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          referenceImages: [referenceFixture('ref-1')],
          providerProfiles: [profileFixture({ modelConfigs: [opaqueModel] })],
        }),
        'workspace-1',
      ),
    ).toMatchObject({ ok: true })
  })

  it.each([
    ['size', { size: '2048x2048' }],
    ['quality', { quality: 'low' as const }],
    ['format', { outputFormat: 'webp' as const }],
  ] as const)('rejects an unsupported %s without substituting a default', (_field, selected) => {
    const restrictedModel = modelFixture({
      supportedSizes: ['1024x1024'],
      supportedQualities: ['auto'],
      supportedFormats: ['png'],
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          ...selected,
          providerProfiles: [profileFixture({ modelConfigs: [restrictedModel] })],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'model_required' })
  })

  it('requires text capability for zero references', () => {
    const referenceOnly = modelFixture({
      capabilities: { textToImage: false, referenceImage: true, maskedEdit: false },
    })

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          providerProfiles: [profileFixture({ modelConfigs: [referenceOnly] })],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'model_required' })
  })

  it.each([
    [
      'reference capability',
      modelFixture({
        capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
      }),
    ],
    ['positive reference limit', modelFixture({ maxReferenceImages: 0 })],
  ] as const)('requires %s for a positive reference count', (_case, selectedModel) => {
    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          referenceImages: [referenceFixture('ref-1')],
          providerProfiles: [profileFixture({ modelConfigs: [selectedModel] })],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'model_required' })
  })

  it('accepts the exact maxReferenceImages and preserves staged handle order', () => {
    const result = buildCreateImageTaskRequest(
      stateFixture({
        referenceImages: [referenceFixture('ref-b'), referenceFixture('ref-a')],
      }),
      'workspace-1',
    )

    expect(result).toEqual({
      ok: true,
      request: {
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        prompt: '  Preserve this prompt verbatim.  ',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        origin: { kind: 'chat', workspaceItemId: 'workspace-1' },
        referenceImages: [
          { source: 'staged_file', referenceId: 'ref-b' },
          { source: 'staged_file', referenceId: 'ref-a' },
        ],
        editMode: 'reference',
      },
    })
  })

  it('rejects references over maxReferenceImages without truncation', () => {
    const references = [referenceFixture('ref-1'), referenceFixture('ref-2'), referenceFixture('ref-3')]

    expect(buildCreateImageTaskRequest(stateFixture({ referenceImages: references }), 'workspace-1')).toEqual({
      ok: false,
      code: 'model_required',
    })
    expect(references).toHaveLength(3)
  })

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 5])('rejects invalid count %s', (count) => {
    expect(buildCreateImageTaskRequest(stateFixture({ count }), 'workspace-1')).toEqual({
      ok: false,
      code: 'invalid_count',
    })
  })

  it.each([1, 4])('accepts valid boundary count %s', (count) => {
    const result = buildCreateImageTaskRequest(stateFixture({ count }), 'workspace-1')

    expect(result).toMatchObject({ ok: true, request: { count } })
  })

  it('preserves format and quality exactly', () => {
    const result = buildCreateImageTaskRequest(
      stateFixture({
        quality: 'medium',
        outputFormat: 'webp',
      }),
      'workspace-1',
    )

    expect(result).toMatchObject({
      ok: true,
      request: { quality: 'medium', outputFormat: 'webp' },
    })
  })

  it.each([
    ['malformed', 'not-a-date'],
    ['stale', '2026-07-17T07:59:59.999Z'],
    ['exact boundary', NOW],
  ])('rejects a %s staged reference expiry', (_case, expiresAt) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          referenceImages: [referenceFixture('ref-1', { expiresAt })],
        }),
        'workspace-1',
      ),
    ).toEqual({ ok: false, code: 'reference_expired' })
  })

  it('accepts a future staged reference under controlled system time', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))

    expect(
      buildCreateImageTaskRequest(
        stateFixture({
          referenceImages: [referenceFixture('ref-1', { expiresAt: FUTURE })],
        }),
        'workspace-1',
      ),
    ).toMatchObject({ ok: true })
  })

  it('leaves state, profile, model, reference arrays, and descriptors unchanged', () => {
    const references = [referenceFixture('ref-1')]
    const models = [modelFixture()]
    const profiles = [profileFixture({ modelConfigs: models })]
    const state = stateFixture({ referenceImages: references, providerProfiles: profiles })
    const before = JSON.stringify(state)

    buildCreateImageTaskRequest(state, 'workspace-1')

    expect(JSON.stringify(state)).toBe(before)
    expect(state.referenceImages).toBe(references)
    expect(state.providerProfiles).toBe(profiles)
    expect(state.providerProfiles[0]!.modelConfigs).toBe(models)
  })

  it('recursively excludes sentinel extras and caller-authored metadata from the request', () => {
    const sentinel = 'SENTINEL_MUST_NOT_CROSS_BOUNDARY'
    const staged = {
      ...referenceFixture('ref-secure'),
      path: `C:\\private\\${sentinel}.png`,
      filePath: `/private/${sentinel}.png`,
      bytes: new Uint8Array([1, 2, 3]),
      buffer: new ArrayBuffer(4),
      blob: new Blob(['secret']),
      dataUrl: `data:image/png;base64,${sentinel}`,
      base64: sentinel,
      metadata: { spoofed: sentinel },
      apiKey: sentinel,
      authorization: `Bearer ${sentinel}`,
      credentialId: sentinel,
      providerPayload: { operation: sentinel },
    } as StagedImageReferencePublicDto
    const selectedModel = {
      ...modelFixture(),
      endpoint: `https://${sentinel}.invalid`,
      apiKey: sentinel,
      providerPayload: { n: 99 },
    } as ImageModelConfig
    const selectedProfile = {
      ...profileFixture({ modelConfigs: [selectedModel] }),
      credentialId: sentinel,
      authorization: sentinel,
      providerPayload: { conversationId: sentinel },
    } as ImageProviderProfilePublicDto
    const state = {
      ...stateFixture({
        referenceImages: [staged],
        providerProfiles: [selectedProfile],
      }),
      operation: 'images.edit',
      n: 99,
      conversationId: sentinel,
      mask: staged,
      upstreamModel: sentinel,
      endpoint: sentinel,
      metadata: { caller: sentinel },
    } as ImageComposerState

    const result = buildCreateImageTaskRequest(state, 'workspace-secure')
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(Object.keys(result.request).sort()).toEqual([
      'count',
      'editMode',
      'modelConfigId',
      'origin',
      'outputFormat',
      'prompt',
      'providerProfileId',
      'quality',
      'referenceImages',
      'size',
    ])
    expect(Object.keys(result.request.referenceImages?.[0] ?? {}).sort()).toEqual(['referenceId', 'source'])

    const forbiddenKeys = [
      'operation',
      'n',
      'conversationId',
      'mask',
      'apiKey',
      'authorization',
      'credentialId',
      'upstreamModel',
      'label',
      'baseUrl',
      'endpoint',
      'providerPayload',
      'metadata',
      'path',
      'filePath',
      'bytes',
      'buffer',
      'blob',
      'dataUrl',
      'base64',
      'name',
      'mimeType',
      'expiresAt',
    ]
    expect(recursivelyCollectKeys(result.request)).not.toEqual(expect.arrayContaining(forbiddenKeys))
    expect(JSON.stringify(result.request)).not.toContain(sentinel)
  })
})
