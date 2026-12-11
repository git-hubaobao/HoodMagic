/** Synthetic signing is accepted only for the fixed official management endpoints. */
export function isProviderChainSyntheticArkAuth(url: URL, authorization: string): boolean {
  const service = url.hostname === 'sts.volcengineapi.com' ? 'sts' :
    ['open.volcengineapi.com', 'ark.cn-beijing.volcengineapi.com'].includes(url.hostname) ? 'ark' : undefined
  if (!service || url.protocol !== 'https:' || url.port || url.username || url.password || url.pathname !== '/') return false
  return new RegExp(`^HMAC-SHA256 Credential=provider-chain-synthetic-[a-z0-9-]+/[0-9]{8}/cn-beijing/${service}/request, SignedHeaders=(?:host;x-date|content-type;host;x-content-sha256;x-date), Signature=[a-f0-9]{64}$`, 'u').test(authorization)
}
