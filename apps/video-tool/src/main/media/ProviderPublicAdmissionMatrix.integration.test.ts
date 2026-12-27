import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createPublicAdmissionFixture } from './ProviderPublicAdmissionFixture'
import { PUBLIC_ADMISSION_GROUPS } from './ProviderPublicAdmissionExpectations'
import { isOfficialModelRetired } from './registry/officialModelRetirements'

// Independent exact expectations: the rest of the protocol inventory is historical only.
const productVideos = new Set(['doubao-seedance-2-0-260128','doubao-seedance-2-0-fast-260128',
  'doubao-seedance-2-0-mini-260615','doubao-seedance-2-5-260628','wan2.6-r2v','wan2.6-r2v-flash','wan2.7-r2v'])
const root = resolve(process.cwd(), '../../output/verification')
const createDirectory = async (name: string) => { await mkdir(root, { recursive: true }); return mkdtemp(join(root, 'public-admission-' + name + '-')) }
type Evidence = { key: string; provider: string; service: string; adapter: string; model: string; media: string; source: string; status: 'Passed'|'Failed'; modelConfigId?: string; path?: string; failure?: string; restart?: boolean }
const safeError = (error: unknown) => error instanceof Error ? error.message.replace(/fixture-[a-z-]+/g, '[synthetic]') : String(error)

