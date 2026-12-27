import { workspaceShortcutDefaults, workspaceShortcuts, type WorkspaceShortcut, desktopDefaults, imageAspectOptions, imageResolutionOptions, parseDesktopPreferences, type DesktopPreferences } from '@hoodmagic/storage'
import { agentKeyName } from '../../features/creative/agentSendKey'
import { imageCreationDimensions } from '../../../../shared/imageCreationPreferences'
import type { InterfaceLanguage, UserPreferencePatch, VideoToolSettings } from '@hoodmagic/storage'
import { X } from 'lucide-react'
import { useId, useState } from 'react'
import { getCopy } from '../../i18n'
import { SelectMenu } from '../SelectMenu'

export function GeneralSettings({
  settings,
  language,
  onChange,
  group = 'general',
  failedPreferences = {},
  retryingPreferences = false,
  onRetryPreferences,
}: Readonly<{
  group?: 'general' | 'creation' | 'shortcuts'
  settings: VideoToolSettings
  language: InterfaceLanguage
  onChange?: ((patch: UserPreferencePatch) => void) | undefined
  failedPreferences?: UserPreferencePatch | undefined
  retryingPreferences?: boolean | undefined
  onRetryPreferences?: (() => Promise<void>) | undefined
}>) {
  const copy = getCopy(language)
  const prefix = useId()
  const [conflict,setConflict] = useState('')
  const [recording,setRecording] = useState<WorkspaceShortcut | 'agentSendKey'>()
  const zh = language === 'zh'
  const text = (cn:string,en:string) => zh ? cn : en
  const prefs = { ...desktopDefaults, ...settings.desktopPreferences }
  const blank = imageCreationDimensions(prefs)
  function change(patch:Partial<DesktopPreferences>) {
    const next = {...prefs,...patch}
    const keys = [next.agentSendKey, ...workspaceShortcuts.map(key => next[key])].filter(v => v !== 'None')
    if (new Set(keys).size !== keys.length) {
      setConflict(text('快捷键已被占用。请先解除原绑定。','Shortcut in use. Unbind it first.'))
      return
    }
    try { parseDesktopPreferences(next) }
    catch {
      setConflict(text('请用 Ctrl 或 Alt 搭配字母或数字，避开常用编辑快捷键。发送消息还可用 Enter。','Use Ctrl or Alt with a letter or digit. Avoid editing shortcuts. Enter is available for sending.'))
      return
    }
    setConflict('')
    setRecording(undefined)
    onChange?.({desktopPreferences:next})
  }
  function choice(key:string,label:string,value:string,items:readonly (readonly [string,string])[],select:(v:string)=>void) {
    return <div className="general-settings-field" key={key}>
      <label htmlFor={prefix+key}>{label}</label>
      <SelectMenu id={prefix+key} className="general-settings-select" ariaLabel={key==='theme'?copy.app.selectTheme:key==='language'?copy.app.selectLanguage:label}
        menuSize="compact" disabled={!onChange} value={value} options={items.map(([value,label])=>({value,label}))} onChange={select}/>
    </div>
  }
  function toggle(key:keyof DesktopPreferences,label:string) {
    return <label className="desktop-toggle" key={key}><span>{label}</span><input role="switch" type="checkbox" checked={!!prefs[key]} disabled={!onChange} onChange={e=>change({[key]:e.target.checked})}/></label>
  }
  const shortcutLabels = {
    assistantKey: text('创作助手','Creative Assistant'), canvasKey: text('画板','Canvas'),
    toolboxKey: text('工具箱','Toolbox'), tasksKey: text('任务','Tasks'),
    assetsKey: text('素材库','Assets'), templatesKey: text('模板库','Templates'),
    settingsKey: text('打开设置','Open settings'), providersKey: text('供应商','Providers'),
    modelsKey: text('模型管理','Model management'), shortcutsKey: text('快捷键设置','Shortcut settings'),
    agentSendKey: text('发送消息','Send message'),
  }
  function recorder(key: keyof typeof shortcutLabels) {
    const active = recording === key
    const send = key === 'agentSendKey'
    const name = send ? text('自定义发送快捷键','Customize send shortcut') : shortcutLabels[key]
    return <button type="button" className="secondary-button shortcut-recorder" disabled={!onChange}
      aria-label={name} aria-pressed={active}
      onClick={()=>{setRecording(active ? undefined : key); setConflict('')}}
      onBlur={()=>{if(active){setRecording(undefined);setConflict('')}}}
      onKeyDownCapture={event=>{
        if (!active || event.key === 'Tab') return
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        event.preventDefault()
        if (event.repeat || ['Control','Shift','Alt','Meta'].includes(event.key)) return
        if (event.key === 'Escape') {setRecording(undefined);setConflict('');return}
        if (event.metaKey) return
        change({[key]:agentKeyName(event)})
      }}>
      {active ? text('请按组合键，Esc 取消','Press keys, Esc to cancel') : send ? name : prefs[key] === 'None' ? text('未绑定','Unbound') : prefs[key]}
    </button>
  }
  function shortcutRow(key: WorkspaceShortcut) {
    const clear = text('解除绑定','Unbind') + ' · ' + shortcutLabels[key]
    return <div key={key} className="shortcut-row">
      <span>{shortcutLabels[key]}</span>
      <div>{recorder(key)}<button type="button" className="icon-button" disabled={!onChange || prefs[key] === 'None'}
        aria-label={clear} title={clear} onClick={()=>change({[key]:'None'})}><X size={14}/></button></div>
      {recording === key && conflict && <span role="alert">{conflict}</span>}
    </div>
  }
  const title = group==='general'?copy.settings.general.title:group==='creation'?text('图片、视频与画布','Images, video and canvas'):text('快捷键','Shortcuts')
  const reset = () => {
    if (group==='creation') return change({
      aspect: desktopDefaults.aspect, resolution: desktopDefaults.resolution, wheel: desktopDefaults.wheel,
      imageAspect: desktopDefaults.imageAspect, imageResolution: desktopDefaults.imageResolution,
    })
    if (group==='shortcuts') return change({...workspaceShortcutDefaults,agentSendKey:desktopDefaults.agentSendKey})
    const shortcuts = Object.fromEntries(workspaceShortcuts.map(key => [key, prefs[key]]))
    const {aspect,resolution,imageAspect,imageResolution,wheel,agentSendKey} = prefs
    onChange?.({appearanceTheme:'dark',interfaceLanguage:'zh',desktopPreferences:{...desktopDefaults,aspect,resolution,imageAspect,imageResolution,wheel,...shortcuts,agentSendKey}})
  }
  return (
    <section className="settings-panel general-settings-panel" aria-label={title}>
      <header className="settings-panel-heading"><h3>{title}</h3>
        <button type="button" className="ghost-button" disabled={!onChange} onClick={reset}>{text('恢复本组默认值','Reset group')}</button>
      </header>
      <div className="general-settings-fields">
        {group==='general' && <>
          {choice('theme',copy.settings.general.appearance,prefs.followSystem?'system':settings.appearanceTheme,[['dark',copy.app.dark],['light',copy.app.light],['system',text('跟随系统','System')]],value=>onChange?.({...(value==='dark'||value==='light'?{appearanceTheme:value}:{}),desktopPreferences:{...prefs,followSystem:value==='system'}}))}
          {choice('language',copy.settings.general.language,language,[['zh',copy.language.chinese],['en',copy.language.english]],value=>onChange?.({interfaceLanguage:value==='zh'?'zh':'en'}))}
          {choice('zoom',text('界面缩放','Interface zoom'),String(prefs.zoom),[90,100,110,125,150].map(n=>[String(n),n+'%']),value=>change({zoom:Number(value) as DesktopPreferences['zoom']}))}
          {toggle('reducedMotion',text('减少动效','Reduce motion'))}
          {choice('startup',text('启动时打开','On startup'),prefs.startup,[['home',text('首页','Home')],['restore',text('上次工作区','Last workspace')]],v=>change({startup:v==='home'?'home':'restore'}))}
          {toggle('rememberWindow',text('记住窗口位置和大小','Remember window position and size'))}
          {toggle('rememberPanels',text('记住面板布局','Remember panel layout'))}
          <button type="button" className="secondary-button" onClick={()=>window.dispatchEvent(new Event('hoodmagic:reset-panels'))}>{text('重置面板布局','Reset panel layout')}</button>
          <details className="notification-preferences">
            <summary>{text('任务通知','Task notifications')}</summary>
            {toggle('notifyComplete',text('任务完成','Completed'))}
            {toggle('notifyFailure',text('任务失败','Failed'))}
            {toggle('notifyReview',text('等待审核','Review needed'))}
            {toggle('sound',text('通知声音','Notification sound'))}
          </details>
          <h4>{text('导出','Export')}</h4>
          <label className="desktop-toggle"><span>{text('动画和剪辑导出时沿用上次目录','Reuse last folder for animation and video exports')}</span>
            <input type="checkbox" role="switch" disabled={!onChange} checked={prefs.exportLocation==='last'} onChange={e=>change({exportLocation:e.target.checked?'last':'ask'})}/>
          </label>
        </>}
        {group==='creation' && <>
          <h4>{text('图片','Images')}</h4>
          {choice('imageAspect',text('图片画幅','Image aspect ratio'),prefs.imageAspect,
            imageAspectOptions.map(v=>[v,v==='smart'?text('自动','Auto'):v]),v=>change({imageAspect:v as DesktopPreferences['imageAspect']}))}
          {choice('imageResolution',text('图片分辨率','Image resolution'),prefs.imageResolution,
            imageResolutionOptions.map(v=>[v,v.toUpperCase()]),v=>change({imageResolution:v as DesktopPreferences['imageResolution']}))}
          <p aria-live="polite">{text('新建空白图片','New blank image')} {blank.width} × {blank.height} px{text('。画布生图节点在模型支持时使用所选画幅和分辨率。','. New canvas image nodes use these settings when supported by the model.')}</p>
          <h4>{text('视频','Video')}</h4>
          {choice('aspect',text('画幅','Aspect ratio'),prefs.aspect,[['16:9','16:9'],['9:16','9:16'],['1:1','1:1']],v=>change({aspect:v as DesktopPreferences['aspect']}))}
          {choice('resolution',text('短边分辨率','Short edge'),String(prefs.resolution),[['1080','1080 px'],['720','720 px']],v=>change({resolution:v==='720'?720:1080}))}
          <p>{text('图片和视频偏好仅用于新建作品，已有作品保持原尺寸。','Image and video defaults apply only to new work.')}</p>
          <h4>{text('画布','Canvas')}</h4>
          {choice('wheel',text('画板滚轮','Canvas wheel'),prefs.wheel,[['zoom',text('缩放','Zoom')],['pan',text('平移','Pan')]],v=>change({wheel:v==='pan'?'pan':'zoom'}))}
        </>}
        {group==='shortcuts' && <>
          <h4>{text('助手对话','Agent chat')}</h4>
          <div className="shortcut-send">
            {choice('agentSendKey',text('发送消息','Send message'),prefs.agentSendKey,
              [...new Set(['EnterOrCtrlEnter','Enter','Ctrl+Enter',prefs.agentSendKey])].map(v=>[v,v==='EnterOrCtrlEnter'?text('Enter 或 Ctrl+Enter','Enter or Ctrl+Enter'):v]),
              agentSendKey=>change({agentSendKey}))}
            {recorder('agentSendKey')}
          </div>
          {(!recording || recording === 'agentSendKey') && conflict && <p role="alert">{conflict}</p>}
          <p>{text('适用于创作助手、画板和各工具的 Agent。Shift+Enter 始终换行。','Applies to the creative assistant, canvas and tool agents. Shift+Enter always inserts a new line.')}</p>
          <div className="shortcut-groups">
            <div>
              <h4>{text('工作区切换','Switch workspace')}</h4>
              {(['assistantKey','canvasKey','toolboxKey','assetsKey','templatesKey','tasksKey'] as const).map(shortcutRow)}
            </div>
            <div>
              <h4>{text('设置','Settings')}</h4>
              {(['settingsKey','providersKey','modelsKey','shortcutsKey'] as const).map(shortcutRow)}
            </div>
          </div>
          <p>{text('点击快捷键可重新录入，按 Esc 取消。','Click a shortcut to change it. Press Esc to cancel.')}</p>
        </>}
      </div>
      {Object.keys(failedPreferences).length && onRetryPreferences ? (
        <div className="general-settings-save-recovery">
          <span>{copy.settings.general.unsaved}</span>
          <button type="button" className="secondary-button" disabled={retryingPreferences}
            onClick={() => void onRetryPreferences()}>
            {copy.settings.general.retrySave}
          </button>
        </div>
      ) : null}
    </section>
  )
}
