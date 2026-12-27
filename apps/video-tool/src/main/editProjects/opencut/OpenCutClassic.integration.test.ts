import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createCanvasPrimaryWorkflow, type EditTimelineIntent } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { EditProjectAssets } from '../EditProjectAssets'
import { EditProjectMedia } from '../EditProjectMedia'
import { EditProjectService } from '../EditProjectService'
import { exchangeClassicEdit } from './ClassicExchange'
import { readStagedProjectJson, stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { CLASSIC, classicMediaProof, prepareClassicExchange } from './OpenCutClassicAdapter'

const run = promisify(execFile)
const fixture = resolve('../../tmp/f-opencut')
const probe = resolve('src/main/editProjects/opencut/probe')
const ffmpeg = async (...args: string[]) => (await run(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-v', 'error', ...args],
  { windowsHide: true, encoding: 'buffer', maxBuffer: 8_000_000 })).stdout

async function synthesize(root: string, useTones: boolean) {
  const video = join(root, 'colors.mp4'), audio = join(root, 'tone.wav')
  // Blue leader must disappear. After a 200ms in-trim: 15 frames red then 15 frames green.
  await ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=320x180:r=25:d=0.2', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=25:d=0.6',
    '-f', 'lavfi', '-i', 'color=lime:s=320x180:r=25:d=1.2', '-filter_complex', 'concat=n=3:v=1:a=0', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', video)
  if (useTones) {
    // 200 ms each. In-trim removes 220 Hz; the left split keeps 440 / silence / 880 only.
    const tones = [220, 440, 0, 880, 1320, 1320, 1760]
    await ffmpeg(...tones.flatMap(hz => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=0.2:sample_rate=44100`]),
      '-filter_complex', `concat=n=${tones.length}:v=0:a=1`, '-c:a', 'pcm_s16le', audio)
  } else await ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=44100', '-c:a', 'pcm_s16le', audio)
  return [video, audio]
}

async function decode(file: string, useTones: boolean) {
  const rgb = await ffmpeg('-i', file, '-an', '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
  const frame = 320 * 180 * 3
  expect(rgb.byteLength).toBe(30 * frame)
  const white: number[] = [], colors: string[] = []
  for (let i = 0; i < 30; i++) {
    const pixels = rgb.subarray(i * frame, (i + 1) * frame)
    colors.push(pixels[0]! > 200 ? 'R' : pixels[1]! > 200 ? 'G' : '?')
    let n = 0
    for (let x = 0; x < frame; x += 3) if (pixels[x]! > 160 && pixels[x + 1]! > 160 && pixels[x + 2]! > 160) n++
    white.push(n)
  }
  const pcm = await ffmpeg('-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-')
  const peak = (from: number, to: number) => {
    let max = 0
    for (let i = from; i < to; i++) max = Math.max(max, Math.abs(pcm.readInt16LE(i * 2)))
    return max
  }
  const result = { colors: colors.join(''), white, samples: pcm.length / 2, tone: peak(1600, 14400), tail: peak(16800, 18800) }
  expect(result.colors).toBe('R'.repeat(15) + 'G'.repeat(15))
  expect(white.map(n => n > 0)).toEqual(white.map((_, i) => !useTones && i >= 5 && i < 20))
  expect(result.tone).toBeGreaterThan(1000)
  expect(result.tail).toBeLessThan(100)
  if (!useTones) return result
  // Opus and AAC are lossy. Measure the audible windows away from packet boundaries, not just overall volume.
  const frequency = (start: number) => {
    let crossings = 0
    for (let i = start; i < start + 1600; i++) {
      if (pcm.readInt16LE(i * 2) <= 0 && pcm.readInt16LE(i * 2 + 2) > 0) crossings++
    }
    return crossings * 10
  }
  const hz = [frequency(2400), frequency(8800)]
  const silences = [peak(0, 960), peak(5600, 7200), peak(12000, 18800)]
  expect(Math.abs(hz[0]! - 440)).toBeLessThanOrEqual(10)
  expect(Math.abs(hz[1]! - 880)).toBeLessThanOrEqual(10)
  expect(Math.max(...silences)).toBeLessThan(100)
  expect(Math.min(peak(2400, 4000), peak(8800, 10400))).toBeGreaterThan(1000)
  return { ...result, hz, silences, sampleRate: 16000, decodedSampleDelta: result.samples - 19200 }
}

async function checkAudio(root: string, source: string, before: number[], after: number[], channels: string[]) {
  expect(before).toHaveLength(45)
  expect(after).toHaveLength(30)
  expect(after).toEqual(before.slice(0, 30))
  expect(Math.max(...after.slice(11, 19))).toBeLessThan(0.001)
  expect(Math.min(...after.slice(1, 9), ...after.slice(21, 29), ...before.slice(31, 44))).toBeGreaterThan(0.1)
  // Independently reconstruct a mono 1.2s render from the managed WAV, at 44.1kHz, before Opus.
  const pcm = await ffmpeg('-i', source, '-f', 's16le', '-')
  expect(pcm.length).toBe(61740 * 2)
  const expected = Buffer.alloc(52920 * 2)
  pcm.copy(expected, 4410 * 2, 8820 * 2, 35280 * 2)
  const proof = classicMediaProof('expected-mono-s16le', expected)
  expect(channels).toEqual([proof.sha256, proof.sha256])
  return { proof, ...await checkMuted(join(root, 'muted.webm')) }
}

async function checkMuted(muted: string) {
  const frames = await ffmpeg('-i', muted, '-map', '0:v:0', '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
  expect(frames.byteLength).toBe(30 * 320 * 180 * 3)
  await expect(ffmpeg('-i', muted, '-map', '0:a:0', '-f', 'null', '-')).rejects.toThrow(/matches no streams/i)
  return { muted: classicMediaProof(basename(muted), await readFile(muted)), mutedFrames: 30, mutedAudioStreams: 0 }
}

const probeTest = it.skipIf(process.env.HOODMAGIC_OPENCUT_PROBE !== '1')
probeTest.each(['video', 'audio', 'mute'])('round trips the %s edit through pinned Classic commands, OPFS, cold export and Canvas', async target => {
  const audioCut = target === 'audio', muteOnly = target === 'mute', useTones = audioCut || muteOnly
  const root = await mkdtemp(join(fixture, 'run-'))
  const env = { ...process.env, TEMP: root, TMP: root, GIT_OPTIONAL_LOCKS: '0', ELECTRON_RUN_AS_NODE: undefined }
  await run(process.execPath, [join(probe, 'build.mjs')], { cwd: fixture, windowsHide: true, env })
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  try {
    const managed = new ManagedContentStore(root, db)
    const denied = async (): Promise<never> => { throw Error('No dialog or external library') }
    const assets = new EditProjectAssets({ directory: root, chooseFiles: denied,
      library: async () => ({ managed, sources: { requireSelection: denied, resolveLocal: denied } }) })
    const graph = new WorkflowRepository({ dataDirectory: root })
    const edits = new EditProjectService(root, graph, undefined, undefined, assets)
    const created = await edits.create({ operationId: 'create', name: 'Synthetic' })
    const id = created.id, picture = created.sequence.tracks[0]!.id
    const request = { editProjectId: id, operationId: 'import', expectedRevision: 0 }
    const add = (await assets.importFiles({ files: await synthesize(root, useTones) }))!
    await edits.mutateAssets(request, { ...request, type: 'importAssets' }, () => {}, async () => ({ add }))
    const steps: EditTimelineIntent[] = [
      { kind: 'settings', settings: { width: 320, height: 180, frameRate: { numerator: 25, denominator: 1 } } },
      { kind: 'place', trackId: picture, startMs: 0, assetId: add[0]!.id, mode: 'move' },
      { kind: 'track', trackId: 'sound', trackKind: 'audio' },
      { kind: 'place', trackId: 'sound', startMs: useTones ? 100 : 0, assetId: add[1]!.id, mode: 'move' },
    ]
    if (!useTones) steps.push(
      { kind: 'track', trackId: 'sub', trackKind: 'subtitle' },
      { kind: 'cue', trackId: 'sub', cueId: 'title', cue: { text: 'Classic', startMs: 200, endMs: 800 } },
    )
    for (const [i, edit] of steps.entries()) await edits.apply({ ...request, operationId: `step-${i}`, expectedRevision: i + 1, type: 'timeline', edit })
    const tracks = (await edits.get(id)).sequence.tracks
    const videoId = tracks[0]!.clips[0]!.id
    const clipId = useTones ? tracks.find(t => t.id === 'sound')!.clips[0]!.id : videoId
    const { project } = await edits.apply({ ...request, operationId: 'initial', expectedRevision: steps.length + 1,
      type: 'patch', edits: useTones ? [{ clipId: videoId, inMs: 200, outMs: 1400 }, { clipId, inMs: 200, outMs: muteOnly ? 800 : 1100 }]
        : [{ clipId, inMs: 200, outMs: 1800 }] })
    const readOriginals = () => Promise.all(add.map(async a => readFile((await assets.resolveOriginal(a.source))!.filePath)))
    const bytes = await readOriginals()
    const proofs = add.map((a, i) => classicMediaProof(a.id, bytes[i]!))
    const bridge = prepareClassicExchange(project, proofs)
    expect(bridge.warnings).toEqual(useTones ? [] : ['caption_layout_not_equivalent'])
    const host = join(root, 'host'), staging = join(host,'import'), sent = join(root,'outward.hoodclassic')
    const returned = join(root,'return.hoodclassic')
    await mkdir(host)
    const transport = (action: 'export' | 'inspect', path: string) => exchangeClassicEdit({ editProjectId:id, expectedRevision:project.revision, action },
      { host, staging, assets, service:edits, authorize:()=>{}, choose:async()=>path })
    expect(await transport('export',sent)).toEqual({ status:'exported', revision:project.revision, mediaCount:2, captionLayoutDiffers:!useTones })
    expect(await transport('inspect',sent)).toEqual({status:'unchanged'})
    const archive = await stageProjectContainer(sent,staging)
    const exportedDocument = await readStagedProjectJson(archive,'scene.json')
    const exportedMedia = await Promise.all(bridge.media.map(async item => {
      const file = archive.files.get('media/' + item.id)!
      expect(file.sha256).toBe(item.sha256)
      return { ...item, data:(await readFile(file.filePath)).toString('base64') }
    }))
    const electron = createRequire(import.meta.url)('electron') as string
    const launch = async (seed: boolean) => {
      const input = seed ? { id, target, document: exportedDocument, media: exportedMedia } : { id }
      await writeFile(join(root, 'input.json'), JSON.stringify(input))
      await run(electron, [`--user-data-dir=${join(root, 'profile')}`, join(probe, 'electron.cjs')], { cwd: root, env, windowsHide: true, timeout: 50000 })
      const output = JSON.parse(await readFile(join(root, seed ? 'edited.json' : 'cold.json'), 'utf8'))
      expect(output).toMatchObject({ node: 'undefined', blocked: true, denied: [], supported: true, version: CLASSIC.schema, ticks: CLASSIC.ticksPerSecond, ms: 120 })
      expect(output.media).toHaveLength(add.length)
      for (const [i, item] of bridge.media.entries()) expect(output.media).toContainEqual({ ...item, ...proofs[i] })
      return { output, plan: (doc: unknown) => bridge.planReturn(project, doc, output.media, 'classic') }
    }
    const first = await launch(true)
    expect(first.plan(first.output.original)).toBeUndefined()
    expect(first.plan(first.output.muted)).toMatchObject({ type: 'timeline', edit: { kind: 'track', trackId: 'sound', muted: true } })
    expect(first.output.mutedSilent).toBe(true)
    expect(first.output.unmuted).toEqual(bridge.document)
    if (!muteOnly) expect(first.output.undone).toEqual(bridge.document)
    expect(first.output.saved).toEqual(muteOnly ? first.output.muted : first.output.trimmed)
    const cold = await launch(false)
    expect(cold.output.reopened).toEqual(first.output.saved)
    if (!muteOnly) expect(cold.output.restored).toEqual(cold.output.reopened)
    if (audioCut) {
      // Classic ceils the final visualization bucket: (0.2 + 0.9) * 44100 is just over 48510.
      // This is a display boundary only. The returned ticks and mixed PCM are checked exactly.
      expect(first.output.beforeWave).toMatchObject({ sourceKey: `media:${add[1]!.id}`, sampleRate: 44100,
        totalSamples: 61740, first: 8820, end: Math.ceil((0.2 + 0.9) * 44100) })
      expect(first.output.afterWave).toMatchObject({ first: 8820, end: 35280 })
      expect(cold.output.coldWave).toEqual(first.output.afterWave)
    }
    const current = await edits.get(id)
    expect((await readOriginals()).map((data, i) => classicMediaProof(add[i]!.id, data))).toEqual(proofs)
    const command = bridge.planReturn(current, cold.output.reopened, cold.output.media, 'classic')!
    const outMs = audioCut ? 800 : 1400
    const entries: ProjectWriteEntry[] = [...archive.files.values()].map(({path,sha256,filePath,sizeBytes}) => {
      if (path !== 'scene.json') return { path, sha256, sizeBytes, source:{kind:'file',filePath} }
      const bytes = Buffer.from(JSON.stringify(cold.output.reopened))
      return { path, sha256:classicMediaProof(path,bytes).sha256, sizeBytes:bytes.length, source:{kind:'bytes',bytes} }
    })
    try {
      await writeProjectContainer({destination:returned, format:'zip',createOnly:true,protectedDataDirectory:host, entries})
    } finally { await archive.dispose() }
    const review = await transport('inspect',returned)
    expect(review).toEqual({status:'review', revision:project.revision, change:muteOnly
      ? {kind:'mute',trackId:'sound',muted:true} : {kind:'trim',clipId,outMs}})
    expect(await edits.get(id)).toEqual(project)
    const identity = { editProjectId: id, operationId: 'classic', expectedRevision: project.revision }
    expect(command).toEqual(muteOnly
      ? { ...identity, type: 'timeline', edit: { kind: 'track', trackId: 'sound', muted: true } }
      : { ...identity, type: 'patch', edits: [{ clipId, outMs }] })
    const webm = join(root, muteOnly ? 'muted.webm' : 'classic.webm')
    const decoded = muteOnly ? await checkMuted(webm) : await decode(webm, audioCut)
    const applied = (await edits.apply(command)).project
    const expected = structuredClone(project.sequence)
    if (muteOnly) Object.assign(expected.tracks.find(t => t.id === 'sound')!, { muted: true })
    else Object.assign(expected.tracks.flatMap(t => t.clips).find(c => c.id === clipId)!, { outMs })
    expect(applied.sequence).toEqual({ ...expected, revision: project.revision + 1 })
    expect((await edits.apply(command)).duplicate).toBe(true)
    const workflow = await graph.getPrimaryWorkflow('board', (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [{
      type: 'edit_sequence', id: 'cut', position: { x: 0, y: 0 }, data: { name: 'Recovery', sequence: {
        id: 'legacy', revision: 0, tracks: [{ id: 'picture', kind: 'video', clips: [] }],
      } },
    }] }))
    const attached = await edits.attachToCanvas({ editProjectId: id, expectedRevision: applied.revision, workflowId: workflow.id, nodeId: 'cut', expectedGraphRevision: 0 })
    const coldGraph = new WorkflowRepository({ dataDirectory: root })
    const native = new EditProjectService(root, coldGraph, undefined, undefined, assets)
    expect(await native.get(id)).toEqual(attached)
    expect((await coldGraph.getWorkflow(workflow.id)).nodes[0]).toMatchObject({ id: 'cut', data: { editProjectId: id } })
    const out = resolve('../../output/f-opencut', useTones ? target : '.')
    await mkdir(out, { recursive: true })
    const exportNative = async (revision: number, fileName: string) => {
      const file = join(root, fileName)
      const media = new EditProjectMedia(native, join(root, 'render'), (_, source) => assets.resolveOriginal(source), async () => file)
      const result = await media.export({ editProjectId: id, expectedRevision: revision, width: 320, height: 180,
        frameRate: { numerator: 25, denominator: 1 } })
      expect(result).toEqual({ cancelled: false, revision, fileName })
      await copyFile(file, join(out, fileName))
      return file
    }
    let nativeMuted, nativeUndo, nativeRedo
    if (muteOnly) {
      expect(prepareClassicExchange(await native.get(id), proofs).document.scenes[0]!.tracks).toEqual(cold.output.reopened.scenes[0].tracks)
      nativeMuted = await checkMuted(await exportNative(attached.revision, 'native-muted.mp4'))
    }
    const undo = (await native.apply({ ...request, expectedRevision: attached.revision, operationId: 'undo', type: 'undo' })).project
    expect(undo.sequence).toEqual({ ...project.sequence, revision: undo.revision })
    if (muteOnly) nativeUndo = await decode(await exportNative(undo.revision, 'native-undo.mp4'), true)
    const redo = (await native.apply({ ...request, expectedRevision: undo.revision, operationId: 'redo', type: 'redo' })).project
    expect(redo.sequence).toEqual({ ...applied.sequence, revision: redo.revision })
    expect(redo.assets).toEqual(project.assets)
    expect((await readOriginals()).map((data, i) => classicMediaProof(add[i]!.id, data))).toEqual(proofs)
    let audioEvidence
    if (audioCut) {
      // Independently resolve the actual migrated WAV after native reopen, undo and redo.
      const media = new EditProjectMedia(native, join(root, 'render'), (_, source) => assets.resolveOriginal(source), denied)
      const { peaks } = await media.waveform({ editProjectId: id, expectedRevision: redo.revision, clipId })
      expect(peaks).toHaveLength(256)
      const audio = redo.sequence.tracks.find(t => t.id === 'sound')!.clips[0]!
      const wav = (await assets.resolveOriginal(audio.source))!.filePath
      const before = first.output.beforeWave, after = cold.output.coldWave
      // Compare the centers of the three 200 ms regions; native bins cover the full original.
      const centerPeaks = [100, 300, 500].map(ms => peaks[Math.floor((audio.inMs + ms) * peaks.length / audio.source.durationMs)]!)
      for (const [i, amp] of centerPeaks.entries()) expect(amp).toBeCloseTo(after.peaks[5 + i * 10], 2)
      const nativeCut = await decode(await exportNative(redo.revision, 'native-cut.mp4'), true)
      audioEvidence = { ...await checkAudio(root, wav, before.peaks, after.peaks, cold.output.channels), nativeCut,
        nativeBins: peaks.length, centerPeaks, waveformEndDeltaSamples: { before: before.end - 48510, after: after.end - 35280 } }
      const projected = prepareClassicExchange(redo, proofs)
      const actualTracks = projected.document.scenes[0]!.tracks
      // The split command's generated label isn't a rename of the managed asset.
      const element = actualTracks.audio[0]!.elements[0]!
      expect(element.name).toBe(add[1]!.name)
      element.name += ' (left)'
      expect(actualTracks).toEqual(cold.output.reopened.scenes[0].tracks)
    }
    if (muteOnly) {
      const reopened = new EditProjectService(root, new WorkflowRepository({ dataDirectory: root }), undefined, undefined, assets)
      expect(await reopened.get(id)).toEqual(redo)
      nativeRedo = await checkMuted(await exportNative(redo.revision, 'native-redo.mp4'))
      await expect(reopened.apply({ ...command, operationId: 'stale-mute' })).rejects.toThrow('revision_conflict')
      expect(await reopened.get(id)).toEqual(redo)
    }
    if (!muteOnly) await copyFile(webm, join(out, 'classic.webm'))
    await copyFile(join(root, 'muted.webm'), join(out, 'muted.webm'))
    await writeFile(join(out, 'evidence.json'), JSON.stringify({ upstream: CLASSIC, runtime: createRequire(import.meta.url)('electron/package.json').version,
      host: 'Two upstream commands with a minimal EditorCore host, not the full app', first: first.output, cold: cold.output,
      bundle: classicMediaProof('classic.js', await readFile(join(fixture, 'classic.js'))),
      warnings: bridge.warnings, review, decoded, nativeMuted, nativeUndo, nativeRedo, audioEvidence,
      webm: classicMediaProof(basename(webm), await readFile(webm)), command, project, attached, undo, redo }, null, 2))
  } finally { await db.close() }
}, 140000)
