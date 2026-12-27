import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Sparkles, X } from 'lucide-react'
import type { VideoToolApi } from '../../../../shared/video'
import { navigateWorkspace } from '../../app/workspaceNavigation'
import { ModalSurface } from '../../components/ModalSurface'
import { CreativeAssistantWorkspace } from './CreativeAssistantWorkspace'
import { savedTool, toolConversation, type ToolIdentity, type ToolConversation } from './toolConversation'
import './ToolAgent.css'

export type ToolAgentOffer = {
  onRevision?: (revision: number) => void
  onReturn?: () => Promise<void>
  work:ToolIdentity
  revision:()=>number|undefined
  release?:()=>Promise<void>
}

const ToolAgent = createContext<{
  zh: boolean
  activeTriggerId?: string
  open: (offer: ToolAgentOffer, button: HTMLButtonElement) => Promise<boolean>
} | undefined>(undefined)

export function ToolAgentButton({disabled,...offer}:ToolAgentOffer & {disabled?:boolean}) {
  const host = useContext(ToolAgent)
  const triggerId = useId()
  if (!host) return null
  const label = offer.release
    ? host.zh?'保存并交给动画 Agent，关闭对话后恢复手动编辑':'Save and hand off to the animation agent until closed'
    : host.zh?'保存并打开当前作品的 Agent 对话':'Save and open the agent for this work'
  return (
    <button
      id={triggerId}
      className="tool-agent-button"
      type="button"
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={host.activeTriggerId === triggerId}
      onClick={event => void host.open(offer, event.currentTarget)}
    >
      <Sparkles size={16} aria-hidden />
      Agent
    </button>
  )
}

const labels = {
  director_scene:['3D 导演台 Agent','3D Director Agent'], animation:['动画制作 Agent','Animation Agent'],
  storyboard:['分镜本 Agent','Storyboard Agent'], photocraft:['图片编辑 Agent','Image Editor Agent'], edit_project:['视频剪辑 Agent','Video Editing Agent'],
} as const

export function ToolAgentHost({api,language,onRefresh,onError,onSettings,onPublished,children}:{
  api:VideoToolApi
  language:'zh'|'en'
  onRefresh:()=>void
  onError:(message:string)=>void
  onSettings:()=>void
  onPublished:()=>Promise<void>
  children:ReactNode
}) {
  const zh = language==='zh', heading = useId(), workTitle = useId()
  const [active,setActive] = useState<ToolConversation & Pick<ToolAgentOffer, 'onReturn' | 'onRevision'> & { triggerId: string }>()
  const opener = useRef<HTMLButtonElement|null>(null)
  const pending = useRef(false)
  const openedRevision = useRef<number|undefined>(undefined)
  const advanceRevision=useCallback((sessionId:string,revision:number)=>{
    setActive(current=>current?.sessionId===sessionId && revision>current.target.revision
      ? {...current,target:{...current.target,revision}} : current)
  },[])
  useEffect(()=>{
    if (active && active.target.revision !== openedRevision.current) active.onRevision?.(active.target.revision)
  },[active])
  const changed = zh?'作品版本已改变。请关闭助手，检查新版本后再打开。':'The work has changed. Close the agent and check the updated work before reopening.'
  const open = async (offer:ToolAgentOffer,button:HTMLButtonElement) => {
    if (pending.current || active) return false
    pending.current = true
    opener.current = button
    return navigateWorkspace(async()=>{
      if (!button.isConnected) return undefined
      const conversation = await toolConversation(api,offer.work)
      if (!button.isConnected || conversation.target.revision!==offer.revision()) throw new Error(changed)
      await offer.release?.()
      return conversation
    }).then(conversation=>{
      if (!conversation) return false
      // The modal captures the editor's inert state. Mount it after navigation releases its lock.
      openedRevision.current=conversation.target.revision
      setActive({...conversation,
        triggerId: button.id,
        ...(offer.onReturn && {onReturn:offer.onReturn}),
        ...(offer.onRevision && {onRevision:offer.onRevision}),
      })
      return true
    }).catch(cause=>{
      onError(cause instanceof Error && cause.message===changed?changed:
      zh?'无法交给助手。请先确认作品已保存，且当前工程可以编辑。':'Could not hand off. Check the saved work and project access.')
      return false
    })
      .finally(()=>{pending.current=false})
  }
  const close = () => {
    if (!active || pending.current) return
    pending.current = true
    void navigateWorkspace(async()=>{
      if (active.onReturn) await active.onReturn()
      else {
        const current = await savedTool(api,active.target,!api.projectFileWindow&&!active.projectId.startsWith('home-tool-')?active.sessionId:undefined).catch(()=>undefined)
        if (current?.revision!==openedRevision.current) onRefresh()
      }
    }).then(()=>setActive(undefined))
      .catch(()=>onError(zh?'请先保存当前草稿，再关闭助手。':'Save the draft before closing.')).finally(()=>{pending.current=false})
  }
  return <ToolAgent.Provider value={{open,zh,...(active && {activeTriggerId:active.triggerId})}}>
    {children}
    {active && <ModalSurface open portal labelledBy={`${heading} ${workTitle}`} onClose={close} openerRef={opener}
      backdropClassName="tool-agent-overlay" surfaceClassName="tool-agent-dialog">
      <header className="tool-agent-heading">
        <div className="tool-agent-identity">
          <h2 id={heading}><Sparkles size={18} aria-hidden />{labels[active.target.kind][zh?0:1]}</h2>
          <div className="tool-agent-work">
            <span id={workTitle} title={active.title}>{active.title}</span>
            {active.target.kind!=='animation' && <small>r{active.target.revision}</small>}
          </div>
        </div>
        <button className="tool-agent-close" type="button" aria-label={zh?'返回编辑':'Return to editor'} onClick={close}>
          <X size={18} aria-hidden />
        </button>
      </header>
      <CreativeAssistantWorkspace api={api} language={language} presentation="dock" initialLocation={active}
        toolTarget={active.target} onToolRevision={advanceRevision} currentObject={active.target} onError={onError} onPublished={onPublished}
        onOpenSettings={onSettings} onOpenObject={(kind,id)=>{
          if (id===active.target.id && kind===active.target.kind) close()
          else onError(zh?'请在主会话中打开其他作品。':'Open other work from the main conversation.')
        }}
        beforeSubmit={async(_context,queuing)=>{
          // Main alone can distinguish a confirmed in-flight write from an unrelated revision.
          if(queuing)return
          const saved = await savedTool(api,active.target,!api.projectFileWindow&&!active.projectId.startsWith('home-tool-')?active.sessionId:undefined)
          if (saved.revision!==active.target.revision) throw new Error(changed)
        }}/>
    </ModalSurface>}
  </ToolAgent.Provider>
}
