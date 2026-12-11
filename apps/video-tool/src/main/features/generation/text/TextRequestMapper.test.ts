import type { GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'

import { TextRequestMapper } from './TextRequestMapper'

const runWithBinding = (adapterId: string, contractVersion = 1): GenerationRun =>
  Object.freeze({
    id: 'run-text-v5-1',
    commandId: 'command-text-v5-1',
    commandFingerprint: 'fingerprint-text-v5-1',
    workflowId: 'workflow-text-v5-1',
    nodeId: 'node-text-v5-1',
    mediaKind: 'text',
    purpose: 'generation',
    status: 'accepted',
    revision: 0,
    submissionSequence: 0,
    inputSnapshot: { prompt: 'Hello from a V5 text run.' },
    configurationSnapshot: {
      providerId: 'provider-1',
      model: 'model-1',
      modelConfigId: 'model-config-1',
      providerProfileId: 'provider-1',
      providerConnectionId: 'connection-1',
      adapterId,
      contractVersion,
      upstreamModel: 'model-1',
      maxTokens: 256,
    },
    submittedBy: 'user',
    expectedNodeRevision: 1,
    artifactIds: Object.freeze([]),
    acceptedAt: '2026-09-08T00:00:00.000Z',
    updatedAt: '2026-09-08T00:00:00.000Z',
  })

describe('TextRequestMapper V5 runtime bindings', () => {
  it.each(['openai.chat-completions', 'minimax.chat-completions', 'volcengine.ark-chat-completions'])(
    'accepts the exact contract-1 %s adapter snapshot',
    (adapterId) => {
      expect(new TextRequestMapper().map(runWithBinding(adapterId)).runtimeBinding).toMatchObject({
        adapterId,
        contractVersion: 1,
      })
    },
  )

  it.each([
    ['minimax.chat-completions', 2],
    ['volcengine.ark-chat-completions-v2', 1],
    ['openai.compatible.chat-completions', 1],
  ])('rejects unreviewed adapter/version combinations (%s@%s)', (adapterId, contractVersion) => {
    expect(() => new TextRequestMapper().map(runWithBinding(adapterId, contractVersion))).toThrow(
      'runtime binding is invalid',
    )
  })
})
