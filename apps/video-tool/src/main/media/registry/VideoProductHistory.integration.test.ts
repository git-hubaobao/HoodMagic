import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { createNativeCanvasNodes } from '../../creative/tools/NativeCanvasCreation'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { videoCreationDenial } from '../../features/generation/video/VideoCreationAdmission'
import { createPublicAdmissionFixture } from '../ProviderPublicAdmissionFixture'
import { seedHistoricalSeedanceStore, seedanceRevisionTwoFixtures } from '../testFixtures/seedanceRevisionTwo'
import { additionalOfficialSeedancePresets } from './volcengineVideoContract'

const videoNode = { key: 'shot', position: { x: 0, y: 0 }, kind: 'video', generationMode: 'reference' } as const

async function expectNoNewVideo(fixture: Awaited<ReturnType<typeof createPublicAdmissionFixture>>,
  modelId: string, profileId: string, upstreamModel: string) {
  const service = fixture.configuration
  const { catalog, bindings } = await service.inspectRuntimeBindings('video')
  expect(bindings.has(modelId)).toBe(false)
  expect(catalog.defaults.defaultVideoModelId).toBeUndefined()
  expect(resolveGenerationCatalogCapabilityForIdentity({ mediaKind: 'video', providerId: profileId,
    modelId: upstreamModel, modelConfigId: modelId }, catalog)).toBeUndefined()
  await expect(service.resolveRuntimeBinding(modelId, 'video')).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
  await expect(service.setDefaultMediaModel('video', modelId)).rejects.toMatchObject({ code: 'model_runtime_unavailable' })

  // Same catalog and preparation function as the native MCP canvas_create_nodes port.
  const renderer = await service.listRendererGenerationRuntimeCatalog()
  expect(renderer.defaults.video).toBeUndefined()
  expect(createNativeCanvasNodes(renderer, [videoNode])[0]).toMatchObject({ data: { modelConfigId: '' } })
  for (const generationMode of ['reference', 'edit'] as const) {
    expect(() => createNativeCanvasNodes(renderer, [{ ...videoNode, generationMode, modelConfigId: modelId }]))
      .toThrowError(expect.objectContaining({ code: 'canvas_creation_model_unavailable', outcome: 'not_executed' }))
  }
  expect(fixture.providerFetch).not.toHaveBeenCalled()
  expect(fixture.forbidden).not.toHaveBeenCalled()
}

// No policy mocks. Restore an old protocol config directly into a test-owned store, not via new admission.
it('projects an old frame-only default as unavailable on two cold reads without erasing its persisted identity', async () => {
  const root = resolve(process.cwd(), '../../output/b1/legacy-config')
  await mkdir(root, {recursive:true})
  const dir = await mkdtemp(join(root,'cold-'))
  const seed = await seedHistoricalSeedanceStore(dir,seedanceRevisionTwoFixtures[1]!)
  const saved = seed.original
  const old = additionalOfficialSeedancePresets().find(item => item.upstreamModel === 'doubao-seedance-1-5-Pro-251215')!
  const model = saved.providerConfigurationV5.mediaModelConfigs.find((item: {id:string})=>item.id===seed.modelId)
  model.upstreamModel = old.upstreamModel
  model.capabilityValues = old.capabilityValues
  if (model.templateId) model.templateId = 'preset:support.' + old.id
  const file = join(dir,'data.json')
  await writeFile(file,JSON.stringify(saved))
  expect(saved.providerConfigurationV5.defaults.defaultVideoModelId).toBe(seed.modelId)
  for (let read = 0; read < 2; read++) {
    const fixture = await createPublicAdmissionFixture(dir,[])
    try {
      const catalog = await fixture.configuration.listRuntimeCatalog()
      expect(catalog.defaults.defaultVideoModelId).toBeUndefined()
      expect(catalog.mediaModelConfigs.find(item=>item.id===seed.modelId)).toMatchObject({
        upstreamModel:old.upstreamModel,enabled:true,runtimeReadiness:{state:'unavailable'},
      })
      await expectNoNewVideo(fixture, seed.modelId, seed.profileId, old.upstreamModel)
      await expect(fixture.configuration.setMediaModelEnabled(seed.profileId, seed.modelId, true))
        .rejects.toMatchObject({ code: 'model_policy_invalid' })
    } finally { await fixture.close() }
    expect(JSON.parse(await readFile(file,'utf8')).providerConfigurationV5).toEqual(saved.providerConfigurationV5)
  }
}, 20000)

it.each(['model', 'connection', 'profile'] as const)(
  'persists manual video selection, keeps %s disabled across restart and auto-selects only after explicit re-enabling', async layer => {
    const root = resolve(process.cwd(), '../../output/b1/legacy-config')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, `${layer}-`))
    const reviewed = seedanceRevisionTwoFixtures[1]!
    const { modelId, profileId, connectionId } = await seedHistoricalSeedanceStore(dir, reviewed)
    const toggle = (service: Awaited<ReturnType<typeof createPublicAdmissionFixture>>['configuration'], enabled: boolean) => {
      if (layer === 'profile') return service.setProviderProfileEnabled(profileId, enabled)
      if (layer === 'connection') return service.setProviderConnectionEnabled(profileId, connectionId, enabled)
      return service.setMediaModelEnabled(profileId, modelId, enabled)
    }
    const initial = await createPublicAdmissionFixture(dir, [])
    try {
      const service = initial.configuration
      const renderer = await service.listRendererGenerationRuntimeCatalog()
      expect(renderer.defaults.video).toBe(modelId)
      expect(createNativeCanvasNodes(renderer, [videoNode])[0]).toMatchObject({ data: { modelConfigId: modelId } })
      const binding = await service.resolveRuntimeBinding(modelId, 'video')
      expect(binding.upstreamModel).toBe(reviewed.upstreamModel)
      // Even an admitted model cannot turn a legacy draft into a new first-frame submission.
      expect(videoCreationDenial(binding, 'https://ark.cn-beijing.volces.com/api/v3',
        { generationMode: 'first_frame', duration: 5, ratio: '16:9' }, [{ mediaKind: 'image', role: 'first_frame' }]))
        .toBe('video_generation_request_invalid')
      await toggle(service, false)
      await expectNoNewVideo(initial, modelId, profileId, reviewed.upstreamModel)
    } finally { await initial.close() }

    const reopened = await createPublicAdmissionFixture(dir, [])
    try {
      await expectNoNewVideo(reopened, modelId, profileId, reviewed.upstreamModel)
      await toggle(reopened.configuration, true)
      const catalog = await reopened.configuration.listRuntimeCatalog()
      expect(catalog.mediaModelConfigs.find(item => item.id === modelId)).toMatchObject({
        upstreamModel: reviewed.upstreamModel, catalogSource: 'manual', runtimeReadiness: { state: 'ready' },
      })
      expect(catalog.defaults.defaultVideoModelId).toBe(modelId)
      expect(reopened.providerFetch).not.toHaveBeenCalled()
      expect(reopened.forbidden).not.toHaveBeenCalled()
    } finally { await reopened.close() }
  }, 20000,
)
