import { buildVolcengineSeedanceRequestBody } from '@hoodmagic/provider-adapters'
import { VideoGenerationRequestPreparer } from '../../features/generation/video/VideoGenerationRequestPreparer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { createPublicAdmissionFixture } from '../../media/ProviderPublicAdmissionFixture'
import type { StoryboardCellDraft, StoryboardDocument, StoryboardReferenceRole } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import type { ManagedWorkbenchContent, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { assertStoryboardVideoBindingIdentity, storyboardVideoBindingIdentity } from './StoryboardVideoBindingIdentity'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { StoryboardCellGenerationService, StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import { StoryboardVersionRetryService } from './StoryboardVersionRetryService'

const target = { bookId: 'isolated-video-book', rowId: 'row', columnId: 'video', cellId: 'video-cell' }

/** Real public admission and managed-file verification; only the book repository is an isolated in-memory fixture. */
async function fixture(upstreamModel = 'doubao-seedance-2-5-260628', withAdoptedTarget = false) {
  const root = resolve(process.cwd(), '../../output/storyboard-ui-implementation-20261017/table')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'video-cell-preflight-'))
  const admission = await createPublicAdmissionFixture(directory, [])
  const { registryFingerprint } = await admission.facade.listProviderDefinitions()
  const installation = await admission.facade.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
    connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-isolated-storyboard-preflight-only' })
  const model = await admission.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
  expect(model.runtimeReadiness).toBe('ready')
  const binding = await admission.configuration.resolveRuntimeBinding(model.id, 'video')
  const supportsSeed = binding.capabilityValues.supportsSeed === true
  let document: StoryboardDocument = {
    book: { bookId: target.bookId, title: 'Isolated video cell', schemaVersion: 1, revision: 1, structureRevision: 1, defaultsRevision: 1,
      defaults: { configuration: { modelConfigId: model.id, mode: 'reference', aspectRatio: '16:9', resolution: '720p', durationSeconds: 5, generateAudio: true, ...(supportsSeed ? { seed: -1 } : {}) } },
      globalContext: '', createdAt: '2026-10-17T00:00:00Z', updatedAt: '2026-10-17T00:00:00Z' },
    rows: [{ bookId: target.bookId, rowId: target.rowId, orderKey: 0, shotNumber: '1', title: '', revision: 2 }],
    columns: ['video', 'first', 'last'].map((columnId, index) => ({ bookId: target.bookId, columnId, kind: index ? 'image' : 'video', title: columnId, revision: 1,
      binding: { kind: 'reference' as const, role: index ? index === 1 ? 'first_frame' as const : 'last_frame' as const : 'reference_video' as const, semanticOrder: index },
      options: [], generationDefaults: emptyStoryboardDraft() })),
    cells: [{ ...target, revision: 1, valueRevision: 4, draftRevision: 3, value: withAdoptedTarget ? {kind:'media',slots:[{slotId:'previous-video',selectedVersionId:'previous-video-version',role:'reference_video',order:0,includedInVideoInput:true}]} : { kind: 'empty' },
      draft: { ...emptyStoryboardDraft(), modelConfigId: model.id, mode: 'reference', prompt: 'A camera moves through an isolated fictional set.', parameters: { aspectRatio: '16:9', resolution: '720p', durationSeconds: 5, generateAudio: false, ...(supportsSeed ? { seed: 0 } : {}) } } }],
  }
  const originals = new Map<string, ManagedWorkbenchContent>()
  const versions = new Map<string, { versionId: string; cellId: string; mediaSource: { contentId: string; mediaKind: 'image'; availability: 'available' } }>()
  const workbench = vi.fn(async (call: { type: string; input: Record<string, unknown> }): Promise<unknown> => {
    if (call.type === 'getStoryboardBook') return document
    if (call.type === 'getStoryboardVersion') return versions.get(String(call.input.versionId))
    if (call.type === 'getManagedContent') return originals.get(String(call.input.id))
    throw new Error('Unexpected preflight write or read: ' + call.type)
  })
  const store = { workbench } as unknown as WorkbenchStorePort
  const managed = new ManagedContentStore(directory, store)
  await mkdir(join(managed.directory, 'blobs'), { recursive: true })
  for (const [index, slotId] of ['first', 'last'].entries()) {
    const bytes = await sharp({ create: { width: 640, height: 640, channels: 3, background: index ? '#446688' : '#886644' } }).png().toBuffer()
    const hash = createHash('sha256').update(bytes).digest('hex'), id = hash + '.png'
    const content: ManagedWorkbenchContent = { id, sha256: hash, relativePath: 'blobs/' + id, contentKind: 'image', mimeType: 'image/png', sizeBytes: bytes.length,
      originalName: slotId + '.png', createdAt: '2026-10-17T00:00:00Z' }
    originals.set(id, content)
    await writeFile(join(managed.directory, content.relativePath), bytes, { flag: 'wx' })
    const cellId = slotId + '-cell'
    versions.set(slotId + '-version', { versionId: slotId + '-version', cellId, mediaSource: { contentId: id, mediaKind: 'image', availability: 'available' } })
    document = { ...document, cells: [...document.cells, { ...target, columnId: slotId, cellId, revision: 1, valueRevision: 6 + index, draftRevision: 0,
      draft: emptyStoryboardDraft(), value: { kind: 'media', slots: [{ slotId, selectedVersionId: slotId + '-version', role: slotId === 'first' ? 'first_frame' : 'last_frame', includedInVideoInput: true, order: 0 }] } }] }
  }
  const deps = { store, library: { initialize: vi.fn(async () => {}), managed },
    catalog: () => admission.configuration.listRuntimeCatalog(), resolveVideoBinding: (id: string) => admission.configuration.resolveRuntimeBinding(id, 'video'),
    resolveAudioBinding: admission.forbidden, validateAudioReferences: admission.forbidden, text: {}, image: {},
  } as unknown as StoryboardInvocationDependencies
  const setDraft = (patch: Partial<StoryboardCellDraft>) => { document = { ...document, cells: document.cells.map(cell => cell.cellId === target.cellId ? { ...cell, draftRevision: cell.draftRevision + 1, draft: { ...cell.draft, ...patch } } : cell) } }
  const setRole = (slotId: string, role: StoryboardReferenceRole) => { document = { ...document, cells: document.cells.map(cell => cell.value.kind === 'media' ?
    { ...cell, value: { kind: 'media', slots: cell.value.slots.map(slot => slot.slotId === slotId ? { ...slot, role } : slot) } } : cell) } }
  const noNetwork = () => { expect(admission.forbidden).not.toHaveBeenCalled(); expect(admission.providerFetch).not.toHaveBeenCalled(); expect(admission.catalogRequests).toEqual([]) }
  return { factory: new StoryboardCellInvocationFactory(deps), deps, admission, model, supportsSeed, registryFingerprint, setDraft, setRole, originals, managed, noNetwork, workbench,
    document: () => document,
    currentDraft: () => document.cells[0]!.draft, close: () => admission.close() }
}

