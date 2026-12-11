import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createPrimaryWorkflow, type EditSequenceSource, type WorkflowDocument, type WorkflowEdge, type WorkflowEditSequenceNode } from '@hoodmagic/video-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT, PORTABLE_PROJECT_VERSION, type PortableProjectBundle } from '../../shared/workbench/portableProject'
import type { SequenceAvTemplate, TemplateRequiredSlot } from '../../shared/workbench/templates'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { avTemplatePreview, captureAvTemplate, checkAvTemplateRoutes, parseSequenceAvTemplate, preflightAvTemplate, validateAvTemplate } from './SequenceAvTemplate'

const FIXED_ONLY = 'sequence_output_template_fixed_only'
const stamp = '2026-12-02T00:00:00.000Z'
const position = { x: 0, y: 0 }
const plan: SequenceAvTemplate = {
  inputNodeId: 'main-video', splitterNodeId: 'separate-av', clips: [
    { port: 'silentVideo', trackIndex: 0, startMs: 2000, inMs: 2000, outMs: 5000 },
    { port: 'separatedAudio', trackIndex: 1, startMs: 2000, inMs: 2000, outMs: 5000 },
  ],
}
const slot: TemplateRequiredSlot = { id: 'main-video', nodeId: 'main-video', field: 'sequenceMedia', label: 'Main video', mediaKind: 'video', required: true, reason: 'bind_sequence_video' }
const subtitle = { id: 'opening-title', startMs: 350, endMs: 1650, text: 'LOCAL INTRO' }
const inputSource: EditSequenceSource = { nodeId: 'main-video', assetId: 'main-video', contentHash: 'a'.repeat(64), durationMs: 6000 }
const fixedSource: EditSequenceSource = { nodeId: 'fixed-1', assetId: 'fixed-1', contentHash: 'b'.repeat(64), durationMs: 2000 }
const dependency = { id: slot.id, kind: 'missing_original', label: slot.label, reason: 'Bind a local video', references: [{ nodeId: slot.nodeId, slot: slot.field }] } as const

const edge = (id: string, sourceNodeId: string, sourceHandle: WorkflowEdge['sourceHandle'], targetNodeId: string, targetHandle: WorkflowEdge['targetHandle']): WorkflowEdge =>
  ({ id, sourceNodeId, sourceHandle, targetNodeId, targetHandle, order: 0 })

function fixture(fixed = fixedSource, audioStreamIndex = 0) {
  const timeline: WorkflowEditSequenceNode = {
    id: 'output', type: 'edit_sequence', position, data: { name: 'Five seconds', sequence: { id: 'sequence', revision: 1, tracks: [
      { id: 'picture', kind: 'video', clips: [{ id: 'intro', source: fixed, startMs: 0, inMs: 0, outMs: 2000, muted: false }] },
      { id: 'sound', kind: 'audio', clips: [] },
      { id: 'subtitles', kind: 'subtitle', clips: [], cues: [subtitle] },
    ] } },
  }
  const workflow = createPrimaryWorkflow('av-template-contract', stamp)
  workflow.nodes = [
    { id: slot.nodeId, type: 'video_asset', position, data: { name: slot.label, assetId: slot.id, assetUrl: `hoodmagic-media://portable/${slot.id}`, namespace: 'public', status: 'Unknown' } },
    { id: fixed.nodeId, type: 'video_asset', position, data: { name: 'Intro', assetId: fixed.assetId, assetUrl: `hoodmagic-media://portable/${fixed.assetId}`, namespace: 'public', status: 'Active' } },
    { id: plan.splitterNodeId, type: 'local_media_recipe', position, data: { name: 'Separate', recipe: { kind: 'separate_av', audioStreamIndex } } },
    timeline,
    { id: 'film', type: 'local_media_recipe', position, data: { name: 'Named Film', recipe: { kind: 'render_sequence', width: 640, height: 360, frameRate: { numerator: 30, denominator: 1 } } } },
  ]
  workflow.edges = [
    edge('input', slot.nodeId, 'video', plan.splitterNodeId, 'localMedia'),
    edge('picture-link', plan.splitterNodeId, 'silentVideo', timeline.id, 'sequencePicture'),
    edge('audio-link', plan.splitterNodeId, 'separatedAudio', timeline.id, 'sequenceAudio'),
    edge('fixed-link', fixed.nodeId, 'video', timeline.id, 'sequenceMedia'),
    edge('film-link', timeline.id, 'sequence', 'film', 'localMedia'),
  ]
  const bundle: PortableProjectBundle = {
    manifest: { format: PORTABLE_PROJECT_FORMAT, formatVersion: PORTABLE_PROJECT_VERSION, packageId: 'package-av', title: 'AV recipe', createdAt: stamp,
      producerVersion: 'test', canvasSchema: PORTABLE_CANVAS_SCHEMA, documents: PORTABLE_PROJECT_DOCUMENTS, files: [], externalDependencies: [dependency],
      runtimeBindingHints: [], sequenceAv: plan },
    canvas: { schema: PORTABLE_CANVAS_SCHEMA, name: workflow.name, viewport: workflow.viewport, nodes: workflow.nodes, edges: workflow.edges, groups: [] },
    materials: [
      { id: slot.id, name: slot.label, mediaKind: 'video', content: { kind: 'missing', label: slot.label, dependencyId: slot.id } },
      { id: fixed.assetId, name: 'Intro', mediaKind: 'video', content: { kind: 'managed', contentId: `${fixed.contentHash}.mp4`, sha256: fixed.contentHash, sizeBytes: 123, mimeType: 'video/mp4' } },
    ], results: [], inputs: [],
  }
  return { timeline, workflow, bundle }
}

