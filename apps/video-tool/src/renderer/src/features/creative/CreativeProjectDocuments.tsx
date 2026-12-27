import { FolderOpen, FilePlus2 } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { CreativeApi, CreativeRecord } from '../../../../shared/creative/contracts'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { creativeErrorMessage } from './creativeErrorMessage'
import './creative-project-panel.css'

export function CreativeProjectDocument({ api, document, language, onSaved }: Readonly<{ api: CreativeApi; document: CreativeRecord; language: 'zh' | 'en'; onSaved: () => Promise<void> }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const editorId = useId()
  const [editing, setEditing] = useState(false), [value, setValue] = useState(String(document.value.text ?? '')), [error, setError] = useState(''), [busy, setBusy] = useState(false), [releasing, setReleasing] = useState(false)
  const saving = useRef<Promise<void> | undefined>(undefined)
  const composing = useRef(false), latest = useRef({ value, document, editing }); latest.current = { value, document, editing }
  useEffect(() => { if (!editing) setValue(String(document.value.text ?? '')) }, [document.revision, editing])
  const save = () => {
    if (saving.current) return saving.current
    const current = latest.current
    if (!current.editing) return Promise.resolve()
    if (composing.current) return Promise.reject(new Error(c('请先完成输入法编辑。', 'Finish composing first.')))
    if (current.value === current.document.value.text) return Promise.resolve()
    setBusy(true)
    const operation = (async () => {
      await api.creative({ type: 'saveDocument', operationId: crypto.randomUUID(), projectId: current.document.projectId!, documentId: current.document.id, expectedRevision: current.document.revision, title: String(current.document.value.title), text: current.value })
      await onSaved()
    })().finally(() => { if (saving.current === operation) saving.current = undefined; setBusy(false) })
    saving.current = operation
    return operation
  }
  const saveRef = useRef(save); saveRef.current = save
  useEffect(() => workspaceLeaveBarrier.register({ id: `creative-document-${document.id}`, prepare: () => saveRef.current() }), [document.id])
  const action = async (fn: () => Promise<unknown>) => { try { setError(''); await fn() } catch (failure) { setError(creativeErrorMessage(failure, language)) } }
  const release = async () => {
    setReleasing(true)
    try {
      await save()
      await api.creative({ type: 'control', operationId: crypto.randomUUID(), projectId: document.projectId!, scope: 'object', targetId: document.id, action: 'release' })
      setEditing(false)
    } finally { setReleasing(false) }
  }
  if (document.value.documentKind === 'legacy_project_history') {
    return <article className="creative-document creative-project-panel-section" data-document-id={document.id} tabIndex={-1}>
      <header className="creative-project-panel-title-row">
        <h3 className="creative-project-panel-heading">{String(document.value.title)}</h3>
        <small className="creative-project-panel-meta">{c('只读历史', 'Read-only history')}</small>
      </header>
      <p className="creative-document-text">{String(document.value.text ?? '')}</p>
    </article>
  }
  const locked = busy || releasing
  return <article className="creative-document creative-project-panel-section" data-document-id={document.id} tabIndex={-1}>
    <header className="creative-project-panel-title-row">
      <h3 className="creative-project-panel-heading">{String(document.value.title)}</h3>
      <small className="creative-project-panel-meta" aria-label={c(`版本 ${document.revision}`, `Revision ${document.revision}`)}>r{document.revision}</small>
    </header>
    {editing ? <div className="field creative-project-panel-field">
      <label htmlFor={editorId}>{c('正文', 'Content')}</label>
      <textarea id={editorId} className="creative-document-editor" aria-label={c('编辑项目文档', 'Edit project document')} value={value} readOnly={locked} aria-busy={locked} onChange={event => setValue(event.target.value)} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }} />
    </div> : <p className="creative-document-text">{String(document.value.text ?? '')}</p>}
    <div className="creative-project-panel-actions">
      {editing ? <>
        <button type="button" className="primary-button compact-primary" aria-busy={busy} disabled={locked} onClick={() => void action(save)}>{busy ? c('正在保存…', 'Saving…') : c('保存文档', 'Save document')}</button>
        <button type="button" className="secondary-button" aria-busy={releasing} disabled={locked} onClick={() => void action(release)}>{releasing ? c('正在交回…', 'Releasing…') : c('交回助手', 'Release to assistant')}</button>
      </> : <button type="button" className="secondary-button" onClick={() => void action(async () => { await api.creative({ type: 'control', operationId: crypto.randomUUID(), projectId: document.projectId!, scope: 'object', targetId: document.id, action: 'takeover' }); setEditing(true) })}>{c('人工编辑', 'Edit manually')}</button>}
    </div>
    {error ? <p className="creative-project-panel-error" role="alert">{error}</p> : null}
  </article>
}

