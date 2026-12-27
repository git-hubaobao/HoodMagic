import { ArrowUpFromLine, Clapperboard, FileUp, ImagePlus, ListVideo, Puzzle, RefreshCw, Scissors, Trash2, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { CanvasPluginApi, CanvasPluginManagementRequest, CanvasPluginPreview, PluginCatalog } from '../../../../shared/canvasPlugins'
import { canvasPlugins } from '../../../../shared/plugins/catalog'
import { DirectorCameraIcon } from '../DirectorCameraIcon'
import { ModalSurface } from '../ModalSurface'
import { useSettingsDraftStatus } from './SettingsDraftContext'
import './canvas-plugin-settings.css'

type Installed = PluginCatalog['statuses'][number]
type Confirmation = { kind: 'import'; preview: CanvasPluginPreview } | { kind: 'rollback' | 'uninstall'; plugin: Installed }
type Copy = (zh: string, en: string) => string

function builtInTools(t: Copy) {
  return {
    director: { icon: DirectorCameraIcon, name: t('3D 导演台', '3D Director'), description: t('在画板右键新建导演台节点，输出截图和运镜视频。', 'Right-click the board to add a Director node and export stills or camera moves.') },
    storyboard: { icon: ListVideo, name: t('分镜本', 'Storyboard'), description: t('逐镜编写提示词，把镜头连接到视频节点。', 'Write prompts for each shot and connect them to video nodes.') },
    editing: { icon: Scissors, name: t('视频剪辑', 'Video editing'), description: t('在时间轴上排列画面、声音和字幕，导出成片。', 'Arrange shots, sound and subtitles on a timeline and export the edit.') },
    photocraft: { icon: ImagePlus, name: t('图片编辑', 'Image editor'), description: t('在画板右键添加图片编辑节点，编辑图层或让创作助手修改原作。', 'Right-click a board to add an image editor node. Edit layers yourself or ask the assistant to update the original.') },
    animation: { icon: Clapperboard, name: t('动画制作', 'Animation'), description: t('用图层和关键帧制作动画，从工具箱添加到画板。', 'Animate layers with keyframes and add your work to a board from Toolbox.') },
  }
}

function PluginDetails({ data, t }: { data: Installed | CanvasPluginPreview; t: Copy }) {
  const labels: Record<string, string> = {
    'node.edit': t('编辑节点', 'Edit nodes'), 'asset.text.create': t('创建文本素材', 'Create text assets'),
    'agent.read': t('助手读取节点', 'Assistant can read nodes'), 'agent.propose': t('助手提出修改', 'Assistant can propose edits'),
    'generation.request': t('请求生成', 'Request generation'),
  }
  return <dl className="canvas-plugin-facts">
    <dt>{t('插件 ID', 'Plugin ID')}</dt><dd>{data.id}</dd>
    <dt>{t('节点', 'Nodes')}</dt><dd>{data.nodes?.join(' · ') || '—'}</dd>
    <dt>{t('声明权限', 'Permissions')}</dt><dd>{data.permissions?.map(p => labels[p] ?? p).join(' · ') || '—'}</dd>
  </dl>
}

function failureMessage(error: unknown, t: Copy, inspecting: boolean) {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('canvas_plugin_not_newer')) return t('已安装相同或更高版本，请选择更新的插件包。', 'The installed version is the same or newer. Choose a newer package.')
  if (message.includes('canvas_plugin_incompatible')) return t('新版无法兼容已有节点，请选择兼容版本。', 'The update cannot migrate existing nodes. Choose a compatible version.')
  if (message.includes('canvas_plugin_expired')) return t('安装预览已过期，请重新选择插件包。', 'The preview expired. Select the package again.')
  if (inspecting || message.includes('canvas_plugin_invalid')) return t('无法读取插件。请检查文件是否完整、格式是否符合 HoodMagic v1 规范。', 'Could not read this plugin. Check the file and its HoodMagic v1 compatibility.')
  return t('无法确认操作结果。请先刷新插件列表，核对当前状态。', 'Could not confirm the change. Refresh the plugin list to check its status.')
}

