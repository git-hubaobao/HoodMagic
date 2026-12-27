import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { creativeCapabilityCatalog, creativeCapabilityPage } from './CreativeCapabilityCatalog'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { nativeToolModule } from './tools/NativeModuleCatalog'
import type { RuntimeToolDefinition } from './runtime/contracts'

const proofs: Record<string, unknown>[] = []
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/capability-catalog')
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 8 ? 'Passed' : 'Failed', expectedProofs: 8, actualProofs: proofs.length,
    boundary: 'Actual production Main pure catalog/page functions and native module mapping with deterministic frozen definitions. No tool authorization, tool execution, model request, Electron process or package UI was performed.', proofs }, null, 2) + '\n', { flag: 'wx' })
})
const definition = (name: string, kind: 'native' | 'skill' | 'mcp' = 'native'): RuntimeToolDefinition => ({
  name, description: `${kind} capability to inspect the exact original native work.`,
  parameters: { type: 'object', properties: { exactPrivateSchemaField: { type: 'string' } }, required: ['exactPrivateSchemaField'], additionalProperties: false },
  outputSchema: { type: 'object', properties: { privateOutputField: { type: 'string' } } },
  ...(kind === 'native' ? {} : { capability: { kind, installationId: `${kind}-frozen-installation`, installationRevision: 7, version: `${kind}-version-7`, schemaHash: `${kind}-pinned-schema-hash` } }),
})

