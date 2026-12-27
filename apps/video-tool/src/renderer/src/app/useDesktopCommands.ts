import { useEffect, useRef } from 'react'
import { agentKeyName } from '../features/creative/agentSendKey'
import { desktopDefaults, workspaceShortcuts } from '@hoodmagic/storage'
import type { AppActions } from './AppActions'
import type { AppRuntimeState } from './AppRuntimeState'

const navigation = {
  assistantKey: 'assistant', canvasKey: 'workspace', toolboxKey: 'toolbox',
  tasksKey: 'tasks', assetsKey: 'assets', templatesKey: 'templates',
} as const
const sections = { settingsKey: 'general', modelsKey: 'models', providersKey: 'api', shortcutsKey: 'shortcuts' } as const

function chime() {
  if (!window.AudioContext) return
  const ctx = new AudioContext()
  const note = ctx.createOscillator(), gain = ctx.createGain()
  note.connect(gain).connect(ctx.destination)
  gain.gain.setValueAtTime(.035,ctx.currentTime)
  gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.18)
  note.onended = () => { void ctx.close() }
  note.start(); note.stop(ctx.currentTime+.2)
}
export function useDesktopCommands(runtime:AppRuntimeState,actions:AppActions) {
  const {language, settings, tasks, imageTasks, showToast, loading} = runtime
  const prefs = settings?.desktopPreferences ?? desktopDefaults
  const previous = useRef(new Map<string,string>())
  useEffect(()=>{
    if (loading) return
    const next = new Map<string,string>()
    for (const [type,records] of [['video',tasks],['image',imageTasks]] as const) {
      for (const task of records) {
        const key = type+':'+task.id, status = task.status, last = previous.current.get(key)
        next.set(key,status)
        if (!last || status===last) continue
        if ((status==='succeeded' && prefs.notifyComplete) || (status==='failed' && prefs.notifyFailure)) {
          showToast(status==='failed' ? (language==='zh'?'生成失败，请查看任务记录。':'Generation failed. View task history.') : (language==='zh'?'生成完成':'Generation complete'))
          if (prefs.sound) chime()
        }
      }
    }
    previous.current=next
  },[loading,tasks,imageTasks,language,prefs,showToast])
  useEffect(()=>{
    const review=()=>{
      if (!prefs.notifyReview) return
      showToast(language==='zh'?'助手有待审核的操作。':'An assistant action needs review.')
      if (prefs.sound) chime()
    }
    const handle=(e:KeyboardEvent)=>{
      if (e.defaultPrevented || e.repeat || e.isComposing || e.keyCode===229 || (!e.ctrlKey && !e.altKey) || e.metaKey || runtime.settingsOpen) return
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true],[role=textbox],[role=dialog],[role=menu],.react-flow')) return
      if (document.querySelector('[aria-modal=true]:not([hidden])')) return
      const key = agentKeyName(e)
      const command = workspaceShortcuts.find(name => prefs[name] === key)
      if (!command) return
      e.preventDefault()
      if (command in sections) actions.openSettings(sections[command as keyof typeof sections])
      else actions.selectNavigationView(navigation[command as keyof typeof navigation])
    }
    window.addEventListener('keydown',handle)
    window.addEventListener('hoodmagic:review-needed',review)
    return ()=>{ window.removeEventListener('keydown',handle); window.removeEventListener('hoodmagic:review-needed',review) }
  },[actions.selectNavigationView,actions.openSettings,prefs,runtime.settingsOpen,showToast,language])
}
