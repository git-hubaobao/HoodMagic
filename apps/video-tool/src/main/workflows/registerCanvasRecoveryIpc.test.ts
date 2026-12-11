import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CanvasRecoveryRepository } from './CanvasRecoveryRepository'
import { registerCanvasRecoveryIpc } from './registerCanvasRecoveryIpc'

const mock = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), showMessageBox: vi.fn(), showSaveDialog: vi.fn(), showOpenDialog: vi.fn(), window: { webContents: { id: 11 } } }))
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => mock.window },
  ipcMain: { handle: (channel: string, handler: (...args: any[]) => any) => mock.handlers.set(channel, handler) },
  dialog: { showMessageBox: mock.showMessageBox, showSaveDialog: mock.showSaveDialog, showOpenDialog: mock.showOpenDialog },
}))
const roots: string[] = []
afterEach(async () => { vi.restoreAllMocks(); mock.handlers.clear(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const directory = resolve('../../tmp/reliability-tests')
  await mkdir(directory, { recursive: true })
  const root = await mkdtemp(join(directory, 'recovery-')); roots.push(root)
  const saved = createPrimaryWorkflow('exported-canvas')
  const repository = new CanvasRecoveryRepository(root, async () => saved)
  registerCanvasRecoveryIpc(repository)
  const mainFrame = {}, event = { sender: { id: 11, mainFrame }, senderFrame: mainFrame }
  const request = { sessionId: 'editor', draftRevision: 1, baseRevision: saved.revision, workflow: { ...saved, name: 'unsaved draft' } }
  return { root, saved, repository, event, request }
}
describe('T03 / AC05-06 Main recovery export/import wiring', () => {
  it('exports the actual unsaved snapshot after checkpoint failure, then imports it as a recovery root', async () => {
    const f = await fixture(), path = join(f.root, 'manual-copy.json')
    vi.spyOn(f.repository, 'checkpoint').mockRejectedValueOnce(new Error('storage unavailable'))
    mock.showMessageBox.mockResolvedValue({ response: 1 })
    mock.showSaveDialog.mockResolvedValue({ canceled: false, filePath: path })
    expect(await mock.handlers.get('video-tool:canvas-recovery:prepare-leave')!(f.event, f.request)).toEqual({ kind: 'exported' })
    expect(JSON.parse(await readFile(path, 'utf8')).checkpoint.workflow.name).toBe('unsaved draft')
    expect(f.saved.name).not.toBe('unsaved draft')
    mock.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [path] })
    expect(await mock.handlers.get('video-tool:canvas-recovery:import')!(f.event, f.saved.id)).toBe(true)
    expect(await f.repository.list(f.saved.id)).toMatchObject([{ kind: 'pending', workflow: { name: 'unsaved draft' } }])
    await expect(mock.handlers.get('video-tool:canvas-recovery:import')!(f.event, 'other-canvas')).rejects.toThrow('another Canvas')
    expect(await f.repository.list(f.saved.id)).toHaveLength(1)
  })
  it('keeps the editor when export is canceled or its write fails', async () => {
    const f = await fixture()
    vi.spyOn(f.repository, 'checkpoint').mockRejectedValue(new Error('storage unavailable'))
    mock.showMessageBox.mockResolvedValue({ response: 1 })
    mock.showSaveDialog.mockResolvedValue({ canceled: true })
    expect(await mock.handlers.get('video-tool:canvas-recovery:prepare-leave')!(f.event, f.request)).toEqual({ kind: 'stay' })
    mock.showSaveDialog.mockResolvedValue({ canceled: false, filePath: join(f.root, 'missing', 'copy.json') })
    await expect(mock.handlers.get('video-tool:canvas-recovery:prepare-leave')!(f.event, f.request)).rejects.toThrow()
    expect(await f.repository.list(f.saved.id)).toEqual([])
  })
})
