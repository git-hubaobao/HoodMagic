import type { VoiceResourceApi, VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import { useRef, useState } from 'react'
import type { KlingElementApi, KlingElementResourceList } from '../../../../shared/ipc/klingElements'

/** Explicit account resource operations; opening this panel never sends media or creates a resource. */
export function KlingElementResourceSettings({ api, chinese = true }: { chinese?: boolean; api: KlingElementApi & Pick<VoiceResourceApi,'getVoiceResourceScope'|'syncVoiceResources'> }) {
  const t = (zh: string, en: string) => chinese ? zh : en
  const [models,setModels] = useState<readonly { id: string; label: string; supportsVoice: boolean }[]>([])
  const [model,setModel] = useState(''), [snapshot,setSnapshot] = useState<KlingElementResourceList>()
  const [name,setName] = useState(''), [description,setDescription] = useState('')
  const [referenceType,setReferenceType] = useState<'image_refer'|'video_refer'>('image_refer')
  const [tags,setTags] = useState<string[]>([]), [consent,setConsent] = useState(false)
  const [page,setPage] = useState(1), [busy,setBusy] = useState(false), [error,setError] = useState('')
  const [voices,setVoices] = useState<readonly VoiceResourceDto[]>([]), [voiceId,setVoiceId] = useState(''), [voiceScope,setVoiceScope] = useState('')
  const epoch = useRef(0)
  const requestId = useRef<string | undefined>(undefined)
  const run = async (operation: () => Promise<KlingElementResourceList>) => {
    if (busy) return
    const current = epoch.current
    setBusy(true); setError('')
    try { const next = await operation(); if (current === epoch.current) setSnapshot(next) }
    catch { if (current === epoch.current) setError(t("操作失败或接收结果不明。请查询已知任务或同步列表，不要重复创建。","Operation failed or its outcome is unknown. Query known tasks or sync the list; do not repeat creation.")) }
    finally { if (current === epoch.current) setBusy(false) }
  }
  const changeModel = (id: string) => {
    epoch.current++; setModel(id); setSnapshot(undefined); setBusy(false); setError(''); requestId.current = undefined; setConsent(false); setVoices([]); setVoiceId(''); setVoiceScope('')
  }
  const loadModels = async () => {
    if (busy) return
    setBusy(true); setError('')
    try { setModels(await api.listKlingElementModels()) }
    catch { setError(t("未能读取已配置的 Kling 账号。","Could not read configured Kling accounts.")) }
    finally { setBusy(false) }
  }
  const refreshLocal = () => run(() => api.listKlingElements({ modelConfigId:model }))
  const sync = (kind: 'custom'|'official') => snapshot && run(() => api.syncKlingElements({ modelConfigId:model, expectedScope:snapshot.scope, kind, page }))
  const create = () => {
    if (!snapshot || !consent || !name.trim() || !description.trim()) return
    requestId.current ??= crypto.randomUUID()
    void run(() => api.createKlingElement({ modelConfigId:model, expectedScope:snapshot.scope, requestId:requestId.current!,
      name:name.trim(), description:description.trim(), referenceType, tags, consentConfirmed:true, ...(voiceId ? { voice: { voiceId, expectedScope:voiceScope } } : {}) }))
  }
  return <details className="settings-resource-panel">
    <summary>{t("Kling 主体 / 元素资源","Kling subjects / element resources")}</summary>
    <p>{t("使用当前官方账号管理持久主体，图片与视频生成共享同一账号内的本地引用。打开面板不联网、不上传。","Manage persistent subjects in the current official account. Image and video generation share local references only within that account. Opening the panel makes no network request or upload.")}</p>
    <button type="button" disabled={busy} onClick={() => void loadModels()}>{t("读取已配置账号","Read configured accounts")}</button>
    <label>{t("账号与模型","Account and model")}<select value={model} disabled={busy} onChange={event => changeModel(event.target.value)}>
      <option value="">{t("选择已配置的 Kling 模型","Select a configured Kling model")}</option>{models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    <button type="button" disabled={busy || !model} onClick={() => void refreshLocal()}>{t("读取本地资源","Read local resources")}</button>
    <label>{t("列表页码","List page")}<input type="number" min={1} max={1000} value={page} onChange={event => setPage(Math.max(1,Math.min(1000,Number(event.target.value)||1)))}/></label>
    <button type="button" disabled={busy || !snapshot} onClick={() => void sync('custom')}>{t("同步自定义主体（联网）","Sync custom subjects (online)")}</button>
    <button type="button" disabled={busy || !snapshot} onClick={() => void sync('official')}>{t("同步官方主体（联网）","Sync official subjects (online)")}</button>
    <fieldset disabled={busy || !snapshot || !!requestId.current}>
      <legend>{t("创建持久主体","Create persistent subject")}</legend>
      <label>{t("主体名称","Subject name")}<input maxLength={20} value={name} onChange={event => setName(event.target.value)}/></label>
      <label>{t("主体描述","Subject description")}<textarea maxLength={100} value={description} onChange={event => setDescription(event.target.value)}/></label>
      <label>{t("来源","Source")}<select value={referenceType} onChange={event => { setReferenceType(event.target.value as typeof referenceType); setVoiceId(''); setConsent(false) }}>
        <option value="image_refer">{t("正面图 + 1–3 张其他视角","Front image + 1–3 other views")}</option><option value="video_refer">{t("3–8 秒 1080p 视频","3–8 second 1080p video")}</option>
      </select></label>
      {models.find(item => item.id === model)?.supportsVoice && referenceType === 'image_refer' ? <div>
        <p>{t("可选：为人物或类人图片主体绑定同账号已授权音色。不会新建音色。","Optional: bind an authorized voice from the same account to a human or humanoid image subject. No new voice is created.")}</p>
        <button type="button" onClick={() => { void (async () => {
          const current=epoch.current
          setBusy(true)
          try { const scope=await api.getVoiceResourceScope({modelConfigId:model}); const resources=await api.syncVoiceResources({modelConfigId:model}); if (current===epoch.current) { setVoiceScope(scope); setVoices(resources.filter(item=>item.state==='ready'&&item.enabled)); setVoiceId('') } }
          catch { if(current===epoch.current)setError(t("音色同步失败；只能使用同账号已验证音色。","Voice sync failed. Only verified voices in the same account can be used.")) }
          finally { if(current===epoch.current)setBusy(false) }
        })() }}>{t("同步此账号音色（联网）","Sync this account's voices (online)")}</button>
        <label>{t("绑定音色","Bound voice")}<select value={voiceId} onChange={event=>setVoiceId(event.target.value)}><option value="">{t("不绑定音色","No bound voice")}</option>{voices.map(item=><option key={item.voiceId} value={item.voiceId}>{item.label}</option>)}</select></label>
      </div> : null}
      <label>{t("标签","Tags")}<select multiple value={tags} onChange={event => setTags(Array.from(event.target.selectedOptions, option => option.value))}>
        {(chinese ? ['热梗','人物','动物','道具','服饰','场景','特效','其他'] : ['Memes','People','Animals','Props','Clothing','Scenes','Effects','Other']).map((label,index) => <option key={index} value={'o_10'+(index+1)}>{label}</option>)}
      </select></label>
      <p>{referenceType === 'video_refer' ? t("视频将上传至当前对象存储并提供给 Kling；视频中的人声可能自动创建和绑定音色。请仅使用你有权处理的本人或授权素材。","The video will be uploaded to current object storage and provided to Kling. Its speech may automatically create and bind a voice. Use only your own or authorized media.") : t("所选图片将发送给 Kling，创建该账号下可反复使用的远端主体。请仅使用已获授权的素材。","Selected images will be sent to Kling to create a reusable remote subject in this account. Use authorized media only.")}{t('此操作可能产生供应商费用。','Provider charges may apply.')}</p>
      <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)}/>{t('我有权使用这些素材，并确认上述上传、远端创建及可能的音色处理','I have rights to these media and confirm the uploads, remote creation and possible voice processing described above.')}</label>
      <button type="button" disabled={!consent || !name.trim() || !description.trim()} onClick={create}>{t("选择素材并创建主体","Choose media and create subject")}</button>
    </fieldset>
    {requestId.current ? <p>{t("此创建请求已锁定，防止结果不明时重复提交。先查询或同步确认结果。","This creation request is locked to prevent duplicate submission when its outcome is unknown. Query or sync first.")}
      <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("这将开始一个新的独立主体创建请求，可能额外计费。已提交任务不会取消。确认不再重试原请求？","This starts a separate subject creation request and may incur additional charges. The submitted task is not cancelled. Confirm starting a new request instead of retrying the original?"))) { requestId.current=undefined; setConsent(false); setError('') } }}>{t("准备另一个主体","Prepare another subject")}</button>
    </p> : null}
    {error ? <p role="alert">{error}</p> : null}
    <ul>{snapshot?.resources.map(resource => <li key={resource.receiptId}>
      <strong>{resource.name}</strong> · {resource.referenceType === 'image_refer' ? t("图片主体","Image subject") : t("视频主体","Video subject")} · {resource.kind === 'official' ? t("官方","Official") : t("自定义","Custom")} · {resource.state}{resource.stale ? t(" · 需刷新后使用"," · Refresh before use") : ''}
      <p>{resource.description}</p>
      {resource.kind === 'custom' && !['deleted','submission_unknown','preparing'].includes(resource.state) ? <button type="button" disabled={busy} onClick={() => void run(() => api.refreshKlingElement({ modelConfigId:model, expectedScope:snapshot.scope, receiptId:resource.receiptId }))}>{t("查询任务（不重新提交）","Query task (do not resubmit)")}</button> : null}
      {resource.canDelete ? <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('确认删除远端自定义主体“'+resource.name+'”？依赖它的后续生成将不可用，此操作无法在本应用撤销。','Delete remote custom subject “'+resource.name+'”? Future generations depending on it will be unavailable. This cannot be undone in this app.'))) void run(() => api.deleteKlingElement({ modelConfigId:model, expectedScope:snapshot.scope, receiptId:resource.receiptId, confirmed:true })) }}>{t("删除远端主体","Delete remote subject")}</button> : null}
    </li>)}</ul>
    <p>{t("结果不明的创建或删除不会自动重试。远端 ID、素材地址和凭据只保留在 Main，工作流只保存本地引用。","Unknown creation or deletion outcomes are never retried automatically. Remote IDs, media addresses and credentials remain in Main; workflows hold local references only.")}</p>
  </details>
}
