import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { History, RefreshCw, Save, Undo2, X } from 'lucide-react'
import type { ChatTextRecordsApi, ChatTextDraft, ChatTextGenerationView, ChatTextMessage, ChatTextVersion } from '../../../../shared/workbench/chatText'
import { ModalSurface } from '../../components/ModalSurface'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { retainRevealedCreativeChatText } from '../creative/CreativeNativeTargetReveal'
import { useCreativeChatTextTargetReveal } from '../creative/useCreativeChatTextTargetReveal'
import './chatText.css'

type Props = Readonly<{ api: ChatTextRecordsApi; workspaceItemId: string; language: 'zh' | 'en'; onError?(error: unknown): void; dialog?: { openerRef: RefObject<HTMLElement | null>; onClosed(): void } }>
type Edit = { text: string; expectedRevision: number; operationId: string }
const copy = {
  zh: { title: '文字记录', closeDialog: '关闭文字记录', draft: '文本草稿', draftPlaceholder: '编辑草稿…', loading: '正在读取聊天…', publish: '保存为消息', save: '保存修改', saved: '已保存', error: '操作失败，输入和原命令已保留。请重试或读取最新版本比对。', user: '你', assistant: '创作助手', versions: '历史版本', restore: '恢复此版本', refresh: '读取最新版本', discard: '放弃本地编辑', more: '加载更多消息', empty: '此任务还没有保存的文字记录。', close: '关闭历史版本', revision: '版本', retry: '重试保存', cancel: '取消生成', recover: '恢复本地成果', conflict: '生成后消息已被人工修改，成果保留在下方。', apply: '采用为消息新版本', unknown: '提交结果未知；保留原命令，仅核对本地记录。' },
  en: { title: 'Text records', closeDialog: 'Close text records', draft: 'Text draft', draftPlaceholder: 'Edit draft…', loading: 'Loading Chat…', publish: 'Save as message', save: 'Save changes', saved: 'Saved', error: 'Operation failed. Your input and original command are retained. Retry or read the latest version to compare.', user: 'You', assistant: 'Creative Assistant', versions: 'Version history', restore: 'Restore this version', refresh: 'Read latest version', discard: 'Discard local edits', more: 'Load more messages', empty: 'This task has no saved text records yet.', close: 'Close version history', revision: 'Version', retry: 'Retry save', cancel: 'Cancel generation', recover: 'Recover local output', conflict: 'The message was edited after submission. The generated output is preserved below.', apply: 'Adopt as new message version', unknown: 'Submission outcome unknown. Retain the original command and inspect local records only.' },
}