describe('AV template manifest contract', () => {
  it('round-trips the two symbolic outputs and previews originals, captions, input and source cuts separately', () => {
    const { bundle, timeline } = fixture(fixedSource, 1)
    expect(parseSequenceAvTemplate(JSON.parse(JSON.stringify(plan)))).toEqual(plan)
    expect(validateAvTemplate(bundle, [slot])).toEqual(timeline)
    expect(avTemplatePreview(bundle, [slot])).toEqual({
      fixedOriginals: [{ label: 'Intro', sha256: fixedSource.contentHash }],
      subtitles: [{ text: 'LOCAL INTRO', startMs: 350, endMs: 1650 }],
      input: { label: slot.label, minDurationMs: 5000, audioTrack: 2 },
      clips: plan.clips,
    })
  })

  const [picture, sound] = plan.clips
  it.each([
    ['unsupported output', { ...plan, clips: [picture, { ...sound, port: 'mixedAudio' }] }, 'invalid clip port'],
    ['duplicate output', { ...plan, clips: [picture, picture] }, 'missing named port'],
    ['one output', { ...plan, clips: [picture] }, 'missing clip recipe'],
    ['empty source range', { ...plan, clips: [picture, { ...sound, outMs: 2000 }] }, 'empty source range'],
    ['fractional position', { ...plan, clips: [picture, { ...sound, startMs: 2000.5 }] }, 'invalid clip timing'],
    ['old operation identity', { ...plan, clips: [picture, { ...sound, operationId: 'old-operation' }] }, 'invalid clip port'],
    ['old approval', { ...plan, approval: 'old-approval' }, 'missing clip recipe'],
  ])('rejects %s instead of treating it as a runnable recipe', (_name, malformed, detail) => {
    expect(() => parseSequenceAvTemplate(malformed)).toThrow(expect.objectContaining({ code: FIXED_ONLY, message: expect.stringContaining(detail) }))
  })

  it.each([
    { name: 'no slots', slots: [] },
    { name: 'an optional input', slots: [{ ...slot, required: false }] },
    { name: 'an audio input', slots: [{ ...slot, mediaKind: 'audio' }] },
    { name: 'a different slot field', slots: [{ ...slot, field: 'localMedia' }] },
    { name: 'a slot on the separator', slots: [{ ...slot, nodeId: plan.splitterNodeId }] },
    { name: 'a second slot', slots: [slot, { ...slot, id: 'second-source' }] },
  ] satisfies { name: string; slots: TemplateRequiredSlot[] }[])('rejects $name', ({ slots }) => {
    expect(() => validateAvTemplate(fixture().bundle, slots)).toThrow(expect.objectContaining({ code: FIXED_ONLY }))
  })

  it('requires an unbound input slot and a fixed original that matches the timeline hash', () => {
    const { bundle } = fixture()
    const [input, intro] = bundle.materials
    if (!input || intro?.content.kind !== 'managed') throw new Error('Expected input and managed intro materials')
    expect(() => validateAvTemplate({ ...bundle, materials: [{ ...input, content: intro.content }, intro] }, [slot]))
      .toThrow(expect.objectContaining({ code: FIXED_ONLY, message: expect.stringContaining('invalid template graph') }))
    const badIntro = { ...intro, content: { ...intro.content, sha256: 'c'.repeat(64) } }
    expect(() => validateAvTemplate({ ...bundle, materials: [input, badIntro] }, [slot]))
      .toThrow(expect.objectContaining({ code: FIXED_ONLY, message: expect.stringContaining('invalid fixed original') }))
  })

  it('rejects a planned cut overlapping the end of the fixed picture', () => {
    const { bundle } = fixture()
    const overlapped = { ...plan, clips: plan.clips.map(clip => ({ ...clip, startMs: 1999 })) }
    expect(() => validateAvTemplate({ ...bundle, manifest: { ...bundle.manifest, sequenceAv: overlapped } }, [slot]))
      .toThrow(expect.objectContaining({ code: FIXED_ONLY, message: expect.stringContaining('overlapping or invalid clip timing') }))
  })
})

