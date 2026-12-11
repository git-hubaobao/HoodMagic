/** Presentation order only; provider/model identities and execution configuration stay untouched. */
export type ProviderOrderPreferences = {
  version: 1
  officialDefinitionIds: string[]
  officialInstallationIds: Record<string, string[]>
  customInstallationIds: string[]
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value)
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 1024 || value.some(item => !id(item)) || new Set(value).size !== value.length) throw new TypeError('Invalid provider order identities.')
  return [...value]
}
export function parseProviderOrderPreferences(value: unknown): ProviderOrderPreferences {
  if (!record(value) || value.version !== 1 || Object.keys(value).some(key => !['version', 'officialDefinitionIds', 'officialInstallationIds', 'customInstallationIds'].includes(key)) || !record(value.officialInstallationIds) || Object.keys(value.officialInstallationIds).length > 128) throw new TypeError('Invalid provider order preferences.')
  const entries = Object.entries(value.officialInstallationIds).map(([key, value]) => {
    if (!id(key)) throw new TypeError('Invalid official provider identity.')
    return [key, ids(value)] as const
  })
  const officialInstallationIds = Object.fromEntries(entries)
  const customInstallationIds = ids(value.customInstallationIds)
  const all = [...entries.flatMap(([, values]) => values), ...customInstallationIds]
  if (new Set(all).size !== all.length) throw new TypeError('Duplicate provider installation identity.')
  return { version: 1, officialDefinitionIds: ids(value.officialDefinitionIds), officialInstallationIds, customInstallationIds }
}
export function sanitizeProviderOrderPreferences(value: unknown): ProviderOrderPreferences | undefined {
  try { return value === undefined ? undefined : parseProviderOrderPreferences(value) } catch { return undefined }
}

type Installation = Readonly<{ id: string; providerDefinitionId: string; connectionKind?: 'official' | 'custom' }>
/** Called in Main against the latest catalog within the preference transaction. */
export function assertProviderOrderMembership(order: ProviderOrderPreferences, officialDefinitionIds: readonly string[], installations: readonly Installation[]): void {
  const official = new Set(officialDefinitionIds)
  const byId = new Map(installations.map(item => [item.id, item]))
  if (order.officialDefinitionIds.some(id => !official.has(id))) throw new TypeError('Unknown official provider in order.')
  for (const [definitionId, ids] of Object.entries(order.officialInstallationIds)) {
    if (!official.has(definitionId)) throw new TypeError('Unknown official provider group.')
    for (const id of ids) {
      const item = byId.get(id)
      if (!item || item.connectionKind !== 'official' || item.providerDefinitionId !== definitionId) throw new TypeError('Provider order cannot move an installation across groups.')
    }
  }
  for (const id of order.customInstallationIds) {
    const item = byId.get(id)
    if (!item || item.connectionKind === 'official') throw new TypeError('Provider order cannot move an installation across groups.')
  }
}

export function orderedIds(currentIds: readonly string[], preferred: readonly string[] = []): string[] {
  const current = new Set(currentIds)
  return [...preferred.filter(id => current.has(id)), ...currentIds.filter(id => !preferred.includes(id))]
}
/** Deleted IDs disappear from the projection; newly created entries append in their own group. */
export function projectProviderOrder(order: ProviderOrderPreferences | undefined, officialDefinitionIds: readonly string[], installations: readonly Installation[]): ProviderOrderPreferences {
  return { version: 1, officialDefinitionIds: orderedIds(officialDefinitionIds, order?.officialDefinitionIds),
    officialInstallationIds: Object.fromEntries(officialDefinitionIds.map(definition => [definition, orderedIds(installations.filter(item => item.connectionKind === 'official' && item.providerDefinitionId === definition).map(item => item.id), order?.officialInstallationIds[definition])])),
    customInstallationIds: orderedIds(installations.filter(item => item.connectionKind !== 'official').map(item => item.id), order?.customInstallationIds) }
}
