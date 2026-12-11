import type { CanvasAssetSaveTarget } from '../../workflow/canvasAssetSaveTarget'
import { WorkflowNodeName } from './WorkflowNodeName'
import { FormSelect } from '../FormSelect'
import type {
  WorkflowAudioAssetNode,
  WorkflowImageAssetNode,
  WorkflowVideoAssetNode,
} from '@hoodmagic/video-core'
import { resolveArtifactPreview } from '@hoodmagic/video-core'
import { useUpdateNodeInternals } from '@xyflow/react'
import { resolveCanvasAssetGeometry } from '../../workflow/canvasNodeGeometry'
import type { CSSProperties } from 'react'
import type { Node, NodeProps } from '@xyflow/react'
import { FolderOpen, Image as ImageIcon, type LucideIcon, Upload, Video as VideoIcon, Volume2 } from 'lucide-react'
import { type JSX, useEffect, useId, useState } from 'react'
import { assetStatusLabel, assetTypeLabel, formatMessage, getCopy } from '../../i18n'
import { CANVAS_ASSET_DRAG_MIME } from '../../workflow/canvasCommandModel'
import { isMissingCanvasAssetOriginal } from '../../workflow/canvasAssetBindings'
import { LazyImagePreview } from './LazyMediaPreview'
import { NodeUploadControl, UnifiedNodeHandles } from './WorkflowNodeMediaControls'
import { useWorkflowNodeActions } from './workflowNodeActions'
import { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'
import { ArtifactPreview } from './ArtifactPreview'
import { CompactAudioPlayer } from './CompactAudioPlayer'
import './audioAssetWorkflowNode.css'

type ImageFlowNode = Node<WorkflowImageAssetNode['data'], 'image_asset'>
type VideoAssetFlowNode = Node<WorkflowVideoAssetNode['data'], 'video_asset'>
type AudioAssetFlowNode = Node<WorkflowAudioAssetNode['data'], 'audio_asset'>

type AssetCardProps = Readonly<{
  id: string
  data: WorkflowImageAssetNode['data']
  selected: boolean | undefined
  mediaType: 'Image' | 'Video' | 'Audio'
  Icon: LucideIcon
}>

const handleClassForMediaType = (mediaType: AssetCardProps['mediaType']): string =>
  mediaType === 'Image'
    ? 'workflow-handle-image'
    : mediaType === 'Video'
      ? 'workflow-handle-video'
      : 'workflow-handle-audio'

const AssetWorkflowNodeCard = ({ id, data, selected, mediaType, Icon }: AssetCardProps): JSX.Element => {
  const actions = useWorkflowNodeActions(id)
  const updateNodeInternals = useUpdateNodeInternals()
  const mediaIdentity = `${data.assetId}:${data.assetUrl}:${data.previewUrl ?? ''}`
  const [measured, setMeasured] = useState<{ identity: string; width: number; height: number }>()
  const facts = measured?.identity === mediaIdentity ? measured : data
  const geometry = resolveCanvasAssetGeometry(mediaType.toLowerCase() as 'image' | 'video' | 'audio', facts, data.placeholder)
  useEffect(() => { updateNodeInternals(id) }, [id, geometry.node.width, geometry.node.height, updateNodeInternals])
  const [targetLibrary, setTargetLibrary] = useState<CanvasAssetSaveTarget>('local')
  const targetLibraryControlId = useId()
  const { language } = actions
  const t = getCopy(language).canvas
  const empty = data.placeholder === true
  const missing = isMissingCanvasAssetOriginal(data)
  const mediaUrl = empty || missing ? undefined : (data.previewUrl ?? data.publicUrl ?? data.assetUrl)
  const uploading = actions.uploadingAssetNodeIds?.has(id) ?? false
  const assetActionsUnavailable =
    actions.mutationsDisabled ||
    uploading ||
    !actions.onBindAsset ||
    !actions.onOpenAssetPicker ||
    !actions.onUploadAssetFiles
  const accept = mediaType === 'Image' ? 'image/*' : mediaType === 'Video' ? 'video/*' : 'audio/*'
  const ariaTemplate =
    mediaType === 'Image' ? t.imageAssetAria : mediaType === 'Video' ? t.videoAssetAria : t.audioAssetAria
  const outputLabel = mediaType === 'Image' ? t.imageOutput : mediaType === 'Video' ? t.videoOutput : t.audioOutput

  return (
    <article
      aria-label={formatMessage(ariaTemplate, { name: data.name })}
      className={`workflow-node workflow-node-asset workflow-node-${mediaType.toLowerCase()}${mediaType === 'Audio' ? ' workflow-node-audio-asset-player' : ''}`}
      data-canvas-node-interaction-region="content"
      style={mediaType !== 'Audio' ? { '--asset-width': `${geometry.node.width}px`, '--asset-height': `${geometry.node.height}px`, '--asset-media-width': `${geometry.preview.width}px`, '--asset-media-height': `${geometry.preview.height}px` } as CSSProperties : undefined}
      data-short-media={geometry.preview.height < 104 ? 'true' : 'false'}
      data-narrow-media={geometry.preview.width < 80 ? 'true' : 'false'}
      data-media-type={mediaType}
      data-original-missing={missing ? 'true' : undefined}
      data-selected={selected ? 'true' : 'false'}
    >
      <header className="workflow-node-header workflow-node-title">
        <Icon aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={data.name} />
        {empty ? <label className="workflow-node-library-target nodrag" htmlFor={targetLibraryControlId} title={t.uploadLocalAsset}>
          <span className="sr-only">{t.uploadLocalAsset}</span>
          <FormSelect
            id={targetLibraryControlId}
            disabled={actions.mutationsDisabled || uploading}
            onChange={(event) => setTargetLibrary(event.currentTarget.value as CanvasAssetSaveTarget)}
            value={targetLibrary}
          >
            <option value="local">{t.libraryLocal}</option>
            <option value="public_url">{t.libraryCloud}</option>
            <option value="portrait">{actions.language === 'zh' ? '本地人像分类' : 'Local portraits'}</option>
          </FormSelect>
        </label> : null}
      </header>
      <div className="workflow-node-thumbnail">
        {!empty ? <div className="workflow-asset-replace"><NodeUploadControl nodeId={id} mediaType={mediaType} triggerVariant="text-only" /></div> : null}
        {empty ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: The existing drag-and-drop target keeps its accessible button alternatives below.
          <div
            className="nodrag workflow-empty-asset"
            onDragOver={(event) => {
              if (assetActionsUnavailable) return
              event.preventDefault()
              event.stopPropagation()
              event.dataTransfer.dropEffect = 'copy'
            }}
            onDrop={(event) => {
              if (assetActionsUnavailable) return
              event.preventDefault()
              event.stopPropagation()
              const assetId = event.dataTransfer.getData(CANVAS_ASSET_DRAG_MIME)
              if (assetId) {
                actions.onBindAsset?.(id, assetId)
                return
              }
              const files = Array.from(event.dataTransfer.files)
              if (files.length > 0) {
                actions.onUploadAssetFiles?.(id, mediaType, files, targetLibrary)
              }
            }}
          >
            <Icon aria-hidden="true" size={26} />
            <span>
              {uploading
                ? t.uploadingAsset
                : formatMessage(t.emptyAssetHint, {
                    type: assetTypeLabel(mediaType, language),
                  })}
            </span>
            <div className="workflow-empty-asset-actions">
              <label aria-disabled={assetActionsUnavailable} className="workflow-empty-asset-action">
                <Upload aria-hidden="true" size={13} />
                <span>{language === 'zh' ? '本地文件' : 'Local file'}</span>
                <input
                  accept={accept}
                  disabled={assetActionsUnavailable}
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? [])
                    event.currentTarget.value = ''
                    if (files.length > 0) {
                      actions.onUploadAssetFiles?.(id, mediaType, files, targetLibrary)
                    }
                  }}
                  type="file"
                />
              </label>
              <button
                disabled={assetActionsUnavailable}
                onClick={() => actions.onOpenAssetPicker?.(id, mediaType)}
                type="button"
              >
                <FolderOpen aria-hidden="true" size={13} />
                <span>{language === 'zh' ? '素材库' : 'Library'}</span>
              </button>
            </div>
          </div>
        ) : missing ? (
          <div className="nodrag nowheel workflow-missing-asset">
            <Icon aria-hidden="true" size={20} />
            <span>{t.originalMissing}</span>
            <button
              className="secondary-button"
              disabled={actions.mutationsDisabled || uploading || actions.runningNodeIds.has(id) || !actions.onOpenAssetPicker}
              onClick={() => actions.onOpenAssetPicker?.(id, mediaType)}
              title={t.rebindOriginal}
              type="button"
            >
              <FolderOpen aria-hidden="true" size={13} />
              <span>{t.rebindOriginal}</span>
            </button>
          </div>
        ) : mediaType === 'Image' ? (
          <CanvasMediaViewerPreview actionCorner={geometry.preview.width < 80 ? 'adjacent' : geometry.preview.height < 104 ? 'below' : 'top-left'} actionLabel={language === 'zh' ? '打开图片预览' : 'Open image preview'}
            nodeId={id} source={{ kind: 'asset', assetId: data.assetId }} label={data.name} language={language}
            locator={resolveArtifactPreview(mediaUrl ? { localUrl: mediaUrl, remoteUrl: mediaUrl } : {})} mediaType="image" previewEditAllowed={false}>
            <LazyImagePreview alt={data.name} draggable={false} src={mediaUrl} onLoad={(event) => { const image = event.currentTarget; if (image.naturalWidth && image.naturalHeight) setMeasured({ identity: mediaIdentity, width: image.naturalWidth, height: image.naturalHeight }) }} />
          </CanvasMediaViewerPreview>
        ) : mediaType === 'Video' ? (
          <CanvasMediaViewerPreview actionCorner={geometry.preview.width < 80 ? 'adjacent' : geometry.preview.height < 104 ? 'below' : 'top-left'} actionLabel={language === 'zh' ? '打开视频预览' : 'Open video preview'}
            nodeId={id} source={{ kind: 'asset', assetId: data.assetId }} label={data.name} language={language}
            projectId={actions.workflow.projectId} workflowId={actions.workflow.id}
            locator={resolveArtifactPreview(mediaUrl ? { localUrl: mediaUrl, remoteUrl: mediaUrl } : {})} mediaType="video" isolatePreviewInteractions previewEditAllowed={false}>
          <ArtifactPreview
            label={data.name}
            language={language}
            locator={resolveArtifactPreview(mediaUrl ? { localUrl: mediaUrl, remoteUrl: mediaUrl } : {})}
            mediaType="video"
            presentation="canvas"
            onVideoDimensions={(dimensions) => setMeasured({ identity: mediaIdentity, ...dimensions })}
            unavailableLabel={t.mediaUnavailable}
          />
          </CanvasMediaViewerPreview>
        ) : (
          mediaUrl ? <CompactAudioPlayer key={mediaIdentity} src={mediaUrl} label={data.name} language={language} waveformAssetId={data.assetId} /> : null
        )}
      </div>
      <footer hidden={!empty && data.status === 'Active'} className="workflow-node-footer" data-placeholder={empty ? 'true' : 'false'}>
        <span className="workflow-node-status" data-status={data.status.toLowerCase()}>
          {assetStatusLabel(data.status, language)}
        </span>
        <span>{empty ? t.awaitingAsset : data.namespace}</span>
      </footer>
      <UnifiedNodeHandles
        outputOnly
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName={handleClassForMediaType(mediaType)}
        outputHandleLabel={assetTypeLabel(mediaType, language)}
        outputLabel={outputLabel}
      />
    </article>
  )
}

export const ImageAssetWorkflowNode = ({ id, data, selected }: NodeProps<ImageFlowNode>): JSX.Element => (
  <AssetWorkflowNodeCard Icon={ImageIcon} data={data} id={id} mediaType="Image" selected={selected} />
)

export const VideoAssetWorkflowNode = ({ id, data, selected }: NodeProps<VideoAssetFlowNode>): JSX.Element => (
  <AssetWorkflowNodeCard Icon={VideoIcon} data={data} id={id} mediaType="Video" selected={selected} />
)

export const AudioAssetWorkflowNode = ({ id, data, selected }: NodeProps<AudioAssetFlowNode>): JSX.Element => (
  <AssetWorkflowNodeCard Icon={Volume2} data={data} id={id} mediaType="Audio" selected={selected} />
)