describe('AV template routes', () => {
  it('resolves exactly the declared named endpoints and the chosen audio stream', () => {
    const { workflow, timeline } = fixture(fixedSource, 1)
    expect(checkAvTemplateRoutes(workflow, timeline, plan, 'film')).toMatchObject({
      input: { id: 'main-video' }, splitter: { id: 'separate-av' }, film: { id: 'film' }, audioStreamIndex: 1,
      routes: [
        { edgeId: 'picture-link', sourceNodeId: 'separate-av', sourcePort: 'silentVideo', targetTrack: 'sequencePicture' },
        { edgeId: 'audio-link', sourceNodeId: 'separate-av', sourcePort: 'separatedAudio', targetTrack: 'sequenceAudio' },
      ],
    })
  })

  it.each([
    { name: 'no film route', change: (edges: WorkflowEdge[]) => edges.filter(link => link.id !== 'film-link'), detail: 'missing separator, input or film route' },
    { name: 'second input', change: (edges: WorkflowEdge[]) => [...edges, edge('other-input', 'fixed-1', 'video', 'separate-av', 'localMedia')], detail: 'missing separator, input or film route' },
    { name: 'swapped video port', change: (edges: WorkflowEdge[]) => edges.map(link => link.id === 'picture-link' ? { ...link, sourceHandle: 'separatedAudio' as const } : link), detail: 'invalid route for silentVideo' },
    { name: 'missing audio route', change: (edges: WorkflowEdge[]) => edges.filter(link => link.id !== 'audio-link'), detail: 'invalid route for separatedAudio' },
  ])('rejects $name before reading any media', async ({ change, detail }) => {
    const { workflow, timeline } = fixture()
    workflow.edges = change(workflow.edges)
    const readOriginal = vi.fn()
    await expect(preflightAvTemplate(workflow, timeline, plan, 'film', readOriginal))
      .rejects.toMatchObject({ code: FIXED_ONLY, message: expect.stringContaining(detail) })
    expect(readOriginal).not.toHaveBeenCalled()
  })

  it('does not use a correctly wired port on the wrong timeline track kind', () => {
    const { workflow, timeline } = fixture()
    const clips = plan.clips.map(clip => ({ ...clip, trackIndex: 1 - clip.trackIndex }))
    expect(() => checkAvTemplateRoutes(workflow, timeline, { ...plan, clips }, 'film'))
      .toThrow(expect.objectContaining({ code: FIXED_ONLY, message: expect.stringContaining('invalid route for silentVideo') }))
  })
})

