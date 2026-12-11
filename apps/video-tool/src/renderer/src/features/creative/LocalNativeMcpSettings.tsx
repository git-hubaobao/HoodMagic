import { useCallback, useEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeProject } from '../../../../shared/creative/contracts'
import type { NativeMcpClientCreated, NativeMcpMutation, NativeMcpStatus } from '../../../../shared/nativeTools/mcp'
import { FormSelect } from '../../components/FormSelect'
import { useSettingsDraftStatus } from '../../components/settings/SettingsDraftContext'
import { creativeErrorMessage } from './creativeErrorMessage'

/** One region in the existing Extensions settings. Credentials are shown only for the deliberate create/recover action. */
export function LocalNativeMcpSettings({ api, language, projects }: Readonly<{ api: CreativeApi; language: 'zh' | 'en'; projects: readonly CreativeProject[] }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [status, setStatus] = useState<NativeMcpStatus>(), [port, setPort] = useState('32177'), [name, setName] = useState(''), [projectId, setProjectId] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), [created, setCreated] = useState<NativeMcpClientCreated>(), [unknown, setUnknown] = useState<NativeMcpMutation>()
  const epoch = useRef(0)
  const dirty = !!name || !!projectId || !!status && port !== String(status.port)
  useSettingsDraftStatus('creative-local-native-mcp', dirty, busy || !!unknown)
  const refresh = useCallback(async () => {
    const captured = epoch.current, response = await api.creative({ type: 'localMcpStatus' }), value = response.result as NativeMcpStatus
    if (captured !== epoch.current) return
    setStatus(value); setPort(String(value.port))
  }, [api])
  useEffect(() => { epoch.current++; let live = true; void refresh().catch(cause => { if (live) setError(cause) }); return () => { live = false; epoch.current++ } }, [refresh])
  const perform = async (request: NativeMcpMutation) => {
    if (busy || unknown) return
    const captured = epoch.current
    setBusy(true); setError(undefined)
    try {
      const response = await api.creative(request)
      if (captured !== epoch.current) return
      if (request.type === 'localMcpCreateClient') { setCreated(response.result as NativeMcpClientCreated); setName(''); setProjectId('') }
      await refresh()
    } catch (cause) { if (captured === epoch.current) { setUnknown(request); setError(cause) } }
    finally { if (captured === epoch.current) setBusy(false) }
  }
  const inspect = async () => {
    if (busy || !unknown) return
    const captured = epoch.current
    setBusy(true); setError(undefined)
    try {
      const response = await api.creative({ type: 'localMcpInspect', request: unknown })
      if (captured !== epoch.current) return
      const value = response.result as { state: 'committed' | 'not_found'; status?: NativeMcpStatus; created?: NativeMcpClientCreated }
      if (value.state !== 'committed') { setError(new Error('native_mcp_receipt_not_found')); return }
      if (value.status) { setStatus(value.status); setPort(String(value.status.port)) }
      if (value.created) { setCreated(value.created); setName(''); setProjectId('') }
      setUnknown(undefined)
    } catch (cause) { if (captured === epoch.current) setError(cause) }
    finally { if (captured === epoch.current) setBusy(false) }
  }
  const validPort = /^\d{1,5}$/.test(port) && (Number(port) === 0 || Number(port) >= 1024 && Number(port) <= 65535)
  const unavailable = busy || !!unknown
  return <section className="creative-local-native-mcp" aria-label={c('本机 MCP 接口', 'Local MCP endpoint')}>
    <h3>{c('本机 MCP 接口', 'Local MCP endpoint')}</h3>
    <p role="status" data-native-mcp-state={status?.listening ? 'listening' : status?.enabled ? 'unavailable' : 'disabled'}>{status?.listening ? c('已启用 · 仅本机', 'Enabled · loopback only') : status?.enabled ? c('已配置，当前未监听', 'Configured; not listening') : c('已关闭', 'Disabled')}{status?.endpoint ? ` · ${status.endpoint}` : ''}</p>
    {status?.error === 'bind_failed' ? <p role="alert">{c('本机端口不可用。请关闭接口，选择其他端口后重新启用。', 'The local port is unavailable. Disable the endpoint, choose another port, then enable it again.')}</p> : null}
    <label>{c('本机端口', 'Local port')}<input aria-label={c('本机端口', 'Local port')} inputMode="numeric" value={port} disabled={unavailable} onChange={event => setPort(event.target.value)} /></label>
    <div className="creative-settings-actions"><button type="button" disabled={unavailable || !status || !validPort} onClick={() => { if (status) void perform({ type: 'localMcpConfigure', operationId: crypto.randomUUID(), expectedRevision: status.revision, enabled: !status.enabled, port: Number(port) }) }}>{status?.enabled ? c('关闭本机接口', 'Disable local endpoint') : c('启用本机接口', 'Enable local endpoint')}</button><button type="button" disabled={busy} onClick={() => { setError(undefined); void refresh().catch(setError) }}>{c('读取接口状态', 'Read endpoint status')}</button></div>
    <details className="creative-advanced"><summary>{c('客户端授权', 'Client grants')}</summary>
      <label>{c('客户端名称', 'Client name')}<input value={name} maxLength={200} disabled={unavailable} onChange={event => setName(event.target.value)} /></label>
      <label>{c('所属项目', 'Bound project')}<FormSelect aria-label={c('所属项目', 'Bound project')} value={projectId} disabled={unavailable} onChange={event => setProjectId(event.target.value)}><option value="">{c('选择项目', 'Choose project')}</option>{projects.filter(project => project.value.lifecycle === 'active').map(project => <option key={project.id} value={project.id}>{project.value.title}</option>)}</FormSelect></label>
      <button type="button" disabled={unavailable || !name.trim() || !projects.some(project => project.id === projectId && project.value.lifecycle === 'active')} onClick={() => { void perform({ type: 'localMcpCreateClient', operationId: crypto.randomUUID(), name: name.trim(), projectId }) }}>{c('创建客户端及独立会话', 'Create client and independent conversation')}</button>
      {status?.clients.filter(client => !client.revoked).map(client => <article key={client.clientId}><strong>{client.name}</strong><p>{projects.find(project => project.id === client.projectId)?.value.title ?? client.projectId} · {client.connectedSessions ? c('已连接', 'Connected') : c('未连接', 'Disconnected')}</p><small>{c('会话', 'Conversation')}: {client.sessionId}</small><button type="button" disabled={unavailable} onClick={() => { setCreated(undefined); void perform({ type: 'localMcpRevokeClient', operationId: crypto.randomUUID(), id: client.clientId, expectedRevision: client.revision }) }}>{c('撤销客户端', 'Revoke client')}</button></article>)}
    </details>
    {created ? <div className="creative-native-mcp-credential"><strong>{c('连接凭据', 'Connection credential')} · {created.client.name}</strong><label>Bearer token<input type="password" readOnly value={created.token} autoComplete="off" /></label><div className="creative-settings-actions"><button type="button" onClick={() => { void navigator.clipboard.writeText(created.token).catch(setError) }}>{c('复制令牌', 'Copy token')}</button><button type="button" onClick={() => setCreated(undefined)}>{c('收起凭据', 'Dismiss credential')}</button></div><details><summary>{c('连接方式与范围', 'Connection method and scope')}</summary><p>{c('在客户端显式配置本机地址和 Bearer 令牌。这是 HoodMagic 本机连接方式；不提供 OAuth 授权发现。', 'Explicitly configure the loopback endpoint and Bearer token in your client. This is the HoodMagic local connection method; OAuth authorization discovery is unavailable.')}</p><p>{created.endpoint ?? c('先启用本机接口以取得地址。', 'Enable the local endpoint to obtain its address.')}</p><p>{c('写工具使用 _meta["hoodmagic/operationToken"] 固定原操作；断线后使用 mcp_operation_read 核对，不自动重发。', 'Write tools use _meta["hoodmagic/operationToken"] to fix the original operation. After disconnect, use mcp_operation_read to inspect it without resubmitting.')}</p></details></div> : null}
    {unknown ? <div role="status"><p>{c('本机设置回执待核对，保留原操作。', 'The local settings receipt needs checking; the original operation is retained.')}</p><button type="button" disabled={busy} onClick={() => { void inspect() }}>{c('读取原操作结果', 'Read original operation result')}</button></div> : null}
    {error ? <p role="alert">{error instanceof Error && error.message === 'native_mcp_receipt_not_found' ? c('尚未找到原回执。保留当前输入，稍后再核对。', 'The original receipt was not found. Keep the current input and inspect again later.') : creativeErrorMessage(error, language)}</p> : null}
  </section>
}
