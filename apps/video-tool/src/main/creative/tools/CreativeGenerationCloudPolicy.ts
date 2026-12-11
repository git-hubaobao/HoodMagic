import { isBailianLegacyImageModel } from '@hoodmagic/provider-adapters'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CreativeProjectService } from '../CreativeProjectService'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import { libraryIdentity, libraryRecord } from '../../../shared/workbench/libraryValidation'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Contracts'
import { resolveStoryboardCellModelId } from '../../../shared/workbench/storyboardCellModelSelection'

type Kind = 'text' | 'image' | 'audio' | 'video'
export type CreativeGenerationTransfer = Readonly<{ kind: Kind; modelConfigId: string | undefined; hasReferences: boolean; hasVideoReferences: boolean }>
/** Mirrors the actual Main transports: native binary inputs need no object-storage grant. */
export function requiresCreativeCloudUpload(input: CreativeGenerationTransfer, binding: Pick<MainOnlyResolvedProviderRuntimeBinding, 'adapterId' | 'endpointSchemaId' | 'upstreamModel'>): boolean {
  if (input.kind === 'text') return false
  if (input.kind === 'audio') return input.hasVideoReferences
  if (!input.hasReferences) return false
  if (input.kind === 'video') return !binding.adapterId.startsWith('google.')
  return binding.adapterId === 'bailian.images' && isBailianLegacyImageModel(binding.upstreamModel) || binding.adapterId === 'volcengine.ark-images' && binding.endpointSchemaId === 'endpoint.openai-compatible.v1'
}
const entries = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : []
const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}
const present = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 : !!value
const mediaReference = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(mediaReference)
  if (!libraryRecord(value)) return typeof value === 'string' && /^(?:hoodmagic|generation|managed|asset):/u.test(value)
  if (value.type === 'text') return false
  return ['assetId', 'contentId', 'runId', 'taskId', 'image_url', 'video_url', 'audio_url'].some(key => present(value[key])) || Object.values(value).some(mediaReference)
}

/** Admission runs inside the durable operation, before any native generation service can submit. */
export class CreativeGenerationCloudPolicy {
  constructor(private readonly d: { core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService }) {}
  async authorize(tool: string, input: Readonly<Record<string, unknown>>, scope: CreativeToolScope): Promise<void> {
    const candidate = await this.describe(tool, input)
    if (candidate) await this.authorizePrepared(candidate, scope)
  }
  /** Only a Main native service supplies these effective, already compiled inputs. */
  async authorizePrepared(candidate: CreativeGenerationTransfer, scope: CreativeToolScope): Promise<void> {
    if (candidate.kind === 'text' || !candidate.hasReferences && !candidate.hasVideoReferences) return
    const binding = await this.d.core.getMediaConfigurationV5Service().resolveRuntimeBinding(libraryIdentity(candidate.modelConfigId), candidate.kind)
    if (!requiresCreativeCloudUpload(candidate, binding)) return
    const grant = await this.d.projects.get('settings', `cloud-upload-${scope.projectId}`)
    if (!grant || grant.projectId !== scope.projectId || grant.value.enabled !== true) throw new KnownToolRejectionError('creative_cloud_upload_denied', 'This generation needs to upload a local reference to object storage. Enable this project’s separate cloud-transfer permission in Creative Assistant settings first.')
  }
  private async describe(tool: string, input: Readonly<Record<string, unknown>>): Promise<CreativeGenerationTransfer | undefined> {
    // Canvas transfer authorization runs inside its native start boundary using
    // the actual compiled snapshot, not raw graph containers or a second preflight.
    if (tool === 'chat_audio_generate') {
      const state = await this.d.core.getChatAudioService().draft(libraryIdentity(input.workspaceItemId)), draft = state.draft, active = draft[draft.mode]
      return { kind: 'audio', modelConfigId: active.modelConfigId ?? undefined, hasReferences: active.references.length > 0, hasVideoReferences: draft.mode === 'video_to_sound' && active.references.length > 0 }
    }
    if (tool === 'chat_image_generate' || tool === 'chat_video_generate') {
      const request = record(input.request), kind = tool === 'chat_image_generate' ? 'image' : 'video'
      const hasReferences = kind === 'image' ? present(request.referenceImages) || present(request.mask)
        : mediaReference(request.references) || mediaReference(request.content) || present(request.assets) || present(request.primarySource)
      const modelConfigId = typeof request.modelConfigId === 'string' ? request.modelConfigId
        : hasReferences ? (await this.d.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()).defaults[kind] : undefined
      return { kind, modelConfigId, hasReferences, hasVideoReferences: false }
    }
    if (tool === 'storyboard_generate') {
      const target = record(input.target), api = this.d.core.getStoryboardRuntime().api, document = await api.getStoryboardBook(libraryIdentity(target.bookId)), cell = document.cells.find(item => item.cellId === target.cellId), column = document.columns.find(item => item.columnId === target.columnId)
      if (!cell || !column) return undefined
      const kind: Kind = column.kind === 'image' ? 'image' : column.kind === 'audio' ? 'audio' : column.kind === 'video' ? 'video' : 'text'
      const draft = cell.draft, catalog = await this.d.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
      const modelConfigId = resolveStoryboardCellModelId(draft, kind, catalog.defaults)
      const references = entries(draft.references), hasReferences = references.length > 0 || draft.mediaSelections.length > 0
      // All media selections are resolved from formal cell slots by the native compiler.
      let selectedVideo = references.some(item => record(record(item).source).mediaKind === 'video')
      const slotIds = [...draft.mediaSelections, ...references.flatMap(item => { const source = record(record(item).source); return source.kind === 'storyboard_media' && typeof source.slotId === 'string' ? [source.slotId] : [] })]
      if (kind === 'audio' && !selectedVideo) for (const source of document.cells) {
        if (source.value.kind !== 'media' && source.value.kind !== 'motion') continue
        const selected = source.value.slots.filter(slot => slotIds.includes(slot.slotId) && slot.selectedVersionId)
        if (!selected.length) continue
        const versions = await api.listStoryboardCellVersions(source)
        selectedVideo ||= versions.some(version => selected.some(slot => slot.selectedVersionId === version.versionId) && version.mediaSource?.mediaKind === 'video')
      }
      const hasVideoReferences = kind === 'audio' && (draft.mode === 'video_to_sound' || selectedVideo) && hasReferences
      return { kind, modelConfigId: typeof modelConfigId === 'string' ? modelConfigId : undefined, hasReferences, hasVideoReferences }
    }
    return undefined
  }
}