describe('standalone storyboard video cells use exact Main model bindings', () => {
  it('does not implicitly reference the adopted output of its own formal video reference column', async () => {
    const f=await fixture('doubao-seedance-2-5-260628',true)
    try {
      const before=structuredClone(f.document().cells[0]!.value),prepared=await f.factory.prepare(target)
      expect(prepared.inputSnapshot.references).toEqual([])
      expect(prepared.contentIds).toEqual([])
      expect(f.workbench.mock.calls.some(([call])=>call.type==='getStoryboardVersion')).toBe(false)
      expect(f.document().cells[0]!.value).toEqual(before)
      expect(prepared.dependencyGuard.cells).toContainEqual({cellId:target.cellId,expectedValueRevision:4,expectedDraftRevision:3})
      f.noNetwork()
    } finally { await f.close() }
  },30000)
  it.each(['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'])('prepares %s through public admission without network, credentials, or a Canvas graph in snapshots', async upstreamModel => {
    const f = await fixture(upstreamModel)
    try {
      const prepared = await f.factory.prepare(target)
      expect(prepared.mediaKind).toBe('video')
      expect(prepared.videoProductMode).toBe('reference')
      expect(prepared.configurationSnapshot).toMatchObject({ modelConfigId: f.model.id, modelId: upstreamModel, generationMode: 'text_only', ratio: '16:9', duration: 5, generateAudio: false })
      if (f.supportsSeed) expect(prepared.configurationSnapshot.seed).toBe(0)
      else expect(prepared.configurationSnapshot).not.toHaveProperty('seed')
      expect(prepared.inputSnapshot).toEqual({ prompt: f.currentDraft().prompt, references: [] })
      expect(prepared).not.toHaveProperty('graphSnapshot')
      expect(prepared.videoBindingIdentity).toMatchObject({ modelConfigId: f.model.id, upstreamModel, adapterId: 'volcengine.seedance', contractVersion: 1 })
      expect(JSON.stringify(prepared)).not.toContain('isolated-storyboard-preflight-only')
      expect(JSON.stringify(prepared)).not.toMatch(/credentials|endpointConfig|apiKey|snapshotId|ownerNodeId/u)
      f.noNetwork()
    } finally { await f.close() }
  }, 30000)

  it('freezes exact adopted reference originals in selection order and guards their source revisions', async () => {
    const f = await fixture()
    try {
      f.setRole('first', 'reference_image'); f.setRole('last', 'reference_image')
      f.setDraft({ mode: 'reference', mediaSelections: ['last', 'first'] })
      const prepared = await f.factory.prepare(target)
      const references = prepared.inputSnapshot.references as Array<Record<string, unknown>>
      expect(references).toHaveLength(2)
      expect(references.map(item => item.role)).toEqual(['reference_image', 'reference_image'])
      expect(references.map(item => item.contentId)).toEqual([...f.originals.keys()].reverse())
      for (const [order, reference] of references.entries()) {
        expect(reference).toMatchObject({ kind: 'storyboard_cell_content', origin: 'storyboard', ...target, order })
        const original = f.originals.get(String(reference.contentId))!
        expect(reference).toMatchObject({ contentIdentity: 'sha256:' + original.sha256, contentHash: original.sha256, sizeBytes: original.sizeBytes, mediaKind: 'image' })
      }
      expect(prepared.dependencyGuard.cells).toEqual(expect.arrayContaining([{ cellId: 'first-cell', expectedValueRevision: 6 }, { cellId: 'last-cell', expectedValueRevision: 7 }]))
      const serialized = JSON.stringify(prepared.inputSnapshot)
      expect(serialized).not.toMatch(/filePath|https:|hoodmagic-workbench|snapshotId|ownerNodeId/u)
      f.setDraft({ prompt: 'A later draft cannot mutate an accepted preparation.' })
      expect(prepared.inputSnapshot.prompt).toBe('A camera moves through an isolated fictional set.')
      f.noNetwork()
    } finally { await f.close() }
  }, 30000)

  it('rejects wrong frame roles, advanced modes, invalid exact controls, and tampered managed originals before submission', async () => {
    const f = await fixture()
    try {
      const base = f.currentDraft()
      for (const mode of ['text_only','first_frame','last_frame','first_last_frame','extend','multi_reference','edit']) {
        f.setDraft({ ...base, mode })
        await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'storyboard_mode_unsupported' })
      }
      f.setDraft(base)
      f.setDraft({ parameters: { ...base.parameters, seed: 0 } })
      await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'storyboard_parameter_invalid', message: expect.stringContaining('does not support seed') })
      f.setDraft({ ...base, mode: 'first_frame', mediaSelections: ['first'], parameters: { ...base.parameters, aspectRatio: '16:9' } })
      await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'storyboard_mode_unsupported' })
      f.setDraft({ ...base, mode: 'first_last_frame', mediaSelections: ['first', 'last'] })
      await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'storyboard_mode_unsupported' })
      for (const patch of [{ mode: 'edit' }, { parameters: { ...base.parameters, durationSeconds: 0 } }, { parameters: { ...base.parameters, seed: 2147483648 } },
        { parameters: { ...base.parameters, resolution: 'imaginary' } }, { parameters: { ...base.parameters, primarySource: 'not-an-authorized-source' } }]) {
        f.setDraft({ ...base, ...patch })
        await expect(f.factory.prepare(target)).rejects.toBeDefined()
      }
      f.setDraft({ ...base, mode: 'reference', mediaSelections: ['first'] })
      await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'storyboard_reference_missing' })
      f.setRole('first', 'reference_image')
      const content = [...f.originals.values()][0]!
      await writeFile(join(f.managed.directory, content.relativePath), Buffer.from('altered fixture only'))
      await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'content_integrity_failed' })
      f.noNetwork()
    } finally { await f.close() }
  }, 30000)

  it('preserves the accepted binding identity and refuses disabled or rebound video configurations', async () => {
    const f = await fixture()
    try {
      const binding = await f.admission.configuration.resolveRuntimeBinding(f.model.id, 'video')
      const identity = storyboardVideoBindingIdentity(binding)
      expect(() => assertStoryboardVideoBindingIdentity(identity, binding)).not.toThrow()
      for (const changed of [{ ...binding, providerConnectionId: 'another-connection' }, { ...binding, upstreamModel: 'another-model' },
        { ...binding, capabilityValues: { ...binding.capabilityValues, supportsAudio: false } }])
        expect(() => assertStoryboardVideoBindingIdentity(identity, changed)).toThrow()
      expect(() => assertStoryboardVideoBindingIdentity(undefined, binding)).toThrow()
      await f.admission.facade.setManagedModelEnabled({ registryFingerprint: f.registryFingerprint, modelConfigId: f.model.id, enabled: false })
      await expect(f.factory.prepare(target)).rejects.toMatchObject({ code: 'storyboard_model_unavailable' })
      f.noNetwork()
    } finally { await f.close() }
  }, 30000)

  it('retries only the retained video recipe and rejects references owned by another cell', async () => {
    const f = await fixture()
    try {
      f.setRole('first', 'reference_image')
      f.setDraft({ mode: 'reference', mediaSelections: ['first'] })
      const frozen = await f.factory.prepare(target)
      const run = { id: 'accepted-video-run', commandId: 'accepted-command', workflowId: 'real-cell-execution-scope', nodeId: target.cellId,
        owner: { kind: 'storyboard', ...target }, mediaKind: 'video', status: 'succeeded', inputSnapshot: frozen.inputSnapshot,
        configurationSnapshot: frozen.configurationSnapshot } as unknown as GenerationRun
      const read = f.workbench.getMockImplementation()!
      f.workbench.mockImplementation(async call => {
        if (call.type === 'getStoryboardGenerationRecord') return { view: { runId: run.id }, executionScopeId: run.workflowId, frozenInput: frozen }
        if (call.type === 'getStoryboardVersion' && call.input.versionId === 'generated-version') return { versionId: 'generated-version', cellId: target.cellId,
          origin: 'generation', foreignHistory: false, sourceRunId: run.id }
        return read(call)
      })
      const startPrepared = vi.fn(async (_request: unknown, prepare: () => Promise<StoryboardPreparedInvocation>) => prepare())
      const service = new StoryboardVersionRetryService({ ...f.deps, host: { queries: { requireRun: async () => run } } } as unknown as ConstructorParameters<typeof StoryboardVersionRetryService>[0],
        { startPrepared } as unknown as StoryboardCellGenerationService)
      f.setDraft({ prompt: 'A new draft must never replace historical video intent.', modelConfigId: 'current-draft-model', parameters: { seed: 11 } })
      const preview = await service.preview({ target, versionId: 'generated-version' })
      expect(preview.mediaKind).toBe('video')
      expect(startPrepared).not.toHaveBeenCalled()
      const prepared = await service.retry({ commandId: 'explicit-retry', target, versionId: 'generated-version', expectedValueRevision: 4,
        expectedDraftRevision: f.document().cells[0]!.draftRevision, expectedContextToken: preview.contextToken }) as unknown as StoryboardPreparedInvocation
      expect(prepared.inputSnapshot).toEqual(frozen.inputSnapshot)
      expect(prepared.configurationSnapshot).toEqual(frozen.configurationSnapshot)
      expect(prepared.videoBindingIdentity).toEqual(frozen.videoBindingIdentity)
      const current = frozen.configurationSnapshot
      for (const generationMode of ['text_only','first_frame','last_frame','first_last_frame','extend','edit']) {
        const configurationSnapshot = { ...current, generationMode }
        Object.assign(frozen, { configurationSnapshot })
        Object.assign(run, { configurationSnapshot })
        await expect(service.preview({ target, versionId: 'generated-version' })).rejects.toMatchObject({ code: 'storyboard_mode_unsupported' })
      }
      Object.assign(frozen, { configurationSnapshot: current })
      Object.assign(run, { configurationSnapshot: current })
      const original = frozen.inputSnapshot
      const framed = { ...original, references: [{ ...(original.references as Array<Record<string, unknown>>)[0], role: 'first_frame' }] }
      Object.assign(frozen, { inputSnapshot: framed })
      Object.assign(run, { inputSnapshot: framed })
      await expect(service.preview({ target, versionId: 'generated-version' })).rejects.toMatchObject({ code: 'storyboard_snapshot_mismatch' })
      expect(startPrepared).toHaveBeenCalledTimes(1)
      Object.assign(frozen, { inputSnapshot: original })
      const forged = { ...frozen.inputSnapshot, references: [{ ...(frozen.inputSnapshot.references as Array<Record<string, unknown>>)[0], cellId: 'another-cell' }] }
      Object.assign(frozen, { inputSnapshot: forged }); Object.assign(run, { inputSnapshot: forged })
      await expect(service.preview({ target, versionId: 'generated-version' })).rejects.toMatchObject({ code: 'storyboard_snapshot_mismatch' })
      f.noNetwork()
    } finally { await f.close() }
  }, 30000)
})


