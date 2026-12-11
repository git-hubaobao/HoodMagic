import { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { ArkPortraitApi, ArkPortraitRequest, ArkPortraitSnapshot } from '../../../../shared/ipc/arkPortraits'
import type { LibraryConnectionSummary } from '../../../../shared/workbench/libraryContracts'
import { FormSelect } from '../../components/FormSelect'
import { ModalSurface } from '../../components/ModalSurface'

export function portraitError(error: unknown, chinese: boolean): string {
  const code = (error as { code?: string })?.code
  const messages: Record<string, [string, string]> = {
    ark_portrait_inference_connection_invalid: ['请选择已配置的火山官方推理连接', 'Choose a configured official Volcengine inference connection'],
    ark_portrait_inference_connection_required: ['生成前请关联火山官方推理连接', 'Link an official inference connection before generation'],
    ark_portrait_account_unverified: ['管理账户与推理账户尚未核实', 'Management and inference account link is unverified'],
    ark_portrait_callback_missing: ['请先配置真实回调地址，或使用官方授权入口', 'Configure a reachable callback or use the official authorization page'],
    ark_portrait_group_ownership_unverified: ['真人组写权限待核验', 'Portrait group write permission is unverified'],
    ark_portrait_group_not_writable: ['请选择本账户自有的真人组', 'Choose an owned, writable portrait group'],
    ark_portrait_permission_denied: ['当前管理凭据无权限', 'Management credentials lack permission'],
    ark_portrait_submission_unknown: ['上传结果待核对，请勿重复创建', 'Upload outcome is unknown; do not create again'],
    ark_portrait_media_dimensions: ['素材尺寸不符合官方要求', 'Media dimensions do not meet official requirements'],
    ark_portrait_media_duration: ['素材时长不符合当前模型要求', 'Media duration is unsupported by this model'],
    ark_portrait_local_original_required: ['请选择人像分类内可读取的原件', 'Choose an available original in Portraits'],
    ark_portrait_media_unsupported: ['素材格式或大小不符合官方要求', 'Unsupported media format or size'],
    ark_portrait_content_changed: ['原件已变化，请重新上传并核验', 'Original changed; register and verify it again'],
    ark_portrait_account_changed: ['账户或项目已变化，请重新绑定', 'Account or project changed; rebind this reference'],
    ark_portrait_model_unsupported: ['当前模型尚未核实人像引用能力', 'Portrait references are unverified for this model'],
    ark_portrait_storage_upload_pending: ['存储上传尚未完成，请在导入与上传中查看', 'Storage upload is pending; check Imports and uploads'],
  }
  return messages[code ?? '']?.[chinese ? 0 : 1] ?? (chinese ? '操作未完成，请检查配置后重试' : 'Operation failed. Check the configuration and retry')
}
const empty: ArkPortraitSnapshot = { connections: [], groups: [], registrations: [], models: [] }
export function ArkPortraitPanel({ api, language, entries, storage, onClose }: {
  api: ArkPortraitApi; language: 'zh' | 'en'; entries: readonly { id: string; title: string }[]; storage: readonly LibraryConnectionSummary[]; onClose(): void
}) {
  const zh = language === 'zh', t = (a: string, b: string) => zh ? a : b, titleId = useId()
  const [snapshot, setSnapshot] = useState(empty), [connectionId, setConnectionId] = useState(''), [editingId, setEditingId] = useState('')
  const [name, setName] = useState(''), [ak, setAk] = useState(''), [sk, setSk] = useState(''), [project, setProject] = useState('default'), [inference, setInference] = useState(''), [callback, setCallback] = useState('')
  const [groupId, setGroupId] = useState(''), [storageId, setStorageId] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [session, setSession] = useState<{ sessionId: string; status: string }>()
  const alive = useRef(true), running = useRef(false)
  const run = async (request: ArkPortraitRequest) => {
    if (running.current) return
    running.current = true; setBusy(true); setError('')
    try { const result = await api.arkPortraitOperation(request); if (alive.current) { setSnapshot(result.snapshot); if (result.session) setSession(result.session) } }
    catch (failure) { if (alive.current) setError(portraitError(failure, zh)) }
    finally { running.current = false; if (alive.current) setBusy(false) }
  }
  useEffect(() => { alive.current = true; void run({ operation: 'list' }); return () => { alive.current = false } }, [api])
  const edit = (id: string) => {
    setEditingId(id); setAk(''); setSk(''); setCallback('')
    const row = snapshot.connections.find(item => item.id === id)
    setName(row?.name ?? ''); setProject(row?.projectName ?? 'default'); setInference(row?.inferenceConnectionId ?? '')
  }
  const connection = snapshot.connections.find(item => item.id === connectionId)
  const statuses = { submitting: t('上传中', 'Uploading'), submission_unknown: t('待核对', 'Unknown outcome'), processing: t('处理中', 'Processing'), active: t('已处理', 'Processed'), failed: t('失败', 'Failed'), stale: t('已失效', 'Stale') }
  return <ModalSurface open portal labelledBy={titleId} backdropClassName="library-modal-backdrop" surfaceClassName="library-action-dialog ark-portrait-panel" onClose={onClose}>
    <header className="library-dialog-header"><h2 id={titleId}>{t('火山官方人像', 'Volcengine portraits')}</h2><button type="button" className="icon-button" aria-label={t('关闭', 'Close')} onClick={onClose}><X size={18} /></button></header>
    <div className="ark-portrait-panel-body">
      <p>{t('本地素材不会自动上传。管理 AK/SK 与供应商设置中的推理 API Key 分开保存。', 'Local imports never upload automatically. Management AK/SK and inference API Key are stored separately.')}</p>
      <button className="secondary-button" type="button" disabled={busy} onClick={() => void run({ operation: 'openAuthorization' })}>{t('打开官方授权入口', 'Open official authorization')}</button>
      <section><h3>{t('厂商设置', 'Provider settings')}</h3>
        <label>{t('编辑连接', 'Edit connection')}<FormSelect value={editingId} onChange={event => edit(event.target.value)}><option value="">{t('新建连接', 'New connection')}</option>{snapshot.connections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</FormSelect></label>
        <label>{t('名称', 'Name')}<input value={name} onChange={event => setName(event.target.value)} maxLength={100} /></label>
        <label>Access Key ID<input type="password" autoComplete="off" value={ak} onChange={event => setAk(event.target.value)} placeholder={editingId ? t('留空保留', 'Keep saved value') : ''} /></label>
        <label>Secret Access Key<input type="password" autoComplete="off" value={sk} onChange={event => setSk(event.target.value)} placeholder={editingId ? t('留空保留', 'Keep saved value') : ''} /></label>
        <label>ProjectName<input value={project} onChange={event => setProject(event.target.value)} maxLength={100} /></label>
        <label>{t('关联推理连接（生成时需要）', 'Inference connection (required for generation)')}<FormSelect value={inference} onChange={event => setInference(event.target.value)}><option value="">{t('请选择', 'Choose')}</option>{[...new Map(snapshot.models.map(model => [model.providerConnectionId, model])).values()].map(model => <option key={model.providerConnectionId} value={model.providerConnectionId}>{model.label}</option>)}</FormSelect></label>
        <label>{t('H5 回调地址（可选）', 'H5 callback URL (optional)')}<input type="url" value={callback} onChange={event => setCallback(event.target.value)} placeholder={editingId ? t('留空保留已保存地址', 'Keep saved URL if empty') : 'https://'} /></label>
        <button className="primary-button" type="button" disabled={busy || !name.trim() || !project.trim() || !editingId && (!ak.trim() || !sk.trim())} onClick={() => void run({ operation: 'saveConnection', ...(editingId ? { id: editingId } : {}), name, ...(ak ? { accessKeyId: ak } : {}), ...(sk ? { secretAccessKey: sk } : {}), projectName: project, inferenceConnectionId: inference, ...(callback ? { callbackUrl: callback } : {}) }).then(() => { setAk(''); setSk('') })}>{t('保存设置', 'Save settings')}</button>
      </section>
      <section><h3>{t('上传至厂商', 'Upload to provider')}</h3>
        <label>{t('管理连接', 'Management connection')}<FormSelect value={connectionId} onChange={event => { setConnectionId(event.target.value); setGroupId(''); setSession(undefined) }}><option value="">{t('请选择', 'Choose')}</option>{snapshot.connections.map(item => <option key={item.id} value={item.id}>{item.name} · {item.projectName}</option>)}</FormSelect></label>
        <div className="ark-portrait-actions"><button className="secondary-button" type="button" disabled={busy || !connectionId} onClick={() => void run({ operation: 'syncGroups', connectionId })}>{t('同步真人组', 'Sync portrait groups')}</button><button className="secondary-button" type="button" disabled={busy || !connection?.callbackConfigured} onClick={() => void run({ operation: 'createSession', connectionId })}>{t('创建 H5 验证', 'Create H5 verification')}</button>{session ? <button className="secondary-button" type="button" disabled={busy || session.status === 'verified'} onClick={() => void run({ operation: 'checkSession', connectionId, sessionId: session.sessionId })}>{session.status === 'verified' ? t('验证已确认', 'Verification confirmed') : t('核对验证结果', 'Check verification result')}</button> : null}</div>
        {!connection?.callbackConfigured ? <p>{t('未配置回调时，可打开官方授权入口；已有组上传仍需核实当前凭据的写权限。', 'Without a callback, open official authorization; uploading to an existing group still requires verified write permission for the current credentials.')}</p> : null}
        <label>{t('本账户自有可写组', 'Owned writable group')}<FormSelect value={groupId} onChange={event => setGroupId(event.target.value)}><option value="">{t('请选择', 'Choose')}</option>{snapshot.groups.filter(item => item.connectionId === connectionId).map(item => <option key={item.id} value={item.id} disabled={!item.writable}>{item.name}{item.writable ? '' : t(' · 写权限待核验', ' · Write permission unverified')}</option>)}</FormSelect></label>
        {snapshot.groups.some(item => item.connectionId === connectionId && !item.writable) ? <p role="status">{t('官方管理接口返回本账户真人组；上传前还需核实当前凭据的写权限。本地素材仍可管理。', 'Official management APIs return this account’s portrait groups; uploading also requires verified write permission for the current credentials. Local originals remain manageable.')}</p> : null}
        <label>{t('媒体传输存储', 'Media transfer storage')}<FormSelect value={storageId} onChange={event => setStorageId(event.target.value)}><option value="">{t('请选择公开 HTTPS 存储', 'Choose public HTTPS storage')}</option>{storage.filter(item => item.enabled && !item.archived).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</FormSelect></label>
        <p>{entries.length ? entries.map(item => item.title).join('、') : t('返回人像分类选择要上传的素材。', 'Select portraits in the library to upload.')}</p>
        <button className="primary-button" type="button" disabled={busy || !connectionId || !groupId || !storageId || !entries.length} onClick={() => void run({ operation: 'upload', operationId: crypto.randomUUID(), connectionId, groupId, storageConnectionId: storageId, entryIds: entries.map(item => item.id) })}>{t('上传所选素材', 'Upload selected originals')}</button>
      </section>
      <section><h3>{t('注册记录', 'Registration records')}</h3><button className="secondary-button" type="button" disabled={busy} onClick={() => void run({ operation: 'list' })}>{t('刷新列表', 'Refresh list')}</button>
        {snapshot.uploadFailures?.map(item => <article key={`${item.operationId}:${item.entryId}`}><strong>{entries.find(entry => entry.id === item.entryId)?.title ?? item.entryId}</strong><p role="status">{portraitError({ code: item.errorCode }, zh)}</p></article>)}
        {snapshot.registrations.map(row => <article key={row.registrationId}><strong>{row.title}</strong><span role="status"> · {statuses[row.status]}</span>{row.status === 'active' && !row.executionEligible ? <p>{portraitError({ code: row.restriction }, zh)}</p> : null}{row.errorCode ? <p>{t('厂商错误', 'Provider error')}: {row.errorCode}</p> : null}{row.remoteAssetId ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void run({ operation: 'refresh', registrationId: row.registrationId })}>{t('核对状态', 'Check status')}</button> : row.status === 'submission_unknown' ? <p>{t('创建结果未知，已停止自动创建。请在官方控制台核对。', 'Create outcome is unknown. Automatic creation stopped; check the official console.')}</p> : null}</article>)}
      </section>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  </ModalSurface>
}