type Grant = { id: string; revision: number; name: string; active: boolean }
type FilePage = { directory: string; entries: readonly { name: string; relativePath: string; kind: string }[]; next?: string }

export function CreativeProjectPermissions({ api, projectId, language }: Readonly<{ api: CreativeApi; projectId: string; language: 'zh' | 'en' }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [grants, setGrants] = useState<readonly Grant[]>([]), [selected, setSelected] = useState(''), [page, setPage] = useState<FilePage>(), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const refresh = async () => { const response = await api.creative({ type: 'directoryGrants', projectId }); setGrants(response.result as Grant[]) }
  useEffect(() => { setSelected(''); setPage(undefined); void refresh().catch(failure => setError(creativeErrorMessage(failure, language))) }, [projectId])
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { setError(''); await fn(); await refresh() } catch (failure) { setError(creativeErrorMessage(failure, language)) } finally { setBusy(false) } }
  const browse = async (grantId: string, directory = '', after?: string) => { const response = await api.creative({ type: 'directoryEntries', projectId, grantId, directory, ...(after ? { after } : {}) }); setSelected(grantId); setPage(response.result as FilePage) }
  return <section className="creative-permissions creative-project-panel-section" aria-label={c('项目权限与素材', 'Project permissions & files')}>
    <h3 className="creative-project-panel-heading">{c('项目权限与素材', 'Project permissions & files')}</h3>
    <div className="creative-project-panel-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(() => api.creative({ type: 'grantDirectory', operationId: crypto.randomUUID(), projectId }))}><FolderOpen aria-hidden="true" size={16} />{c('授权素材目录', 'Grant local directory')}</button>
    </div>
    {grants.filter(grant => grant.active).map(grant => <div className="creative-project-panel-entry-row" key={grant.id}>
      <button type="button" className="secondary-button creative-project-panel-entry" disabled={busy} onClick={() => void run(() => browse(grant.id))}><FolderOpen aria-hidden="true" size={16} /><span>{grant.name}</span></button>
      <button type="button" className="ghost-button" disabled={busy} onClick={() => void run(async () => { await api.creative({ type: 'revokeDirectory', operationId: crypto.randomUUID(), projectId, grantId: grant.id, expectedRevision: grant.revision }); if (selected === grant.id) { setPage(undefined); setSelected('') } })}>{c('撤销', 'Revoke')}</button>
    </div>)}
    {page ? <div className="creative-files creative-project-panel-section">
      <div className="creative-project-panel-actions"><button type="button" className="ghost-button" disabled={busy} onClick={() => void run(() => browse(selected))}>{c('目录首页', 'Directory root')}</button></div>
      {page.entries.map(file => <button key={file.relativePath} type="button" className="secondary-button creative-project-panel-entry" disabled={busy} onClick={() => void run(() => file.kind === 'directory' ? browse(selected, file.relativePath) : api.creative({ type: 'importDirectoryFiles', operationId: crypto.randomUUID(), projectId, grantId: selected, relativePaths: [file.relativePath] }))}>
        {file.kind === 'directory' ? <FolderOpen aria-hidden="true" size={16} /> : <FilePlus2 aria-hidden="true" size={16} />}<span>{file.kind === 'directory' ? file.name : `${c('导入 ', 'Import ')}${file.name}`}</span>
      </button>)}
      {page.next ? <div className="creative-project-panel-actions"><button type="button" className="ghost-button" disabled={busy} onClick={() => void run(() => browse(selected, page.directory, page.next))}>{c('下一页', 'Next page')}</button></div> : null}
    </div> : null}
    <details className="creative-project-panel-permission">
      <summary>{c('云端外传授权', 'Cloud transfer permission')}</summary>
      <p className="creative-project-panel-meta">{c('允许助手将项目选用的素材上传到已配置的对象存储。', 'Allow the assistant to upload selected project assets to configured object storage.')}</p>
      <div className="creative-project-panel-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(() => api.creative({ type: 'cloudUploadPermission', operationId: crypto.randomUUID(), projectId, enabled: true }))}>{c('允许项目上传', 'Allow project upload')}</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void run(() => api.creative({ type: 'cloudUploadPermission', operationId: crypto.randomUUID(), projectId, enabled: false }))}>{c('撤销上传授权', 'Revoke upload grant')}</button>
      </div>
    </details>
    {error ? <p className="creative-project-panel-error" role="alert">{error}</p> : null}
  </section>
}
