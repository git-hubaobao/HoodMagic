import type { AssetItem, AssetType, VideoAnnotationMaterialProjection, WorkflowNode } from '@hoodmagic/video-core'
import { getVideoModelInputRules, isWorkflowFrameMode } from '@hoodmagic/video-core'
import { Plus, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getVideoToolApi } from '../../../api'
import { ActionMenu } from '../../../components/ActionMenu'
import { CanvasComposerModalScope, ModalSurface } from '../../../components/ModalSurface'
import { ComposerMaterialStack, ComposerMaterialItem } from '../../../components/generation/ComposerMaterialStack'
import { ComposerAsset } from '../../../components/generation/MediaComposer'
import {
  VideoAnnotationMaterialItem,
  videoAnnotationComposerMaterials,
} from '../../../components/generation/VideoAnnotationMaterials'
import { VideoParameterPopover } from '../../../components/generation/VideoParameterPopover'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import { CanvasFrameSlots } from './CanvasFrameSlots'
import { CanvasAudioVideoReferencePicker } from './CanvasAudioVideoReferencePicker'
import {
  captureCanvasAudioVideoReferenceIntent,
  isCurrentCanvasAudioVideoReferenceIntent,
  type CanvasAudioVideoReferenceIntent,
} from '../application/canvasAudioVideoReferenceIntent'
import { canvasAssetTypeFromFile } from '../../../workflow/canvasWorkflowLoader'
import { useCanvasReferenceRemoval } from './CanvasReferenceRemovalContext'
import { useCanvasComposerImportedReferences } from './canvasComposerImportedReferences'
import { captureCanvasAudioVideoPreview, composerInputsForNode, primaryVideoComposerInput, resolveCanvasAudioVideoPreview, type CanvasAudioVideoPreviewSelection, type ComposerInput } from './canvasNodeComposerInputs'
import './canvas-node-picking.css'

