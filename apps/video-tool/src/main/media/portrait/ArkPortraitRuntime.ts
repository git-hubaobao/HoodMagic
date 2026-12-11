import { safeStorage, shell } from 'electron'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { sha256LocalFile } from '../../assets/LocalAssetUploadByteVerification'
import { ArkPortraitService, ARK_PORTRAIT_MODELS, type PortraitOriginal } from './ArkPortraitService'
import { createArkPortraitTransport, ArkPortraitError } from './ArkPortraitTransport'
import { createArkInferenceOwnershipVerifier } from './ArkInferenceOwnershipVerifier'
import { createArkPortraitGroupOwnershipVerifier } from './ArkPortraitGroupOwnershipVerifier'

const services = new WeakMap<object, ArkPortraitService>()
/** Lazily shared by IPC and all generation surfaces. Credentials and original paths stay in Main. */
export function getArkPortraitService(core: Pick<MainCoreRuntime, 'getWorkbenchLibraryService' | 'getVideoToolDataDir' | 'getProviderHttpFetch' | 'getMediaConfigurationV5Service'>): ArkPortraitService {
  const existing = services.get(core)
  if (existing) return existing
  const inspectOriginal = async (entryId: string, purpose: 'upload' | 'reference'): Promise<PortraitOriginal> => {
    const library = core.getWorkbenchLibraryService(); await library.initialize()
    const stored = await library.sources.requireEntry(entryId)
    // Classification controls new uploads; removing it does not revoke an existing registration.
    if ((purpose === 'upload' && !stored.entry.categories?.includes('portrait')) || !['image', 'video', 'audio'].includes(stored.entry.contentKind)) throw new ArkPortraitError('ark_portrait_local_original_required')
    const original = await library.sources.resolveLocal(stored.entry)
    if (!('filePath' in original)) throw new ArkPortraitError('ark_portrait_local_original_required')
    const mediaKind = stored.entry.contentKind as 'image' | 'video' | 'audio'
    // Freeze original bytes in the existing managed store before probing or publishing.
    const managed = await library.managed.importFile(original.filePath, { originalName: original.originalName })
    if (managed.content.contentKind !== mediaKind) throw new ArkPortraitError('ark_portrait_media_type_mismatch')
    const frozen = await library.managed.resolve(managed.content.id)
    const mediaFacts = await inspectVideoInputFile(frozen.filePath, mediaKind === 'image' ? 'Image' : mediaKind === 'video' ? 'Video' : 'Audio')
    const sha256 = await sha256LocalFile(frozen.filePath, mediaFacts.sizeBytes)
    if (sha256 !== managed.content.sha256) throw new ArkPortraitError('ark_portrait_content_changed')
    return { entryId, title: stored.entry.title, contentIdentity: `sha256:${sha256}`, mediaKind, mediaFacts }
  }
  const transport = createArkPortraitTransport(core.getProviderHttpFetch() as typeof fetch)
  const service = new ArkPortraitService({
    dataDirectory: core.getVideoToolDataDir(), cipher: safeStorage,
    transport,
    verifyInferenceOwnership: createArkInferenceOwnershipVerifier(transport),
    verifyWritableGroup: createArkPortraitGroupOwnershipVerifier(transport),
    resolveRuntimeBinding: id => core.getMediaConfigurationV5Service().resolveRuntimeBinding(id, 'video'),
    listModels: async () => {
      const catalog = await core.getMediaConfigurationV5Service().listRuntimeCatalog()
      const officialProfiles = new Set(catalog.providerProfiles.filter(profile => profile.providerDefinitionId === 'volcengine').map(profile => profile.id))
      const officialConnections = new Set(catalog.providerConnections.filter(connection => officialProfiles.has(connection.providerProfileId) && connection.enabled).map(connection => connection.id))
      return catalog.mediaModelConfigs.filter(model => officialConnections.has(model.providerConnectionId) && model.adapterId === 'volcengine.seedance' && (ARK_PORTRAIT_MODELS as readonly string[]).includes(model.upstreamModel) && model.enabled && model.runtimeReadiness.state === 'ready').map(model => ({ id: model.id, label: model.label, providerConnectionId: model.providerConnectionId }))
    },
    inspectOriginal,
    publishOriginal: async (original, storageConnectionId, operationId) => {
      const library = core.getWorkbenchLibraryService()
      if ((await inspectOriginal(original.entryId, 'upload')).contentIdentity !== original.contentIdentity) throw new ArkPortraitError('ark_portrait_content_changed')
      const batch = await library.upload({ operationId: `portrait:${operationId}`, entryIds: [original.entryId], connectionId: storageConnectionId, folderId: null })
      let current = batch
      const started = Date.now()
      while (current.state === 'running' && Date.now() - started < 120000) { await new Promise(resolve => setTimeout(resolve, 150)); current = await library.batches.get(batch.id) }
      if (current.state !== 'completed') throw new ArkPortraitError('ark_portrait_storage_upload_pending')
      const stored = await library.sources.requireEntry(original.entryId)
      const placement = stored.placements.find(row => row.scope.kind === 'cloud' && row.scope.connectionId === storageConnectionId && !row.deletedAt && row.cloudObject?.contentHash === original.contentIdentity.slice(7))
      if (!placement?.cloudObject) throw new ArkPortraitError('ark_portrait_storage_receipt_missing')
      return { url: placement.cloudObject.publicUrl }
    },
    openExternal: url => shell.openExternal(url),
  })
  services.set(core, service)
  return service
}
