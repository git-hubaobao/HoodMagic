import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sanitizeTextAttachments, type AssetItem, type VideoAnnotationDocumentRef } from '@hoodmagic/video-core'
import type { PortableProjectBundle, PortableProjectInput } from '../../../shared/workbench/portableProject'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { VideoDocumentService } from '../../assets/VideoDocumentService'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { ManagedMarkdownInputStore, type ManagedMarkdownInputDescriptor } from '../../features/generation/text/ManagedMarkdownInputStore'
import { ManagedTextDocumentInputStore } from '../../features/generation/text/ManagedTextDocumentInputStore'
import { ManagedTextMediaInputStore, type ManagedTextMediaInputDescriptor } from '../../features/generation/text/ManagedTextMediaInputStore'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import type { VideoAnnotationService } from '../../videos/VideoAnnotationService'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import type { CanvasProjectCollectorDependencies, ProjectAttachmentCapture } from './CanvasProjectCollector'
import type { ProjectIdentityMap } from './PortableProjectIdentityMap'

export class ProjectPortableInputs {
  private readonly image: ManagedImageInputStore
  private readonly markdown: ManagedMarkdownInputStore
  private readonly document: ManagedTextDocumentInputStore
  private readonly media: ManagedTextMediaInputStore
  constructor(private readonly d: {
    dataDirectory: string; managed: ManagedContentStore
    documents: Pick<VideoDocumentService, 'original' | 'installOriginal'>
    annotations: Pick<VideoAnnotationService, 'portable' | 'installPortable'>
    captureScene?(id: string): Promise<ProjectAttachmentCapture>
    installScene?(input: PortableProjectInput, newId: string, bundle: PortableProjectBundle): Promise<void>
  }) {
    this.image = new ManagedImageInputStore(d.dataDirectory)
    this.markdown = new ManagedMarkdownInputStore(d.dataDirectory)
    this.document = new ManagedTextDocumentInputStore(d.dataDirectory)
    this.media = new ManagedTextMediaInputStore(d.dataDirectory)
  }

  readonly capture: CanvasProjectCollectorDependencies['captureInput'] = async (kind, inputId, raw) => {
    libraryIdentity(inputId)
    if (kind === 'image') {
      const original = await this.image.resolve(inputId), descriptor = original.descriptor
      return { source: { kind: 'file', filePath: original.filePath, name: `${inputId}.${descriptor.mimeType === 'image/jpeg' ? 'jpg' : descriptor.mimeType.split('/')[1]}`, expectedHash: descriptor.contentHash }, descriptor: { inputId, contentHash: descriptor.contentHash, contentIdentity: descriptor.contentIdentity, mimeType: descriptor.mimeType, width: descriptor.width, height: descriptor.height, sizeBytes: descriptor.sizeBytes } }
    }
    if (kind === 'markdown') {
      if (!libraryRecord(raw)) throw new WorkbenchInputError('project_attachment_invalid', 'The Markdown attachment has no verified descriptor.')
      const descriptor = raw as ManagedMarkdownInputDescriptor
      await this.markdown.read(descriptor)
      return { source: { kind: 'file', filePath: join(this.markdown.directory, `${inputId}.md`), name: descriptor.name, expectedHash: descriptor.contentHash }, descriptor: { kind: 'markdown', inputId, contentHash: descriptor.contentHash, contentIdentity: descriptor.contentIdentity, name: descriptor.name, sizeBytes: descriptor.sizeBytes, characterCount: descriptor.characterCount } }
    }
    if (kind === 'document') {
      const descriptor = sanitizeTextAttachments([raw])?.[0]
      if (descriptor?.kind !== 'document' || descriptor.inputId !== inputId) throw new WorkbenchInputError('project_attachment_invalid', 'The document attachment has no verified original descriptor.')
      await this.document.read(descriptor)
      return { source: { kind: 'file', filePath: join(this.document.directory, inputId + '.original'), name: descriptor.name, expectedHash: descriptor.contentHash }, descriptor: { ...descriptor } }
    }
    if (kind === 'video' || kind === 'audio') {
      const descriptor = sanitizeTextAttachments([raw])?.[0]
      if (!descriptor || descriptor.kind !== kind || descriptor.inputId !== inputId)
        throw new WorkbenchInputError('project_attachment_invalid', 'The media attachment has no verified descriptor.')
      await this.media.read(descriptor)
      return {
        source: { kind: 'file', filePath: join(this.media.directory, `${inputId}.${kind}`), name: descriptor.name, expectedHash: descriptor.contentHash },
        descriptor: { ...descriptor },
      }
    }
    if (kind === 'video_document') {
      const original = await this.d.documents.original(inputId), value = original.record
      return { source: { kind: 'file', filePath: original.filePath, name: value.name, expectedHash: value.contentHash }, descriptor: { inputId, name: value.name, extension: value.extension, contentHash: value.contentHash, sizeBytes: value.size } }
    }
    if (kind === 'video_annotation') {
      if (!libraryRecord(raw) || !libraryRecord(raw.reference) || !libraryRecord(raw.source) || raw.source.kind !== 'asset' || typeof raw.source.assetId !== 'string') throw new WorkbenchInputError('project_annotation_source_missing', 'A portable video annotation must reference its included original video.')
      const { payload, originals } = await this.d.annotations.portable(raw.reference as VideoAnnotationDocumentRef)
      return {
        source: { kind: 'text', text: JSON.stringify(payload), name: 'Video annotation snapshot', format: 'plain' },
        descriptor: { inputId, name: 'Video annotation snapshot', sourceAssetId: raw.source.assetId, sourceIdentity: payload.sourceRevision, documentRevision: payload.version, schemaVersion: payload.schemaVersion },
        additional: originals.map((frame) => ({ inputId: frame.contentHash, name: `annotation-frame-${frame.contentHash}.png`, source: { kind: 'file' as const, filePath: frame.filePath, name: `${frame.contentHash}.png`, expectedHash: frame.contentHash }, descriptor: { inputId: frame.contentHash, contentHash: frame.contentHash, mimeType: 'image/png', width: frame.width, height: frame.height, sizeBytes: frame.sizeBytes, sourceKind: 'annotation_frame' } })),
      }
    }
    if (kind === 'scene' && this.d.captureScene) return this.d.captureScene(inputId)
    throw new WorkbenchInputError('project_input_kind_unavailable', 'This editor input is not available for project capture.')
  }

