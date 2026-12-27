import { canvasPlugins, type PluginDocument, type PluginId } from '../../shared/plugins/catalog'

/** Only the static native registry can identify a plugin. Neither a document
 * nor an enabled ID is authority to load a new implementation. */
export function pluginAvailability(pluginId: unknown, enabled: readonly PluginId[]) {
  const native = canvasPlugins.find(entry => entry.pluginId === pluginId)
  if (!native) return 'unknown'
  return enabled.includes(native.pluginId) ? 'available' : 'unavailable'
}

function validCatalog(pluginId: PluginId, documents: readonly PluginDocument[]) {
  const ids = new Set<string>()
  for (const doc of documents) {
    if (doc.pluginId !== pluginId || typeof doc.id !== 'string' || !doc.id.trim() || ids.has(doc.id) ||
        typeof doc.title !== 'string' || typeof doc.attachable !== 'boolean' ||
        !Number.isSafeInteger(doc.revision) || doc.revision < (pluginId === 'director' || pluginId === 'animation' || pluginId === 'photocraft' ? 1 : 0)) return false
    ids.add(doc.id)
  }
  return true
}

/** Read-only toolbox projection, never an archive inventory or a write grant.
 * A failed native listing is not evidence that the plugin has no originals.
 * Keep project/board ownership checks outside this per-plugin boundary. */
export async function collectPluginAvailability(
  enabled: readonly PluginId[],
  readDocuments: (pluginId: PluginId) => Promise<readonly PluginDocument[]>,
) {
  const listings = await Promise.all(canvasPlugins.map(async ({ pluginId }) => {
    if (pluginAvailability(pluginId, enabled) !== 'available') return undefined
    try {
      const docs = await readDocuments(pluginId)
      return Array.isArray(docs) && validCatalog(pluginId, docs) ? docs : undefined
    } catch {
      // Do not publish native exceptions, paths or a partial catalog. Refresh retries the read.
      return undefined
    }
  }))
  const available: PluginId[] = []
  const unavailable: PluginId[] = []
  const documents: PluginDocument[] = []
  for (const [index, { pluginId }] of canvasPlugins.entries()) {
    const docs = listings[index]
    if (!docs) {
      unavailable.push(pluginId)
      continue
    }
    available.push(pluginId)
    for (const doc of docs) documents.push(doc)
  }
  return { available, unavailable, documents }
}
