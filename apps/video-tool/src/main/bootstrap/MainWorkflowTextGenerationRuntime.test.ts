import { describe, expect, it } from 'vitest'

import { resolveConfiguredTextBinding } from './MainWorkflowTextGenerationRuntime'

const coreWithTextCatalog = (adapterId: string, resolvedAdapterId = adapterId) =>
  ({
    getMediaConfigurationV5Service: () => ({
      listRuntimeCatalog: async () => ({
        mediaModelConfigs: [
          {
            id: 'model-config-1',
            providerConnectionId: 'connection-1',
            mediaKind: 'text',
            adapterId,
            contractVersion: 1,
            upstreamModel: 'model-1',
            runtimeReadiness: { state: 'ready' },
          },
        ],
        providerConnections: [
          {
            id: 'connection-1',
            providerProfileId: 'provider-1',
            enabled: true,
          },
        ],
      }),
      resolveRuntimeBinding: async () => ({
        modelConfigId: 'model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'connection-1',
        adapterId: resolvedAdapterId,
        contractVersion: 1,
        upstreamModel: 'model-1',
        credentialBindingId: 'binding-fixture-1',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: 'https://fixture.example.test/v1' },
        capabilityValues: { textToText: true, tokenParameter: 'max_tokens', supportsTemperature: false },
      }),
    }),
  }) as unknown as Parameters<typeof resolveConfiguredTextBinding>[0]

describe('resolveConfiguredTextBinding', () => {
  it.each(['minimax.chat-completions', 'volcengine.ark-chat-completions'])(
    'resolves a reviewed %s binding without deriving a protocol from provider or model names',
    async (adapterId) => {
      await expect(
        resolveConfiguredTextBinding(coreWithTextCatalog(adapterId), 'provider-1', 'model-1'),
      ).resolves.toMatchObject({
        modelConfigId: 'model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'connection-1',
        adapterId,
        contractVersion: 1,
        upstreamModel: 'model-1',
        executionScope: {
          version: 1,
          protocol: 'chat-completions',
          tokenParameter: 'max_tokens',
          evidenceScope: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
      })
    },
  )

  it('rejects an unknown adapter even if its catalog entry is otherwise ready', async () => {
    await expect(
      resolveConfiguredTextBinding(coreWithTextCatalog('minimax.chat-completions-compatible'), 'provider-1', 'model-1'),
    ).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
  })

  it('rejects a resolved reviewed adapter that differs from the selected immutable catalog binding', async () => {
    await expect(
      resolveConfiguredTextBinding(
        coreWithTextCatalog('minimax.chat-completions', 'volcengine.ark-chat-completions'),
        'provider-1',
        'model-1',
      ),
    ).rejects.toThrow('does not match the requested model')
  })
})
