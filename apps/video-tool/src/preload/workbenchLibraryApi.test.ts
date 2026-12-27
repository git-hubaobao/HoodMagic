import { describe, expect, it, vi } from 'vitest'
import { WORKBENCH_LIBRARY_IPC } from '../shared/ipc/workbenchLibrary'
import { createWorkbenchLibraryApi } from './workbenchLibraryApi'

function fixture() {
  const callbacks = new Map<string, (...args: unknown[]) => void>()
  const ipc = { invoke: vi.fn(async (_channel: string, _value: unknown): Promise<unknown> => ({ ok: true, value: { accepted: true } })), on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => { callbacks.set(channel, listener) }), removeListener: vi.fn((channel: string) => callbacks.delete(channel)) }
  const getPathForFile = vi.fn((_file: File) => '')
  return { ipc, callbacks, getPathForFile, api: createWorkbenchLibraryApi(ipc, { getPathForFile }) }
}
const request = { operationId: 'files-A', target: { scope: { kind: 'local' as const }, folderId: null } }

describe('isolated workbench library preload', () => {
  it('exposes only explicit methods, including no arbitrary path, filesystem, IPC or process primitive', () => {
    const { api } = fixture()
    expect(Object.keys(api).sort()).toEqual(['cancelWorkbenchImport', 'changeLibraryOriginal', 'classifyWorkbenchAsset', 'copyWorkbenchLibrary', 'createWorkbenchText', 'exportWorkbenchLibrary', 'getWorkbenchFolderImpact', 'getWorkbenchLibraryStatus', 'importWorkbenchFiles', 'importWorkbenchLibrary', 'inspectLibraryUsage', 'listWorkbenchImports', 'listWorkbenchLibrary', 'mutateWorkbenchLibrary', 'onWorkbenchLibraryChanged', 'prepareWorkbenchLibraryAsset', 'previewWorkbenchLibrary', 'retryWorkbenchImport', 'uploadWorkbenchLibrary'].sort())
    expect(Object.isFrozen(api)).toBe(true)
  })
  it('passes only captured registered selection identity to Main preparation', async () => {
    const f = fixture(), selection = { entryId: 'entry', placementId: 'cloud-placement', expectedEntryRevision: 3, expectedPlacementRevision: 2 }
    await f.api.prepareWorkbenchLibraryAsset(selection)
    expect(f.ipc.invoke).toHaveBeenCalledExactlyOnceWith(WORKBENCH_LIBRARY_IPC.prepareAsset, selection)
  })
  it('passes local classification identity through the explicit Main channel', async () => {
    const f = fixture(), input = { assetId: 'saved-local', category: 'portrait' as const }
    await f.api.classifyWorkbenchAsset(input)
    expect(f.ipc.invoke).toHaveBeenCalledExactlyOnceWith(WORKBENCH_LIBRARY_IPC.classifyAsset, input)
  })
  it('uses Electron native File identity for a disk file without transferring its bytes', async () => {
    const f = fixture(), file = new File(['A real original'], 'original.txt')
    f.getPathForFile.mockReturnValue('C:\\Users\\fixture\\original.txt')
    const arrayBuffer = vi.spyOn(file, 'arrayBuffer')
    await f.api.importWorkbenchFiles(request, [file])
    expect(f.getPathForFile).toHaveBeenCalledExactlyOnceWith(file)
    expect(arrayBuffer).not.toHaveBeenCalled()
    expect(f.ipc.invoke).toHaveBeenCalledExactlyOnceWith(WORKBENCH_LIBRARY_IPC.importFiles, { request, files: [{ kind: 'path', path: 'C:\\Users\\fixture\\original.txt' }] })
  })
  it('copies synthetic pasted File bytes without forwarding a forged file.path property', async () => {
    const f = fixture(), file = new File(['粘贴原文 🌏'], 'pasted.txt')
    Object.defineProperty(file, 'path', { value: 'C:\\private\\should-not-be-used.txt' })
    await f.api.importWorkbenchFiles(request, [file])
    const payload = f.ipc.invoke.mock.calls[0]![1] as { request: unknown; files: { kind: string; bytes: ArrayBuffer; name: string }[] }
    expect(payload.request).toEqual(request)
    expect(payload.files[0]!.kind).toBe('bytes')
    expect(new TextDecoder().decode(payload.files[0]!.bytes)).toBe('粘贴原文 🌏')
    expect(payload.files[0]!.name).toBe('pasted.txt')
    expect(JSON.stringify(payload)).not.toContain('C:')
  })
  it('rejects a non-File handle rejected by Electron before any IPC action', async () => {
    const f = fixture(); f.getPathForFile.mockImplementation(() => { throw new TypeError('Expected an actual File') })
    await expect(f.api.importWorkbenchFiles(request, [{ path: 'C:\\private\\file.txt' } as unknown as File])).rejects.toThrow('actual File')
    expect(f.ipc.invoke).not.toHaveBeenCalled()
  })
  it('bounds the complete clipboard batch before reading any ArrayBuffer', async () => {
    const f = fixture(), first = new File(['small'], 'first.txt'), second = new File(['small'], 'second.txt')
    Object.defineProperty(first, 'size', { value: 40 * 1024 * 1024 }); Object.defineProperty(second, 'size', { value: 40 * 1024 * 1024 })
    const a = vi.spyOn(first, 'arrayBuffer'), b = vi.spyOn(second, 'arrayBuffer')
    await expect(f.api.importWorkbenchFiles(request, [first, second])).rejects.toMatchObject({ code: 'clipboard_size_limit' })
    expect(a).not.toHaveBeenCalled(); expect(b).not.toHaveBeenCalled(); expect(f.ipc.invoke).not.toHaveBeenCalled()
  })
  it('rejects changed pasted bytes rather than sending mismatched content to Main', async () => {
    const f = fixture(), file = new File(['four'], 'changed.txt')
    vi.spyOn(file, 'arrayBuffer').mockResolvedValue(new ArrayBuffer(2))
    await expect(f.api.importWorkbenchFiles(request, [file])).rejects.toMatchObject({ code: 'source_changed' })
    expect(f.ipc.invoke).not.toHaveBeenCalled()
  })
  it.each([null, {}, { ok: 'yes' }, { ok: false }, { ok: false, error: { message: 'Missing error code' } }])('rejects malformed IPC responses without trusting extra error fields: %j', async (reply) => {
    const f = fixture(); f.ipc.invoke.mockResolvedValueOnce(reply)
    await expect(f.api.listWorkbenchImports()).rejects.toMatchObject({ code: 'library_reply_invalid' })
  })
  it('preserves the safe Main error code and message', async () => {
    const f = fixture(); f.ipc.invoke.mockResolvedValueOnce({ ok: false, error: { code: 'operation_conflict', message: 'Accepted for a different target.' } })
    await expect(f.api.retryWorkbenchImport('batch-A')).rejects.toMatchObject({ code: 'operation_conflict', message: 'Accepted for a different target.' })
  })
  it('ignores event payloads and makes unsubscribe idempotent', () => {
    const f = fixture(), listener = vi.fn(), unsubscribe = f.api.onWorkbenchLibraryChanged(listener)
    const receive = f.callbacks.get(WORKBENCH_LIBRARY_IPC.changed)!
    receive({ sender: 'must-not-cross-the-bridge' }, { filePath: 'C:\\private' })
    expect(listener).toHaveBeenCalledExactlyOnceWith()
    unsubscribe(); unsubscribe(); receive()
    expect(listener).toHaveBeenCalledOnce(); expect(f.ipc.removeListener).toHaveBeenCalledOnce()
  })
})
