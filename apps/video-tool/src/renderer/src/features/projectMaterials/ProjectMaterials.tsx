import type { MaterialRequest } from '../../../../shared/creative/projectMaterial'
import { CopyPlus, X } from 'lucide-react'
import { useLayoutEffect, useId, useRef, useState } from 'react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import { creativeBridgeError, readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import type { LibraryContentKind, LibraryImportBatch } from '../../../../shared/workbench/libraryContracts'
import { ModalSurface } from '../../components/ModalSurface'
import './projectMaterials.css'

type Props = { api: CreativeApi; language: 'zh' | 'en'; onCopied?: () => void }
type Item = { token: string; title: string; kind: LibraryContentKind; sizeBytes?: number }
type Page = { items: Item[]; nextCursor?: string }
async function send(api: CreativeApi, input: MaterialRequest) {
  const { result, error } = await api.creative(input)
  if (error) throw creativeBridgeError(error)
  if (!result || typeof result !== 'object') throw Error('Missing receipt')
  return result as Partial<Page> & { cancelled?: boolean; batch?: LibraryImportBatch }
}

export function ProjectMaterials(props: Props) {
  if (!props.api.projectFileWindow) return null
  return <MaterialPicker {...props} />
}

function MaterialPicker({ api, language, onCopied }: Props) {
  const zh = language === 'zh'
  const t = (cn: string, en: string) => zh ? cn : en
  const kinds = { image: t('图片', 'Image'), video: t('视频', 'Video'), audio: t('音频', 'Audio'), text: t('文本', 'Text'), file: t('文件', 'File') }
  const heading = useId(), opener = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState<Page>()
  const [selected, setSelected] = useState('')
  const [pending, setPending] = useState<MaterialRequest['action']>()
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const current = useRef<MaterialRequest | null>(null)
  const owner = useRef(api)
  useLayoutEffect(() => {
    if (owner.current !== api) {
      owner.current = api
      setOpen(false)
      setPending(undefined)
      setPage(undefined)
      setSelected('')
    }
    return () => { current.current = null }
  }, [api])

  async function run(request: MaterialRequest) {
    if (current.current) return
    current.current = request
    setPending(request.action)
    setNotice('')
    setError('')
    setSelected('')
    setPage(undefined)
    let copied = false
    try {
      const result = await send(api, request)
      if (current.current !== request) return
      if (request.action === 'list') {
        const items = result.items
        if (!Array.isArray(items) || !items.every(i => i && typeof i.token === 'string' && i.token && typeof i.title === 'string' &&
          Object.hasOwn(kinds, i.kind)) || (result.nextCursor !== undefined && typeof result.nextCursor !== 'string')) throw Error('Invalid candidates')
        setPage({ items, ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}) })
      } else if (result.cancelled) {
        setNotice(t('已取消。请搜索或刷新后重新选择。', 'Cancelled. Search or refresh to select again.'))
      } else {
        const batch = result.batch
        if (batch?.scope.kind !== 'local' || batch.items.length !== 1) throw Error('Missing local import receipt')
        const [item] = batch.items
        if (batch.state === 'completed' && item?.state === 'succeeded' && item.entryId && item.placementId) {
          copied = true
          setNotice(t('已复制到工程本地素材库。请保存工程文件。', 'Copied to the project library. Save the project file to keep this copy.'))
        } else if (batch.state === 'running') {
          setNotice(t('已加入本地导入队列。请在导入记录中查看进度。', 'Queued locally. Check progress in Imports.'))
        } else setError(t('导入未完成。请检查导入记录。', 'Import incomplete. Check Imports.'))
      }
    } catch (cause) {
      if (current.current !== request) return
      const detail = readCreativeBridgeError(cause)
      const reason = detail ? `${t(detail.messageZh, detail.messageEn)} ` : ''
      setError(reason + (request.action === 'copy'
        ? t('复制未确认，请核对导入记录后刷新选择。', 'Copy not confirmed. Check Imports before refreshing the selection.')
        : t('请保持主窗口开启，再刷新个人素材库。', 'Keep the main window open and refresh the personal library.')))
    } finally {
      if (current.current === request) {
        current.current = null
        setPending(undefined)
      }
    }
    if (copied) onCopied?.()
  }

  const list = (term: string, cursor?: string) => run({ type: 'projectMaterial', action: 'list', ...(term ? { search: term } : {}), ...(cursor ? { cursor } : {}) })
  const close = () => {
    if (current.current?.action === 'copy') return
    current.current = null
    setOpen(false)
    setPending(undefined)
    setPage(undefined)
  }
  const label = t('从个人素材库复制', 'Copy from personal library')
  return <>
    <button type="button" ref={opener} className="secondary-button project-material-trigger" aria-haspopup="dialog"
      onClick={() => { setOpen(true); setSearch(''); void list('') }}><CopyPlus size={15} aria-hidden />{label}</button>
    <ModalSurface open={open} portal labelledBy={heading} openerRef={opener} initialFocusRef={input} onClose={close}
      backdropClassName="project-material-backdrop" surfaceClassName="project-material-picker">
      <header><h2 id={heading}>{label}</h2>
        <button type="button" className="icon-button" aria-label={t('关闭', 'Close')} disabled={pending === 'copy'} onClick={close}><X size={16} aria-hidden /></button>
      </header>
      <p>{t('仅显示本机个人导入的素材和文本（单份不超过 64 MiB）。复制后独立保存，不关联原件，不上传。',
        'Local personal imports and text only (up to 64 MiB each). Copies are independent. No live link or upload.')}</p>
      <form onSubmit={event => { event.preventDefault(); void list(search.trim()) }}>
        <input ref={input} type="search" maxLength={500} readOnly={!!pending} aria-label={t('搜索个人素材', 'Search personal library')}
          placeholder={t('按名称搜索', 'Search by name')} value={search} onChange={event => {
            setSearch(event.target.value); setPage(undefined); setSelected(''); setNotice(''); setError('')
          }} />
        <button type="submit" className="secondary-button" disabled={!!pending}>{search.trim() ? t('搜索', 'Search') : t('刷新', 'Refresh')}</button>
      </form>
      {pending && <output>{pending === 'copy' ? t('请在主窗口确认复制，完成后查看导入结果。', 'Confirm in the main window and wait for the import result.') : t('正在读取个人素材…', 'Reading personal library…')}</output>}
      {error && <p role="alert">{error}</p>}
      {notice && <output>{notice}</output>}
      {page && <div className="project-material-results">
        {!page.items.length && <p>{t('本页没有可复制的素材。', 'No eligible items on this page.')}</p>}
        {page.items.map(item => <label key={item.token}>
          <input type="radio" name={heading} checked={selected === item.token} onChange={() => setSelected(item.token)} />
          <span>{item.title}</span>
          <small>{kinds[item.kind]}{item.sizeBytes !== undefined && ` · ${Math.ceil(item.sizeBytes / 1024)} KiB`}</small>
        </label>)}
      </div>}
      <footer>
        {page?.nextCursor && <button type="button" className="secondary-button" onClick={() => void list(search.trim(), page.nextCursor)}>{t('下一页', 'Next page')}</button>}
        <button type="button" className="primary-button" disabled={!!pending || !selected} onClick={() => {
          if (selected) void run({ type: 'projectMaterial', action: 'copy', token: selected, operationId: crypto.randomUUID() })
        }}>{t('复制到当前工程', 'Copy to this project')}</button>
      </footer>
    </ModalSurface>
  </>
}