describe('Autonomy R2 bounded unified capability discovery', () => {
  it('discovers native, Skill and outgoing MCP identities in one schema-free catalog without modifying frozen definitions', () => {
    const definitions = [definition('mcp_original_tool', 'mcp'), definition('canvas_read'), definition('skill_original_reader', 'skill')]
    const frozen = structuredClone(definitions), items = creativeCapabilityCatalog(definitions, nativeToolModule)
    expect(items.map(item => [item.name, item.kind, item.module])).toEqual([
      ['canvas_read', 'native', 'canvas'], ['mcp_original_tool', 'mcp', 'mcp'], ['skill_original_reader', 'skill', 'skill'],
    ])
    expect(items[0]).toMatchObject({ version: NATIVE_TOOL_CONTRACT_VERSION, schemaHash: creativeFingerprint({ input: definitions[1]!.parameters, output: definitions[1]!.outputSchema }) })
    expect(items[1]).toMatchObject({ version: 'mcp-version-7', schemaHash: 'mcp-pinned-schema-hash', installationId: 'mcp-frozen-installation' })
    expect(items[2]).toMatchObject({ version: 'skill-version-7', schemaHash: 'skill-pinned-schema-hash', installationId: 'skill-frozen-installation' })
    expect(JSON.stringify(items)).not.toMatch(/exactPrivateSchemaField|privateOutputField|parameters|outputSchema/u)
    expect(definitions).toEqual(frozen)
    proofs.push({ id: 'unified-discovery-with-pinned-identities-without-schema-or-execution', items })
  })
  it('walks all bounded pages exactly once using returned cursors and one catalog hash, independently of definition order', () => {
    const definitions = Array.from({ length: 113 }, (_, i) => definition(`canvas_work_${String(i).padStart(3, '0')}`)).reverse()
    const names: string[] = [], pages: { count: number; hash: string; cursor?: string }[] = []
    let after: string | undefined, expectedCatalogHash: string | undefined
    for (let i = 0; i < 20; i++) {
      const page = creativeCapabilityPage(definitions, nativeToolModule, { limit: 7, ...(after ? { after, expectedCatalogHash } : {}) })
      expect(page.items.length).toBeLessThanOrEqual(7)
      if (expectedCatalogHash) expect(page.catalogHash).toBe(expectedCatalogHash)
      expectedCatalogHash = page.catalogHash; names.push(...page.items.map(item => item.name)); pages.push({ count: page.items.length, hash: page.catalogHash, ...(page.nextAfter ? { cursor: page.nextAfter } : {}) })
      if (!page.hasMore) { expect(page.nextAfter).toBeUndefined(); break }
      expect(page.nextAfter).toBe(page.items.at(-1)!.name); after = page.nextAfter
    }
    expect(names).toHaveLength(113); expect(new Set(names).size).toBe(113)
    expect(names).toEqual([...definitions.map(item => item.name)].sort((a, b) => a.localeCompare(b)))
    expect(creativeCapabilityPage([...definitions].reverse(), nativeToolModule, { limit: 7 }).catalogHash).toBe(expectedCatalogHash)
    proofs.push({ id: 'exact-once-keyset-pagination-and-order-stable-hash', pages, total: names.length })
  })
  it('applies case-insensitive query and explicit kind to the same frozen full catalog with accurate filtered totals', () => {
    const definitions = [definition('canvas_read'), { ...definition('skill_colour_read', 'skill'), description: 'Inspect BLUE product constraint' }, definition('mcp_blue_remote', 'mcp')]
    const all = creativeCapabilityPage(definitions, nativeToolModule, {}), query = creativeCapabilityPage(definitions, nativeToolModule, { query: '  bLuE ', limit: 1 })
    expect(query.total).toBe(2); expect(query.items).toHaveLength(1); expect(query.hasMore).toBe(true)
    const tail = creativeCapabilityPage(definitions, nativeToolModule, { query: 'blue', limit: 1, after: query.nextAfter, expectedCatalogHash: query.catalogHash })
    expect(tail.items).toHaveLength(1); expect(tail.hasMore).toBe(false)
    const kind = creativeCapabilityPage(definitions, nativeToolModule, { query: 'blue', kind: 'skill' })
    expect(kind.items.map(item => item.name)).toEqual(['skill_colour_read']); expect(kind.total).toBe(1)
    expect([query.catalogHash, tail.catalogHash, kind.catalogHash]).toEqual([all.catalogHash, all.catalogHash, all.catalogHash])
    expect(creativeCapabilityPage(definitions, nativeToolModule, { query: 'absent-query' })).toMatchObject({ items: [], total: 0, hasMore: false })
    proofs.push({ id: 'query-kind-and-total-with-one-frozen-catalog', query, tail, kind })
  })
  it('refuses stale or absent continuation hashes and any first-page hash from a different frozen schema', () => {
    const definitions = [definition('canvas_a'), definition('canvas_b')], first = creativeCapabilityPage(definitions, nativeToolModule, { limit: 1 })
    const changed = definitions.map((tool, index) => index ? { ...tool, parameters: { type: 'object', properties: { changedRealSchema: { type: 'boolean' } } } } : tool)
    const attempt = (args: Record<string, unknown>, defs = definitions) => { try { creativeCapabilityPage(defs, nativeToolModule, args); throw Error('accepted changed catalog') } catch (error) { expect(error).toBeInstanceOf(KnownToolRejectionError); expect((error as KnownToolRejectionError).code).toBe('capability_catalog_changed') } }
    attempt({ after: first.nextAfter })
    attempt({ after: first.nextAfter, expectedCatalogHash: first.catalogHash }, changed)
    attempt({ expectedCatalogHash: 'forged-hash' })
    expect(creativeCapabilityPage(changed, nativeToolModule, {}).catalogHash).not.toBe(first.catalogHash)
    proofs.push({ id: 'stale-schema-and-missing-hash-do-not-silently-continue', originalHash: first.catalogHash, changedHash: creativeCapabilityPage(changed, nativeToolModule, {}).catalogHash })
  })
  it('rejects unbounded or malformed pages with trusted known-not-executed diagnostics', () => {
    const invalid = [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { limit: Number.NaN }, { query: 'q'.repeat(201) }, { after: 'x'.repeat(101) }, { kind: 'plugin' }]
    for (const args of invalid) {
      try { creativeCapabilityPage([definition('canvas_read')], nativeToolModule, args); throw Error('accepted malformed page') } catch (error) {
        expect(error).toBeInstanceOf(KnownToolRejectionError); expect(error).toMatchObject({ code: 'capability_page_invalid', outcome: 'not_executed' })
      }
    }
    proofs.push({ id: 'bounded-query-page-and-kind-diagnostics', refusedCases: invalid.length })
  })
  it('changes catalog identity when installation or pinned schema facts change while preserving full-schema isolation', () => {
    const original = definition('mcp_original_tool', 'mcp'), baseline = creativeCapabilityPage([original], nativeToolModule, {})
    for (const capability of [{ ...original.capability!, installationId: 'mcp-different-installation' }, { ...original.capability!, version: 'mcp-version-8' }, { ...original.capability!, schemaHash: 'new-pinned-schema-hash' }]) {
      const current = creativeCapabilityPage([{ ...original, capability }], nativeToolModule, {})
      expect(current.catalogHash).not.toBe(baseline.catalogHash)
      expect(JSON.stringify(current)).not.toContain('exactPrivateSchemaField')
    }
    proofs.push({ id: 'pinned-installation-version-and-schema-change-catalog-identity', baseline })
  })
  it('honors exact known native module mappings and leaves unknown host capabilities discoverable', () => {
    const items = creativeCapabilityCatalog(['chat_read', 'photocraft_read', 'storyboard_read', 'director_read', 'animation_read', 'library_list', 'template_list', 'project_canvas_list', 'project_publish_canvas', 'future_main_tool'].map(name => definition(name)), nativeToolModule)
    expect(Object.fromEntries(items.map(item => [item.name, item.module]))).toEqual({ animation_read: 'animation', chat_read: 'host', photocraft_read: 'photocraft', director_read: 'director', future_main_tool: 'host', library_list: 'assets', project_canvas_list: 'assets', project_publish_canvas: 'assets', storyboard_read: 'storyboard', template_list: 'assets' })
    expect(nativeToolModule('chat_read')).toBeUndefined()
    expect(nativeToolModule('unrecognized_canvas_suffix')).toBeUndefined()
    proofs.push({ id: 'explicit-module-mapping-with-discoverable-host-fallback', items })
  })
  it('caps only the discovery description and keeps a deterministic empty-catalog hash', () => {
    const description = 'Original visible discovery information. '.repeat(40), tool = { ...definition('canvas_read'), description }
    const items = creativeCapabilityCatalog([tool], nativeToolModule)
    expect(items[0]!.description).toBe(description.slice(0, 400)); expect(tool.description).toBe(description)
    const page = creativeCapabilityPage([], nativeToolModule, {})
    expect(page).toEqual({ catalogHash: creativeFingerprint([]), items: [], total: 0, hasMore: false })
    proofs.push({ id: 'description-bounded-without-mutating-schema-and-empty-catalog', descriptionLength: items[0]!.description.length, page })
  })
})
