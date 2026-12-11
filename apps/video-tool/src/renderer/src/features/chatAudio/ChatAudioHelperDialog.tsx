import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatAudioAuxiliaryRequest, ChatAudioCoverResult, ChatAudioLyricsResult } from '../../../../shared/workbench/chatAudio'
import { ChatAudioClientError } from '../../../../shared/ipc/chatAudio'
import { ModalSurface } from '../../components/ModalSurface'
import type { AudioDraftSnapshot, ChatAudioDraftController } from './ChatAudioDraftController'
import { chatAudioCopy, chatAudioError } from './chatAudioUi'

export type ChatAudioHelperSeed = Readonly<{ id: string; kind: 'lyrics' | 'cover'; snapshot: AudioDraftSnapshot }>
export type ChatAudioPreparedCover = Readonly<{ operationId: string; editRevision: number }>
export function ChatAudioHelperDialog({ api, seed, drafts, language, onClose, onPrepared }: Readonly<{
  api: VideoToolApi; seed: ChatAudioHelperSeed; drafts: ChatAudioDraftController; language: 'zh' | 'en'
  onClose(): void; onPrepared(cover: ChatAudioPreparedCover): void
}>) {
  const c = chatAudioCopy(language), titleId = useId(), textRef = useRef<HTMLTextAreaElement>(null)
  const current = useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot)
  const [result, setResult] = useState<ChatAudioLyricsResult | ChatAudioCoverResult>(), [busy, setBusy] = useState(false), [error, setError] = useState(''), [cancelled, setCancelled] = useState(false), [copied, setCopied] = useState(false)
  const request = useRef<ChatAudioAuxiliaryRequest | undefined>(undefined), life = useRef({ live: true, busy: false, cancelled: false, used: false })
  const expectedEdit = useRef(seed.snapshot.version)
  useEffect(() => { life.current.live = true; return () => { life.current.live = false } }, [])
  const unchanged = current.editRevision === expectedEdit.current && current.draft.mode === 'music'
  const receive = (value: ChatAudioLyricsResult | ChatAudioCoverResult) => {
    const accepted = request.current
    if (!accepted || value.operationId !== accepted.operationId || value.workspaceItemId !== accepted.workspaceItemId || value.draftRevision !== accepted.expectedDraftRevision) throw new ChatAudioClientError({ code: 'chat_audio_helper_receipt_invalid', retryable: true, outcome: 'unknown' })
    if (life.current.live && !life.current.cancelled) { setResult(value); setError('') }
  }
  const invoke = async (): Promise<void> => {
    const target = request.current!
    if (life.current.cancelled) return
    const work = seed.kind === 'lyrics' ? api.generateChatAudioLyrics(target) : api.prepareChatAudioCover(target)
    void work.then(receive).catch(() => {})
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const value = await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ChatAudioClientError({ code: 'chat_audio_helper_outcome_unknown', retryable: true, outcome: 'unknown' })), 60_000) })])
      receive(value)
    } finally { if (timer) clearTimeout(timer) }
  }
  const run = async () => {
    if (life.current.busy || life.current.cancelled || result) return
    life.current.busy = true; setBusy(true); setError('')
    try {
      if (request.current) await invoke()
      else {
        if (drafts.getSnapshot().editRevision !== seed.snapshot.version || drafts.getSnapshot().draft.mode !== 'music') throw new ChatAudioClientError({ code: 'chat_audio_draft_conflict', retryable: false, outcome: 'rejected' })
        await drafts.withSavedSnapshot(async (record, snapshot) => {
          if (life.current.cancelled) return
          if (snapshot.version !== seed.snapshot.version) throw new ChatAudioClientError({ code: 'chat_audio_draft_conflict', retryable: false, outcome: 'rejected' })
          request.current = { operationId: seed.id, workspaceItemId: drafts.workspaceItemId, expectedDraftRevision: record.revision }
          await invoke()
        })
      }
    } catch (failure) { if (life.current.live && !life.current.cancelled) setError(chatAudioError(failure, language)) }
    finally { life.current.busy = false; if (life.current.live) setBusy(false) }
  }
  const cancel = async () => {
    life.current.cancelled = true
    try {
      if (request.current && !life.current.used) await api.cancelChatAudioAuxiliary({ operationId: seed.id, workspaceItemId: drafts.workspaceItemId })
      if (life.current.live) { setCancelled(true); setError(''); setBusy(false) }
    } catch (failure) { if (life.current.live) setError(chatAudioError(failure, language)) }
  }
  const useResult = (includeLyrics: boolean) => {
    if (!result || !unchanged || life.current.used) return
    if (includeLyrics && result.lyrics !== undefined) {
      drafts.patchMode('music', { lyrics: result.lyrics, musicInputMode: 'lyrics', instrumental: false })
      expectedEdit.current = drafts.getSnapshot().editRevision
    }
    if (seed.kind === 'cover') onPrepared({ operationId: seed.id, editRevision: drafts.getSnapshot().editRevision })
    life.current.used = true
    onClose()
  }
  const copy = async () => { try { await navigator.clipboard.writeText(result?.lyrics ?? ''); if (life.current.live) setCopied(true) } catch (failure) { if (life.current.live) setError(chatAudioError(failure, language)) } }
  const close = () => { if (!life.current.busy) onClose() }
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={textRef} backdropClassName="modal-backdrop" surfaceClassName="chat-audio-dialog chat-audio-helper-dialog" onClose={close}>
    <header><h2 id={titleId}>{seed.kind === 'lyrics' ? c.generateLyrics : c.prepareCover}</h2><button className="icon-button" type="button" aria-label={c.close} disabled={busy} onClick={close}><X size={18} /></button></header>
    <p>{result ? c.helperResult : c.helperHint}</p><details className="chat-audio-input-details"><summary>{c.acceptedInput}</summary><pre>{seed.snapshot.draft.music.prompt}</pre></details>
    {busy ? <p role="status">{c.helperWaiting}</p> : null}{error ? <p role="alert">{error}</p> : null}{cancelled ? <p role="status">{language === 'zh' ? '已取消辅助操作。' : 'Helper canceled.'}</p> : null}
    {result?.lyrics !== undefined ? <textarea ref={textRef} readOnly value={result.lyrics} aria-label={c.helperResult} rows={10} className="chat-audio-helper-text" /> : null}
    {result && !unchanged ? <p className="chat-audio-notice" role="status">{c.helperChanged}</p> : null}
    {result && seed.kind === 'cover' ? <p className="chat-audio-notice">{c.coverReady}</p> : null}
    <footer><button type="button" className="secondary-button" onClick={() => { if (busy) void cancel(); else close() }}>{busy ? c.cancelAction : c.close}</button>
      {result?.lyrics !== undefined ? <button type="button" className="secondary-button" onClick={() => void copy()}>{copied ? c.copied : c.copy}</button> : null}
      {!result && !cancelled ? <button type="button" className="primary-button" disabled={busy || !request.current && !unchanged} onClick={() => void run()}><span className="action-label">{request.current ? c.actionAgain : c.confirm}</span></button> : null}
      {result?.lyrics !== undefined ? <button type="button" className="primary-button" disabled={!unchanged || life.current.used} onClick={() => useResult(true)}><span className="action-label">{c.applyLyrics}</span></button> : null}
      {result && seed.kind === 'cover' ? <button type="button" className="primary-button" disabled={!unchanged || life.current.used} onClick={() => useResult(false)}><span className="action-label">{language === 'zh' ? '使用翻唱准备' : 'Use prepared cover'}</span></button> : null}
    </footer>
  </ModalSurface>
}
