import { describe, expect, it } from 'vitest'
import {
  inferProviderInstallationConnectionScope,
  projectProviderInstallationConnectionScopes,
  isOfficialProviderUrl,
  isOfficialVideoConnection,
  providerInstallationConnectionScopeAcceptsUrl,
  resolveProviderInstallationConnectionScopeForUrl,
} from './ProviderInstallationConnectionScopes'

describe('resolveProviderInstallationConnectionScopeForUrl', () => {
  it('projects usable official Bailian media roots and keeps explicit services separate', () => {
    const scopes = projectProviderInstallationConnectionScopes('bailian')
    for (const id of ['bailian.image', 'bailian.video', 'bailian.audio', 'bailian.hosted-speech']) {
      const root = scopes.find(scope => scope.id === id)?.officialUrlPreset
      expect(root, id).toBeDefined()
      expect(providerInstallationConnectionScopeAcceptsUrl('bailian', id, root!)).toBe(true)
      expect(providerInstallationConnectionScopeAcceptsUrl('bailian', id, 'https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe(false)
    }
    expect(resolveProviderInstallationConnectionScopeForUrl('bailian', 'https://dashscope.aliyuncs.com/api/v1')?.id).toBe('bailian.video')
  })

  it('does not select a different speech service from a pasted operation or nonstandard port', () => {
    for (const suffix of [':8443', '/api/v3/tts/unidirectional', '/api/v3/tts/create', '/api/v3']) {
      const value = 'https://openspeech.bytedance.com' + suffix
      expect(resolveProviderInstallationConnectionScopeForUrl('volcengine', value)).toBeUndefined()
      expect(providerInstallationConnectionScopeAcceptsUrl('volcengine', 'volcengine.seed-tts', value)).toBe(false)
    }
    expect(resolveProviderInstallationConnectionScopeForUrl('volcengine', 'https://openspeech.bytedance.com')?.id).toBe('volcengine.seed-audio')
    expect(providerInstallationConnectionScopeAcceptsUrl('volcengine', 'volcengine.seed-tts', 'https://ark.cn-beijing.volces.com/api/v3')).toBe(false)
  })

  it('rejects a video port outside the official Bailian service', () => {
    expect(resolveProviderInstallationConnectionScopeForUrl('bailian', 'https://dashscope.aliyuncs.com:444/api/v1')).toBeUndefined()
  })

  it('does not infer image support from a text-only workspace or a case-mismatched API path', () => {
    const root = 'https://workspace.cn-hongkong.maas.aliyuncs.com'
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.text', root + '/compatible-mode/v1')).toBe(true)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.image', root + '/api/v1')).toBe(false)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.image', 'https://dashscope.aliyuncs.com/API/V1')).toBe(false)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.image', 'https://workspace.eu-central-1.maas.aliyuncs.com/api/v1')).toBe(true)
  })

  it('exposes explicit official Google text without reinterpreting existing image connections', () => {
    expect(projectProviderInstallationConnectionScopes('google')).toEqual(expect.arrayContaining([
      { id: 'google.text', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'] },
    ]))
    expect(inferProviderInstallationConnectionScope('google', ['text-generation'])?.id).toBe('google.text')
    expect(inferProviderInstallationConnectionScope('google', ['image-generation'])?.id).toBe('google.gemini-image')
    expect(resolveProviderInstallationConnectionScopeForUrl('google', 'https://generativelanguage.googleapis.com/v1beta')?.id).toBe('google.gemini-image')
    for (const root of ['https://generativelanguage.googleapis.com', 'https://generativelanguage.googleapis.com/v1beta/']) {
      expect(providerInstallationConnectionScopeAcceptsUrl('google', 'google.text', root)).toBe(true)
    }
    for (const root of [
      'http://generativelanguage.googleapis.com/v1beta',
      'https://generativelanguage.googleapis.com:444/v1beta',
      'https://relay.example.test/v1beta',
      'https://generativelanguage.googleapis.com.evil.test/v1beta',
      'https://generativelanguage.googleapis.com/v1beta/models',
      'https://generativelanguage.googleapis.com/v1beta?scope=other',
      'https://generativelanguage.googleapis.com/v1beta#other',
    ]) expect(providerInstallationConnectionScopeAcceptsUrl('google', 'google.text', root)).toBe(false)
  })

  it('keeps new official services scoped and does not infer Google audio/video from a shared URL', () => {
    expect(resolveProviderInstallationConnectionScopeForUrl('kling', 'https://api-beijing.klingai.com')?.id).toBe('kling.multimedia')
    for (const url of ['https://api-beijing.klingai.com.evil.test', 'https://api-beijing.klingai.com:444', 'https://api-beijing.klingai.com/v1/videos']) {
      expect(resolveProviderInstallationConnectionScopeForUrl('kling', url)).toBeUndefined()
      expect(isOfficialProviderUrl('kling', url)).toBe(false)
    }
    expect(resolveProviderInstallationConnectionScopeForUrl('google', 'https://generativelanguage.googleapis.com/v1beta')?.id).toBe('google.gemini-image')
    for (const scope of ['google.video', 'google.audio']) {
      expect(providerInstallationConnectionScopeAcceptsUrl('google', scope, 'https://generativelanguage.googleapis.com/v1beta')).toBe(true)
      expect(providerInstallationConnectionScopeAcceptsUrl('google', scope, 'https://relay.example.test/v1beta')).toBe(false)
    }
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.image', 'https://dashscope.aliyuncs.com/api/v1')).toBe(true)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.image', 'https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe(false)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.image', 'https://relay.example.test/api/v1')).toBe(false)
  })

  it('offers a separate Beijing Bailian audio connection with an official service root', () => {
    const scopes = projectProviderInstallationConnectionScopes('bailian')
    expect(scopes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'bailian.audio', mediaKinds: ['audio'], officialUrlPreset: 'https://dashscope.aliyuncs.com/api/v1' }),
    ]))
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.audio', 'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1')).toBe(true)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.audio', 'https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe(false)
    expect(providerInstallationConnectionScopeAcceptsUrl('bailian', 'bailian.audio', 'https://dashscope-intl.aliyuncs.com/api/v1')).toBe(false)
  })
  it('projects independently reviewed Ark and Seed Audio defaults and rejects cross-service URLs', () => {
    const scopes = projectProviderInstallationConnectionScopes('volcengine')
    expect(scopes).toEqual([
      { id: 'volcengine.ark-language-image-video', labelKey: 'provider.connection.volcengineArk', mediaKinds: ['text', 'image', 'video'], officialUrlPreset: 'https://ark.cn-beijing.volces.com/api/v3' },
      { id: 'volcengine.seed-audio', labelKey: 'provider.connection.volcengineSeedAudio', mediaKinds: ['audio'], officialUrlPreset: 'https://openspeech.bytedance.com' },
      { id: 'volcengine.seed-tts', labelKey: 'provider.connection.volcengineSeedTts', mediaKinds: ['audio'], officialUrlPreset: 'https://openspeech.bytedance.com' },
    ])
    expect(providerInstallationConnectionScopeAcceptsUrl('volcengine', scopes[0]!.id, scopes[1]!.officialUrlPreset!)).toBe(false)
    expect(providerInstallationConnectionScopeAcceptsUrl('volcengine', scopes[1]!.id, scopes[0]!.officialUrlPreset!)).toBe(false)
  })

  it.each(['api.minimax.cn', 'api.minimax.io', 'api.minimaxi.com'])('agrees on saved, discovered and ready MiniMax video service at %s', host => {
    const baseUrl = `https://${host}/v1`
    expect(isOfficialProviderUrl('minimax', baseUrl)).toBe(true)
    expect(providerInstallationConnectionScopeAcceptsUrl('minimax', 'minimax.video', baseUrl)).toBe(true)
    expect(isOfficialVideoConnection({ providerDefinitionId: 'minimax', connectionKind: 'official' }, {
      endpointSchemaId: 'endpoint.minimax-h3.v1', endpointConfig: { baseUrl },
    })).toBe(true)
    for (const invalid of [`https://${host}:444`, `https://${host}/v2/video_generation`, `https://${host}/v1/v1`, `https://${host}.evil.example`]) {
      expect(isOfficialProviderUrl('minimax', invalid)).toBe(false)
    }
  })
  it('accepts only Gemini roots shared by discovery and native generation', () => {
    for (const url of ['https://generativelanguage.googleapis.com', 'https://generativelanguage.googleapis.com/v1beta/', 'https://relay.example.test/v1beta']) {
      expect(providerInstallationConnectionScopeAcceptsUrl('google', 'google.gemini-image', url)).toBe(true)
    }
    for (const url of ['https://example.test/v1', 'https://example.test/proxy', 'https://example.test/v1beta/models', 'https://example.test/v1beta?key=secret']) {
      expect(providerInstallationConnectionScopeAcceptsUrl('google', 'google.gemini-image', url)).toBe(false)
    }
  })
  it.each([
    ['OpenAI-compatible relay', 'openai-compatible', 'https://relay.hoodmagic.example/v1', 'openai.language-image'],
    ['MiniMax official root', 'minimax', 'https://api.minimax.cn', 'minimax.language-image-video'],
    ['MiniMax OpenAI API root', 'minimax', 'https://api.minimax.cn/v1', 'minimax.language-image-video'],
    [
      'Volcengine Ark official root',
      'volcengine',
      'https://ark.cn-beijing.volces.com',
      'volcengine.ark-language-image-video',
    ],
    [
      'Volcengine Ark official API root',
      'volcengine',
      'https://ark.cn-beijing.volces.com/api/v3',
      'volcengine.ark-language-image-video',
    ],
    [
      'Volcengine Ark official API root with a trailing slash',
      'volcengine',
      'https://ark.cn-beijing.volces.com/api/v3/',
      'volcengine.ark-language-image-video',
    ],
    [
      'Volcengine Ark API root behind a relay prefix',
      'volcengine',
      'https://relay.hoodmagic.example/volcengine/ark/api/v3',
      'volcengine.ark-language-image-video',
    ],
    [
      'Volcengine Ark-compatible relay',
      'volcengine',
      'https://relay.hoodmagic.example/volcengine/ark',
      'volcengine.ark-language-image-video',
    ],
    ['Volcengine Seed Audio official root', 'volcengine', 'https://openspeech.bytedance.com', 'volcengine.seed-audio'],
    [
      'Volcengine Seed Audio-compatible HoodMagic relay root',
      'volcengine',
      'https://relay.hoodmagic.example/volcengine/seed-audio/v1/',
      'volcengine.seed-audio',
    ],
  ])('routes %s from its reviewed URL contract', (_name, providerDefinitionId, url, expectedScopeId) => {
    expect(resolveProviderInstallationConnectionScopeForUrl(providerDefinitionId, url)?.id).toBe(expectedScopeId)
  })

  it.each([
    [
      'a Volcengine Seedance operation URL',
      'volcengine',
      'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks',
    ],
    [
      'a Volcengine Ark image operation URL',
      'volcengine',
      'https://ark.cn-beijing.volces.com/api/v3/images/generations',
    ],
    ['a Volcengine Ark models operation URL', 'volcengine', 'https://ark.cn-beijing.volces.com/api/v3/models'],
    [
      'a Volcengine Ark operation behind a relay prefix',
      'volcengine',
      'https://relay.hoodmagic.example/ark/api/v3/chat/completions',
    ],
    ['an OpenAI operation URL', 'openai-compatible', 'https://relay.hoodmagic.example/v1/chat/completions'],
    ['an insecure URL', 'openai-compatible', 'http://relay.hoodmagic.example/v1'],
    ['a URL with credentials', 'hoodmagic', 'https://user:password@sd2.hoodmagic.example/v1'],
    ['a URL with query state', 'minimax', 'https://api.minimax.example/v1?token=not-a-key'],
  ])('fails closed for %s', (_name, providerDefinitionId, url) => {
    expect(resolveProviderInstallationConnectionScopeForUrl(providerDefinitionId, url)).toBeUndefined()
  })

  it.each([
    ['a non-HTTPS relay URL', 'http://relay.hoodmagic.example/volcengine/seed-audio'],
    ['a credentialed relay URL', 'https://operator:password@relay.hoodmagic.example/volcengine/seed-audio'],
    [
      'a complete Seed Audio operation URL behind a relay prefix',
      'https://relay.hoodmagic.example/volcengine/seed-audio/api/v3/tts/create',
    ],
    ['a relay URL with query state', 'https://relay.hoodmagic.example/volcengine/seed-audio?token=not-a-key'],
    ['a relay URL with fragment state', 'https://relay.hoodmagic.example/volcengine/seed-audio#fragment'],
  ])('rejects unsafe Seed Audio relay input: %s', (_name, url) => {
    expect(resolveProviderInstallationConnectionScopeForUrl('volcengine', url)).toBeUndefined()
    expect(providerInstallationConnectionScopeAcceptsUrl('volcengine', 'volcengine.seed-audio', url)).toBe(false)
  })

  it('retains legacy Volcengine and MiniMax connection scopes', () => {
    const volcengineLegacy = inferProviderInstallationConnectionScope('volcengine', ['video-generation'])

    expect(volcengineLegacy).toMatchObject({
      id: 'volcengine.seedance-video',
      slotIds: ['video-generation'],
    })
    expect(inferProviderInstallationConnectionScope('minimax', ['text-generation', 'image-generation'])).toMatchObject({
      id: 'minimax.language-image-legacy',
      slotIds: ['text-generation', 'image-generation'],
      mediaKinds: ['text', 'image'],
    })
    expect(
      inferProviderInstallationConnectionScope('volcengine', [
        'text-generation',
        'image-generation',
        'video-generation',
      ]),
    ).toMatchObject({
      id: 'volcengine.ark-language-image-video',
      slotIds: ['text-generation', 'image-generation', 'video-generation'],
    })
  })

  it('allows URL replacement for active scopes without restoring removed video routes', () => {
    const miniMaxUrl = 'https://relay.hoodmagic.example/minimax/v1'
    const volcengineUrl = 'https://relay.hoodmagic.example/volcengine/ark'

    expect(resolveProviderInstallationConnectionScopeForUrl('minimax', miniMaxUrl)?.id).toBe(
      'minimax.language-image-video',
    )
    expect(resolveProviderInstallationConnectionScopeForUrl('volcengine', volcengineUrl)?.id).toBe(
      'volcengine.ark-language-image-video',
    )
    expect(providerInstallationConnectionScopeAcceptsUrl('minimax', 'minimax.h3-video', miniMaxUrl)).toBe(false)
    expect(
      providerInstallationConnectionScopeAcceptsUrl('volcengine', 'volcengine.seedance-video', volcengineUrl),
    ).toBe(true)
    expect(
      providerInstallationConnectionScopeAcceptsUrl(
        'volcengine',
        'volcengine.seedance-video',
        'https://ark.cn-beijing.volces.com/api/v3',
      ),
    ).toBe(true)
  })

  it('rejects retired HoodMagic-SD2 and admits the official MiniMax video scope', () => {
    expect(
      resolveProviderInstallationConnectionScopeForUrl('hoodmagic', 'https://sd2.hoodmagic.example/v1'),
    ).toBeUndefined()
    expect(
      providerInstallationConnectionScopeAcceptsUrl(
        'hoodmagic',
        'hoodmagic.sd2-video',
        'https://sd2.hoodmagic.example',
      ),
    ).toBe(false)
    expect(inferProviderInstallationConnectionScope('hoodmagic', ['video-generation'])).toBeUndefined()
    expect(inferProviderInstallationConnectionScope('minimax', ['video-generation'])).toMatchObject({
      id: 'minimax.video',
      slotIds: ['video-generation'],
    })
    expect(
      inferProviderInstallationConnectionScope('minimax', ['text-generation', 'image-generation', 'video-generation']),
    ).toBeUndefined()
  })
})
