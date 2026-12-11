import { createHash } from 'node:crypto'
import type {
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5ProviderConnection,
} from './mediaConfigurationV5Contracts'

export const audioServiceMigrationId = (kind: string, source: string): string =>
  `service_${kind}_${createHash('sha256').update(source).digest('hex').slice(0, 32)}`

export type AudioServiceScopeMigration = Readonly<{
  catalog: ProviderConfigurationV5Catalog
  credentialCopies: readonly Readonly<{
    source: ProviderConfigurationV5ProviderConnection
    target: ProviderConfigurationV5ProviderConnection
  }>[]
}>

/** Preserve model IDs/defaults and existing connection IDs. Only the old shared
 * Bailian Audio connection needs a new Music connection and a credential copy.
 * Deterministic identities make failed publication/restart safe to retry. */
export const planAudioServiceScopeMigration = (catalog: ProviderConfigurationV5Catalog): AudioServiceScopeMigration => {
  const profiles = [...catalog.providerProfiles]
  let connections = [...catalog.providerConnections]
  let models = [...catalog.mediaModelConfigs]
  const credentialCopies: {
    source: ProviderConfigurationV5ProviderConnection
    target: ProviderConfigurationV5ProviderConnection
  }[] = []
  let changed = false
  for (const profile of catalog.providerProfiles) {
    if (profile.providerDefinitionId !== 'bailian' && profile.providerDefinitionId !== 'minimax') continue
    if (profile.providerDefinitionId === 'bailian') {
      for (const source of connections.filter(
        (item) => item.providerProfileId === profile.id && item.slotId === 'audio-generation',
      )) {
        const music = models.filter(
          (model) => model.providerConnectionId === source.id && model.adapterId === 'bailian.fun-music',
        )
        if (!music.length) continue
        // Never reuse an existing Music service: its URL/key may be different.
        // The migrated models must keep the original Audio transport identity.
        const targetProfileId = audioServiceMigrationId('profile', `${profile.id}:${source.id}:music`)
        let target = connections.find((item) => item.id === audioServiceMigrationId('connection', source.id))
        if (!target) {
          if (!profiles.some((item) => item.id === targetProfileId))
            profiles.push({ ...profile, id: targetProfileId, name: `${profile.name.slice(0, 180)} - Music` })
          target = {
            ...source,
            id: audioServiceMigrationId('connection', source.id),
            providerProfileId: targetProfileId,
            slotId: 'music-generation',
            credentialBindingId: audioServiceMigrationId('credential', source.credentialBindingId),
          }
          connections.push(target)
          credentialCopies.push({ source, target })
        }
        const targetId = target.id
        models = models.map((model) =>
          music.some((item) => item.id === model.id) ? { ...model, providerConnectionId: targetId } : model,
        )
        changed = true
      }
    }
    const own = connections.filter((item) => item.providerProfileId === profile.id)
    const service = (slot: string): string =>
      slot === 'text-generation' || slot === 'image-generation' ? 'language-image' : slot
    const groups = [...new Set(own.map((item) => service(item.slotId)))]
    // Separate audio services from older multi-service profiles, retaining the
    // original language/image instance (or Audio when absent) and all model IDs.
    if (groups.length < 2 || !groups.some((group) => group === 'audio-generation' || group === 'music-generation'))
      continue
    const retained = groups.includes('language-image')
      ? 'language-image'
      : groups.includes('audio-generation')
        ? 'audio-generation'
        : groups[0]!
    for (const group of groups.filter((item) => item !== retained)) {
      const profileId = audioServiceMigrationId('profile', `${profile.id}:${group}`)
      if (!profiles.some((item) => item.id === profileId)) {
        const suffix =
          group === 'music-generation'
            ? 'Music'
            : group === 'video-generation'
              ? 'Video'
              : group === 'audio-generation'
                ? profile.providerDefinitionId === 'minimax'
                  ? 'Speech'
                  : 'Audio'
                : 'Text / Image'
        profiles.push({ ...profile, id: profileId, name: `${profile.name.slice(0, 180)} - ${suffix}` })
      }
      connections = connections.map((item) =>
        item.providerProfileId === profile.id && service(item.slotId) === group
          ? { ...item, providerProfileId: profileId }
          : item,
      )
      changed = true
    }
  }
  return {
    catalog: changed
      ? { ...catalog, providerProfiles: profiles, providerConnections: connections, mediaModelConfigs: models }
      : catalog,
    credentialCopies,
  }
}