describe('independently expected public provider admission, not execution', () => {
  it('has unique finite expected provider/adapter/exact-model tuples', () => {
    const keys = PUBLIC_ADMISSION_GROUPS.flatMap(group => group.models.map(model => [group.provider, group.adapter, model].join('|')))
    expect(keys).toHaveLength(398)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it.each(PUBLIC_ADMISSION_GROUPS)('$id: public preview/manual add, list/default, real binding and JSON restart', async group => {
    const directory = await createDirectory(group.id)
    let fixture = await createPublicAdmissionFixture(directory, group.models)
    const evidence: Evidence[] = []
    const bindings = new Map<string, { id: string; connection: string; profile: string; credential: string | undefined }>()
    let installationId = ''
    try {
      const { registryFingerprint } = await fixture.facade.listProviderDefinitions()
      const installation = await fixture.facade.upsertProviderInstallation({
        registryFingerprint, providerDefinitionId: group.provider, connectionKind: group.kind,
        ...(group.scope ? { connectionScope: group.scope } : {}), url: group.url, apiKey: 'test-fixture-public-admission',
        displayName: group.id,
      })
      installationId = installation.id
      const before = (await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs.length
      let preview = await fixture.facade.previewProviderModels({ providerInstallationId: installationId })
      expect(preview.state, JSON.stringify(preview.reasonCodes)).not.toBe('failed')
      expect((await fixture.dataStore.read()).providerConfigurationV5!.mediaModelConfigs).toHaveLength(before)
      for (const model of group.models) {
        // Every configuration mutation invalidates a preview token; refresh through
        // the public management API before the next independent checked selection.
        preview = await fixture.facade.previewProviderModels({ providerInstallationId: installationId })
        const row: Evidence = { key: [group.provider, group.adapter, model].join('|'), provider: group.provider,
          service: installation.serviceScope ?? 'unsplit', adapter: group.adapter, model, media: group.media, source: group.source, status: 'Failed' }
        evidence.push(row)
        try {
          expect(isOfficialModelRetired(group.provider, model), row.key).toBe(false)
          const preset = fixture.registry.modelPresets.list().find(preset => preset.providerDefinitionId === group.provider && preset.adapterId === group.adapter && preset.upstreamModel === model)
          expect(preset, 'Missing independently expected tuple ' + row.key).toBeDefined()
          const template = 'preset:support.' + preset!.id
          const candidate = preview.items.find(item => item.upstreamModel === model && item.mediaKind === group.media && (item.allowedTemplates?.includes(template) || !item.allowedTemplates?.length))
            ?? preview.items.find(item => item.upstreamModel === model && item.mediaKind === group.media)
          if (group.media === 'video' && !productVideos.has(model)) {
            expect(preview.items.some(item => item.upstreamModel === model && item.supportState === 'supported')).toBe(false)
            await expect(fixture.facade.addManagedModel({registryFingerprint,providerInstallationId:installationId,upstreamModel:model}))
              .rejects.toThrow(/provider_installation_model_(not_supported|runtime_unavailable)/)
            expect((await fixture.facade.listManagedModels()).some(item => item.upstreamModel === model)).toBe(false)
            row.path = 'historical protocol; new admission refused'
            row.status = 'Passed'
            continue
          }
          let id: string
          if (candidate && candidate.supportState === 'supported') {
            const added = await fixture.facade.addSelectedProviderModels({
              registryFingerprint, providerInstallationId: installationId, previewToken: preview.previewToken,
              selectedModelIds: [candidate.id], ...(candidate.allowedTemplates?.includes(template) ? { selectedTemplates: { [candidate.id]: template } } : {}),
            })
            const matches = added.models.filter(item => item.upstreamModel === model && item.mediaKind === group.media)
            const catalog = await fixture.configuration.listRuntimeCatalog()
            const actual = matches.find(item => catalog.mediaModelConfigs.find(config => config.id === item.id)?.adapterId === group.adapter)
            if (!actual && matches.length && (group.adapter === 'google.gemini-interactions' || group.media === 'text')) {
              const manual = await fixture.facade.addManagedModel({ registryFingerprint, providerInstallationId: installationId, upstreamModel: model, templateId: template })
              id = manual.id
              row.path = 'preview+checked-add; explicit reviewed protocol manual add'
            } else {
              expect(actual, row.key + ' checked selection did not preserve adapter').toBeDefined()
              id = actual!.id
              row.path = 'preview+checked-add'
            }
          } else {
            // The public reviewed manual route is required when an auxiliary internal
            // service has no remote model name or the catalog omits a reviewed model.
            const manual = await fixture.facade.addManagedModel({ registryFingerprint, providerInstallationId: installationId, upstreamModel: model,
              ...((group.media === 'text' || group.media === 'image') ? { templateId: template } : {}) })
            id = manual.id
            row.path = 'preview+reviewed-manual-add'
          }
          const listed = (await fixture.facade.listManagedModels()).find(item => item.id === id)
          expect(listed, row.key).toMatchObject({ providerInstallationId: installationId, upstreamModel: model, mediaKind: group.media,
            enabled: true, runtimeReadiness: 'ready', availability: 'available', lifecycle: 'managed' })
          await fixture.facade.setDefaultManagedModel({ registryFingerprint, mediaKind: group.media, modelConfigId: id,
            ...(listed!.audioIntent ? { audioIntent: listed!.audioIntent } : {}) })
          expect((await fixture.facade.listManagedModels()).find(item => item.id === id)?.isDefault).toBe(true)
          const binding = await fixture.configuration.resolveRuntimeBinding(id, group.media)
          expect(binding).toMatchObject({ providerDefinitionId: group.provider, adapterId: group.adapter, upstreamModel: model, mediaKind: group.media, credentials: { apiKey: 'test-fixture-public-admission' } })
          expect(new URL(String(binding.transport?.endpoint ?? binding.endpointConfig.baseUrl)).hostname).toBe(new URL(group.url).hostname)
          for (const surface of group.media === 'text' ? ['canvas'] as const : ['chat', 'canvas'] as const)
            expect(fixture.runtimes.assertRuntimeBinding(binding, surface).adapterId).toBe(group.adapter)
          await fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: id, enabled: false })
          await expect(fixture.configuration.resolveRuntimeBinding(id, group.media)).rejects.toBeDefined()
          await fixture.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: id, enabled: true })
          expect((await fixture.configuration.resolveRuntimeBinding(id, group.media)).providerConnectionId).toBe(binding.providerConnectionId)
          bindings.set(model, { id, connection: binding.providerConnectionId, profile: binding.providerProfileId, credential: binding.credentialBindingId })
          row.modelConfigId = id
          row.status = 'Passed'
        } catch (error) { row.failure = safeError(error) }
      }
      expect(fixture.forbidden).not.toHaveBeenCalled()
      const originalDefaults = (await fixture.dataStore.read()).providerConfigurationV5!.defaults
      await fixture.close()
      fixture = await createPublicAdmissionFixture(directory, group.models)
      expect((await fixture.dataStore.read()).providerConfigurationV5!.defaults).toEqual(originalDefaults)
      expect((await fixture.facade.listProviderInstallations()).some(item => item.id === installationId)).toBe(true)
      const reopened = await fixture.facade.listManagedModels()
      for (const row of evidence.filter(row => row.path === 'historical protocol; new admission refused')) {
        expect(reopened.some(item => item.upstreamModel === row.model)).toBe(false)
        row.restart = true
      }
      for (const [model, saved] of bindings) {
        const binding = await fixture.configuration.resolveRuntimeBinding(saved.id, group.media)
        expect(binding).toMatchObject({ adapterId: group.adapter, upstreamModel: model, providerConnectionId: saved.connection, providerProfileId: saved.profile, credentialBindingId: saved.credential })
        expect((await fixture.facade.listManagedModels()).find(item => item.id === saved.id)).toMatchObject({ enabled: true, runtimeReadiness: 'ready', availability: 'available' })
        evidence.find(row => row.model === model)!.restart = true
      }
      expect(fixture.providerFetch).not.toHaveBeenCalled()
      expect(fixture.forbidden).not.toHaveBeenCalled()
      const data = await readFile(join(directory, 'data.json'), 'utf8')
      expect(data).not.toContain('test-fixture-public-admission')
      expect((await fixture.dataStore.read()).imageTasks).toHaveLength(0)
      expect((await fixture.dataStore.read()).tasks).toHaveLength(0)
    } catch (error) {
      for (const model of group.models) if (!evidence.some(row => row.model === model))
        evidence.push({ key: [group.provider, group.adapter, model].join('|'), provider: group.provider, service: group.scope ?? 'default',
          adapter: group.adapter, model, media: group.media, source: group.source, status: 'Failed', failure: safeError(error) })
      if (evidence.every(row => row.status === 'Passed')) evidence[0]!.status = 'Failed', evidence[0]!.failure = safeError(error)
    } finally {
      await fixture.close()
      await writeFile(join(directory, 'admission-evidence.json'), JSON.stringify({ boundary: 'Local public admission only. No generation, artifacts, UI or live-account success claimed.', group: group.id, evidence }, null, 2))
    }
    expect(evidence.filter(row => row.status !== 'Passed' || !row.restart), directory).toEqual([])
  }, 120_000)

  it.each([
    { group: 'bailian-C', names: ['qwen3-max', 'qwen3-max-2026-01-23', 'deepseek-v4-flash', 'qwen-turbo'] },
    { group: 'bailian-video', names: ['animate-anyone-gen2', 'emoji-v1', 'emo-v1', 'liveportrait'] },
    { group: 'bailian-images', names: ['qwen-image', 'qwen-image-edit'] },
    { group: 'bailian-speech-synthesizer', names: ['qwen-tts', 'cosyvoice-v3'] },
    { group: 'google-video', names: ['veo-2.0-generate-001'] },
    { group: 'kling-video', names: ['kling-v1', 'kling-v1-5', 'kling-v1-6', 'kling-v2-master', 'kling-v2-1', 'kling-v2-1-master'] },
  ])('$group: refuses exact retired/unverified targets, without inventing availability', async ({ group: groupId, names }) => {
    const group = PUBLIC_ADMISSION_GROUPS.find(item => item.id === groupId)!
    const directory = await createDirectory('refused-' + groupId)
    const f = await createPublicAdmissionFixture(directory, names)
    try {
      const { registryFingerprint } = await f.facade.listProviderDefinitions()
      const installation = await f.facade.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: group.provider, connectionKind: 'official',
        ...(group.scope ? { connectionScope: group.scope } : {}), url: group.url, apiKey: 'fixture-refused' })
      for (const upstreamModel of names) {
        // kling-v2-1 is independently supported as an IMAGE. Explicit video preset
        // admission must not borrow that support merely because the string matches.
        if (groupId === 'kling-video' && upstreamModel === 'kling-v2-1') {
          const model = await f.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
          await expect(f.configuration.resolveRuntimeBinding(model.id, 'video')).rejects.toBeDefined()
        } else await expect(f.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })).rejects.toBeDefined()
      }
      expect(f.forbidden).not.toHaveBeenCalled()
    } finally { await f.close() }
  })

  it('keeps official and generic relay credentials distinct without inferring private contracts from URL', async () => {
    const directory = await createDirectory('same-name')
    const f = await createPublicAdmissionFixture(directory, ['gpt-image-2', 'seed-audio-1.0'])
    try {
      const { registryFingerprint } = await f.facade.listProviderDefinitions()
      const bindings = []
      for (const [providerDefinitionId, connectionKind, url, adapter] of [
        ['openai-compatible', 'official', 'https://api.openai.com/v1', 'openai.images'],
        ['third-party-compatible', 'custom', 'https://www.moyu.info', 'openai.images'],
        ['third-party-compatible', 'custom', 'https://relay.example.test', 'openai.images'],
      ] as const) {
        const installation = await f.facade.upsertProviderInstallation({ registryFingerprint, providerDefinitionId, connectionKind, url, apiKey: 'fixture-' + adapter })
        const model = await f.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'gpt-image-2' })
        const binding = await f.configuration.resolveRuntimeBinding(model.id, 'image')
        expect(binding.adapterId).toBe(adapter)
        expect(new URL(String(binding.endpointConfig.baseUrl)).origin).toBe(new URL(url).origin)
        bindings.push(binding)
        if (url.includes('relay.example')) await expect(f.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'seed-audio-1.0' })).rejects.toBeDefined()
      }
      expect(new Set(bindings.map(binding => binding.providerConnectionId)).size).toBe(3)
      expect(new Set(bindings.map(binding => binding.credentialBindingId)).size).toBe(3)
      expect(f.forbidden).not.toHaveBeenCalled()
    } finally { await f.close() }
  })
})
