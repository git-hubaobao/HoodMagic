import { UndoAdoption } from '../toolbox/UndoAdoption'
import { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { WorkspaceItem } from '@hoodmagic/storage'
import type { VideoToolApi } from '../../../../shared/video'
import type { AnimationRender } from '../../../../shared/animation/contracts'
import type { AnimationAdoptionReceipt, AnimationAdoptionRequest, AnimationAdoptionTarget } from '../../../../shared/animation/adoption'
import type { StoryboardBookSummary, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { ModalSurface } from '../../components/ModalSurface'
import { SelectMenu } from '../../components/SelectMenu'
import './animation.css'

export function AnimationAdoptionDialog({ api, render, language, workspaceItems, onClose, onAdopted }: {
  api: VideoToolApi; render: AnimationRender; language: 'zh' | 'en'; workspaceItems: readonly WorkspaceItem[]
  onClose(): void; onAdopted?(receipt: AnimationAdoptionReceipt): void | Promise<void>
}) {
  const titleId = useId(), closeRef = useRef<HTMLButtonElement>(null), epoch = useRef(0), live = useRef(true)
  const [kind, setKind] = useState<AnimationAdoptionTarget['kind']>('canvas'), [selected, setSelected] = useState(''), [target, setTarget] = useState<AnimationAdoptionTarget>()
  const [books, setBooks] = useState<readonly StoryboardBookSummary[]>([]), [book, setBook] = useState<StoryboardDocument>(), [cellId, setCellId] = useState('')
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [receipt, setReceipt] = useState<AnimationAdoptionReceipt>()
  const [accepted,setAccepted] = useState<AnimationAdoptionRequest>()
  const frozen = useRef<AnimationAdoptionRequest | undefined>(undefined)
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  useEffect(() => { live.current = true; return () => { live.current = false; epoch.current++ } }, [])
  const capture = async (identity: string, destinationKind = kind) => {
    if (frozen.current || busy) return
    const current = ++epoch.current; setSelected(identity); setTarget(undefined); setBook(undefined); setCellId(''); setError(''); setLoading(true)
    try {
      if (destinationKind === 'storyboard') { const document = await api.getStoryboardBook(identity); if (live.current && current === epoch.current) setBook(document) }
      else { const state = await api.getSessionState(), item = state.workspaceItems.find(item => item.id === identity && item.kind === destinationKind); if (!item) throw new Error(t('目标已移除，请重新选择。', 'The destination was removed. Select it again.')); const captured: AnimationAdoptionTarget = { kind: 'canvas', workspaceItemId: identity, expectedGraphRevision: (await api.getWorkflowForCanvasItem(identity)).revision }; if (live.current && current === epoch.current) setTarget(captured) }
    } catch (failure) { if (live.current && current === epoch.current) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (live.current && current === epoch.current) setLoading(false) }
  }
  const changeKind = async (value: string) => {
    if (frozen.current || busy) return
    ++epoch.current; const next = value as AnimationAdoptionTarget['kind']; setKind(next); setSelected(''); setTarget(undefined); setBook(undefined); setCellId(''); setError('')
    if (next === 'storyboard') { setLoading(true); try { const items: StoryboardBookSummary[] = []; let offset = 0, total = 1; while (offset < total) { const page = await api.listStoryboardBooks({ offset, limit: 100 }); items.push(...page.items); total = page.total; offset += page.items.length; if (!page.items.length) break } if (live.current) setBooks(items) } catch (failure) { if (live.current) setError(failure instanceof Error ? failure.message : String(failure)) } finally { if (live.current) setLoading(false) } }
  }
  const chooseCell = (identity: string) => {
    if (!book || frozen.current || busy) return
    const cell = book.cells.find(cell => cell.cellId === identity); if (!cell) return
    setCellId(identity); setTarget({ kind: 'storyboard', target: { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }, expectedValueRevision: cell.valueRevision, role: render.format === 'mp4' ? 'reference_video' : 'reference_image' })
  }
  const submit = async () => {
    if (!target || busy || receipt) return
    frozen.current ??= { operationId: `animation-adopt-${crypto.randomUUID()}`, renderId: render.id, target }
    setBusy(true); setError('')
    try {
      const request = frozen.current
      const response = await api.creative({ type: 'adoptAnimation', request })
      const result = response.result as AnimationAdoptionReceipt | undefined
      const destination = request.target
      const matchesDestination = destination.kind === 'storyboard'
        ? result?.cellId === destination.target.cellId
        : result?.workspaceItemId === destination.workspaceItemId &&
          !!result?.nodeId
      if (!result || result.operationId !== request.operationId || result.renderId !== request.renderId ||
        result.targetKind !== destination.kind || !matchesDestination) {
        throw new Error(t('采用回执身份不一致，请重试同一操作。', 'The adoption receipt has a different identity. Retry the same operation.'))
      }
      if (live.current) {
        setAccepted(request)
        setReceipt(result)
        frozen.current = undefined
        await onAdopted?.(result)
      }
    }
    catch (failure) { if (live.current) setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { if (live.current) setBusy(false) }
  }
  const cells = book?.cells.filter(cell => { const column = book.columns.find(column => column.columnId === cell.columnId); return !!column && !column.deletedAt && (render.format === 'mp4' ? ['video', 'motion'].includes(column.kind) : column.kind === 'image') && book.rows.some(row => row.rowId === cell.rowId && !row.deletedAt) }) ?? []
  const locked = busy || !!frozen.current
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={closeRef} onClose={() => { if (!locked) onClose() }} backdropClassName="animation-modal-backdrop" surfaceClassName="animation-adoption-dialog">
    <header><h2 id={titleId}>{t('采用动画成果', 'Adopt animation result')}</h2><button ref={closeRef} type="button" className="icon-button" disabled={locked} aria-label={t('关闭', 'Close')} onClick={onClose}><X size={18} /></button></header>
    <div className="animation-adoption-body"><p>{render.snapshot.title} · r{render.sourceRevision} · {render.format.toUpperCase()}</p><p className="text-muted">{t('使用这一版已完成的原始文件，保持动画源版本可追溯。', 'Uses this completed original and retains its animation source revision.')}</p>
      {receipt ? <p role="status">{t('已采用到所选目标。', 'Adopted into the selected destination.')}{receipt.nodeId ? ` · ${receipt.nodeId}` : ''}</p> : <>
        <label>{t('目标类型', 'Destination type')}<SelectMenu ariaLabel={t('目标类型', 'Destination type')} value={kind} disabled={locked} onChange={value => { void changeKind(value) }} options={[{ value: 'canvas', label: t('画板', 'Canvas') }, { value: 'storyboard', label: t('分镜本', 'Storyboard') }]} /></label>
        <label>{t('目标', 'Destination')}<SelectMenu ariaLabel={t('选择目标', 'Choose destination')} value={selected} disabled={locked || loading} onChange={value => { void capture(value) }} displayValue={selected ? undefined : t('请选择…', 'Select…')} searchLabel={t('搜索', 'Search')} options={kind === 'storyboard' ? books.map(book => ({ value: book.bookId, label: book.title })) : workspaceItems.filter(item => item.kind === kind).map(item => ({ value: item.id, label: item.title }))} /></label>
        {book ? <label>{t('目标单元格', 'Destination cell')}<SelectMenu ariaLabel={t('目标单元格', 'Destination cell')} value={cellId} disabled={locked} displayValue={cellId ? undefined : t('选择镜头与列…', 'Choose shot and column…')} onChange={chooseCell} searchLabel={t('搜索单元格', 'Search cells')} options={cells.map(cell => ({ value: cell.cellId, label: `${book.rows.find(row => row.rowId === cell.rowId)?.shotNumber ?? ''} · ${book.rows.find(row => row.rowId === cell.rowId)?.title ?? ''} · ${book.columns.find(column => column.columnId === cell.columnId)?.title ?? ''}` }))} /></label> : null}
        {book && !cells.length ? <p>{t('书本中尚无匹配媒体类型的单元格，请先添加镜头及图片/视频列。', 'This book has no matching media cell. Add a shot and an image/video column first.')}</p> : null}
        {loading ? <p role="status">{t('正在读取目标版本…', 'Reading destination revision…')}</p> : target ? <small>{target.kind === 'canvas' ? `Canvas r${target.expectedGraphRevision}` : target.kind === 'storyboard' ? `${t('单元格', 'Cell')} r${target.expectedValueRevision}` : null}</small> : null}
      </>}
      {error ? <p role="alert">{error}</p> : null}
    </div><footer>{receipt?.nodeId && accepted && <UndoAdoption api={api} nodeId={receipt.nodeId} input={{type:'undoPluginAdoption',pluginId:'animation',request:accepted}} zh={language==='zh'} onDone={onClose}/>}<button type="button" disabled={locked} onClick={onClose}>{receipt ? t('完成', 'Done') : t('取消', 'Cancel')}</button>{!receipt ? <button type="button" className="primary-button" disabled={!target || loading || busy} onClick={() => { void submit() }}>{busy ? t('正在采用…', 'Adopting…') : frozen.current ? t('重试同一操作', 'Retry same operation') : t('采用到目标', 'Adopt into destination')}</button> : null}</footer>
  </ModalSurface>
}
