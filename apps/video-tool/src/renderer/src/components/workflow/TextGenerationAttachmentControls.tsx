import { NodeUploadTrigger, useNodeUploadDialogFocus } from './NodeUploadTrigger'
import { PopoverSurface } from '../PopoverSurface'
import { NodeBodySourcePicker } from '../assets/NodeBodySourcePicker'
import { type UploadIntent, useUploadIntent } from './useUploadIntent'
import './node-upload-menu.css'
import './text-input-context.css'
import {
  textGenerationInputLimits,
  sanitizeTextAttachments,
  type WorkflowTextGenerationAttachment,
  type WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { FileText, FolderOpen, ImagePlus, Music2, Video, X } from 'lucide-react'
import { type JSX, useEffect, useId, useRef, useState } from 'react'

import { getVideoToolApi } from '../../api'
import { getCopy } from '../../i18n'
import { useWorkflowNodeActions } from './workflowNodeActions'
import { textInputPolicyForNode, textInputProcessingLabel, textInputUnsupportedMessage } from './textInputPresentation'
import { requestTextDocumentImport, requestTextDocumentSourceImport } from './useTextDocumentImport'

type PreviewMap = ReadonlyMap<string, string>

const distinctAttachments = (
  attachments: readonly WorkflowTextGenerationAttachment[],
): readonly WorkflowTextGenerationAttachment[] => {
  const seen = new Set<string>()
  return attachments.filter((attachment) => {
    const key = `${attachment.kind}:${attachment.inputId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
type AttachmentKind = WorkflowTextGenerationAttachment['kind']
export const attachmentKindForFile = (file: Pick<File, 'type' | 'name'>): AttachmentKind | undefined => {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('video/') || /\.(mp4|webm|mov)$/iu.test(file.name)) return 'video'
  if (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/iu.test(file.name)) return 'audio'
  if (file.type === 'text/markdown' || file.name.toLowerCase().endsWith('.md')) return 'markdown'
  if (/\.(txt|markdown|docx?|pdf|xlsx|csv|tsv)$/iu.test(file.name)) return 'document'
  return undefined
}

const attachmentLabel = (
  attachment: WorkflowTextGenerationAttachment,
  labels: ReturnType<typeof getCopy>['canvas']['textAttachments'],
): string =>
  attachment.kind === 'image'
    ? `${attachment.name} (${attachment.mimeType.replace('image/', '').toUpperCase()} ${attachment.width} x ${attachment.height}, ${attachment.sizeBytes} ${labels.bytes})`
    : attachment.kind === 'markdown' || attachment.kind === 'document'
      ? `${attachment.name} (${attachment.sizeBytes} ${labels.bytes}, ${attachment.characterCount} ${labels.characters})`
      : `${attachment.name} (${attachment.durationSeconds === undefined ? '' : `${attachment.durationSeconds.toFixed(2)}s, `}${attachment.sizeBytes} ${labels.bytes})`

const updateAttachments = (
  node: WorkflowTextGenerationNode,
  update: ((nodeId: string, patch: Partial<WorkflowTextGenerationNode['data']>) => void) | undefined,
  attachments: readonly WorkflowTextGenerationAttachment[],
): void => update?.(node.id, { attachments: Object.freeze([...distinctAttachments(attachments)]) })

type ControlsProps = Readonly<{
  disabled: boolean
  allowImport?: boolean
  uploadOnly?: boolean
  showAttachments?: boolean
  showDocumentContext?: boolean
  onError?: (message: string) => void
  node: WorkflowTextGenerationNode
}>

/** Header upload is document-only; composer + is Canvas selection, never an import menu. */
export const TextGenerationAttachmentControls = (props: ControlsProps): JSX.Element =>
  props.uploadOnly ? <TextDocumentUploadTrigger disabled={props.disabled} node={props.node} /> : <TextGenerationContextControls {...props} />

function TextDocumentUploadTrigger({ disabled, node }: ControlsProps): JSX.Element {
  const actions = useWorkflowNodeActions(node.id)
  const label = getCopy(actions.language).canvas.upload, zh = actions.language === 'zh'
  const [open, setOpen] = useState(false), [library, setLibrary] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null), menuId = useId()
  const panel = useNodeUploadDialogFocus(open && !disabled, trigger)
  const context = JSON.stringify([actions.workflow.projectId, actions.workflow.id, node.id, disabled])
  const sourceGate = useUploadIntent(context)
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reset transient menus when project/workflow/node/disabled identity changes; context is intentionally a trigger.
  useEffect(() => { setOpen(false); setLibrary(false) }, [context])
  return <>
    <NodeUploadTrigger variant="labelled" label={label} disabled={disabled} ref={trigger}
      aria-expanded={open} aria-controls={menuId} aria-haspopup="dialog" onClick={() => setOpen(current => !current)} />
    {open && !disabled ? <PopoverSurface anchor={trigger} panelRef={panel} onClose={() => setOpen(false)} label={label} id={menuId} className="node-upload-menu" role="dialog">
      <button className="node-upload-menu__action" type="button" onClick={() => { sourceGate.invalidate(); setOpen(false); requestTextDocumentImport(actions.workflow.id, node.id) }}><FileText aria-hidden size={16} /><span>{zh ? '本地文件' : 'Local file'}</span></button>
      <button className="node-upload-menu__action" type="button" onClick={() => { sourceGate.invalidate(); setOpen(false); setLibrary(true) }}><FolderOpen aria-hidden size={16} /><span>{zh ? '素材库' : 'Library'}</span></button>
    </PopoverSurface> : null}
    {library && !disabled ? <NodeBodySourcePicker kind="text" language={actions.language} openerRef={trigger} onClose={() => { sourceGate.invalidate(); setLibrary(false) }} onChoose={async selection => {
      if (selection.kind !== 'text') return false
      const intent = sourceGate.capture()
      return requestTextDocumentSourceImport(actions.workflow.id, node.id, async () => {
        const api = getVideoToolApi()
        if (!api) throw Error('Document import is unavailable')
        const source = await api.previewWorkbenchLibrary(selection.item.entry.id, selection.item.placement.id)
        if (source.entry.revision !== selection.item.entry.revision || source.kind !== 'text' || source.text === undefined) throw Error('The selected text changed or is unavailable')
        const original = await api.importTextGenerationInput({ kind: 'markdown', name: selection.item.entry.title + '.md', mimeType: 'text/markdown', bytes: new TextEncoder().encode(source.text) })
        if (original.kind !== 'markdown') throw Error('文本原件类型不匹配 / Text original type mismatch')
        return { text: source.text, original }
      }, () => sourceGate.isCurrent(intent))
    }} /> : null}
  </>
}

/** Shared toggle; placement never changes its persisted node-body context semantics. */
export const TextGenerationDocumentContextControl = ({
  disabled,
  node,
}: Pick<ControlsProps, 'disabled' | 'node'>): JSX.Element => {
  const actions = useWorkflowNodeActions(node.id)
  const labels = getCopy(actions.language).canvas.textAttachments
  const documentContextAvailable = Boolean(node.data.documentText?.trim())
  return (
    <label
      className="canvas-text-attachments__document-context"
      title={documentContextAvailable ? labels.useDocumentContext : labels.documentContextEmpty}
    >
      <input
        checked={node.data.includeDocumentContext === true}
        disabled={disabled || !documentContextAvailable}
        onChange={(event) =>
          actions.onUpdateText?.(node.id, { includeDocumentContext: event.currentTarget.checked })
        }
        type="checkbox"
      />
      <span>{labels.useDocumentContext}</span>
    </label>
  )
}

const TextGenerationContextControls = ({
  disabled,
  node,
  allowImport = true,
  uploadOnly = false,
  showAttachments = true,
  showDocumentContext = true,
  onError,
}: ControlsProps): JSX.Element => {
  const actions = useWorkflowNodeActions(node.id)
  const labels = getCopy(actions.language).canvas.textAttachments
  const live = useRef({ node, workflowId: actions.workflow.id, active: true })
  live.current = { node, workflowId: actions.workflow.id, active: true }
  useEffect(
    () => () => {
      live.current.active = false
    },
    [],
  )
  const policy = textInputPolicyForNode(node, actions.textModelOptions)
  const currentContext = `${actions.workflow.projectId}:${actions.workflow.id}:${node.id}:${node.data.modelConfigId}:${node.data.model}:${node.data.providerId}:${JSON.stringify(policy)}`
  const intentGate = useUploadIntent(currentContext)
  const pendingRef = useRef<UploadIntent | undefined>(undefined)
  const previewUrlsRef = useRef<PreviewMap>(new Map())
  const [importing, setImporting] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [previewUrls, setPreviewUrls] = useState<PreviewMap>(new Map())
  const imageInputSupported = policy.image.mode === 'native'
  const attachments = node.data.attachments ?? []
  const mediaEdgeCount = actions.workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.sourceHandle !== 'text').length
  const uploadDisabled = disabled || importing
  const previousContextRef = useRef(currentContext)
  useEffect(() => {
    if (previousContextRef.current === currentContext) return
    previousContextRef.current = currentContext
    pendingRef.current = undefined
    setImporting(false)
    for (const url of previewUrlsRef.current.values()) URL.revokeObjectURL(url)
    previewUrlsRef.current = new Map()
    setPreviewUrls(new Map())
  }, [currentContext])

  useEffect(
    () => () => {
      for (const url of previewUrlsRef.current.values()) URL.revokeObjectURL(url)
    },
    [],
  )

  const importFiles = async (files: readonly File[], captured = intentGate.capture()): Promise<void> => {
    const api = getVideoToolApi()
    if (
      !allowImport ||
      !api?.importTextGenerationInput ||
      disabled ||
      pendingRef.current ||
      !intentGate.isCurrent(captured)
    )
      return
    const kinds = files.map(attachmentKindForFile)
    if (!files.length || kinds.some(kind => !kind)) { onError?.(labels.importFailed); return }
    const unsupported = kinds.find(kind => kind === 'image' && !imageInputSupported || kind === 'video' && policy.video.mode === 'blocked' && !policy.video.nativeSupported)
    if (unsupported === 'image' || unsupported === 'video') { onError?.(textInputUnsupportedMessage(unsupported, actions.language)); return }
    if (attachments.length + mediaEdgeCount + files.length > textGenerationInputLimits.maxAttachments) {
      onError?.(labels.limitReached)
      return
    }
    for (const kind of ['image', 'video', 'markdown'] as const) {
      const newCount = kinds.filter(candidate => candidate === kind).length
      const count = attachments.filter(item => item.kind === kind).length + actions.workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.sourceHandle === kind).length
      const rule = kind === 'markdown' ? policy.markdown : policy[kind]
      if (newCount + count > rule.maxReferences || files.some((file, index) => kinds[index] === kind && file.size > rule.maxBytes)) { onError?.(labels.limitReached); return }
    }
    if (files.some((file, index) => kinds[index] === 'audio' && file.size > textGenerationInputLimits.maxAudioBytes)) { onError?.(labels.limitReached); return }
    pendingRef.current = captured
    setImporting(true)
    try {
      const imported: WorkflowTextGenerationAttachment[] = []
      for (const [index, file] of files.entries()) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (!intentGate.isCurrent(captured)) return
        imported.push(await api.importTextGenerationInput({
          kind: kinds[index]!,
          bytes,
          name: file.name,
          ...(file.type ? { mimeType: file.type } : {}),
        }))
        if (!live.current.active || !intentGate.isCurrent(captured)) return
      }
      const nextAttachments = distinctAttachments([...(live.current.node.data.attachments ?? []), ...imported])
      const currentMediaEdges = actions.workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.sourceHandle !== 'text')
      if (nextAttachments.length + currentMediaEdges.length > textGenerationInputLimits.maxAttachments || !sanitizeTextAttachments(nextAttachments)) {
        onError?.(labels.limitReached)
        return
      }
      for (const kind of ['image', 'video'] as const) {
        const count = nextAttachments.filter(item => item.kind === kind).length + currentMediaEdges.filter(edge => edge.sourceHandle === kind).length
        if (count > policy[kind].maxReferences) { onError?.(actions.language === 'zh' ? `当前文本模型最多接收 ${policy[kind].maxReferences} 份${kind === 'image' ? '图片' : '视频'}。` : `Text model accepts at most ${policy[kind].maxReferences} ${kind} inputs.`); return }
      }
      await actions.onUpdateText?.(live.current.node.id, { attachments: Object.freeze([...nextAttachments]) })
      for (const [index, attachment] of imported.entries()) if (attachment.kind === 'image') {
        const existing = previewUrlsRef.current.get(attachment.inputId)
        if (existing) URL.revokeObjectURL(existing)
        const next = new Map(previewUrlsRef.current)
        next.set(attachment.inputId, URL.createObjectURL(files[index]!))
        previewUrlsRef.current = next
        setPreviewUrls(next)
      }
      } catch (reason) {
      if (intentGate.isCurrent(captured))
        onError?.(reason instanceof Error && reason.message ? reason.message : labels.importFailed)
    } finally {
      if (pendingRef.current === captured) {
        pendingRef.current = undefined
        if (intentGate.isCurrent(captured)) setImporting(false)
      }
    }
  }

  const importDroppedOrPastedFiles = (files: FileList): void => {
    if (!allowImport) return
    if (Array.from(files).some(file => !attachmentKindForFile(file))) {
      onError?.(labels.importFailed)
      return
    }
    if (!pendingRef.current) void importFiles(Array.from(files))
  }

  return (
    <section
      aria-label={labels.area}
      className="canvas-text-attachments"
      data-image-input-supported={imageInputSupported ? 'true' : 'false'}
      data-drop-active={dropActive ? 'true' : 'false'}
      onDragEnter={(event) => {
        if (!allowImport || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        setDropActive(true)
      }}
      onDragLeave={() => setDropActive(false)}
      onDragOver={(event) => {
        if (!allowImport || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDropActive(true)
      }}
      onDrop={(event) => {
        if (!allowImport || event.dataTransfer.files.length === 0) return
        event.preventDefault()
        setDropActive(false)
        importDroppedOrPastedFiles(event.dataTransfer.files)
      }}
      onPaste={(event) => {
        if (!allowImport || event.clipboardData.files.length === 0) return
        const hasPastedImage = Array.from(event.clipboardData.files).some(
          (file) => attachmentKindForFile(file) === 'image',
        )
        if (!hasPastedImage && !Array.from(event.clipboardData.files).some(file => Boolean(attachmentKindForFile(file)))) return
        event.preventDefault()
        importDroppedOrPastedFiles(event.clipboardData.files)
      }}
    >
      {allowImport || (!uploadOnly && showDocumentContext) ? <div className="canvas-text-attachments__toolbar">
        {allowImport ? (
          <NodeUploadTrigger variant="icon-only" label={labels.add}
            disabled={uploadDisabled || !actions.onOpenContextPicker}
            title={actions.language === 'zh' ? '从画板选择文字、图片、视频或音频上下文' : 'Select text, image, video or audio context from Canvas'}
            onClick={event => actions.onOpenContextPicker?.(node.id, 'referenceImages', 'Image', event.currentTarget, 'reference')}
          />
        ) : null}
        {!uploadOnly && showDocumentContext ? (
          <TextGenerationDocumentContextControl disabled={disabled} node={node} />
        ) : null}
      </div> : null}
      {!uploadOnly && showAttachments && attachments.length > 0 ? (
        <ul aria-label={labels.attachedContext} className="canvas-text-attachments__list">
          {attachments.map((attachment) => (
            <li key={`${attachment.kind}:${attachment.inputId}`}>
              {attachment.kind === 'image' && previewUrls.get(attachment.inputId) ? (
                <img alt={attachmentLabel(attachment, labels)} src={previewUrls.get(attachment.inputId)} />
              ) : attachment.kind === 'image' ? (
                <ImagePlus aria-hidden="true" size={15} />
              ) : attachment.kind === 'video' ? <Video aria-hidden="true" size={15} /> : attachment.kind === 'audio' ? <Music2 aria-hidden="true" size={15} /> : (
                <FileText aria-hidden="true" size={15} />
              )}
              <span>{attachmentLabel(attachment, labels)}</span>
              <span>{textInputProcessingLabel(attachment.kind, actions.language, attachment.kind === 'video' || attachment.kind === 'audio' ? attachment.processing.mode : undefined)}</span>
              <button
                aria-label={`${labels.remove}: ${attachmentLabel(attachment, labels)}`}
                disabled={disabled || importing}
                onClick={() => {
                  const preview = previewUrlsRef.current.get(attachment.inputId)
                  if (preview) URL.revokeObjectURL(preview)
                  const next = new Map(previewUrlsRef.current)
                  next.delete(attachment.inputId)
                  previewUrlsRef.current = next
                  setPreviewUrls(next)
                  updateAttachments(
                    node,
                    actions.onUpdateText,
                    attachments.filter((candidate) => candidate.inputId !== attachment.inputId),
                  )
                }}
                title={labels.remove}
                type="button"
              >
                <X aria-hidden="true" size={13} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
