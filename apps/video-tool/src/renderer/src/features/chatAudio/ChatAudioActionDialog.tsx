import { FormSelect } from '../../components/FormSelect'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatAudioArtifactTarget, ChatAudioMessage, ChatAudioRunTarget } from '../../../../shared/workbench/chatAudio'
import { readChatAudioFailure } from '../../../../shared/ipc/chatAudio'
import type { LibraryFolder } from '../../../../shared/workbench/libraryContracts'
import { ModalSurface } from '../../components/ModalSurface'
import { chatAudioCopy, chatAudioError } from './chatAudioUi'
import type { ChatResultCanvasReceipt } from '../../../../shared/ipc/chatResultCanvasTransfer'
import { AddChatResultToCanvasDialog } from '../canvasTransfer/AddChatResultToCanvasDialog'
import { ChatResultCanvasTransferNotice } from '../canvasTransfer/ChatResultCanvasTransferNotice'
import { useChatResultCanvasTransfer } from '../canvasTransfer/useChatResultCanvasTransfer'
import { canvasTransferErrorMessage } from '../../i18n/features/canvasTransfer'

export type ChatAudioActionKind = 'regenerate' | 'retry' | 'recover' | 'cancel' | 'pin' | 'resume' | 'library' | 'canvas' | 'export'
export type ChatAudioActionSeed = Readonly<{ id: string; kind: ChatAudioActionKind; message: ChatAudioMessage; runId?: string; artifactId?: string; selectionRevision: number; title: string }>
type ChatAudioActionDialogProps = Readonly<{
  api: VideoToolApi; seed: ChatAudioActionSeed; language: 'zh' | 'en'; onClose(): void; onChanged(): Promise<void>
  onOpenCanvas?: ((receipt: ChatResultCanvasReceipt) => Promise<void>) | undefined
}>
/** Legacy callers delegate Canvas to the shared UI; the real App routes directly at the result menu. */
export function ChatAudioActionDialog(props: ChatAudioActionDialogProps) {
  return props.seed.kind === 'canvas' ? <ChatAudioCanvasActionDialog {...props} /> : <ChatAudioNonCanvasActionDialog {...props} />
}
function ChatAudioCanvasActionDialog({ api, seed, language, onClose, onChanged, onOpenCanvas }: ChatAudioActionDialogProps) {
  const transfer = useChatResultCanvasTransfer(api), seenOpen = useRef(false), notified = useRef('')
  if (transfer.state.open) seenOpen.current = true
  useEffect(() => {
    if (!seed.runId || !seed.artifactId) return
    transfer.open({
      source: { kind: 'generation_artifact', workspaceItemId: seed.message.workspaceItemId, messageId: seed.message.id, runId: seed.runId, artifactId: seed.artifactId },
      mediaKind: seed.message.mode, title: seed.title,
    })
  }, [seed, transfer.open])
  useEffect(() => {
    const receipt = transfer.state.receipt
    if (receipt && notified.current !== receipt.operationId) {
      notified.current = receipt.operationId
      void onChanged().catch(() => {})
    }
    if (seenOpen.current && !transfer.state.open && !receipt && !transfer.state.request) onClose()
  }, [transfer.state, onChanged, onClose])
  if (!seed.runId || !seed.artifactId) return <div role="alert">{canvasTransferErrorMessage({ code: 'transfer_source_invalid' }, language)}<button className="secondary-button" type="button" onClick={onClose}>{chatAudioCopy(language).close}</button></div>
  return <>
    <AddChatResultToCanvasDialog controller={transfer.controller} language={language} openerRef={transfer.openerRef} />
    <ChatResultCanvasTransferNotice controller={transfer.controller} language={language} {...(onOpenCanvas ? { onOpenCanvas } : {})} />
  </>
}
function ChatAudioNonCanvasActionDialog({ api, seed, language, onClose, onChanged }: ChatAudioActionDialogProps) {
  const c = chatAudioCopy(language), titleId = useId(), nameInput = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(seed.title), [folderId, setFolderId] = useState(''), [folders, setFolders] = useState<readonly LibraryFolder[]>([])
  const [loading, setLoading] = useState(seed.kind === 'library'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [uncertain, setUncertain] = useState(false), [completed, setCompleted] = useState(false)
  const scope = useRef({ live: true, busy: false, selection: 0 }), capturedAction = useRef<(() => Promise<unknown>) | undefined>(undefined)
  const heading = seed.kind === 'regenerate' ? (language === 'zh' ? '再次生成' : 'Generate again') : seed.kind === 'library' ? c.saveLibrary : seed.kind === 'canvas' ? c.addCanvas : c[seed.kind]
  useEffect(() => {
    scope.current.live = true
    if (seed.kind === 'library') void api.listWorkbenchLibrary({ scope: { kind: 'local' }, limit: 1 }).then((page) => { if (scope.current.live) setFolders(page.folders) }).catch((failure) => { if (scope.current.live) setError(chatAudioError(failure, language)) }).finally(() => { if (scope.current.live) setLoading(false) })
    return () => { scope.current.live = false; scope.current.selection += 1 }
  }, [api, seed])
  const requestClose = () => { if (!scope.current.busy) onClose() }
  const makeAction = (): (() => Promise<unknown>) => {
    const messageTarget = { workspaceItemId: seed.message.workspaceItemId, messageId: seed.message.id }
    const runTarget: ChatAudioRunTarget = { ...messageTarget, runId: seed.runId ?? '' }
    const artifactTarget: ChatAudioArtifactTarget = { ...runTarget, artifactId: seed.artifactId ?? '' }
    if (['regenerate', 'retry', 'recover', 'cancel', 'pin', 'library', 'canvas', 'export'].includes(seed.kind) && !seed.runId) throw new Error('No captured audio attempt.')
    if (['pin', 'library', 'canvas', 'export'].includes(seed.kind) && !seed.artifactId) throw new Error('No captured original.')
    switch (seed.kind) {
      case 'regenerate': return () => api.regenerateChatAudio({ ...runTarget, commandId: seed.id })
      case 'retry': return () => api.retryChatAudio({ ...runTarget, commandId: seed.id })
      case 'recover': return () => api.recoverChatAudioResult({ ...runTarget, commandId: seed.id })
      case 'cancel': return () => api.cancelChatAudio({ ...runTarget, commandId: seed.id })
      case 'pin': return () => api.pinChatAudioArtifact({ ...artifactTarget, commandId: seed.id, expectedSelectionRevision: seed.selectionRevision })
      case 'resume': return () => api.resumeChatAudioSelection({ ...messageTarget, commandId: seed.id, expectedSelectionRevision: seed.selectionRevision })
      case 'library': { const request = { ...artifactTarget, operationId: seed.id, title: title.trim(), folderId: folderId || null }; if (!request.title) throw new Error('A title is required.'); return () => api.saveChatAudioArtifactToLibrary(request) }
      case 'canvas': throw new Error('Canvas actions use the shared transfer dialog.')
      case 'export': return () => api.exportChatAudioArtifact(artifactTarget)
    }
  }
  const run = async () => {
    if (scope.current.busy || completed) return
    scope.current.busy = true; setBusy(true); setError('')
    try {
      capturedAction.current ??= makeAction()
      await capturedAction.current()
      if (!scope.current.live) return
      setCompleted(true); setUncertain(false)
      // A failed refresh must not turn an accepted generation or publication into a failure.
      void onChanged().catch(() => {})
    } catch (failure) {
      if (scope.current.live) {
        setError(chatAudioError(failure, language))
        setUncertain(Boolean(capturedAction.current) && readChatAudioFailure(failure)?.outcome !== 'rejected')
      }
    } finally { scope.current.busy = false; if (scope.current.live) setBusy(false) }
  }
  const folderName = (folder: LibraryFolder): string => {
    const names = [folder.name], seen = new Set([folder.id]); let id = folder.parentId
    while (id && !seen.has(id) && seen.size < 100) { seen.add(id); const parent = folders.find((item) => item.id === id); if (!parent) break; names.unshift(parent.name); id = parent.parentId }
    return names.join(' / ')
  }
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={nameInput} backdropClassName="modal-backdrop" surfaceClassName="chat-audio-dialog chat-audio-action-dialog" onClose={requestClose}>
    <header><h2 id={titleId}>{heading}</h2><button className="icon-button" type="button" disabled={busy} aria-label={c.close} onClick={requestClose}><X size={18} /></button></header>
    <p>{seed.kind === 'regenerate' ? (language === 'zh' ? '使用此历史配方创建一条新消息。这会发起新的生成请求，当前输入草稿保持不变。' : 'Create a new message from this recipe. This sends a new generation request and preserves the current draft.') : seed.kind === 'retry' ? c.retryHint : c.libraryHint}</p>
    <div className="chat-audio-captured-title"><strong>{seed.title}</strong><small>{c[seed.message.mode]}</small></div>
    {seed.kind === 'library' && !completed ? <><label className="field"><span>{c.title}</span><input ref={nameInput} value={title} maxLength={240} readOnly={busy || Boolean(capturedAction.current)} onChange={(event) => setTitle(event.target.value)} /></label><label className="field"><span>{language === 'zh' ? '素材文件夹' : 'Library folder'}</span><FormSelect aria-label={language === 'zh' ? '素材文件夹' : 'Library folder'} value={folderId} disabled={loading || busy || Boolean(capturedAction.current)} onChange={(event) => setFolderId(event.target.value)}><option value="">{language === 'zh' ? '本地素材 · 根目录' : 'Local library · root'}</option>{folders.map((folder) => <option key={folder.id} value={folder.id}>{folderName(folder)}</option>)}</FormSelect></label></> : null}
    {loading ? <p role="status">{c.refreshing}</p> : null}
    {error ? <p role="alert">{error}</p> : null}{uncertain ? <p className="chat-audio-notice">{c.actionUnknown}</p> : null}{completed ? <p role="status" className="chat-audio-action-completed">✓ {c.completed}</p> : null}
    <footer><button className="secondary-button" disabled={busy} type="button" onClick={requestClose}>{completed ? c.close : c.cancelAction}</button>{!completed ? <button className="primary-button" disabled={busy || loading || seed.kind === 'library' && !title.trim()} type="button" onClick={() => void run()}><span className="action-label">{busy ? c.submitting : uncertain ? c.actionAgain : c.confirm}</span></button> : null}</footer>
  </ModalSurface>
}
