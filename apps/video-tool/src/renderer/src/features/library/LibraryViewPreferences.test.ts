import { describe, expect, it, vi } from 'vitest'
import { createDefaultVideoToolSettings, type LibraryViewPreferences } from '@hoodmagic/storage'
import { LibraryViewPreferenceController, libraryPreferenceQueriesEqual, libraryPreferenceQuery, resolveLibraryPreferenceQuery } from './LibraryViewPreferences'
import type { LibraryPage } from '../../../../shared/workbench/libraryContracts'

const saved: LibraryViewPreferences = { version: 1, activeTab: 'portrait', filters: { portrait: { category: 'image', search: 'portrait-65' }, local: { category: 'text', search: 'notes' } } }
describe('library filter intent and Main preference bridge', () => {
  it('recognizes equivalent defaults so restoration does not resubmit a failed initial read', () => {
    expect(libraryPreferenceQueriesEqual({ scope: { kind: 'local' }, category: 'all', recursive: true, limit: 60 }, { scope: { kind: 'local' }, category: 'all', recursive: true, limit: 60, search: '' })).toBe(true)
    expect(libraryPreferenceQueriesEqual({ scope: { kind: 'local' } }, { scope: { kind: 'local' }, collection: 'portrait' })).toBe(false)
    expect(libraryPreferenceQueriesEqual({ scope: { kind: 'local' } }, { scope: { kind: 'local' }, folderId: null })).toBe(false)
  })
  it('validates stale folder pointers through the scope root before Main can reject them, without swallowing read failures', async () => {
    const listWorkbenchLibrary = vi.fn(async (query: { folderId?: string | null }) => {
      if (query.folderId) throw Error('library_folder_missing')
      return { folders: [{ id: 'existing-folder' }] } as unknown as LibraryPage
    })
    const query = { scope: { kind: 'local' as const }, collection: 'portrait' as const, category: 'image' as const, search: 'portrait', folderId: 'removed-folder', limit: 60 }
    expect(await resolveLibraryPreferenceQuery(query, { listWorkbenchLibrary })).toEqual({ scope: query.scope, collection: 'portrait', category: 'image', search: 'portrait', limit: 60 })
    expect(listWorkbenchLibrary).toHaveBeenCalledWith({ scope: { kind: 'local' }, category: 'all', limit: 1 })
    expect(await resolveLibraryPreferenceQuery({ ...query, folderId: 'existing-folder' }, { listWorkbenchLibrary })).toMatchObject({ folderId: 'existing-folder' })
    listWorkbenchLibrary.mockRejectedValueOnce(Error('root unavailable'))
    await expect(resolveLibraryPreferenceQuery(query, { listWorkbenchLibrary })).rejects.toThrow('root unavailable')
  })
  it('restores separate tab filters without persisting cursor or loaded pages', async () => {
    const patch = vi.fn(async () => ({ operationId: 'unused', revision: 1, preferences: createDefaultVideoToolSettings() }))
    const queue = new LibraryViewPreferenceController({ getSettings: async () => ({ ...createDefaultVideoToolSettings(), libraryViewPreferences: saved }), patchUserPreferences: patch }, vi.fn())
    await queue.load()
    expect(libraryPreferenceQuery(queue.value, 'portrait')).toMatchObject({ collection: 'portrait', category: 'image', search: 'portrait-65' })
    expect(libraryPreferenceQuery(queue.value, 'local')).toMatchObject({ category: 'text', search: 'notes' })
    queue.remember('portrait', { ...libraryPreferenceQuery(queue.value, 'portrait'), cursor: 'never-persist', search: 'new' })
    await queue.flush()
    expect(JSON.stringify(patch.mock.calls)).not.toContain('never-persist')
    expect(queue.value.filters.local?.search).toBe('notes')
  })
  it('preserves edits made before a slow settings read and retries failed saves without dropping filters', async () => {
    let resolve!: (value: ReturnType<typeof createDefaultVideoToolSettings>) => void
    const read = new Promise<ReturnType<typeof createDefaultVideoToolSettings>>(yes => { resolve = yes })
    const error = vi.fn(), send = vi.fn().mockRejectedValueOnce(Error('disk busy')).mockResolvedValue({})
    const queue = new LibraryViewPreferenceController({ getSettings: () => read, patchUserPreferences: send }, error)
    const loading = queue.load()
    queue.remember('local', { scope: { kind: 'local' }, search: 'edited before load', category: 'video' })
    expect(queue.hasUserIntent).toBe(true)
    resolve({ ...createDefaultVideoToolSettings(), libraryViewPreferences: saved }); await loading; await queue.flush()
    expect(queue.value.activeTab).toBe('local'); expect(queue.value.filters.local?.search).toBe('edited before load')
    expect(queue.value.filters.portrait?.search).toBe('portrait-65')
    expect(error).toHaveBeenCalledWith(expect.any(Error))
    await queue.flush(); expect(send).toHaveBeenCalledTimes(2); expect(error).toHaveBeenLastCalledWith(undefined)
  })
  it('never overwrites unread sibling filters after a settings read failure', async () => {
    const read = vi.fn().mockRejectedValueOnce(Error('read unavailable')).mockResolvedValue({ ...createDefaultVideoToolSettings(), libraryViewPreferences: saved })
    const send = vi.fn().mockResolvedValue({}), queue = new LibraryViewPreferenceController({ getSettings: read, patchUserPreferences: send }, vi.fn())
    await expect(queue.load()).rejects.toThrow('read unavailable')
    queue.remember('local', { scope: { kind: 'local' }, category: 'audio', search: 'preserved edit' })
    await queue.flush(); expect(send).not.toHaveBeenCalled()
    await queue.load(); await queue.flush()
    expect(send).toHaveBeenCalledOnce()
    expect(queue.value.filters.portrait?.search).toBe('portrait-65')
    expect(queue.value.filters.local?.search).toBe('preserved edit')
  })
})