export function CanvasPluginSettings({ api, language, search='' }: { search?:string; api: CanvasPluginApi; language: 'zh' | 'en' }) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [plugins, setPlugins] = useState<Installed[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [notice, setNotice] = useState('')
  const opener = useRef<HTMLButtonElement>(null)
  const heading = useId()
  const epoch = useRef(0)
  const running = useRef(false)
  useSettingsDraftStatus('canvas-plugin-settings', false, busy)
  const supported = !!(api.listCanvasPlugins && api.inspectCanvasPlugin && api.manageCanvasPlugin)
  const reload = useCallback(async () => {
    const current = ++epoch.current
    setLoading(true)
    try {
      const list = await api.listCanvasPlugins?.()
      if (current === epoch.current) {
        setPlugins(list?.statuses ?? [])
        setFailed(!list)
      }
    } catch {
      if (current === epoch.current) setFailed(true)
    } finally {
      if (current === epoch.current) setLoading(false)
    }
  }, [api])
  useEffect(() => { void reload(); return () => { epoch.current++ } }, [reload])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [notice])
  const run = async (request?: CanvasPluginManagementRequest, expectedId?: string) => {
    if (running.current || !api.inspectCanvasPlugin || !api.manageCanvasPlugin) return
    running.current = true
    setBusy(true)
    setIssue('')
    setNotice('')
    try {
      if (!request) {
        const preview = await api.inspectCanvasPlugin()
        if (!preview) return
        if (expectedId && (preview.id !== expectedId || preview.action !== 'update')) {
          setIssue(t('请选择此插件的新版本，其他插件可从本地导入。', 'Choose an update for this plugin. Use Install plugins for a different plugin.'))
          return
        }
        setConfirmation({ kind: 'import', preview })
        return
      }
      await api.manageCanvasPlugin(request)
      window.dispatchEvent(new Event('hoodmagic:canvas-plugins-changed'))
      setConfirmation(undefined)
      setNotice({ install: t('已安装并启用', 'Installed and enabled'), update: t('已更新', 'Updated'), rollback: t('已回退', 'Rolled back'),
        uninstall: t('已卸载', 'Uninstalled'), enable: t('已启用', 'Enabled'), disable: t('已停用', 'Disabled') }[request.action])
      await reload()
    } catch (error) {
      setConfirmation(undefined)
      setIssue(failureMessage(error, t, !request))
      if (request) await reload()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const tools = builtInTools(t)
  const matches=(text:string)=>text.toLowerCase().includes(search.trim().toLowerCase())
  const filtered=plugins.filter(plugin=>matches([plugin.name,plugin.id,plugin.description].join(' ')))
  const builtins=canvasPlugins.filter(({pluginId})=>matches(tools[pluginId].name+' '+tools[pluginId].description))
  const disabled = busy || !supported || loading || failed
  const action = confirmation?.kind === 'import' ? confirmation.preview.action : confirmation?.kind
  const confirm = () => {
    if (!confirmation) return
    void run(confirmation.kind === 'import' ? { action: confirmation.preview.action, token: confirmation.preview.token }
      : { action: confirmation.kind, id: confirmation.plugin.id })
  }
  const choose = (button: HTMLButtonElement, id?: string) => { opener.current = button; void run(undefined, id) }
  return <section className="canvas-plugin-settings" aria-label={t('画板与工具箱插件', 'Canvas and Toolbox plugins')}>
    <div className="canvas-plugin-heading">
      <h3>{t('画板与工具箱插件', 'Canvas and Toolbox plugins')}</h3>
      <button type="button" disabled={busy || loading || !supported} onClick={() => {
        setIssue(''); void reload(); window.dispatchEvent(new Event('hoodmagic:canvas-plugins-changed'))
      }}><RefreshCw size={15}/>{t('刷新插件', 'Refresh plugins')}</button>
    </div>
    {!supported ? <p role="alert">{t('当前版本不支持插件安装，请更新应用。','Update this app to install plugins.')}</p>
      : failed ? <p role="alert">{t('插件列表读取失败，请刷新重试。','Could not load plugins. Refresh to retry.')}</p>
      : loading && <p role="status">{t('正在读取插件…','Loading plugins…')}</p>}
    {issue && <p role="alert">{issue}</p>}
    {notice && <p role="status">{notice}</p>}
    <>
      <div className="canvas-plugin-heading">
        <button disabled={disabled} type="button" onClick={e => choose(e.currentTarget)}><FileUp size={15}/>{t('从本地导入','Import from file')}</button>
      </div>
      {!loading&&!filtered.length&&!builtins.length&&<p>{t('没有匹配的插件','No matching plugins')}</p>}
      {!!plugins.length && <div className="canvas-plugin-grid">{filtered.map(plugin => {
        const enabled = plugin.status === 'enabled', isolated = plugin.status === 'quarantined'
        const name = plugin.name || plugin.id
        return <article className="canvas-plugin-card" key={plugin.id} data-canvas-plugin-id={plugin.id}>
          <header><Puzzle size={17}/><strong>{name}</strong><small>{plugin.version}</small></header>
          {plugin.description && <p>{plugin.description}</p>}
          {isolated ? <p role="alert">{t('插件损坏，已隔离。请更新或卸载。','Damaged plugin isolated. Update or uninstall it.')}</p>
            : <details><summary>{t('节点与权限','Nodes and permissions')}</summary><PluginDetails data={plugin} t={t}/></details>}
          <footer>
            {!isolated && <button type="button" role="switch" disabled={disabled} aria-label={t('启用插件','Enable plugin')+' · '+name} aria-checked={enabled}
              onClick={() => void run({action: enabled ? 'disable':'enable', id:plugin.id})}>
              <span aria-hidden="true"/>{enabled ? t('已启用','Enabled') : t('已停用','Disabled')}
            </button>}
            <button type="button" disabled={disabled} title={t('选择新版插件包','Choose an updated package')} onClick={e => choose(e.currentTarget,plugin.id)}><ArrowUpFromLine size={15}/>{t('更新','Update')}</button>
            {plugin.canRollback && <button type="button" disabled={disabled} onClick={e => { opener.current=e.currentTarget; setConfirmation({kind:'rollback',plugin}) }}><Undo2 size={15}/>{t('回退','Roll back')}</button>}
            <button type="button" disabled={disabled} className="canvas-plugin-remove" onClick={e => { opener.current=e.currentTarget; setConfirmation({kind:'uninstall',plugin}) }}><Trash2 size={15}/>{t('卸载','Uninstall')}</button>
          </footer>
        </article>
      })}</div>}

      <div className="canvas-plugin-grid">{builtins.map(({pluginId}) => {
        const {icon:Icon,name,description} = tools[pluginId]
        return <article className="canvas-plugin-card" key={pluginId} data-built-in={pluginId}>
          <header><Icon size={17}/><strong>{name}</strong><small>{t('内置','Built-in')}</small></header><p>{description}</p>
        </article>
      })}</div>
    </>
    {confirmation && action && <ModalSurface open portal labelledBy={heading} openerRef={opener} backdropClassName="modal-backdrop"
      surfaceClassName="canvas-plugin-confirm" onClose={() => { if (!running.current) setConfirmation(undefined) }}>
      <h2 id={heading}>{({install:t('安装插件','Install plugin'),update:t('更新插件','Update plugin'),rollback:t('回退插件','Roll back plugin'),uninstall:t('卸载插件','Uninstall plugin')})[action]}</h2>
      <div>{confirmation.kind === 'import' ? <>
        <strong>{confirmation.preview.name} · {confirmation.preview.version}</strong>
        <p>{confirmation.preview.description}</p><PluginDetails data={confirmation.preview} t={t}/>
        <p>{t('请核对插件来源。通过格式校验无法证明作者身份。','Check the source. Format validation cannot verify the author.')}</p>
      </> : <>
        <strong>{confirmation.plugin.name || confirmation.plugin.id} · {confirmation.plugin.version}</strong>
        <p>{confirmation.kind === 'uninstall' ? t('本机将移除此插件及其回退版本。已有画板保留节点数据和连线，重新安装兼容版本后可继续使用。','This removes the local plugin and its rollback version. Existing boards retain node data and connections. Reinstall a compatible version to use them again.')
          : t('恢复上一个版本。新版节点可能暂时无法显示，原始数据会保留。','Restore the previous version. Newer nodes may become unavailable. Their original data is kept.')}</p>
      </>}</div>
      <footer><button className="secondary-button" disabled={busy} type="button" onClick={() => setConfirmation(undefined)}>{t('取消','Cancel')}</button>
        <button type="button" disabled={busy} className={action==='uninstall'?'danger-button':'primary-button'} onClick={confirm}>
          {({install:t('安装并启用','Install and enable'), update:t('确认更新','Confirm update'), uninstall:t('确认卸载','Confirm uninstall'),rollback:t('确认回退','Confirm rollback')})[action]}
        </button>
      </footer>
    </ModalSurface>}
  </section>
}