it.each(['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'])('freezes typed official registrations through the real %s binding without inventing an asset URI', async upstreamModel => {
  const f = await fixture(upstreamModel)
  try {
    const officialRegistrations = [{ kind: 'official_registration' as const, registrationId: 'registration-owned', mediaKind: 'image' as const, role: 'reference_image' as const }]
    f.setDraft({ mode: 'reference', parameters: { ...f.currentDraft().parameters, officialRegistrations } })
    const prepared = await f.factory.prepare(target)
    expect(prepared.configurationSnapshot.officialRegistrations).toEqual(officialRegistrations)
    expect(prepared.videoBindingIdentity?.adapterId).toBe('volcengine.seedance')
    expect(JSON.stringify(prepared)).not.toContain('asset://')
    const runtimeBinding = await f.admission.configuration.resolveRuntimeBinding(f.model.id, 'video')
    const resolveOfficialPortrait = vi.fn(async () => ({ registrationId: 'registration-owned', assetId: 'asset-owned-fixture', contentIdentity: 'sha256:' + 'b'.repeat(64), scope: { connectionId: runtimeBinding.providerConnectionId, managementScope: 'verified-fixture-account', projectName: 'default', region: 'cn-beijing' }, verifiedAt: '2026-10-28T00:00:00Z', mediaFacts: { mimeType: 'image/png', sizeBytes: 1024, width: 512, height: 512 } }))
    const requestPreparer = new VideoGenerationRequestPreparer({ resolveRuntimeBinding: async () => runtimeBinding, resolveOfficialPortrait, resolveMediaModel: f.admission.forbidden, getMediaProviderCredential: f.admission.forbidden, references: { resolve: f.admission.forbidden } })
    const run = { id: 'storyboard-portrait-run', mediaKind: 'video', owner: { kind: 'storyboard', ...target }, inputSnapshot: prepared.inputSnapshot, configurationSnapshot: prepared.configurationSnapshot } as unknown as GenerationRun
    const execution = await requestPreparer.prepare(run)
    expect(resolveOfficialPortrait).toHaveBeenCalledWith('registration-owned', runtimeBinding, officialRegistrations[0])
    expect(buildVolcengineSeedanceRequestBody(execution.request).content).toContainEqual({ type: 'image_url', image_url: { url: 'asset://asset-owned-fixture' }, role: 'reference_image' })
    expect(JSON.stringify(buildVolcengineSeedanceRequestBody(execution.request))).not.toMatch(/registration-owned|verified-fixture-account/)
    resolveOfficialPortrait.mockRejectedValueOnce(new Error('ark_portrait_account_unverified'))
    await expect(requestPreparer.prepare(run)).rejects.toThrow('account_unverified')
    f.noNetwork()
  } finally { await f.close() }
}, 30000)
