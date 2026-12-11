import { createHash } from 'node:crypto'
import type { ArkPortraitServiceOptions, ArkWritableGroupProof } from './ArkPortraitService'
import type { ArkManagementTransport } from './ArkPortraitTransport'

const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
/** Official guide: management APIs expose only this account's groups. IAM root
 * has full account-resource permission. A User/Role read result proves no write
 * permission and remains unknown. Neither saved booleans nor Active suffice.
 * Sources: ark /docs/guide-preview, /docs/use-iam-to-manage-permissions;
 * STS GetCallerIdentity. This recognizes configured identities; it does not
 * recommend creating or switching to root credentials. */
export function createArkPortraitGroupOwnershipVerifier(transport: ArkManagementTransport, now: () => Date = () => new Date()): NonNullable<ArkPortraitServiceOptions['verifyWritableGroup']> {
  const identities = new Map<string, { expires: number; root: boolean }>()
  const identityPending = new Map<string, Promise<boolean>>()
  const groups = new Map<string, { expires: number; proof: ArkWritableGroupProof | undefined }>()
  const pending = new Map<string, Promise<ArkWritableGroupProof | undefined>>()
  const boundedSet = <T>(map: Map<string, T>, key: string, value: T) => { if (map.size >= 100) map.delete(map.keys().next().value!); map.set(key, value) }
  return async (connection, groupId, credentials, context) => {
    const scope = fingerprint([credentials, 'cn-beijing', connection.projectName])
    if (connection.region !== 'cn-beijing' || connection.managementScope !== scope || !groupId || groupId.length > 240) return undefined
    const timeoutMs = Math.min(15000, context?.timeoutMs ?? 15000)
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return undefined
    const key = fingerprint([connection.id, scope, groupId]), cached = groups.get(key)
    if (!context?.fresh && cached && cached.expires > now().getTime()) return cached.proof
    const workKey = `${key}:${context?.fresh ? 'fresh' : 'view'}`
    if (pending.has(workKey)) return pending.get(workKey)
    // Bound simultaneous remote probes and the whole identity+group operation.
    if (pending.size >= 4) return undefined
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs)
    const probe = async (): Promise<ArkWritableGroupProof | undefined> => {
      const identityKey = `${scope}:${context?.fresh ? 'fresh' : 'view'}`
      const prior = identities.get(scope)
      let isRoot = !context?.fresh && prior && prior.expires > now().getTime() ? prior.root : undefined
      if (isRoot === undefined) {
        let identity = identityPending.get(identityKey)
        if (!identity) {
          const identityAborted = new Promise<Record<string, unknown>>(resolve => controller.signal.addEventListener('abort', () => resolve({}), { once: true }))
          identity = Promise.race([transport('GetCallerIdentity', {}, credentials, controller.signal), identityAborted]).then(value => {
            const account = Number.isSafeInteger(value.AccountId) && Number(value.AccountId) > 0 ? String(value.AccountId) : undefined
            const root = !!account && value.IdentityType === 'Account' && value.IdentityId === account && value.Trn === `trn:iam::${account}:root`
            if (!controller.signal.aborted) boundedSet(identities, scope, { expires: now().getTime() + 15000, root })
            return root
          }).catch(() => false).finally(() => { identityPending.delete(identityKey) })
          identityPending.set(identityKey, identity)
        }
        isRoot = await identity
      }
      controller.signal.throwIfAborted()
      if (!isRoot) return undefined
      const group = await transport('GetAssetGroup', { Id: groupId, ProjectName: connection.projectName }, credentials, controller.signal)
      controller.signal.throwIfAborted()
      if (group.Id !== groupId || group.ProjectName !== connection.projectName || group.GroupType !== 'LivenessFace') return undefined
      return { connectionId: connection.id, managementScope: scope, projectName: connection.projectName, groupId, source: 'official_permission_response', verifiedAt: now().toISOString() }
    }
    const aborted = new Promise<undefined>(resolve => controller.signal.addEventListener('abort', () => resolve(undefined), { once: true }))
    const work = Promise.race([probe().catch(() => undefined), aborted]).then(proof => {
      boundedSet(groups, key, { expires: now().getTime() + 15000, proof })
      return proof
    }).finally(() => { clearTimeout(timer); pending.delete(workKey) })
    pending.set(workKey, work)
    return work
  }
}