describe('AV template capture and slot preflight with local media', () => {
  type Facts = EditSequenceSource & { filePath: string }
  let intro: Facts, main: Facts, silent: Facts
  let repository: SqliteGenerationRepository
  let managed: ManagedContentStore

  beforeAll(async () => {
    const parent = resolve('../../tmp/sequence-av-template-contract')
    await mkdir(parent, { recursive: true })
    const root = await mkdtemp(join(parent, 'case-'))
    repository = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
    managed = new ManagedContentStore(root, repository)
    const make = async (file: string, source: EditSequenceSource, seconds: number, frequency?: number): Promise<Facts> => {
      const filePath = join(root, file)
      await promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=blue:s=320x240:r=10:d=${seconds}`,
        ...(frequency ? ['-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=${seconds}`, '-c:a', 'aac'] : ['-an']),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', filePath], { windowsHide: true })
      return { ...source, filePath, durationMs: seconds * 1000, contentHash: createHash('sha256').update(await readFile(filePath)).digest('hex') }
    }
    ;[intro, main, silent] = await Promise.all([
      make('intro.mp4', fixedSource, 2, 1320), make('main.mp4', inputSource, 6, 440), make('silent.mp4', inputSource, 6),
    ])
  }, 20_000)
  afterAll(() => repository?.close())

  it('checks the new source and the exact fixed original without reading prior split artifacts', async () => {
    const { workflow, timeline } = fixture(intro)
    const readOriginal = vi.fn(async (_workflow: WorkflowDocument, nodeId: string) => nodeId === slot.nodeId ? main : intro)
    await expect(preflightAvTemplate(workflow, timeline, plan, 'film', readOriginal)).resolves.toMatchObject({ audioStreamIndex: 0 })
    expect(readOriginal.mock.calls.map(([, nodeId]) => nodeId)).toEqual([slot.nodeId, intro.nodeId])
  })

  it.each([
    { name: 'no bound input', input: () => undefined, code: 'sequence_recipe_local_video_required', detail: 'Main video requires a readable local video' },
    { name: 'too short', input: () => intro, code: 'sequence_recipe_trim_out_of_range', detail: 'Main video requires 5000 ms. The source has 2000 ms.' },
    { name: 'no audio', input: () => silent, code: 'sequence_recipe_audio_track_missing', detail: 'Main video requires audio track 1' },
    { name: 'requested second audio stream is absent', input: () => main, audioStreamIndex: 1, code: 'sequence_recipe_audio_track_missing', detail: 'Main video requires audio track 2' },
  ])('blocks $name before it reads the fixed intro', async ({ input, code, detail, audioStreamIndex }) => {
    const { workflow, timeline } = fixture(intro, audioStreamIndex)
    const readOriginal = vi.fn(async () => {
      const result = input()
      if (!result) throw new Error('not bound')
      return { ...result, nodeId: slot.nodeId, assetId: slot.id }
    })
    await expect(preflightAvTemplate(workflow, timeline, plan, 'film', readOriginal)).rejects.toMatchObject({ code, message: expect.stringContaining(detail) })
    expect(readOriginal).toHaveBeenCalledExactlyOnceWith(workflow, slot.nodeId)
  })

  it.each(['absent', 'different bytes'])('identifies a fixed original with %s by its saved digest', async kind => {
    const { workflow, timeline } = fixture(intro)
    const readOriginal = async (_workflow: WorkflowDocument, nodeId: string) => {
      if (nodeId === slot.nodeId) return main
      if (kind === 'absent') throw new Error('not found')
      return { ...intro, contentHash: 'f'.repeat(64) }
    }
    await expect(preflightAvTemplate(workflow, timeline, plan, 'film', readOriginal))
      .rejects.toMatchObject({ code: 'template_original_missing', message: expect.stringContaining(intro.contentHash) })
  })

  function adoptedFixture(archived = false) {
    // Only the sequence source identity belongs in the clip DTO; no local filePath.
    const { filePath: _fixedFile, ...fixed } = intro
    const { workflow, timeline, bundle } = fixture(fixed)
    const operationId = 'original-project-operation'
    const tracks = timeline.data.sequence.tracks.map((track, index) => {
      const clip = plan.clips.find(item => item.trackIndex === index)
      if (!clip) return track
      const contentHash = (index === 0 ? 'c' : 'd').repeat(64)
      const source: EditSequenceSource = { nodeId: plan.splitterNodeId, assetId: `${contentHash}.${index === 0 ? 'mp4' : 'wav'}`, contentHash, durationMs: 6000,
        output: { port: clip.port, operationId }, ...(archived ? { archive: { packageId: 'archive', projectId: 'old-project', workflowId: 'old-workflow', nodeId: 'old-separator' } } : {}) }
      return { ...track, clips: [...track.clips, { id: `old-${clip.port}`, source, inMs: clip.inMs, outMs: clip.outMs, startMs: clip.startMs, muted: index === 0 }] }
    })
    timeline.data.sequence = { ...timeline.data.sequence, tracks }
    const resolveMedia = vi.fn(async (nodeId: string) => {
      if (nodeId === slot.nodeId) return main
      if (nodeId === intro.nodeId) return intro
      throw new Error('unexpected source')
    })
    const { sequenceAv: _plan, ...manifest } = bundle.manifest
    const request = { workflow, timeline, renderNodeId: 'film', empty: { ...bundle, manifest }, title: 'Reusable edit', managed, resolveMedia, signal: new AbortController().signal }
    return { request, operationId }
  }

  it('converts current verified adopted outputs into a plan and freezes only the intro', async () => {
    const { request, operationId } = adoptedFixture()
    // This is the Main verification boundary; the test does not create fake successful jobs.
    const verifyOutput = vi.fn(async (_doc: WorkflowDocument, source: EditSequenceSource, _current: boolean) => source)
    const captured = await captureAvTemplate({ ...request, verifyOutput })
    expect(verifyOutput.mock.calls.map(([, source, current]) => [source.output?.port, source.output?.operationId, current]))
      .toEqual([['silentVideo', operationId, true], ['separatedAudio', operationId, true]])
    expect(captured.requiredSlots).toEqual([slot])
    expect(captured.bundle.manifest.sequenceAv).toEqual(plan)
    expect(captured.originals.map(item => item.content.sha256)).toEqual([intro.contentHash])
    const frozenTimeline = validateAvTemplate(captured.bundle, captured.requiredSlots)
    expect(frozenTimeline.data.sequence.tracks.map(track => track.clips.length)).toEqual([1, 0, 0])
    expect(frozenTimeline.data.sequence.tracks[0]?.clips[0]).toMatchObject({ startMs: 0, inMs: 0, outMs: 2000, muted: false, source: { contentHash: intro.contentHash } })
    expect(frozenTimeline.data.sequence.tracks[2]?.cues).toMatchObject([{ text: subtitle.text, startMs: subtitle.startMs, endMs: subtitle.endMs }])
    expect(captured.bundle.canvas.nodes.find(node => node.id === 'film')).toMatchObject({ data: { name: 'Named Film' } })
    const serialized = JSON.stringify(captured.bundle)
    expect(serialized).not.toContain(operationId)
    expect(serialized).not.toContain(main.contentHash)
    expect(serialized).not.toContain(`${'d'.repeat(64)}.wav`)
  })

  it.each(['archived', 'missing receipt', 'different receipt hash'])('keeps %s outputs fixed-only instead of guessing a recipe', async kind => {
    const { request } = adoptedFixture(kind === 'archived')
    const verifyOutput = vi.fn(async (_doc: WorkflowDocument, source: EditSequenceSource, _current: boolean) =>
      kind === 'missing receipt' ? undefined : { ...source, contentHash: 'e'.repeat(64) })
    await expect(captureAvTemplate({ ...request, verifyOutput })).rejects.toMatchObject({ code: FIXED_ONLY, message: expect.stringContaining('can only be used as fixed media') })
    expect(request.resolveMedia).not.toHaveBeenCalled()
    if (kind === 'archived') expect(verifyOutput).not.toHaveBeenCalled()
    else expect(verifyOutput.mock.calls[0]?.[2]).toBe(true)
  })
})
