/** Reviewed public endpoint identities. Main still owns DNS, credentials and transport. */
export const isBailianImageHost = (host: string): boolean =>
  ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'dashscope-us.aliyuncs.com'].includes(host) ||
  /^[a-z0-9-]+\.(cn-beijing|ap-southeast-1|us-east-1|eu-central-1|ap-northeast-1)\.maas\.aliyuncs\.com$/u.test(host)

export const isBailianOfficialHost = (host: string): boolean =>
  isBailianImageHost(host) || /^[a-z0-9-]+\.cn-hongkong\.maas\.aliyuncs\.com$/u.test(host)

export const isMiniMaxOfficialHost = (host: string): boolean =>
  ['api.minimax.cn', 'api.minimax.io', 'api.minimaxi.com'].includes(host)

export const isSafeOfficialServiceUrl = (url: URL): boolean =>
  url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.search && !url.hash

export const isVolcengineSpeechBaseUrl = (url: URL): boolean =>
  isSafeOfficialServiceUrl(url) && url.hostname === 'openspeech.bytedance.com' && /^\/+$/u.test(url.pathname)

export const isMiniMaxOfficialBaseUrl = (url: URL): boolean =>
  isSafeOfficialServiceUrl(url) && isMiniMaxOfficialHost(url.hostname) && ['', '/v1'].includes(url.pathname.replace(/\/+$/u, ''))

export const isBailianOfficialBaseUrl = (url: URL): boolean =>
  isSafeOfficialServiceUrl(url) && isBailianOfficialHost(url.hostname) &&
  ['', '/api/v1', '/compatible-mode/v1'].includes(url.pathname.replace(/\/+$/u, ''))

export const isBailianImageBaseUrl = (url: URL): boolean =>
  isSafeOfficialServiceUrl(url) && isBailianImageHost(url.hostname) &&
  ['', '/api/v1'].includes(url.pathname.replace(/\/+$/u, ''))

/** Speech, sound and Music currently share the reviewed Beijing DashScope root. */
export const isBailianAudioBaseUrl = (url: URL): boolean =>
  isSafeOfficialServiceUrl(url) &&
  (url.hostname === 'dashscope.aliyuncs.com' || /^[a-z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(url.hostname)) &&
  url.pathname.replace(/\/+$/u, '') === '/api/v1'

/** Derive a service root while preserving the user's workspace and region. Invalid/custom URLs are untouched. */
export const bailianServiceBaseUrl = (value: string, scopeId: string): string => {
  if (!['bailian.text', 'bailian.image', 'bailian.video', 'bailian.audio', 'bailian.music', 'bailian.hosted-speech'].includes(scopeId)) return value
  try {
    const url = new URL(value || 'https://dashscope.aliyuncs.com')
    if (!isBailianOfficialBaseUrl(url)) return value
    if (scopeId === 'bailian.hosted-speech') return url.hostname === 'dashscope.aliyuncs.com' ? url.origin + '/' : value
    url.pathname = scopeId === 'bailian.text' ? '/compatible-mode/v1' : '/api/v1'
    return url.toString()
  } catch { return value }
}