  async install(bundle: PortableProjectBundle, ids: ProjectIdentityMap, assets: readonly AssetItem[], _operationId: string): Promise<ReadonlyMap<string, VideoAnnotationDocumentRef>> {
    const annotations = new Map<string, VideoAnnotationDocumentRef>()
    for (const input of bundle.inputs) {
      if (input.content.kind === 'missing') continue
      const original = await this.d.managed.resolve(input.content.contentId)
      if (original.content.sha256 !== input.content.sha256 || original.content.sizeBytes !== input.content.sizeBytes) throw new WorkbenchInputError('project_input_identity_changed', 'A project editor input no longer matches its recorded original.')
      if (input.kind === 'image') {
        if (input.descriptor.sourceKind === 'annotation_frame') continue
        const descriptor = await this.image.put(await readFile(original.filePath), { expectedMimeType: input.content.mimeType })
        if (descriptor.inputId !== input.inputId || descriptor.contentHash !== input.content.sha256 || (input.descriptor.width !== undefined && descriptor.width !== input.descriptor.width) || (input.descriptor.height !== undefined && descriptor.height !== input.descriptor.height)) throw new WorkbenchInputError('project_input_descriptor_mismatch', 'An image editor input does not match the inspected dimensions or hash.')
      } else if (input.kind === 'markdown') {
        const descriptor = await this.markdown.put(await readFile(original.filePath), typeof input.descriptor.name === 'string' ? input.descriptor.name : input.name.endsWith('.md') ? input.name : `${input.name}.md`)
        if (descriptor.inputId !== input.inputId || descriptor.sizeBytes !== input.content.sizeBytes || (input.descriptor.characterCount !== undefined && input.descriptor.characterCount !== descriptor.characterCount)) throw new WorkbenchInputError('project_input_descriptor_mismatch', 'A Markdown editor input does not match its inspected descriptor.')
      } else if (input.kind === 'document') {
        const recorded = sanitizeTextAttachments([input.descriptor])?.[0]
        if (recorded?.kind !== 'document' || recorded.inputId !== input.inputId || recorded.contentHash !== input.content.sha256 || recorded.sizeBytes !== input.content.sizeBytes) throw new WorkbenchInputError('project_input_descriptor_mismatch', 'A document attachment does not match its included original identity.')
        const installed = await this.document.put(await readBoundedRegularFile(original.filePath, recorded.sizeBytes), recorded.name)
        if (JSON.stringify(installed) !== JSON.stringify(recorded)) throw new WorkbenchInputError('project_input_descriptor_mismatch', 'A document attachment does not match its parsed original.')
      } else if (input.kind === 'video' || input.kind === 'audio') {
        const recorded = sanitizeTextAttachments([input.descriptor])?.[0]
        if (
          !recorded || recorded.kind !== input.kind || recorded.inputId !== input.inputId ||
          recorded.contentHash !== input.content.sha256 || recorded.sizeBytes !== input.content.sizeBytes
        ) throw new WorkbenchInputError('project_input_descriptor_mismatch', 'A media attachment does not match its included original identity.')
        const bytes = await readBoundedRegularFile(original.filePath, recorded.sizeBytes)
        const descriptor = await this.media.put(input.kind, bytes, recorded.name, recorded.mimeType)
        if (
          descriptor.inputId !== recorded.inputId || descriptor.sizeBytes !== recorded.sizeBytes ||
          descriptor.mimeType !== recorded.mimeType ||
          (recorded.durationSeconds !== undefined && recorded.durationSeconds !== descriptor.durationSeconds) ||
          (recorded.kind === 'video' && descriptor.kind === 'video' &&
            ((recorded.width !== undefined && recorded.width !== descriptor.width) ||
              (recorded.height !== undefined && recorded.height !== descriptor.height)))
        ) throw new WorkbenchInputError('project_input_descriptor_mismatch', 'A media attachment does not match its inspected duration, dimensions or content.')
        // Sampling instructions stay in the Canvas; install only the unchanged
        // original and validate that the recorded descriptor remains readable.
        await this.media.read(recorded as ManagedTextMediaInputDescriptor)
      } else if (input.kind === 'video_document') {
        if (!ids.documents[input.inputId] || typeof input.descriptor.extension !== 'string') throw new WorkbenchInputError('project_document_identity_missing', 'A document attachment has no allocated portable identity.')
        await this.d.documents.installOriginal({ assetId: ids.documents[input.inputId]!, name: input.name, extension: input.descriptor.extension, contentHash: original.content.sha256, filePath: original.filePath })
      } else if (input.kind === 'video_annotation') {
        const oldSourceId = input.descriptor.sourceAssetId
        if (typeof oldSourceId !== 'string' || !ids.materials[oldSourceId]) throw new WorkbenchInputError('project_annotation_source_missing', 'A video annotation has no included original source.')
        const source = assets.find((asset) => asset.id === ids.materials[oldSourceId] && asset.assetType === 'Video')
        if (!source?.localFilePath) {
          if (bundle.materials.find((material) => material.id === oldSourceId)?.content.kind === 'missing') continue
          throw new WorkbenchInputError('project_annotation_source_missing', 'The original video for an annotation could not be prepared.')
        }
        if (original.content.sizeBytes > 8 * 1024 * 1024) throw new WorkbenchInputError('project_annotation_size_limit', 'The video annotation snapshot is too large.')
        const reference = await this.d.annotations.installPortable({ payload: JSON.parse(await readFile(original.filePath, 'utf8')), sourceAssetId: source.id, sourceFilePath: source.localFilePath, readOriginalFrame: async (hash) => {
          const frame = bundle.inputs.find((candidate) => candidate.kind === 'image' && candidate.content.kind === 'managed' && candidate.content.sha256 === hash)
          if (!frame || frame.content.kind !== 'managed') throw new WorkbenchInputError('project_annotation_frame_missing', 'A required annotation frame original is not included.')
          const content = await this.d.managed.resolve(frame.content.contentId)
          if (content.content.sha256 !== hash || content.content.sizeBytes > 64 * 1024 * 1024) throw new WorkbenchInputError('project_annotation_frame_invalid', 'An annotation frame failed its identity check.')
          return readFile(content.filePath)
        } })
        annotations.set(input.inputId, reference)
      } else if (input.kind === 'scene') {
        if (!this.d.installScene || !ids.scenes[input.inputId]) throw new WorkbenchInputError('project_scene_import_unavailable', 'A scene snapshot cannot be installed without a scene repository.')
        await this.d.installScene(input, ids.scenes[input.inputId]!, bundle)
      }
    }
    return annotations
  }
}