/** Presentation and removal of the exact references compiled for this target. */
export function CanvasComposerReferences({
  node,
  assets,
  disabled,
  referenceCapability,
  audioGenerationViews,
  beforeRebind,
  annotationMaterials = [],
  onOpenAnnotation,
  onAnnotationActions,
  prefixInputs = [],
  onPreviewInput,
  hideAdd = false,
}: {
  node: WorkflowNode
  audioGenerationViews?: ReadonlyMap<string, import('../../../../../shared/video').AudioGenerationNodeViewDto>
  referenceCapability?: { supported: boolean; mediaType: AssetType }
  disabled?: boolean
  assets?: readonly AssetItem[]
  beforeRebind?: (() => Promise<void>) | undefined
  annotationMaterials?: readonly VideoAnnotationMaterialProjection[]
  onOpenAnnotation?: ((frameId: string) => void) | undefined
  onAnnotationActions?: ((entryId: string, anchor: HTMLButtonElement) => void) | undefined
  prefixInputs?: readonly ComposerInput[]
  onPreviewInput?: ((id: string) => void) | undefined
  hideAdd?: boolean
}) {
  const actions = useWorkflowNodeActions(node.id)
  const importedReferences = useCanvasComposerImportedReferences(
    actions.workflow,
    node.id,
    !(node.type === 'video_generation' && isWorkflowFrameMode(node.data.generationMode)),
  )
  const removeReference = useCanvasReferenceRemoval()
  const context = `${actions.workflow.id}:${node.id}:${actions.workflow.revision}`
  const [resolved, setResolved] = useState<{ context: string; items: readonly AssetItem[] }>()
  const addButton = useRef<HTMLButtonElement>(null)
  const audioAddHost = useRef<HTMLDivElement>(null)
  const audioFileInput = useRef<HTMLInputElement>(null)
  const audioVideo = node.type === 'audio_generation' && node.data.audioIntent === 'video_to_sound'
  type AudioVideoSelection = { token: string; intent: CanvasAudioVideoReferenceIntent; file?: File }
  const [audioSelection, setAudioSelection] = useState<AudioVideoSelection>()
  const audioSelectionRef = useRef<AudioVideoSelection | undefined>(undefined)
  const [audioError, setAudioError] = useState('')
  const [videoPreview, setVideoPreview] = useState<CanvasAudioVideoPreviewSelection>()
  const videoPreviewTitleId = `canvas-video-reference-preview-${actions.workflow.id}-${node.id}`
  const view = useRef({ workflow: actions.workflow, nodeId: node.id, disabled: disabled || actions.mutationsDisabled })
  view.current = { workflow: actions.workflow, nodeId: node.id, disabled: disabled || actions.mutationsDisabled }
  const closeAudioSelection = () => { audioSelectionRef.current = undefined; setAudioSelection(undefined) }
  const audioSelectionCurrent = (selection: AudioVideoSelection) => audioSelectionRef.current?.token === selection.token &&
    view.current.nodeId === selection.intent.nodeId && !view.current.disabled &&
    isCurrentCanvasAudioVideoReferenceIntent(view.current.workflow, selection.intent)
  useEffect(() => {
    const selection = audioSelectionRef.current
    if (selection && !audioSelectionCurrent(selection)) closeAudioSelection()
  }, [actions.workflow, node.id, disabled, actions.mutationsDisabled])
  useEffect(() => {
    setVideoPreview(undefined)
    return () => { audioSelectionRef.current = undefined }
  }, [actions.workflow.id, node.id])
  const sourceTrigger = useRef<HTMLButtonElement | null>(null)
  const [sourceMenu, setSourceMenu] = useState(false)
  const removeButtons = useRef(new Map<string, HTMLButtonElement>())
  const pendingRemoval = useRef<{ context: string; id: string; nextIds: string[] } | undefined>(undefined)
  const removalContext = `${actions.workflow.id}:${node.id}`
  useLayoutEffect(() => {
    const pending = pendingRemoval.current
    if (!pending) return
    if (pending.context !== removalContext) {
      pendingRemoval.current = undefined
      return
    }
    if (actions.workflow.edges.some((edge) => edge.id === pending.id)) return
    pendingRemoval.current = undefined
    const frame = requestAnimationFrame(() => {
      const next = pending.nextIds
        .map((id) => removeButtons.current.get(id))
        .find((button) => button?.isConnected && !button.disabled)
      const target = next ?? addButton.current ?? audioAddHost.current?.querySelector<HTMLButtonElement>('button')
      if (target?.isConnected && !target.disabled) target.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [actions.workflow.edges, removalContext])
  useEffect(() => {
    if (assets) return
    let active = true
    void getVideoToolApi()
      ?.listAssets({ libraryKind: 'all' })
      .then((result) => {
        if (active) setResolved({ context, items: result.items })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [assets, context])
  const availableAssets = assets ?? (resolved?.context === context ? resolved.items : undefined)
  if (node.type === 'video_generation' && isWorkflowFrameMode(node.data.generationMode))
    return (
      <CanvasFrameSlots
        key={`${actions.workflow.id}:${node.id}`}
        node={node}
        assets={availableAssets ?? []}
        disabled={disabled ?? actions.mutationsDisabled}
      />
    )
  const inputs = [...prefixInputs,...composerInputsForNode(actions.workflow, node.id, actions.language, {
    ...actions,
    importedReferences,
    ...(audioGenerationViews ? { audioGenerationViews } : {}),
    ...(availableAssets ? { assets: availableAssets } : {}),
  })]
  const videoPreviewContent = videoPreview ? resolveCanvasAudioVideoPreview(videoPreview, actions.workflow, node.id, inputs, availableAssets === undefined) : undefined
  const imageModel =
    node.type === 'image_generation'
      ? actions.imageModelOptions?.find(
          (m) => m.id === node.data.modelConfigId && m.providerProfileId === node.data.providerProfileId,
        )
      : undefined
  const videoModel =
    node.type === 'video_generation'
      ? actions.videoModelOptions?.find((m) => m.id === node.data.modelConfigId)
      : undefined
  const operation = node.type === 'video_generation' && ['edit', 'extend'].includes(node.data.generationMode ?? '')
  const imageEditing = node.type === 'image_generation' && node.data.functionMode === 'image_editor'
  const derived = imageEditing || operation
  const textOnly = node.type === 'video_generation' && node.data.generationMode === 'text_only'
  const editing = operation && node.type === 'video_generation' && node.data.generationMode === 'edit'
  const showAdd =
    !hideAdd &&
    !imageEditing &&
    (!operation || editing) &&
    !textOnly &&
    ['image_generation', 'video_generation', 'text_generation', 'audio_generation'].includes(node.type)
  const supported =
    referenceCapability?.supported ??
    (node.type === 'text_generation'
      ? true // Text/Markdown context remains selectable even on a text-only model.
      : node.type === 'image_generation'
        ? imageModel?.supportsReferenceImages === true
        : editing
          ? videoModel?.operations?.edit === 'ready' &&
            (() => {
              const rules = videoModel.inputRules ?? getVideoModelInputRules(videoModel.model)
              return (rules.imageMax ?? 0) + (rules.videoMax ?? 0) + (rules.audioMax ?? 0) > 0
            })()
          : videoModel?.supportsOmniReference === true)
  const mediaType = referenceCapability?.mediaType ?? 'Image'
  const primary = operation && node.type === 'video_generation' ? primaryVideoComposerInput(inputs, node) : undefined
  const sourceInvalid = operation && (!primary || Boolean(primary.unavailable))
  const annotationItems = editing ? videoAnnotationComposerMaterials(annotationMaterials) : []
  const annotationsById = new Map(annotationMaterials.map((material) => [`annotation:${material.entryId}`, material]))
  const materialGroups = operation
    ? [
        ...(primary && !sourceInvalid ? [[primary]] : []),
        [...annotationItems, ...inputs.filter((item) => item.id !== primary?.id)],
      ]
    : [inputs]
  const rebind = async (button: HTMLButtonElement) => {
    try {
      await beforeRebind?.()
    } catch {
      return
    }
    actions.onOpenContextPicker?.(
      node.id,
      imageEditing ? 'referenceImages' : 'referenceVideos',
      imageEditing ? 'Image' : 'Video',
      button,
      imageEditing ? 'primary_image' : 'primary_video',
    )
  }
  const rebindTitle =
    actions.language === 'zh'
      ? '从画板选择有效原件，重新固定来源；原来源的编辑草稿将清除。'
      : 'Pick an available original on this Canvas. Rebinding clears the previous source editing draft.'
  const addLabel = editing
    ? actions.language === 'zh'
      ? '添加辅助素材'
      : 'Add auxiliary material'
    : actions.language === 'zh'
      ? '添加素材'
      : 'Add material'
  const audioVideoLabel = actions.language === 'zh' ? inputs.length ? '替换视频' : '添加视频' : inputs.length ? 'Replace video' : 'Add video'
  const openAudioVideoSelection = (source: 'upload' | 'library') => {
    try {
      const intent = captureCanvasAudioVideoReferenceIntent(actions.workflow, node.id)
      if (!intent || disabled || actions.mutationsDisabled) return
      const next: AudioVideoSelection = { token: intent.selectionToken, intent }
      audioSelectionRef.current = next
      setAudioError('')
      if (source === 'upload') audioFileInput.current?.click()
      else setAudioSelection(next)
    } catch (cause) { setAudioError(cause instanceof Error ? cause.message : '无法添加视频 / Cannot add video') }
  }
  const addReference = async (button: HTMLButtonElement) => {
    try {
      await beforeRebind?.()
    } catch {
      return
    }
    actions.onOpenContextPicker?.(
      node.id,
      mediaType === 'Video' ? 'referenceVideos' : mediaType === 'Audio' ? 'referenceAudios' : 'referenceImages',
      mediaType,
      button,
      'reference',
    )
  }
  return (
    <div className="canvas-composer-pick-materials">
      {audioVideo ? <input type="file" ref={audioFileInput} accept="video/*" hidden onChange={(event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        const captured = audioSelectionRef.current
        if (!captured || !audioSelectionCurrent(captured)) return
        if (!files.length) { closeAudioSelection(); return }
        if (files.length !== 1 || canvasAssetTypeFromFile(files[0]!) !== 'Video') {
          closeAudioSelection()
          setAudioError(actions.language === 'zh' ? '请选择一份视频文件。' : 'Choose one video file.')
          return
        }
        setAudioSelection({ ...captured, file: files[0]! })
      }} /> : null}
      {sourceInvalid ? (
        <ComposerAsset
          primaryVideo
          label={actions.language === 'zh' ? '主视频' : 'Primary video'}
          actionLabel={actions.language === 'zh' ? '选择主视频' : 'Choose primary video'}
          title={rebindTitle}
          buttonRef={sourceTrigger}
          disabled={disabled || actions.mutationsDisabled || !actions.onOpenContextPicker}
          onClick={() => {
            if (sourceTrigger.current) void rebind(sourceTrigger.current)
          }}
        />
      ) : null}
      {materialGroups
        .filter((items) => items.length)
        .map((items) => {
          const key = operation && items[0] === primary ? 'primary' : 'all'
          const stack = (
            <ComposerMaterialStack
              key={key}
              items={items}
              chinese={actions.language === 'zh'}
              renderItem={(item) => {
                const annotation = annotationItems.includes(item) ? annotationsById.get(item.id) : undefined
                if (annotation) {
                  const tile = (
                    <VideoAnnotationMaterialItem
                      material={annotation}
                      chinese={actions.language === 'zh'}
                      disabled={disabled || actions.mutationsDisabled}
                      onOpen={(frameId) => onOpenAnnotation?.(frameId)}
                      {...(onAnnotationActions ? { onActions: onAnnotationActions } : {})}
                    />
                  )
                  return items.length > 1 ? <div style={{ position: 'relative' }}>{tile}</div> : tile
                }
                return (
                  <ComposerMaterialItem item={item}
                    previewButtonProps={{ ...(operation && item.id === primary?.id
                        ? {
                            'aria-haspopup': 'dialog' as const,
                            'aria-expanded': sourceMenu,
                            onClick: (event: import('react').MouseEvent<HTMLButtonElement>) => {
                              sourceTrigger.current = event.currentTarget
                              setSourceMenu((value) => !value)
                            },
                          }
                        : prefixInputs.some(input=>input.id===item.id) ? { onClick: () => onPreviewInput?.(item.id) } : audioVideo && item.kind === 'Video' ? {
                            'aria-haspopup': 'dialog' as const,
                            onClick: () => {
                              const input = inputs.find((candidate) => candidate.id === item.id)
                              setVideoPreview(input ? captureCanvasAudioVideoPreview(actions.workflow, node.id, input) : undefined)
                            },
                          } : {}) }}
                    showName={inputs.length > 1 || node.type === 'text_generation' || audioVideo}
                    showRole={inputs.length > 1 || node.type === 'text_generation'}
                    removeRef={(button) => {
                          if (button) removeButtons.current.set(item.id, button)
                          else removeButtons.current.delete(item.id)
                        }}
                    removeLabel={`${actions.language === 'zh' ? '移除引用' : 'Remove reference'} ${item.label}`}
                    disabled={disabled || actions.mutationsDisabled}
                    {...((removeReference && actions.workflow.edges.some((edge) => edge.id === item.id)) || (node.type === 'text_generation' && item.id.startsWith('text-attachment:') && actions.onUpdateText) ? { onRemove: () => {
                          const index = inputs.findIndex((input) => input.id === item.id)
                          pendingRemoval.current = {
                            context: removalContext,
                            id: item.id,
                            nextIds: [...inputs.slice(index + 1), ...inputs.slice(0, index).reverse()].map(
                              (input) => input.id,
                            ),
                          }
                          if (node.type === 'text_generation' && item.id.startsWith('text-attachment:')) {
                            const [, kind, inputId] = item.id.split(':')
                            void actions.onUpdateText?.(node.id, { attachments: (node.data.attachments ?? []).filter(attachment => !(attachment.kind === kind && attachment.inputId === inputId)) })
                          } else removeReference?.(item.id)
                        } } : {})} />
                )
              }}
            />
          )
          return items.some((item) => annotationItems.includes(item)) ? (
            <div key={key} className="video-annotation-stack" data-composer-fixed-materials="true">
              {stack}
            </div>
          ) : (
            stack
          )
        })}
      {derived && !operation ? (
        <button
          type="button"
          className="video-composer-control"
          disabled={disabled || actions.mutationsDisabled || !actions.onOpenContextPicker}
          title={rebindTitle}
          onClick={(event) => rebind(event.currentTarget)}
        >
          {actions.language === 'zh' ? '重新绑定来源' : 'Rebind source'}
        </button>
      ) : null}
      {operation && sourceMenu ? (
        <VideoParameterPopover
          anchor={sourceTrigger}
          label={actions.language === 'zh' ? '主视频来源' : 'Source video'}
          onClose={() => setSourceMenu(false)}
        >
          <button
            type="button"
            className="video-composer-control"
            disabled={disabled || actions.mutationsDisabled || !actions.onOpenContextPicker}
            title={rebindTitle}
            onClick={(event) => {
              rebind(event.currentTarget)
              setSourceMenu(false)
            }}
          >
            {actions.language === 'zh' ? '重新绑定来源' : 'Rebind source'}
          </button>
        </VideoParameterPopover>
      ) : null}
      {audioVideo && !hideAdd ? (
        <div ref={audioAddHost} className="canvas-composer-audio-video-add">
          <ActionMenu label={audioVideoLabel} iconOnly icon={<Plus size={16} aria-hidden="true" />} disabled={disabled || actions.mutationsDisabled || !actions.onBindAudioVideoReference} items={[
            { id: 'upload', label: actions.language === 'zh' ? '本地文件' : 'Local file', onSelect: () => openAudioVideoSelection('upload') },
            { id: 'library', label: actions.language === 'zh' ? '素材库' : 'Library', onSelect: () => openAudioVideoSelection('library') },
            { id: 'canvas', label: actions.language === 'zh' ? '画板' : 'Canvas', disabled: !actions.onOpenContextPicker, onSelect: () => {
              closeAudioSelection()
              const button = audioAddHost.current?.querySelector<HTMLButtonElement>('button')
              if (button) void addReference(button)
            } },
          ]} />
        </div>
      ) : showAdd ? (
        <button
          type="button"
          ref={addButton}
          className="canvas-composer-pick-materials__add"
          aria-label={addLabel}
          title={
            !supported
              ? actions.language === 'zh'
                  ? '当前模型不支持参考输入'
                  : 'Model does not support references'
              : addLabel
          }
          disabled={disabled || actions.mutationsDisabled || !supported || !actions.onOpenContextPicker}
          onClick={(event) => void addReference(event.currentTarget)}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      ) : null}
      {audioError ? <p className="canvas-audio-video-error" role="alert">{audioError}</p> : null}
      {audioSelection && getVideoToolApi() && actions.onBindAudioVideoReference ? <CanvasComposerModalScope enabled><CanvasAudioVideoReferencePicker
        key={audioSelection.token}
        api={getVideoToolApi()!}
        language={actions.language}
        intent={audioSelection.intent}
        {...(audioSelection.file ? { initialFile: audioSelection.file } : {})}
        isCurrent={() => audioSelectionCurrent(audioSelection)}
        onUpload={async (file) => {
          const bytes = await file.arrayBuffer()
          if (!audioSelectionCurrent(audioSelection)) return undefined
          const result = await getVideoToolApi()!.uploadLocalAssetFile({ assetType: 'Video', targetLibrary: 'local', name: file.name, fileName: file.name, mimeType: file.type || undefined, bytes })
          if (result.cancelled) return undefined
          if (!result.asset) throw Error(result.errorMessage || (actions.language === 'zh' ? '视频导入失败。' : 'Video import failed.'))
          return result.asset
        }}
        onCommit={actions.onBindAudioVideoReference}
        onClose={closeAudioSelection}
      /></CanvasComposerModalScope> : null}
      {videoPreview ? <CanvasComposerModalScope enabled><ModalSurface open portal labelledBy={videoPreviewTitleId} backdropClassName="modal-backdrop" surfaceClassName="canvas-audio-video-dialog" onClose={() => setVideoPreview(undefined)}>
        <header><h2 id={videoPreviewTitleId}>{videoPreview.label}</h2><button type="button" className="icon-button" aria-label={actions.language === 'zh' ? '关闭预览' : 'Close preview'} onClick={() => setVideoPreview(undefined)}><X size={18} /></button></header>
        {videoPreviewContent?.state === 'ready' ? <video className="canvas-audio-video-original" src={videoPreviewContent.previewUrl} controls preload="metadata" aria-label={videoPreview.label} onError={() => setVideoPreview((current) => current && current === videoPreview ? { ...current, failedUrl: videoPreviewContent.previewUrl } : current)} /> :
          videoPreviewContent?.state === 'loading' ? <p role="status">{actions.language === 'zh' ? '正在读取视频原件…' : 'Loading the original video…'}</p> :
          <p role="alert">{videoPreviewContent?.state === 'changed' ? (actions.language === 'zh' ? '视频引用已变化，请重新打开预览。' : 'The video input changed. Reopen its preview.') :
            videoPreviewContent?.state === 'unavailable' && videoPreviewContent.message ? videoPreviewContent.message :
              (actions.language === 'zh' ? '视频原件暂时无法读取。' : 'The original video is currently unavailable.')}</p>}
      </ModalSurface></CanvasComposerModalScope> : null}
    </div>
  )
}
