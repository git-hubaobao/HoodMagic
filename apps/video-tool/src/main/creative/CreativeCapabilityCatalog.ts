import type { RuntimeToolDefinition } from './runtime/contracts'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'

/** One input's frozen catalog. Only explicit selection loads complete schemas. */
export function creativeCapabilityCatalog(definitions: readonly RuntimeToolDefinition[], moduleFor: (name: string) => string | undefined) {
  return definitions.map(tool => ({
    name: tool.name,
    kind: tool.capability?.kind ?? 'native',
    module: moduleFor(tool.name) ?? (tool.capability?.kind === 'skill' ? 'skill' : tool.capability?.kind === 'mcp' ? 'mcp' : 'host'),
    description: tool.description.slice(0, 400),
    version: tool.capability?.version ?? tool.contractVersion ?? NATIVE_TOOL_CONTRACT_VERSION,
    schemaHash: tool.capability?.schemaHash ?? tool.schemaHash ?? creativeFingerprint({ input: tool.parameters, output: tool.outputSchema ?? {} }),
    ...(tool.capability?.installationId ? { installationId: tool.capability.installationId } : {}),
  })).sort((a, b) => a.name.localeCompare(b.name))
}

export function creativeCapabilityPage(definitions: readonly RuntimeToolDefinition[], moduleFor: (name: string) => string | undefined, args: Record<string, unknown>) {
  const catalog = creativeCapabilityCatalog(definitions, moduleFor), catalogHash = creativeFingerprint(catalog)
  const limit = Number(args.limit ?? 25), query = String(args.query ?? '').trim().toLowerCase(), after = String(args.after ?? '')
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || query.length > 200 || after.length > 100 || args.kind !== undefined && !['native', 'skill', 'mcp'].includes(String(args.kind))) throw new KnownToolRejectionError('capability_page_invalid', 'Read a bounded capability page using its exact returned cursor.')
  if (args.expectedCatalogHash !== undefined && args.expectedCatalogHash !== catalogHash || after && args.expectedCatalogHash === undefined) throw new KnownToolRejectionError('capability_catalog_changed', 'The capability catalog changed. Restart its pages with the original input catalog.')
  const matches = catalog.filter(tool => (!args.kind || args.kind === tool.kind) && (!query || `${tool.name} ${tool.module} ${tool.description}`.toLowerCase().includes(query)))
  const remaining = matches.filter(tool => !after || tool.name.localeCompare(after) > 0), items = remaining.slice(0, limit), hasMore = remaining.length > items.length
  return { catalogHash, items, total: matches.length, hasMore, ...(hasMore ? { nextAfter: items.at(-1)!.name } : {}) }
}
