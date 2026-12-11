import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CreativeRecord, CreativeRequest, CreativeSnapshot } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeObjectLinker, CreativeProjectObjectLinks, loadCreativeObjectChoices } from './CreativeProjectObjectLinks'

const link = (patch: Record<string, unknown> = {}): CreativeRecord => ({ id: 'native-link', kind: 'link', projectId: 'project', revision: 1, value: { objectKind: 'animation', objectId: 'native-animation', relation: 'owned', access: 'write', ...patch }, createdAt: '2026-11-07', updatedAt: '2026-11-07' })
const snapshot = (links: readonly CreativeRecord[] = []): CreativeSnapshot => ({ projects: [], sessions: [], tasks: [], documents: [], work: [], links, events: [], lastSequence: 0 })
const apiWith = (values: Record<string, unknown>): VideoToolApi => values as unknown as VideoToolApi

describe('human linking of existing native project objects', () => {
  it('reads actual animation, offset-book and cursor-scene DTOs without truncating catalogs, preserving ownership semantics', async () => {
    const listStoryboardBooks = vi.fn(async (query: { offset?: number }) => ({ items: query.offset ? [{ bookId: 'book-b', title: 'Deleted', revision: 2, deletedAt: '2026-11-07' }] : [{ bookId: 'book-a', title: 'Storyboard A', revision: 4 }], total: 2 }))
    const listDirectorScenes = vi.fn(async (query: { cursor?: string }) => ({ items: [{ id: query.cursor ? 'scene-b' : 'scene-a', title: query.cursor ? 'Scene B' : 'Scene A', revision: 5 }], total: 2, revision: 7, ...(query.cursor ? {} : { nextCursor: 'next-real-cursor' }) }))
    const data = snapshot([{ ...link(), projectId: 'other-project' }, link({ objectKind: 'storyboard_book', objectId: 'book-a' })])
    const api = apiWith({ animation: { listCatalog: async () => ({ items: [{ id: 'native-animation', revision: 9, title: 'Actual animation' }], total: 1 }) }, listStoryboardBooks, listDirectorScenes, creative: async () => ({ snapshot: data }) })
    const choices = await loadCreativeObjectChoices(api, 'project')
    expect(choices).toHaveLength(4)
    expect(choices.find(item => item.kind === 'animation')).toMatchObject({ id: 'native-animation', revision: 9, relation: 'reference', access: 'read', linked: false })
    expect(choices.find(item => item.kind === 'storyboard_book')).toMatchObject({ id: 'book-a', revision: 4, relation: 'owned', access: 'write', linked: true })
    expect(choices.filter(item => item.kind === 'director_scene').map(item => item.id)).toEqual(['scene-a', 'scene-b'])
    expect(listStoryboardBooks.mock.calls.map(call => call[0].offset)).toEqual([0, 1])
    expect(listDirectorScenes.mock.calls[1]![0]).toEqual({ limit: 100, cursor: 'next-real-cursor' })
  })
  it('makes animations beyond the legacy 500-item ceiling available through cursor pages and rejects repeated cursors', async () => {
    const rows = Array.from({ length: 505 }, (_, index) => ({ id: `animation-${index}`, title: `Animation ${index}`, revision: index + 1 }))
    const listCatalog = vi.fn(async (query: { cursor?: string; limit?: number }) => {
      const start = Number(query.cursor ?? 0), items = rows.slice(start, start + (query.limit ?? 100))
      return { items, total: rows.length, ...(start + items.length < rows.length ? { nextCursor: String(start + items.length) } : {}) }
    })
    const api = apiWith({ animation: { listCatalog }, listStoryboardBooks: async () => ({ items: [], total: 0 }), listDirectorScenes: async () => ({ items: [] }), creative: async () => ({ snapshot: snapshot() }) })
    const choices = await loadCreativeObjectChoices(api, 'project')
    expect(choices).toHaveLength(505)
    expect(choices.at(-1)).toMatchObject({ id: 'animation-504', revision: 505, title: 'Animation 504', relation: 'owned' })
    expect(listCatalog).toHaveBeenCalledTimes(6)
    listCatalog.mockImplementation(async () => ({ items: [], total: 505, nextCursor: 'repeated' }))
    await expect(loadCreativeObjectChoices(api, 'project')).rejects.toThrow('creative_animation_catalog_incomplete')
  })
  it('retries a lost link acknowledgment with the same human IPC identity and reads Main-owned permissions', async () => {
    let writes = 0
    const creative = vi.fn(async (request: CreativeRequest) => {
      if (request.type === 'linkObject') { if (++writes === 1) throw new Error('ack-lost'); return { result: { linkId: 'native-link' } } }
      return { snapshot: snapshot([link({ relation: 'reference', access: 'read' })]) }
    })
    const linker = new CreativeObjectLinker({ creative }, 'project', () => 'original-human-operation')
    await expect(linker.link('animation', 'native-animation')).rejects.toThrow('ack-lost')
    expect((await linker.link('animation', 'native-animation')).value).toMatchObject({ relation: 'reference', access: 'read' })
    const requests = creative.mock.calls.map(call => call[0]).filter(request => request.type === 'linkObject')
    expect(requests).toEqual([{ type: 'linkObject', operationId: 'original-human-operation', projectId: 'project', objectKind: 'animation', objectId: 'native-animation' }, { type: 'linkObject', operationId: 'original-human-operation', projectId: 'project', objectKind: 'animation', objectId: 'native-animation' }])
    expect(Object.keys(requests[0]!)).not.toContain('access')
  })
  it('retries only the snapshot after an accepted write, rejecting mismatched project/object authority', async () => {
    let reads = 0
    const creative = vi.fn(async (request: CreativeRequest) => request.type === 'linkObject' ? { result: { linkId: 'native-link' } } : { snapshot: snapshot([++reads === 1 ? { ...link(), projectId: 'wrong-project' } : link()]) })
    const linker = new CreativeObjectLinker({ creative }, 'project', () => 'accepted-operation')
    await expect(linker.link('animation', 'native-animation')).rejects.toThrow('snapshot_mismatch')
    expect(await linker.link('animation', 'native-animation')).toEqual(link())
    expect(creative.mock.calls.filter(call => call[0].type === 'linkObject')).toHaveLength(1)
    expect(creative.mock.calls.filter(call => call[0].type === 'snapshot')).toHaveLength(2)
  })
  it('deduplicates concurrent activation and refuses a writable reference receipt', async () => {
    const creative = vi.fn(async (request: CreativeRequest) => request.type === 'linkObject' ? { result: { linkId: 'native-link' } } : { snapshot: snapshot([link({ relation: 'reference', access: 'write' })]) })
    const linker = new CreativeObjectLinker({ creative }, 'project', () => 'one-operation')
    const first = linker.link('animation', 'native-animation'), second = linker.link('animation', 'native-animation')
    expect(first).toBe(second)
    await expect(first).rejects.toThrow('snapshot_mismatch')
    expect(creative.mock.calls.filter(call => call[0].type === 'linkObject')).toHaveLength(1)
  })
  it('renders bilingual catalog controls without permanent explanatory copy and prevents unselected linking', () => {
    const api = apiWith({}), onLinked = vi.fn(async () => {})
    const zh = renderToStaticMarkup(createElement(CreativeProjectObjectLinks, { api, projectId: 'project', language: 'zh', onLinked }))
    const en = renderToStaticMarkup(createElement(CreativeProjectObjectLinks, { api, projectId: 'project', language: 'en', onLinked }))
    expect(zh).toContain('关联已有作品'); expect(zh).toMatch(/<button[^>]*disabled=""[^>]*>关联到项目<\/button>/u); expect(zh).not.toContain('<p>')
    expect(en).toContain('Link existing work'); expect(en).toContain('Choose existing work'); expect(en).toMatch(/<button[^>]*disabled=""[^>]*>Link to project<\/button>/u); expect(en).not.toContain('<p>')
    expect(zh).toMatch(/<label for="[^"]+">作品类型<\/label>/u)
    expect(en).toMatch(/<label for="[^"]+">Choose existing work<\/label>/u)
    expect(onLinked).not.toHaveBeenCalled()
  })
})
