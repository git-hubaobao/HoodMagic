import { createHash, createHmac } from 'node:crypto'

export type ArkManagementAction = 'CreateAsset' | 'GetAsset' | 'ListAssetGroups' | 'GetAssetGroup' | 'CreateVisualValidateSession' | 'GetVisualValidateResult' | 'GetCallerIdentity' | 'ListApiKeys' | 'GetRawApiKey'
export type ArkManagementCredentials = { accessKeyId: string; secretAccessKey: string }
export type ArkManagementTransport = (action: ArkManagementAction, body: Record<string, unknown>, credentials: ArkManagementCredentials, signal?: AbortSignal) => Promise<Record<string, unknown>>
const hash = (input: string) => createHash('sha256').update(input).digest('hex')
const hmac = (key: string | Buffer, value: string) => createHmac('sha256', key).update(value).digest()
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export class ArkPortraitError extends Error { constructor(readonly code: string, readonly definitive = false) { super(code) } }
export const safeArkCode = (value: unknown): string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,100}$/u.test(value) ? value : 'provider_failure'
/** Fixed official host and action allowlist. No credentials, URLs or raw payload enter diagnostics. */
export function createArkPortraitTransport(fetchImpl: typeof fetch, now: () => Date = () => new Date()): ArkManagementTransport {
  return async (action, value, credentials, signal) => {
    if (!['CreateAsset', 'GetAsset', 'ListAssetGroups', 'GetAssetGroup', 'CreateVisualValidateSession', 'GetVisualValidateResult', 'GetCallerIdentity', 'ListApiKeys', 'GetRawApiKey'].includes(action)) throw new ArkPortraitError('ark_portrait_action_invalid')
    const identity = action === 'GetCallerIdentity', keys = action === 'ListApiKeys' || action === 'GetRawApiKey'
    if (identity && Object.keys(value).length) throw new ArkPortraitError('ark_portrait_invalid_input')
    if (keys) {
      if (typeof value.ProjectName !== 'string' || !value.ProjectName.trim() || value.ProjectName.length > 100) throw new ArkPortraitError('ark_portrait_invalid_input')
      const allowed = action === 'ListApiKeys' ? ['ProjectName', 'Filter', 'PageNumber', 'PageSize'] : ['ProjectName', 'Id']
      if (Object.keys(value).some(key => !allowed.includes(key))) throw new ArkPortraitError('ark_portrait_invalid_input')
      if (action === 'ListApiKeys' ? !record(value.Filter) || Object.keys(value.Filter).length !== 1 || value.Filter.AllowAll !== true || !Number.isSafeInteger(value.PageNumber) || Number(value.PageNumber) < 1 || Number(value.PageNumber) > 3 || value.PageSize !== 100 : !Number.isSafeInteger(value.Id) || Number(value.Id) <= 0) throw new ArkPortraitError('ark_portrait_invalid_input')
    }
    const host = identity ? 'sts.volcengineapi.com' : keys ? 'open.volcengineapi.com' : 'ark.cn-beijing.volcengineapi.com'
    const service = identity ? 'sts' : 'ark', method = identity ? 'GET' : 'POST'
    const query = `Action=${action}&Version=${identity ? '2018-01-01' : '2024-01-01'}`, body = identity ? '' : JSON.stringify(value)
    const date = now().toISOString().replace(/[:-]|\.\d{3}/gu, ''), day = date.slice(0, 8), payload = hash(body)
    const signed = identity ? 'host;x-date' : 'content-type;host;x-content-sha256;x-date'
    const canonicalHeaders = identity ? `host:${host}\nx-date:${date}\n` : `content-type:application/json\nhost:${host}\nx-content-sha256:${payload}\nx-date:${date}\n`
    const canonical = `${method}\n/\n${query}\n${canonicalHeaders}\n${signed}\n${payload}`
    const scope = `${day}/cn-beijing/${service}/request`
    const key = hmac(hmac(hmac(hmac(credentials.secretAccessKey, day), 'cn-beijing'), service), 'request')
    const signature = hmac(key, `HMAC-SHA256\n${date}\n${scope}\n${hash(canonical)}`).toString('hex')
    let response: Response
    try { response = await fetchImpl(`https://${host}/?${query}`, { method, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000), ...(!identity ? { body } : {}), headers: { ...(!identity ? { 'content-type': 'application/json', 'x-content-sha256': payload } : {}), 'x-date': date, Authorization: `HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` } }) }
    catch { throw new ArkPortraitError('ark_portrait_transport_unknown') }
    if (!response.ok) throw new ArkPortraitError(response.status === 401 || response.status === 403 ? 'ark_portrait_permission_denied' : 'ark_portrait_http_failed', response.status >= 400 && response.status < 500)
    const reader = response.body?.getReader(); if (!reader) throw new ArkPortraitError('ark_portrait_response_invalid')
    const chunks: Uint8Array[] = []; let size = 0
    try { for (;;) { const item = await reader.read(); if (item.done) break; size += item.value.byteLength; if (size > 2 * 1024 * 1024) throw new ArkPortraitError('ark_portrait_response_invalid'); chunks.push(item.value) } }
    finally { await reader.cancel().catch(() => {}) }
    let parsed: unknown
    try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new ArkPortraitError('ark_portrait_response_invalid') }
    if (!record(parsed)) throw new ArkPortraitError('ark_portrait_response_invalid')
    if (record(parsed.ResponseMetadata) && record(parsed.ResponseMetadata.Error)) throw new ArkPortraitError(`ark_portrait_${safeArkCode(parsed.ResponseMetadata.Error.Code)}`, true)
    if (!record(parsed.Result)) throw new ArkPortraitError('ark_portrait_response_invalid')
    return parsed.Result
  }
}
