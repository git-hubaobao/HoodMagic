import { mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { EditProjectMedia } from '../editProjects/EditProjectMedia'
import { collectProjectFileEdits, restoreProjectFileEdits } from '../projects/files/ProjectFileEdits'
import { assembleShots, undoShotAssembly } from './ShotAssembly'
import { fixture, ffmpeg } from './ShotAssemblyFixture'

const cleanup: (() => void | Promise<unknown>)[] = []
afterAll(async () => { for (const close of cleanup.reverse()) await close() })

describe.skipIf(process.platform !== 'win32')('three-shot native assembly', () => {
  let f: Awaited<ReturnType<typeof fixture>>
  beforeAll(async () => { f = await fixture(cleanup) }, 60_000)
  it('exports and decodes the title, three selected shots and muxed audio after reopening the native archive', async () => {
    const request = await f.request(), { editProjectId } = request
    const [a,b] = await Promise.all([assembleShots(request, f.ports), assembleShots(request, f.ports)])
    expect(a.receipts).toEqual(b.receipts)
    expect(a.resultingRevision).toBe(5)
    const archive = await collectProjectFileEdits(f.root, [])
    expect(archive.originals).toHaveLength(4)
    const copy = join(f.root, 'restored')
    await restoreProjectFileEdits(copy, archive, false)
    const projects = f.open(copy), project = await projects.get(editProjectId)
    expect(project.sequence.tracks[0]!.clips.map(c => c.startMs)).toEqual([0,2000,3000,4000])
    const destination = join(await mkdtemp(join(f.output, 'shot-assembly-')), 'three-shots.mp4')
    const media = new EditProjectMedia(projects, join(copy, 'render'), (_, source) => f.ports.assets.resolveOriginal(source), async () => destination)
    const pin = { editProjectId, expectedRevision: a.resultingRevision }
    expect((await media.playback(pin)).sources).toHaveLength(4)
    expect(await media.export({ ...pin, width: 128, height: 96, frameRate: { numerator: 30, denominator: 1 } })).toMatchObject({ cancelled: false, revision: 5 })
    expect(inspectMp4Video(await readFile(destination))).toMatchObject({ durationSeconds: 5, frameCount: 150, hasAudio: true })
    const { stdout } = await ffmpeg(['-i', destination, '-vf','fps=1,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'])
    expect([...stdout].map(v => Number(v > 128))).toEqual([1,1,1, 1,1,1, 1,0,0, 0,1,0, 0,0,1])
    const { stdout: audio } = await ffmpeg(['-ss','2.2','-i',destination,'-t','0.5','-ac','1','-ar','8000','-f','s16le','pipe:1'])
    expect(audio.some((_, i) => i % 2 === 0 && Math.abs(audio.readInt16LE(i)) > 500)).toBe(true)
  }, 60_000)
  it('reserves the missing second, fills only its slot, and supports native group undo and cold replay', async () => {
    const assembly = await f.request(1000), { editProjectId } = assembly
    const ports = { ...f.ports, resolveAdopted: vi.fn(f.resolver(f.selections, f.steps.map((s,i) => i === 1 ? { ...s, state: 'unknown', outputRefs: [] } : s))) }
    const first = await assembleShots(assembly, ports)
    const gap = await f.open().get(editProjectId)
    expect(first.resultingRevision).toBe(4)
    expect(ports.resolveAdopted.mock.calls.some(([slot]) => slot === 2)).toBe(false)
    const kept = gap.sequence.tracks[0]!.clips
    expect(kept.map(c => c.startMs)).toEqual([0,2000,4000])
    const fill = { assembly, operationId: 'fill', second: f.shot(2) }
    const resume = { ...f.ports, projects: f.open(), resolveAdopted: vi.fn(f.ports.resolveAdopted) }
    await expect(assembleShots(fill, resume)).resolves.toMatchObject({ resultingRevision: 6, current: true })
    expect(resume.resolveAdopted.mock.calls.map(([slot]) => slot)).toEqual([2,2])
    const placed = (await f.open().get(editProjectId)).sequence.tracks[0]!.clips
    expect(placed).toEqual(expect.arrayContaining([...kept]))
    expect(placed.find(c => c.startMs === 3000)?.source.assetId).toBe(fill.second.contentId)
    await expect(assembleShots(fill, resume)).resolves.toMatchObject({ duplicate: true, resultingRevision: 6 })
    await expect(undoShotAssembly(fill, resume)).resolves.toMatchObject({ resultingRevision: 8 })
    expect((await f.open().get(editProjectId)).sequence.tracks).toEqual(gap.sequence.tracks)
    await expect(undoShotAssembly(fill, { ...resume, projects: f.open() })).resolves.toMatchObject({ duplicate: true, resultingRevision: 8 })
    await expect(assembleShots(fill, resume)).resolves.toMatchObject({ duplicate: true, current: false })
    expect((await f.open().get(editProjectId)).assets).toEqual(gap.assets)
  }, 30_000)

  it('does not undo shot three when a second selection shares an already retained original', async () => {
    const assembly = await f.request(1000)
    await assembleShots(assembly, f.ports)
    const before = await f.open().get(assembly.editProjectId)
    const second = { ...f.shot(2), contentId: f.shot(1).contentId }
    const fill = { assembly, operationId: 'same-bytes', second }
    const ports = { ...f.ports, resolveAdopted: async () => second.contentId }
    await assembleShots(fill, ports)
    const undo = await undoShotAssembly(fill, ports)
    expect(undo.receipts).toHaveLength(1)
    const after = await f.open().get(assembly.editProjectId)
    expect(after.sequence.tracks).toEqual(before.sequence.tracks)
    expect(after.assets).toEqual(before.assets)
  }, 30_000)

  it('never rebases a fill, replay or undo over a user edit, even after restart', async () => {
    const assembly = await f.request(1000), { editProjectId } = assembly
    const { resultingRevision } = await assembleShots(assembly, f.ports)
    const service = f.open(), clipId = (await service.get(editProjectId)).sequence.tracks[0]!.clips[1]!.id
    const human = await service.apply({ editProjectId, expectedRevision: resultingRevision, operationId: 'human', type: 'timeline', edit: { kind: 'clip', clipId, muted: true } })
    await expect(assembleShots({ assembly, operationId: 'late', second: f.shot(2) }, f.ports)).rejects.toThrow('revision_conflict')
    await expect(undoShotAssembly(assembly, f.ports)).rejects.toThrow('revision_conflict')
    await expect(assembleShots(assembly, f.ports)).resolves.toMatchObject({ duplicate: true, current: false, resultingRevision })
    await expect(assembleShots({ ...assembly, shots: [f.shot(1),f.shot(2),f.shot(3)] }, f.ports)).rejects.toThrow('identity_conflict')
    await expect(assembleShots({ ...assembly, operationId: 'fresh', expectedRevision: human.project.revision }, f.ports)).rejects.toThrow('requires_empty_project')
    expect(await service.get(editProjectId)).toEqual(human.project)
  }, 30_000)

  it('resumes interrupted native placement and undo from receipts, without extra placements or pops', async () => {
    const request = await f.request(), { editProjectId } = request
    const interrupted = () => {
      const projects = f.open(), apply = projects.apply.bind(projects)
      vi.spyOn(projects, 'apply').mockImplementationOnce(async command => { await apply(command); throw new Error('reply lost') })
      return { ...f.ports, projects }
    }
    await expect(assembleShots(request, interrupted())).rejects.toThrow('reply lost')
    expect((await f.open().get(editProjectId)).revision).toBe(2)
    await expect(assembleShots(request, f.ports)).resolves.toMatchObject({ resultingRevision: 5 })
    await expect(undoShotAssembly(request, interrupted())).rejects.toThrow('reply lost')
    await expect(undoShotAssembly(request, f.ports)).resolves.toMatchObject({ resultingRevision: 10 })
    const empty = await f.open().get(editProjectId)
    expect(empty.sequence.tracks[0]!.clips).toEqual([])
    expect(empty.assets).toEqual([])
    expect(empty.canUndo).toBe(false)
    await expect(undoShotAssembly(request, f.ports)).resolves.toMatchObject({ duplicate: true, resultingRevision: 10 })
    await expect(assembleShots(request, f.ports)).resolves.toMatchObject({ duplicate: true, current: false })
    expect(await f.open().get(editProjectId)).toEqual(empty)
    await collectProjectFileEdits(f.root, [])
  }, 30_000)

  it('rejects wrong selection, hash, untrusted paths, invalid gaps and oversized fills before modifying the timeline', async () => {
    const assembly = await f.request(500), { editProjectId } = assembly
    const missing = new Map(f.selections); missing.delete(f.nodes[0]!)
    await expect(assembleShots(assembly, { ...f.ports, resolveAdopted: f.resolver(missing) })).rejects.toThrow('adoption_changed')
    await expect(assembleShots({ ...assembly, title: { ...assembly.title, contentId: f.shot(1).contentId } }, f.ports)).rejects.toThrow('adoption_changed')
    await expect(assembleShots({ ...assembly, title: { ...assembly.title, contentId: 'file:///private.mp4' } }, f.ports)).rejects.toThrow('assembly_invalid')
    await expect(assembleShots({ ...assembly, shots: [f.shot(1), { gapMs: 0 }, f.shot(3)] }, f.ports)).rejects.toThrow('assembly_invalid')
    expect((await f.open().get(editProjectId)).revision).toBe(0)
    await assembleShots(assembly, f.ports)
    const gap = await f.open().get(editProjectId)
    await expect(assembleShots({ assembly, operationId: 'long', second: f.shot(2) }, f.ports)).rejects.toThrow('gap_too_short')
    expect(await f.open().get(editProjectId)).toEqual(gap)
  }, 30_000)
})
