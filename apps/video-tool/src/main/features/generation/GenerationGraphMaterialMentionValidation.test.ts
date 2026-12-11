import type { GenerationInputSnapshot } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { materialMentionsMatchGraphSnapshot } from './GenerationGraphMaterialMentionValidation'

const fixture = (adapterId = 'bailian.qwen-audio'): GenerationInputSnapshot => {
  const hash = 'a'.repeat(64)
  const identity = {
    bindingId: 'edge:voice',
    bindingMode: 'pinned' as const,
    sourceNodeId: 'source',
    mediaKind: 'audio' as const,
    contentIdentity: `sha256:${hash}`,
    contentHash: hash,
  }
  return {
    workflowId: 'workflow',
    workflowRevision: 1,
    targetNodeId: 'target',
    outputMediaKind: 'audio',
    model: { providerId: 'provider', modelId: 'model' },
    prompt: {
      sourceNodeId: 'target',
      contentIdentity: 'inline:1:target',
      dialect: 'ordered_audio_mentions',
      text: adapterId === 'bailian.qwen-audio' ? '@voice1 says hello' : '@音频1 says hello',
      mentions: [{ ...identity, ordinal: 1 }],
    },
    references: [
      {
        ...identity,
        sourcePortId: 'audio',
        targetPortId: 'referenceAudios',
        source: { kind: 'generation_artifact', runId: 'run', artifactId: 'artifact' },
        origin: 'provider_generation',
        role: 'reference_audio',
        order: 0,
      },
    ],
    invocationInputs: [],
    configuration: { adapterId },
  }
}

describe('audio frozen mention submission validation', () => {
  it.each(['bailian.qwen-audio', 'volcengine.seed-audio'])(
    'accepts only the matching %s identity and syntax',
    (adapter) => {
      expect(materialMentionsMatchGraphSnapshot(fixture(adapter))).toBe(true)
    },
  )
  it('rejects an unsupported audio adapter, ordinal, content replacement and protocol mismatch', () => {
    expect(materialMentionsMatchGraphSnapshot(fixture('minimax.speech'))).toBe(false)
    const value = fixture()
    const mention = value.prompt.mentions![0]!
    for (const modified of [
      { ...mention, ordinal: 2 },
      { ...mention, contentHash: 'b'.repeat(64) },
      { ...mention, bindingId: 'edge:other' },
      { ...mention, bindingMode: 'follow_active' as const },
    ])
      expect(materialMentionsMatchGraphSnapshot({ ...value, prompt: { ...value.prompt, mentions: [modified] } })).toBe(
        false,
      )
    for (const text of ['@voice10 says hello', '@音频1 says hello', 'no role'])
      expect(materialMentionsMatchGraphSnapshot({ ...value, prompt: { ...value.prompt, text } })).toBe(false)
    expect(
      materialMentionsMatchGraphSnapshot({ ...value, prompt: { ...value.prompt, mentions: [mention, mention] } }),
    ).toBe(false)
  })
})