/** Existing Chat drafts and editable text results, independent of the media composer. */
export function ChatTextWorkspace({ api, workspaceItemId, language, onError, dialog }: Props) {
  const t = copy[language]
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState<ChatTextDraft>(), [input, setInput] = useState(''), [messages, setMessages] = useState<readonly ChatTextMessage[]>([])
  const [edits, setEdits] = useState<Record<string, Edit>>({}), [busy, setBusy] = useState(false), [error, setError] = useState(false)
  const [history, setHistory] = useState<{ messageId: string; versions: readonly ChatTextVersion[] }>(), [cursor, setCursor] = useState<string>()
  const [generations, setGenerations] = useState<readonly ChatTextGenerationView[]>([])
  const state = useRef({ alive: true, owner: workspaceItemId, draft: undefined as ChatTextDraft | undefined, input: '', edits: {} as Record<string, Edit>, messages: [] as readonly ChatTextMessage[], draftOperation: undefined as string | undefined })
  const saving = useRef<Promise<void> | undefined>(undefined), publication = useRef<{ operationId: string; text: string } | undefined>(undefined), composing = useRef(false)
  const current = useRef({ api, onError }); current.current = { api, onError }
  const root = useRef<HTMLElement>(null), revealedMessage = useRef<{ workspaceItemId: string; messageId: string } | undefined>(undefined)

  const report = (failure: unknown) => { if (state.current.alive) setError(true); current.current.onError?.(failure) }
  useCreativeChatTextTargetReveal({ workspaceItemId, ready: draft?.workspaceItemId === workspaceItemId, api, root, onError: report, onLoaded: message => {
    if (!state.current.alive || state.current.owner !== message.workspaceItemId) return
    revealedMessage.current = { workspaceItemId: message.workspaceItemId, messageId: message.id }
    // Preserve any local edit and its original CAS revision when already loaded.
    const next = state.current.messages.some(item => item.id === message.id) ? state.current.messages : [...state.current.messages, message]
    state.current.messages = next; setMessages(next)
  } })
  const load = async (more = false) => {
    const owner = workspaceItemId
    try {
      const [nextDraft, page] = await Promise.all([api.getChatTextDraft(owner), api.listChatTextMessages({ workspaceItemId: owner, ...(more && cursor ? { cursor } : {}), limit: 100 })])
      if (!state.current.alive || state.current.owner !== owner) return
      // A refresh never silently rebases edits onto a newer revision.
      const pageMessages = more ? [...state.current.messages, ...page.items.filter(item => !state.current.messages.some(old => old.id === item.id))] : page.items.map(item => state.current.edits[item.id] ? state.current.messages.find(old => old.id === item.id) ?? item : item)
      const next = retainRevealedCreativeChatText(state.current.messages, pageMessages, revealedMessage.current)
      state.current.messages = next; setMessages(next); setCursor(page.nextCursor)
      if (!state.current.draft || state.current.input === state.current.draft.text) { state.current.draft = nextDraft; state.current.input = nextDraft.text; setDraft(nextDraft); setInput(nextDraft.text) }
    } catch (failure) { report(failure) }
  }
  const flush = (): Promise<void> => {
    if (saving.current) return saving.current
    const owner = state.current.owner
    const task = (async () => {
      if (!state.current.draft) return
      if (composing.current) throw new Error('chat_text_composition_pending')
      if (state.current.alive) { setBusy(true); setError(false) }
      const snapshot = state.current
      if (snapshot.input !== snapshot.draft!.text) {
        const request = { operationId: snapshot.draftOperation ??= crypto.randomUUID(), workspaceItemId: owner, expectedRevision: snapshot.draft!.revision, text: snapshot.input, modelConfigId: snapshot.draft!.modelConfigId }
        const saved = await current.current.api.saveChatTextDraft(request)
        if (state.current.owner !== owner) return
        state.current.draft = saved; state.current.draftOperation = undefined
        if (state.current.alive) setDraft(saved)
      }
      for (const [messageId, edit] of Object.entries(snapshot.edits)) {
        const original = snapshot.messages.find(item => item.id === messageId)
        if (!original) throw new Error('chat_text_message_missing')
        const saved = await current.current.api.writeChatText({ operationId: edit.operationId, workspaceItemId: owner, messageId, expectedRevision: edit.expectedRevision, role: original.role, text: edit.text })
        if (state.current.owner !== owner) return
        const next = state.current.messages.map(item => item.id === saved.id ? saved : item)
        state.current.messages = next; delete state.current.edits[messageId]
        if (state.current.alive) { setMessages(next); setEdits({ ...state.current.edits }) }
      }
    })().catch(failure => { report(failure); throw failure }).finally(() => { if (saving.current === task) saving.current = undefined; if (state.current.alive) setBusy(false) })
    saving.current = task; return task
  }
  const prepareClose = async () => {
    await flush()
    if (publication.current) throw new Error('chat_text_publication_unacknowledged')
  }
  const prepareCloseRef = useRef(prepareClose); prepareCloseRef.current = prepareClose
  const refreshGenerations = async () => {
    try {
      const items = await api.listChatTextGenerations({ workspaceItemId })
      if (state.current.alive && state.current.owner === workspaceItemId) setGenerations(items)
    } catch (failure) { report(failure) }
  }
  const closeDialog = async () => {
    if (!dialog || busy || composing.current) return
    try { await prepareClose(); dialog.onClosed() } catch (failure) { report(failure) }
  }
  useEffect(() => {
    state.current = { alive: true, owner: workspaceItemId, draft: undefined, input: '', edits: {}, messages: [], draftOperation: undefined }
    revealedMessage.current = undefined
    setDraft(undefined); setInput(''); setMessages([]); setEdits({}); setHistory(undefined); setError(false); publication.current = undefined
    setGenerations([])
    void load()
    void refreshGenerations()
    const unregister = workspaceLeaveBarrier.register({ id: `chat-text:${workspaceItemId}`, prepare: () => prepareCloseRef.current() })
    return () => { state.current.alive = false; unregister() }
  }, [workspaceItemId, api])

  const publish = async () => {
    if (busy || composing.current || !state.current.input.trim()) return
    try {
      await flush(); setBusy(true)
      const captured = publication.current ??= { operationId: crypto.randomUUID(), text: state.current.input }
      await api.writeChatText({ operationId: captured.operationId, workspaceItemId, expectedRevision: 0, role: 'user', text: captured.text })
      publication.current = undefined
      state.current.input = ''; state.current.draftOperation = undefined; setInput('')
      await flush(); await load()
    } catch (failure) { report(failure) } finally { if (state.current.alive) setBusy(false) }
  }
  const versions = async (messageId: string) => { try { await flush(); const items = await api.listChatTextVersions({ workspaceItemId, messageId }); setHistory({ messageId, versions: items }) } catch (failure) { report(failure) } }
  const runAction = async (view: ChatTextGenerationView, cancel: boolean) => { try { setBusy(true); const target = { workspaceItemId, runId: view.run.id }; const result = cancel ? await api.cancelChatText({ ...target, commandId: crypto.randomUUID() }) : await api.recoverChatText(target); setGenerations(old => old.map(item => item.run.id === result.run.id ? result : item)); await load() } catch (failure) { report(failure) } finally { setBusy(false) } }
  const adoptOutput = async (view: ChatTextGenerationView, text: string) => { try { await flush(); setBusy(true); const message = await api.getChatTextMessage({ workspaceItemId, messageId: view.messageId }); if (!message) throw new Error('chat_text_message_missing'); await api.writeChatText({ operationId: crypto.randomUUID(), workspaceItemId, messageId: view.messageId, expectedRevision: message.revision, role: 'assistant', text }); await load() } catch (failure) { report(failure) } finally { setBusy(false) } }
  const restore = async (sourceRevision: number) => {
    if (!history) return
    try {
      await flush(); setBusy(true)
      const target = state.current.messages.find(item => item.id === history.messageId)
      if (!target) throw new Error('chat_text_message_missing')
      const saved = await api.restoreChatTextVersion({ operationId: crypto.randomUUID(), workspaceItemId, messageId: target.id, expectedRevision: target.revision, sourceRevision })
      state.current.messages = state.current.messages.map(item => item.id === saved.id ? saved : item); setMessages(state.current.messages); setHistory(undefined)
    } catch (failure) { report(failure) } finally { setBusy(false) }
  }
  const records = <section className="chat-text-workspace" aria-label={t.title} aria-busy={busy} ref={root}>
    <header className="chat-text-toolbar"><h2 id={titleId}>{t.title}</h2><button type="button" className="icon-button" aria-label={t.refresh} title={t.refresh} disabled={busy} onClick={() => { void load(); void refreshGenerations() }}><RefreshCw size={16} /></button><button type="button" className="secondary-button" disabled={busy || !draft} onClick={() => void flush().catch(() => {})}><Save size={15} />{error ? t.retry : t.save}</button>{dialog ? <button type="button" ref={closeRef} className="icon-button" aria-label={t.closeDialog} title={t.closeDialog} disabled={busy} onClick={() => void closeDialog()}><X size={16} /></button> : null}</header>
    {error ? <p className="chat-text-error" role="alert">{t.error}</p> : null}
    <div className="chat-text-messages" role="log" aria-live="polite">
      {!draft ? <p>{t.loading}</p> : !messages.length ? <p className="chat-text-empty">{t.empty}</p> : null}
      {messages.map(item => <article className="chat-text-message" key={item.id} data-message-id={item.id} tabIndex={-1}>
        <div className="chat-text-message-header"><span>{item.role === 'assistant' ? t.assistant : t.user}</span><span>{t.revision} {item.revision}</span><button type="button" className="icon-button" aria-label={t.versions} title={t.versions} disabled={busy} onClick={() => void versions(item.id)}><History size={15} /></button>{edits[item.id] ? <button type="button" className="icon-button" aria-label={t.discard} title={t.discard} disabled={busy} onClick={() => { delete state.current.edits[item.id]; setEdits({ ...state.current.edits }); void load() }}><Undo2 size={15} /></button> : null}</div>
        <textarea aria-label={`${item.role === 'assistant' ? t.assistant : t.user} ${item.id}`} value={edits[item.id]?.text ?? item.text} readOnly={busy} rows={Math.max(3, Math.min(18, (edits[item.id]?.text ?? item.text).split('\n').length + 1))} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }} onChange={event => { const old = state.current.edits[item.id]; const edit = { text: event.target.value, expectedRevision: old?.expectedRevision ?? item.revision, operationId: crypto.randomUUID() }; state.current.edits = { ...state.current.edits, [item.id]: edit }; setEdits(state.current.edits) }} />
      </article>)}
      {cursor ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void load(true)}>{t.more}</button> : null}
    </div>
    {generations.length ? <div className="chat-text-runs" aria-live="polite">{generations.map(view => <article key={view.run.id} data-run-id={view.run.id}><span>{view.run.status} · {view.run.id}</span>{!['succeeded', 'failed', 'cancelled', 'interrupted'].includes(view.run.status) ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void runAction(view, true)}>{t.cancel}</button> : null}<button type="button" className="secondary-button" disabled={busy} onClick={() => void runAction(view, false)}>{t.recover}</button>{view.run.status === 'submission_unknown' ? <p>{t.unknown}</p> : null}{view.outputs.filter(output => output.outcome !== 'applied').map(output => <div key={output.artifactId}><p>{t.conflict}</p><pre>{output.text}</pre><button type="button" className="secondary-button" disabled={busy} onClick={() => void adoptOutput(view, output.text)}>{t.apply}</button></div>)}</article>)}</div> : null}
    {history ? <aside className="chat-text-history" aria-label={t.versions}><header><strong>{t.versions}</strong><button type="button" className="secondary-button" onClick={() => setHistory(undefined)}>{t.close}</button></header>{history.versions.map(version => <div key={version.revision}><p>{t.revision} {version.revision} · {version.savedAt}</p><pre>{version.text}</pre><button type="button" className="secondary-button" disabled={busy} onClick={() => void restore(version.revision)}><Undo2 size={14} />{t.restore}</button></div>)}</aside> : null}
    <form className="chat-text-composer" onSubmit={event => { event.preventDefault(); void publish() }}><label htmlFor={`chat-text-draft-${workspaceItemId}`}>{t.draft}</label><textarea id={`chat-text-draft-${workspaceItemId}`} value={input} readOnly={busy || !draft} placeholder={t.draftPlaceholder} rows={4} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }} onChange={event => { state.current.input = event.target.value; state.current.draftOperation = undefined; setInput(event.target.value) }} /><div><span>{draft && input === draft.text && !Object.keys(edits).length ? t.saved : ''}</span><button type="submit" className="secondary-button" disabled={busy || !draft || !input.trim()}><Save size={15} />{t.publish}</button></div></form>
  </section>
  return dialog ? <ModalSurface open portal labelledBy={titleId} backdropClassName="" surfaceClassName="chat-text-records-dialog"
    openerRef={dialog.openerRef} initialFocusRef={closeRef} onClose={() => void closeDialog()}>{records}</ModalSurface> : records
}
