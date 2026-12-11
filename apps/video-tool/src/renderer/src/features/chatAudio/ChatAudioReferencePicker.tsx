import { FileAudio, Film, Image as ImageIcon, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryImportBatch, LibraryPage } from '../../../../shared/workbench/libraryContracts'
import type { ChatAudioReferenceSelection } from '../../../../shared/workbench/chatAudio'
import { ModalSurface } from '../../components/ModalSurface'
import type { AudioReferenceSelectionSession } from './audioReferenceSelectionSession'
import { importedAudioReferenceSelections, validateAudioReferenceSelections } from './audioReferenceImport'
import { chatAudioCopy, chatAudioError } from './chatAudioUi'

type Row = LibraryPage['items'][number]
const previewUrl = (value?: string) => value && /^hoodmagic-(?:image|media|workbench):\/\//u.test(value) ? value : undefined
const selectionFor = ({ entry, placement }: Row): ChatAudioReferenceSelection => ({ entryId: entry.id, placementId: placement.id, expectedRevision: entry.revision })

export function ChatAudioReferencePicker({ api, acceptedMedia, maxTotal, session, selected, language, onChoose, onClose, initialFiles, nativeImport }: Readonly<{
  api: VideoToolApi
  acceptedMedia: readonly string[]
  maxTotal: number
  session: AudioReferenceSelectionSession
  selected: readonly ChatAudioReferenceSelection[]
  language: 'zh' | 'en'
  onChoose(choices: readonly ChatAudioReferenceSelection[], session: AudioReferenceSelectionSession): Promise<void>
  onClose(): void
  initialFiles?: readonly File[]
  nativeImport?: boolean
}>) {
  const c = chatAudioCopy(language), titleId = useId(), searchRef = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState(''), [rows, setRows] = useState<readonly Row[]>([]), [cursor, setCursor] = useState<string>(), [loading, setLoading] = useState(false), [error, setError] = useState('')
  const [batch, setBatch] = useState<LibraryImportBatch>(), [importing, setImporting] = useState(false), [choosing, setChoosing] = useState(false)
  const lifetime = useRef({ live: true, query: 0, importStarted: false, importing: false, settling: false, choosing: false, search: '' })
  lifetime.current.search = search
  const batchId = useRef<string | undefined>(undefined)
  const adoptedBatchId = useRef<string | undefined>(undefined)
  const read = async (next?: string) => {
    const generation = ++lifetime.current.query, captured = lifetime.current.search
    setLoading(true)
    try {
      const page = await api.listWorkbenchLibrary({ scope: { kind: 'local' }, ...(acceptedMedia.length === 1 && acceptedMedia[0] === 'video' ? { category: 'video' as const } : {}), search: captured, limit: 60, ...(next ? { cursor: next } : {}) })
      if (!lifetime.current.live || generation !== lifetime.current.query || captured !== lifetime.current.search) return
      setRows((previous) => next ? [...previous, ...page.items].slice(0, 500) : page.items); setCursor(page.nextCursor)
    } catch (failure) { if (lifetime.current.live && generation === lifetime.current.query) setError(chatAudioError(failure, language)) }
    finally { if (lifetime.current.live && generation === lifetime.current.query) setLoading(false) }
  }
  const settleImport = async (result: LibraryImportBatch) => {
    if (!lifetime.current.live || result.id !== batchId.current || adoptedBatchId.current === result.id || lifetime.current.settling) return
    setBatch(result)
    if (result.state === 'running') return
    lifetime.current.settling = true
    try {
      if (result.items.length + selected.length > maxTotal) throw Error('chat_audio_reference_invalid')
      const choices = await importedAudioReferenceSelections(api, result, acceptedMedia, () => lifetime.current.live && batchId.current === result.id)
      if (!lifetime.current.live || batchId.current !== result.id) return
      if (!choices.length || choices.length + selected.length > maxTotal) throw Error('chat_audio_reference_invalid')
      if (!await validateAudioReferenceSelections(api, choices, acceptedMedia, () => lifetime.current.live && batchId.current === result.id)) return
      // Mark before awaiting the parent so an import refresh cannot apply the
      // same batch while its exact Main draft receipt is still pending.
      adoptedBatchId.current = result.id
      await onChoose(choices, session)
    } catch (failure) { if (lifetime.current.live) setError(chatAudioError(failure, language)) }
    finally { lifetime.current.settling = false; if (lifetime.current.live) setImporting(false) }
  }
  const chooseRow = async (row: Row) => {
    if (lifetime.current.choosing || !lifetime.current.live) return
    lifetime.current.choosing = true; setChoosing(true); setError('')
    try {
      const choices = [selectionFor(row)]
      if (!await validateAudioReferenceSelections(api, choices, acceptedMedia, () => lifetime.current.live)) return
      await onChoose(choices, session)
    } catch (failure) { if (lifetime.current.live) setError(chatAudioError(failure, language)) }
    finally { lifetime.current.choosing = false; if (lifetime.current.live) setChoosing(false) }
  }
  const startImport = async (files?: readonly File[]) => {
    if (lifetime.current.importing) return
    if (files && (files.length < 1 || files.length + selected.length > maxTotal)) { setError(chatAudioError('chat_audio_reference_invalid', language)); return }
    lifetime.current.importing = true; setImporting(true); setError('')
    const request = { operationId: crypto.randomUUID(), target: { scope: { kind: 'local' as const }, folderId: null } }
    try {
      const result = files ? await api.importWorkbenchFiles(request, files) : await api.importWorkbenchLibrary({ ...request, source: { kind: 'native_picker' } })
      if (!lifetime.current.live) return
      if (!result) { onClose(); return }
      batchId.current = result.id; setBatch(result)
      await settleImport(result)
    } catch (failure) { if (lifetime.current.live) setError(chatAudioError(failure, language)) }
    finally { lifetime.current.importing = false; if (lifetime.current.live) setImporting(false) }
  }
  const refreshImport = async () => {
    if (!batchId.current || adoptedBatchId.current === batchId.current) return
    try {
      const batches = await api.listWorkbenchImports()
      const own = batches.find((value) => value.id === batchId.current)
      if (lifetime.current.live && own) await settleImport(own)
    } catch (failure) { if (lifetime.current.live) setError(chatAudioError(failure, language)) }
  }
  useEffect(() => {
    lifetime.current.live = true
    let refresh: ReturnType<typeof setTimeout> | undefined
    const changed = () => { if (refresh) return; refresh = setTimeout(() => { refresh = undefined; if (!lifetime.current.live) return; void read(); void refreshImport() }, 180) }
    const stop = api.onWorkbenchLibraryChanged(changed)
    if ((initialFiles?.length || nativeImport) && !lifetime.current.importStarted) { lifetime.current.importStarted = true; void startImport(initialFiles) }
    return () => { lifetime.current.live = false; lifetime.current.query += 1; stop(); if (refresh) clearTimeout(refresh) }
  }, [api])
  useEffect(() => {
    if (batch?.state !== 'running') return
    const timer = setInterval(() => { void refreshImport() }, 700)
    return () => clearInterval(timer)
  }, [batch?.id, batch?.state])
  useEffect(() => { const timer = setTimeout(() => { setRows([]); setCursor(undefined); void read() }, 140); return () => clearTimeout(timer) }, [search])
  const eligible = rows.filter(({ entry, placement }) => placement.scope.kind === 'local' && !placement.deletedAt && entry.availability === 'available' && acceptedMedia.includes(entry.contentKind))
  const title = session.mode === 'video_to_sound' ? language === 'zh' ? session.replaceEntryId ? '替换视频' : '添加视频' : session.replaceEntryId ? 'Replace video' : 'Add video' : c.addReference
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={searchRef} backdropClassName="modal-backdrop" surfaceClassName="chat-audio-dialog chat-audio-reference-dialog" onClose={onClose}>
    <header><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label={c.close} onClick={onClose}><X size={18} /></button></header>
    <div className="chat-audio-picker-search"><input ref={searchRef} value={search} aria-label={c.search} placeholder={c.search} onChange={(event) => setSearch(event.target.value)} /></div>
    {batch ? <div className="chat-audio-import-status" role="status">{batch.items.filter((item) => item.state === 'succeeded').length} / {batch.items.length} {language === 'zh' ? '项已导入' : 'imported'}{batch.items.some((item) => item.state === 'failed' || item.state === 'not_started') ? <details><summary>{language === 'zh' ? '查看未完成项' : 'Inspect unfinished items'}</summary>{batch.items.filter((item) => item.state !== 'succeeded').map((item) => <p key={item.id}>{item.name} · {item.state}</p>)}</details> : null}</div> : null}
    {error ? <p role="alert">{error}<button className="ghost-button" type="button" onClick={() => { void read(); void refreshImport() }}>{c.refresh}</button></p> : null}
    <div className="chat-audio-reference-grid" aria-busy={loading || importing || choosing || batch?.state === 'running'}>{eligible.map(({ entry, placement }) => {
      const chosen = selected.some((item) => item.entryId === entry.id), src = previewUrl(entry.thumbnailUrl ?? entry.previewUrl)
      return <button className="chat-audio-reference-choice" type="button" key={placement.id} aria-pressed={chosen} disabled={importing || choosing || batch?.state === 'running' || chosen || selected.length >= maxTotal} onClick={() => void chooseRow({ entry, placement })}>
        <span className="chat-audio-reference-thumb">{src && (entry.contentKind === 'image' || entry.thumbnailUrl) ? <img loading="lazy" alt="" src={src} /> : entry.contentKind === 'image' ? <ImageIcon size={24} /> : entry.contentKind === 'video' ? <Film size={24} /> : <FileAudio size={24} />}</span><strong>{entry.title}</strong><small>{entry.durationMs === undefined ? entry.mimeType ?? entry.contentKind : `${(entry.durationMs / 1000).toFixed(1)} s`}{entry.sizeBytes === undefined ? '' : ` · ${(entry.sizeBytes / 1024 / 1024).toFixed(1)} MiB`}</small><span>{chosen ? '✓' : c.select}</span>
      </button>
    })}{!loading && !eligible.length ? <p className="chat-audio-empty-small">{c.emptyReference}</p> : null}</div>
    <footer><span>{selected.length} / {maxTotal}</span>{cursor && rows.length < 500 ? <button type="button" className="secondary-button" disabled={loading} onClick={() => void read(cursor)}>{c.more}</button> : null}<button type="button" className="primary-button" onClick={onClose}><span className="action-label">{language === 'zh' ? '完成选择' : 'Done'}</span></button></footer>
  </ModalSurface>
}
