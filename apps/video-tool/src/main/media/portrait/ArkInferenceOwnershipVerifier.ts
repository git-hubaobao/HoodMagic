import { createHash, timingSafeEqual } from 'node:crypto'
import type { ArkInferenceOwnershipProof, ArkPortraitServiceOptions } from './ArkPortraitService'
import type { ArkManagementTransport } from './ArkPortraitTransport'

const digest = (value: string) => createHash('sha256').update(value).digest()
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
/** Read-only official identity/key evidence; raw keys never leave this function or enter persisted receipts. */
export function createArkInferenceOwnershipVerifier(transport: ArkManagementTransport, now: () => Date = () => new Date()): NonNullable<ArkPortraitServiceOptions['verifyInferenceOwnership']> {
  const cache = new Map<string, { expires: number; proof: ArkInferenceOwnershipProof | undefined }>()
  const pending = new Map<string, Promise<ArkInferenceOwnershipProof | undefined>>()
  return async (connection, binding, credentials, context) => {
    if (!connection.inferenceConnectionId || connection.inferenceConnectionId !== binding.providerConnectionId || binding.providerDefinitionId !== 'volcengine' || typeof binding.credentials.apiKey !== 'string' || !binding.credentials.apiKey || binding.credentials.apiKey.length > 8192) return undefined
    const credentialFingerprint = digest(JSON.stringify(binding.credentials)).toString('hex')
    const key = digest(JSON.stringify([connection.managementScope, connection.projectName, binding.providerConnectionId, credentialFingerprint])).toString('hex')
    const cached = cache.get(key)
    if (!context?.fresh && cached && cached.expires > now().getTime()) return cached.proof
    const existing = pending.get(key)
    if (existing) return existing
    const target = Buffer.from(binding.credentials.apiKey), controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    const probe = async (): Promise<ArkInferenceOwnershipProof | undefined> => {
      const identity = await transport('GetCallerIdentity', {}, credentials, controller.signal)
      const accountId = Number.isSafeInteger(identity.AccountId) && Number(identity.AccountId) > 0 ? String(identity.AccountId) : undefined
      if (!accountId || !['Account', 'User', 'Role'].includes(String(identity.IdentityType)) || typeof identity.IdentityId !== 'string' || !identity.IdentityId || identity.IdentityId.length > 256 || typeof identity.Trn !== 'string' || identity.Trn.length > 1024 || !identity.Trn.startsWith(`trn:${identity.IdentityType === 'Role' ? 'sts' : 'iam'}::${accountId}:`)) return undefined
      let inspected = 0
      const seen = new Set<number>()
      for (let page = 1; page <= 3; page++) {
        controller.signal.throwIfAborted()
        const listed = await transport('ListApiKeys', { ProjectName: connection.projectName, Filter: { AllowAll: true }, PageNumber: page, PageSize: 100 }, credentials, controller.signal)
        if (!Array.isArray(listed.Items) || listed.Items.length > 100) return undefined
        for (const item of listed.Items) {
          controller.signal.throwIfAborted()
          if (!record(item) || !Number.isSafeInteger(item.Id) || Number(item.Id) <= 0 || seen.has(Number(item.Id)) || ++inspected > 200) return undefined
          seen.add(Number(item.Id))
          const raw = await transport('GetRawApiKey', { Id: item.Id, ProjectName: connection.projectName }, credentials, controller.signal)
          if (typeof raw.ApiKey !== 'string' || !raw.ApiKey || raw.ApiKey.length > 8192) return undefined
          const candidate = Buffer.from(raw.ApiKey)
          if (candidate.length === target.length && timingSafeEqual(candidate, target)) return { managementScope: connection.managementScope, projectName: connection.projectName, inferenceConnectionId: binding.providerConnectionId, credentialFingerprint, managementAccountId: accountId, source: 'official_account_response', verifiedAt: now().toISOString() }
        }
        if (listed.Items.length < 100) return undefined
      }
      return undefined
    }
    const aborted = new Promise<undefined>(resolve => controller.signal.addEventListener('abort', () => resolve(undefined), { once: true }))
    const work = Promise.race([probe().catch(() => undefined), aborted]).then(proof => {
      if (cache.size >= 100) cache.delete(cache.keys().next().value!)
      cache.set(key, { expires: now().getTime() + 15000, proof })
      return proof
    }).finally(() => { clearTimeout(timer); if (pending.get(key) === work) pending.delete(key) })
    pending.set(key, work)
    return work
  }
}
