import { useEffect, useState } from 'react'
import { MessageSquarePlus, FolderOpen, Plus, BriefcaseBusiness, FileVideo } from 'lucide-react'
import type { CreativeApi, CreativeRequest, CreativeResponse } from '../../../../shared/creative/contracts'
import { creativeErrorMessage } from './creativeErrorMessage'
import './project-home.css'

type Recent = { key: string; title: string; location: string }
export function ProjectHome({api, request, zh, create, local, migrate, dialogOpen, start, starting, startError}: {
  request(request: CreativeRequest): Promise<CreativeResponse>
  start(): void; starting: boolean; startError: string
  api: CreativeApi; zh: boolean; create(): void; local?: (() => void) | undefined; migrate(): void; dialogOpen: boolean
}) {
  const [recent, setRecent] = useState<Recent[]>([])
  const [opening, setBusy] = useState(false)
  const busy = opening || starting
  const [error, setError] = useState('')
  const [legacyOpen, setLegacyOpen] = useState(false)
  const [legacy, setLegacy] = useState<Recent[]>([])
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (dialogOpen || api.projectFileWindow) return
    let live = true
    const read = () => {
      const load = (type:'recentProjectFolders'|'recentProjectFiles', adopt:(rows:Recent[])=>void) =>
        void api.creative({type}).then(({result,error}) => {
          if (error) throw {assistantError:error}
          if (live && Array.isArray(result)) adopt(result)
        }).catch(() => { if (live) setError(zh?'无法读取最近项目。':'Could not load recent projects.') })
      load('recentProjectFolders',setRecent)
      if(legacyOpen) load('recentProjectFiles',setLegacy)
    }
    read()
    window.addEventListener('focus', read)
    return () => { live = false; window.removeEventListener('focus', read) }
  }, [api, dialogOpen, refresh, legacyOpen, zh])
  async function open(key?: string, oldFile=false) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const operationId = crypto.randomUUID()
      const response = oldFile
        ? await request(key ? {type:'reopenProjectFile', key, operationId} : {type:'openProjectFile',operationId})
        : await request(key ? {type:'reopenProjectFolder', key, operationId} : {type:'openProjectFolder',operationId})
      if(response.error) throw {assistantError:response.error}
      setRefresh(v => v + 1)
    } catch (cause) { setError(creativeErrorMessage(cause,zh?'zh':'en')) } finally { setBusy(false) }
  }
  return <section className="project-home" aria-busy={busy}>
    <h1>{zh ? '开始创作' : 'Start creating'}</h1>
    <div className="project-home-actions">
      <button type="button" className="primary-button" disabled={busy} onClick={start}><MessageSquarePlus size={18}/>{zh?'新会话':'New chat'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={create}><Plus size={18}/>{zh?'新建项目':'New project'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={()=>void open()}><FolderOpen size={18}/>{zh?'打开项目文件夹':'Open project folder'}</button>
      {local && <button type="button" className="ghost-button" disabled={busy} onClick={local}><BriefcaseBusiness size={17}/>{zh?'独立创作':'Work independently'}</button>}
    </div>
    {(startError || error) && <p role="alert">{startError || error}</p>}
    <h2>{zh?'最近项目':'Recent projects'}</h2>
    {!recent.length && <p>{zh?'最近打开的项目文件夹会显示在这里。':'Projects you open will appear here.'}</p>}
    {recent.map(item=><button key={item.key} type="button" className="recent-project" title={item.location} disabled={busy} onClick={()=>void open(item.key)}><FolderOpen aria-hidden size={17}/><strong>{item.title}</strong><span>{item.location}</span></button>)}
    <details className="project-home-legacy" onToggle={e=>setLegacyOpen(e.currentTarget.open)}>
      <summary>{zh?'旧版作品':'Legacy work'}</summary>
      <div className="project-home-actions">
        <button className="ghost-button" type="button" disabled={busy} onClick={()=>void open(undefined,true)}>{zh?'打开旧版工程（独立窗口）…':'Open legacy file in a separate window…'}</button>
        <button className="ghost-button" type="button" disabled={busy} onClick={migrate}>{zh?'迁移旧版作品':'Migrate legacy work'}</button>
      </div>
      {legacy.map(item=><button key={item.key} type="button" className="recent-project" title={item.location} disabled={busy} onClick={()=>void open(item.key,true)}><FileVideo aria-hidden size={17}/><strong>{item.title}</strong><span>{item.location}</span></button>)}
    </details>
  </section>
}
