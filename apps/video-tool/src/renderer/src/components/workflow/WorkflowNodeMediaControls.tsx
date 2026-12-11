import type { CanvasAssetSaveTarget } from '../../workflow/canvasAssetSaveTarget'
import { useWorkflowMaterialReplacement } from './useWorkflowMaterialReplacement'
import { PopoverSurface } from '../PopoverSurface'
import { NodeUploadTrigger, type NodeUploadTriggerVariant, useNodeUploadDialogFocus } from './NodeUploadTrigger'
import { type UploadIntent, useFileDialogCancel, useUploadIntent } from './useUploadIntent'
import { NodeBodySourcePicker } from '../assets/NodeBodySourcePicker'
import { createDirectorNodeBodyImport } from './directorNodeBodyImport'
import { getVideoToolApi } from '../../api'
import './node-upload-menu.css'
import { Clapperboard, FolderOpen, Upload } from 'lucide-react'
import { type JSX, useCallback, useEffect, useId, useRef, useState } from 'react'
import { canvasMaterialContext } from '../../features/canvas/application/canvasMaterialBinding'
import { getCopy } from '../../i18n'
import { WorkflowNodeGenerationStatus, WorkflowNodeRunButton } from './WorkflowNodeControls'
import { isWorkflowNodeEditorVisible, useWorkflowNodeActions } from './workflowNodeActions'
export { isWorkflowNodeEditorVisible, useWorkflowNodeActions, WorkflowNodeGenerationStatus, WorkflowNodeRunButton }
export { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'
export { CanvasNodeStateList } from './CanvasNodeStateBadge'
export { WorkflowNodePromptControl } from './GenerationNodePromptControl'
export {
  GenerationVersionControl,
  UnifiedNodeHandles,
  UnifiedNodePreview,
  WorkflowNodeDetailsButton,
  WorkflowNodePortLegend,
} from './WorkflowNodeMediaPresentation'
export { WorkflowNodeReferenceControls } from './WorkflowNodeReferenceControls'

const mediaAccept = (mediaType: 'Image' | 'Video' | 'Audio'): string =>
  mediaType === 'Image' ? 'image/*' : mediaType === 'Video' ? 'video/*' : 'audio/*'
export const NodeUploadControl = ({
  nodeId,
  mediaType,
  triggerVariant = 'labelled',
  open: controlledOpen,
  onOpenChange,
}: {
  nodeId: string
  mediaType: 'Image' | 'Video' | 'Audio'
  triggerVariant?: NodeUploadTriggerVariant
  menuPlacement?: 'inline' | 'viewport'
  open?: boolean
  onOpenChange?: (open: boolean) => void
  repositionToken?: string | undefined
}): JSX.Element | null => {
  const actions = useWorkflowNodeActions(nodeId)
  const canReplaceMaterial = useWorkflowMaterialReplacement(nodeId)
  const node = actions.workflow.nodes.find((node) => node.id === nodeId)
  const targetContext = node
    ? `${actions.workflow.projectId}:${actions.workflow.id}:${node.id}:${canvasMaterialContext(node)}:${canReplaceMaterial}:${actions.mutationsDisabled}:${actions.runningNodeIds.has(nodeId)}:${actions.uploadingAssetNodeIds?.has(nodeId) ?? false}`
    : ''
  const intentGate = useUploadIntent(targetContext)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileIntentRef = useRef<
    | {
        intent: UploadIntent
        library: CanvasAssetSaveTarget
        type: 'Image' | 'Video' | 'Audio'
      }
    | undefined
  >(undefined)
  useFileDialogCancel(fileInputRef, () => {
    fileIntentRef.current = undefined
    intentGate.invalidate()
  })
  const previousContextRef = useRef(targetContext)
  const [internalOpen, setInternalOpen] = useState(false)
  const [directorImport, setDirectorImport] = useState<ReturnType<typeof createDirectorNodeBodyImport>>()
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const available = Boolean(actions.onUploadAssetFiles || actions.onOpenAssetPicker)
  const uploading = actions.uploadingAssetNodeIds?.has(nodeId) ?? false
  const disabled = !available || !canReplaceMaterial || actions.mutationsDisabled || actions.runningNodeIds.has(nodeId) || uploading
  const open = controlledOpen ?? internalOpen
  const panelRef = useNodeUploadDialogFocus(open && !disabled, triggerRef)
  const setOpen = useCallback(
    (next: boolean): void => {
      if (controlledOpen === undefined) setInternalOpen(next)
      onOpenChange?.(next)
    },
    [controlledOpen, onOpenChange],
  )
  useEffect(() => {
    if (previousContextRef.current === targetContext) return
    previousContextRef.current = targetContext
    setOpen(false)
    setDirectorImport(undefined)
  }, [targetContext, setOpen])
  const t = getCopy(actions.language).canvas
  const zh = actions.language === 'zh'
  const libraryOptions: readonly Readonly<{ kind: CanvasAssetSaveTarget; label: string }>[] = [
    { kind: 'local', label: zh ? '本地文件' : 'Local file' },
    { kind: 'public_url', label: zh ? '云端素材' : 'Cloud assets' },
    { kind: 'portrait', label: zh ? '本地人像分类' : 'Local portraits' },
  ]
  // biome-ignore lint/correctness/useExhaustiveDependencies: Preserve the established close-on-disable behavior.
  useEffect(() => {
    if (disabled && open) setOpen(false)
    if (disabled) setDirectorImport(undefined)
  }, [disabled, open])
  if (!available || !canReplaceMaterial) return null
  const menu =
    open && !disabled ? (
      <PopoverSurface
        anchor={triggerRef}
        panelRef={panelRef}
        onClose={() => setOpen(false)}
        label={t.upload}
        id={menuId}
        className="workflow-node-upload-menu node-upload-menu"
        role="dialog"
        maxHeight={480}
      >
        {libraryOptions.map((option) => (
          <button
            key={option.kind}
            className="node-upload-menu__action"
            type="button"
            title={option.label}
            disabled={!actions.onUploadAssetFiles}
            onClick={() => {
              const type = mediaType
              if (!type) return
              fileIntentRef.current = {
                intent: intentGate.capture(),
                library: option.kind,
                type,
              }
              if (fileInputRef.current) {
                fileInputRef.current.value = ''
                fileInputRef.current.accept = mediaAccept(fileIntentRef.current.type)
                fileInputRef.current.multiple = false
                fileInputRef.current.click()
              }
              setOpen(false)
            }}
          >
            <Upload aria-hidden="true" size={16} />
            <span>{option.label}</span>
          </button>
        ))}
        <button
          className="node-upload-menu__action"
          title={zh ? '素材库' : 'Library'}
          disabled={
            disabled || !actions.onOpenAssetPicker
          }
          onClick={() => {
            intentGate.invalidate()
            fileIntentRef.current = undefined
            actions.onOpenAssetPicker?.(nodeId, mediaType)
            setOpen(false)
          }}
          type="button"
        >
          <FolderOpen aria-hidden="true" size={16} />
          <span>{zh ? '素材库' : 'Library'}</span>
        </button>
        {mediaType !== 'Audio' ? <button className="node-upload-menu__action" type="button" onClick={() => {
          const api = getVideoToolApi()
          if (!api || !node) return
          const intent = intentGate.capture()
          fileIntentRef.current = undefined
          const adopt = createDirectorNodeBodyImport(api, actions.workflow, node, () => intentGate.isCurrent(intent), zh)
          setDirectorImport(() => adopt)
          setOpen(false)
        }}><Clapperboard aria-hidden="true" size={16} /><span>{zh ? mediaType === 'Image' ? '导演台关键帧' : '导演台运镜' : mediaType === 'Image' ? 'Director keyframes' : 'Director camera videos'}</span></button> : null}
      </PopoverSurface>
    ) : null
  return (
    <div className="nodrag workflow-node-inline-upload" data-node-control="asset-upload" ref={rootRef}>
      <NodeUploadTrigger
        label={uploading ? t.uploading : node?.type.endsWith('_asset') && !('placeholder' in node.data && node.data.placeholder) ? (actions.language === 'zh' ? '替换' : 'Replace') : t.upload}
        variant={triggerVariant}
        aria-busy={uploading || undefined}
        aria-controls={menuId}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="workflow-node-upload-trigger workflow-node-inline-upload__trigger"
        disabled={disabled}
        onClick={() => setOpen(!open)}
        ref={triggerRef}
      />
      <input
        ref={fileInputRef}
        type="file"
        hidden
        className="node-upload-menu__file-input"
        aria-label={t.upload}
        accept={mediaAccept(mediaType)}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          const captured = fileIntentRef.current
          fileIntentRef.current = undefined
          if (!captured || !intentGate.isCurrent(captured.intent) || disabled || files.length === 0) return
          actions.onUploadAssetFiles?.(nodeId, captured.type, files, captured.library)
        }}
      />
      {menu}
      {directorImport && mediaType !== 'Audio' && !disabled ? <NodeBodySourcePicker kind={mediaType === 'Image' ? 'image' : 'video'} language={actions.language} openerRef={triggerRef} onClose={() => setDirectorImport(undefined)} onChoose={selection => selection.kind === 'director' ? directorImport(selection.item.id) : Promise.resolve(false)} /> : null}
    </div>
  )
}
