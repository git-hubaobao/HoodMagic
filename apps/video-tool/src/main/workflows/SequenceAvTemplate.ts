import { createHash } from 'node:crypto'
import { sanitizeEditSequence, validateWorkflowConnection, type EditSequence, type EditSequenceSource, type WorkflowDocument } from '@hoodmagic/video-core'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { PortableProjectBundle } from '../../shared/workbench/portableProject'
import type { RecomputedSequenceClip, SequenceAvTemplate, SequenceAvTemplatePreview, TemplateRequiredSlot } from '../../shared/workbench/templates'
import { portableAssetUrl } from '../workbench/projects/PortableProjectIdentityMap'
import type { PortableProjectOriginal } from '../workbench/projects/PortableProjectAssembly'
import type { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { resolveNativeSequenceMediaSource } from '../videos/NativeSequenceVideoProbe'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'

type Timeline = Extract<WorkflowDocument['nodes'][number], { type: 'edit_sequence' }>
type MediaFacts = EditSequenceSource & { filePath: string }
const SLOT = 'main-video'
const SPLITTER = 'separate-av'
const TIMELINE = 'output'
const FILM = 'film'
export const avTarget = (port: RecomputedSequenceClip['port']): 'sequencePicture' | 'sequenceAudio' => port === 'silentVideo' ? 'sequencePicture' : 'sequenceAudio'
export const avKind = (port: RecomputedSequenceClip['port']) => port === 'silentVideo' ? 'video' : 'audio'
export const minimumAvDuration = (plan: SequenceAvTemplate) => Math.max(...plan.clips.map(clip => clip.outMs))
const fixedOnly = (detail: string) => new WorkbenchInputError('sequence_output_template_fixed_only', `The adopted outputs can only be used as fixed media (${detail}).`)

export function parseSequenceAvTemplate(value: unknown): SequenceAvTemplate {
  if (!libraryRecord(value) || Object.keys(value).length !== 3 || !Array.isArray(value.clips) || value.clips.length !== 2)
    throw fixedOnly('missing clip recipe')
  const number = (raw: unknown) => {
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) throw fixedOnly('invalid clip timing')
    return raw
  }
  const clips = value.clips.map((raw): RecomputedSequenceClip => {
    if (!libraryRecord(raw) || Object.keys(raw).length !== 5 || (raw.port !== 'silentVideo' && raw.port !== 'separatedAudio'))
      throw fixedOnly('invalid clip port')
    const clip: RecomputedSequenceClip = { port: raw.port, trackIndex: number(raw.trackIndex), startMs: number(raw.startMs), inMs: number(raw.inMs), outMs: number(raw.outMs) }
    if (clip.outMs <= clip.inMs) throw fixedOnly('empty source range')
    return clip
  })
  if (new Set(clips.map(clip => clip.port)).size !== 2) throw fixedOnly('missing named port')
  return { inputNodeId: libraryIdentity(value.inputNodeId), splitterNodeId: libraryIdentity(value.splitterNodeId), clips }
}

export const avPlanClipId = (timelineId: string, port: RecomputedSequenceClip['port']) =>
  `recipe-${createHash('sha256').update(JSON.stringify([timelineId, port])).digest('hex')}`

export function checkAvTemplateRoutes(workflow: WorkflowDocument, timeline: Timeline, plan: SequenceAvTemplate, renderNodeId: string) {
  const input = workflow.nodes.find(node => node.id === plan.inputNodeId)
  const splitter = workflow.nodes.find(node => node.id === plan.splitterNodeId)
  const film = workflow.nodes.find(node => node.id === renderNodeId)
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
    const incoming = workflow.edges.filter(link => link.targetNodeId === target && link.targetHandle === targetHandle)
    const link = incoming[0]
    return incoming.length === 1 && link?.sourceNodeId === source && link.sourceHandle === sourceHandle && validateWorkflowConnection(workflow, link).ok ? link : undefined
  }
  if (input?.type !== 'video_asset' || splitter?.type !== 'local_media_recipe' || splitter.data.recipe.kind !== 'separate_av' ||
      film?.type !== 'local_media_recipe' || film.data.recipe.kind !== 'render_sequence' ||
      !edge(input.id, 'video', splitter.id, 'localMedia') || !edge(timeline.id, 'sequence', film.id, 'localMedia'))
    throw fixedOnly('missing separator, input or film route')
  const routes = plan.clips.map(clip => {
    const link = edge(splitter.id, clip.port, timeline.id, avTarget(clip.port))
    if (!link || timeline.data.sequence.tracks[clip.trackIndex]?.kind !== avKind(clip.port)) throw fixedOnly(`invalid route for ${clip.port}`)
    return { edgeId: link.id, sourceNodeId: splitter.id, sourcePort: clip.port, targetTrack: avTarget(clip.port) }
  })
  return { input, splitter, film, routes, audioStreamIndex: splitter.data.recipe.audioStreamIndex ?? 0 }
}

export function validateAvTemplate(bundle: PortableProjectBundle, slots: readonly TemplateRequiredSlot[]): Timeline {
  const plan = parseSequenceAvTemplate(bundle.manifest.sequenceAv)
  const timeline = bundle.canvas.nodes.find(node => node.type === 'edit_sequence')
  const film = bundle.canvas.nodes.find(node => node.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence')
  const slot = slots[0], material = bundle.materials.find(item => item.id === slot?.id)
  if (timeline?.type !== 'edit_sequence' || !film || slots.length !== 1 || slot?.id !== plan.inputNodeId || slot.nodeId !== slot.id ||
      slot.mediaKind !== 'video' || slot.reason !== 'bind_sequence_video' || !slot.required || slot.field !== 'sequenceMedia' || material?.content.kind !== 'missing' ||
      bundle.canvas.nodes.filter(node => node.type === 'edit_sequence').length !== 1 || bundle.canvas.nodes.length !== bundle.materials.length + 3 ||
      bundle.results.length || bundle.inputs.length || bundle.storyboards) throw fixedOnly('invalid template graph')
  const graph = { nodes: bundle.canvas.nodes, edges: bundle.canvas.edges } as WorkflowDocument
  checkAvTemplateRoutes(graph, timeline, plan, film.id)
  const fixedClips = timeline.data.sequence.tracks.flatMap(track => track.clips)
  if (!fixedClips.length || fixedClips.some(({ source }) => {
    const fixed = bundle.materials.find(item => item.id === source.assetId)
    const node = bundle.canvas.nodes.find(item => item.id === source.nodeId)
    return source.output || source.archive || node?.type !== 'video_asset' || node.data.assetId !== source.assetId ||
      fixed?.mediaKind !== 'video' || fixed.content.kind !== 'managed' || fixed.content.sha256 !== source.contentHash ||
      !graph.edges.some(edge => edge.sourceNodeId === node.id && edge.sourceHandle === 'video' && edge.targetNodeId === timeline.id && edge.targetHandle === 'sequenceMedia' && validateWorkflowConnection(graph, edge).ok)
  })) throw fixedOnly('invalid fixed original')
  const checked = withAvPlanningClips(timeline.data.sequence, plan, timeline.id)
  if (!sanitizeEditSequence(checked)) throw fixedOnly('overlapping or invalid clip timing')
  return timeline
}

function withAvPlanningClips(sequence: EditSequence, plan: SequenceAvTemplate, timelineId: string): EditSequence {
  return { ...sequence, tracks: sequence.tracks.map((track, index) => ({ ...track, clips: [...track.clips,
    ...plan.clips.filter(clip => clip.trackIndex === index).map(clip => ({
      id: avPlanClipId(timelineId, clip.port), startMs: clip.startMs, inMs: clip.inMs, outMs: clip.outMs, muted: clip.port === 'silentVideo',
      source: { nodeId: plan.splitterNodeId, assetId: plan.splitterNodeId, contentHash: '0'.repeat(64), durationMs: clip.outMs },
    }))].sort((a, b) => a.startMs - b.startMs) })) }
}

export async function checkAvSlot(facts: MediaFacts, plan: SequenceAvTemplate, audioStreamIndex: number, label: string) {
  const minimum = minimumAvDuration(plan)
  if (facts.durationMs < minimum) throw new WorkbenchInputError('sequence_recipe_trim_out_of_range', `${label} requires ${minimum} ms. The source has ${facts.durationMs} ms.`)
  const inspected = await inspectVideoInputFile(facts.filePath, 'Video')
  if ((inspected.audioTrackCount ?? 0) <= audioStreamIndex)
    throw new WorkbenchInputError('sequence_recipe_audio_track_missing', `${label} requires audio track ${audioStreamIndex + 1}.`)
}

export async function freezeAvTemplateOriginal(managed: ManagedContentStore, facts: MediaFacts, label: string, signal: AbortSignal, ownerOperationId?: string) {
  const { content } = await managed.importFile(facts.filePath, { originalName: label, signal, ...(ownerOperationId ? { ownerOperationId } : {}) })
  if (content.contentKind !== 'video' || content.sha256 !== facts.contentHash)
    throw new WorkbenchInputError('sequence_recipe_original_changed', `The original ${label} changed during capture.`)
  const original = await managed.resolve(content.id)
  const materialContent = { kind: 'managed' as const, contentId: content.id, sha256: content.sha256, sizeBytes: content.sizeBytes, mimeType: content.mimeType }
  return { original, materialContent }
}

export async function captureAvTemplate(value: {
  workflow: WorkflowDocument; timeline: Timeline; renderNodeId?: string; empty: PortableProjectBundle; title: string; managed: ManagedContentStore
  resolveMedia(nodeId: string): ReturnType<typeof resolveNativeSequenceMediaSource>
  verifyOutput?(workflow: WorkflowDocument, source: EditSequenceSource, current: boolean): Promise<EditSequenceSource | undefined>
  signal: AbortSignal; ownerOperationId?: string
}) {
  const { workflow, timeline, empty, title, managed, signal } = value
  const adopted = timeline.data.sequence.tracks.flatMap((track, trackIndex) => track.clips.flatMap(clip => clip.source.output ? [
    { clip, plan: { port: clip.source.output.port, trackIndex, inMs: clip.inMs, outMs: clip.outMs, startMs: clip.startMs } },
  ] : []))
  const first = adopted[0]?.clip.source
  if (!first?.output || adopted.length !== 2 || new Set(adopted.map(item => item.plan.port)).size !== 2 || adopted.some(({ clip }) =>
    clip.source.archive || clip.source.output?.operationId !== first.output?.operationId || clip.source.nodeId !== first.nodeId ||
    clip.muted !== (clip.source.output?.port === 'silentVideo'))) throw fixedOnly('the linked video and audio must come from one verifiable separation')
  const inputLink = workflow.edges.filter(edge => edge.targetNodeId === first.nodeId && edge.targetHandle === 'localMedia')
  if (inputLink.length !== 1) throw fixedOnly('the separator has no unique source video')
  const sourceNodeId = inputLink[0]!.sourceNodeId
  // The existing editor allows capturing a timeline without a saved film node.
  const syntheticFilmId = '__capture_av_film__'
  const filmId = value.renderNodeId ?? syntheticFilmId
  const graph: WorkflowDocument = value.renderNodeId ? workflow : { ...workflow,
    nodes: [...workflow.nodes, { id: filmId, type: 'local_media_recipe', position: timeline.position, data: { name: 'Film', recipe: {
      kind: 'render_sequence', width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 },
    } } }], edges: [...workflow.edges, { id: syntheticFilmId, sourceNodeId: timeline.id, sourceHandle: 'sequence', targetNodeId: filmId, targetHandle: 'localMedia', order: 0 }] }
  const plan = { inputNodeId: SLOT, splitterNodeId: SPLITTER, clips: adopted.map(item => item.plan) }
  const { splitter, film, audioStreamIndex } = checkAvTemplateRoutes(graph, timeline, { ...plan, inputNodeId: sourceNodeId, splitterNodeId: first.nodeId }, filmId)
  for (const { clip } of adopted) {
    const verified = await value.verifyOutput?.(workflow, clip.source, true).catch(() => undefined)
    if (!verified || verified.assetId !== clip.source.assetId || verified.contentHash !== clip.source.contentHash || verified.durationMs !== clip.source.durationMs)
      throw fixedOnly('the adopted receipt and the saved input or recipe no longer match')
  }
  await checkAvSlot(await value.resolveMedia(sourceNodeId), plan, audioStreamIndex, 'Main video')

  const originals = new Map<string, PortableProjectOriginal>()
  const fixed = new Map<string, { original: EditSequenceSource; nodeId: string }>()
  const nodes: WorkflowDocument['nodes'] = [
    { id: SLOT, type: 'video_asset', position: { x: 0, y: 300 }, data: { assetId: SLOT, assetUrl: portableAssetUrl(SLOT), name: 'Main video', namespace: 'public', status: 'Unknown' } },
    { id: SPLITTER, type: 'local_media_recipe', position: { x: 300, y: 300 }, data: { name: splitter.data.name, recipe: splitter.data.recipe } },
    { id: FILM, type: 'local_media_recipe', position: { x: 1000, y: 0 }, data: { name: film.data.name, recipe: film.data.recipe } },
  ]
  const edges: WorkflowDocument['edges'] = [
    { id: 'video-to-separator', sourceNodeId: SLOT, sourceHandle: 'video', targetNodeId: SPLITTER, targetHandle: 'localMedia', order: 0 },
    ...plan.clips.map(({ port }) => ({ id: port, sourceNodeId: SPLITTER, sourceHandle: port, targetNodeId: TIMELINE, targetHandle: avTarget(port), order: 0 })),
    { id: 'to-film', sourceNodeId: TIMELINE, sourceHandle: 'sequence', targetNodeId: FILM, targetHandle: 'localMedia', order: 0 },
  ]
  const materials: PortableProjectBundle['materials'][number][] = [{ id: SLOT, name: 'Main video', mediaKind: 'video', content: { kind: 'missing', dependencyId: SLOT, label: 'Main video' } }]
  const tracks = []
  for (const [index, track] of timeline.data.sequence.tracks.entries()) {
    const clips = []
    for (const clip of track.clips) {
      if (clip.source.output) continue
      const source = clip.source
      let binding = fixed.get(source.nodeId)
      if (!binding) {
        const node = workflow.nodes.find(node => node.id === source.nodeId)
        if (node?.type !== 'video_asset' || node.id === sourceNodeId || track.kind !== 'video' || !workflow.edges.some(edge =>
          edge.sourceNodeId === node.id && edge.targetNodeId === timeline.id && edge.targetHandle === 'sequenceMedia' && validateWorkflowConnection(workflow, edge).ok))
          throw fixedOnly('the fixed picture source must be a separate original')
        const facts = await value.resolveMedia(node.id)
        const id = `fixed-${fixed.size + 1}`
        const { original, materialContent } = await freezeAvTemplateOriginal(managed, facts, node.data.name, signal, value.ownerOperationId)
        originals.set(original.content.id, original)
        binding = { original: facts, nodeId: id }
        fixed.set(node.id, binding)
        nodes.push({ id, type: 'video_asset', position: { x: 0, y: (fixed.size - 1) * 160 }, data: {
          assetId: id, assetUrl: portableAssetUrl(id), name: node.data.name, namespace: 'public', status: 'Active',
        } })
        edges.push({ id: `${id}-to-timeline`, sourceNodeId: id, sourceHandle: 'video', targetNodeId: TIMELINE, targetHandle: 'sequenceMedia', order: fixed.size - 1 })
        materials.push({ id, name: node.data.name, mediaKind: 'video', libraryOrigin: 'local', content: materialContent })
      }
      if (binding.original.contentHash !== source.contentHash || binding.original.assetId !== source.assetId || binding.original.durationMs !== source.durationMs)
        throw fixedOnly('the fixed picture original has changed')
      clips.push({ ...clip, id: `clip-${index}-${clips.length}`, source: { ...source, nodeId: binding.nodeId, assetId: binding.nodeId } })
    }
    tracks.push({ ...track, id: `track-${index}`, clips, ...(track.cues ? { cues: track.cues.map((cue, i) => ({ ...cue, id: `cue-${index}-${i}` })) } : {}) })
  }
  nodes.push({ id: TIMELINE, type: 'edit_sequence', position: { x: 650, y: 0 }, data: { name: timeline.data.name,
    sequence: { id: 'sequence', revision: 1, tracks },
  } })
  const requiredSlots: TemplateRequiredSlot[] = [{ id: SLOT, nodeId: SLOT, field: 'sequenceMedia', label: 'Main video', mediaKind: 'video', required: true, reason: 'bind_sequence_video' }]
  const bundle: PortableProjectBundle = { ...empty, canvas: { ...empty.canvas, name: title, nodes, edges }, materials, manifest: {
    ...empty.manifest, sequenceAv: plan, externalDependencies: [{ id: SLOT, kind: 'missing_original', label: 'Main video',
      reason: 'Bind a local video to recalculate the named outputs.', references: [{ nodeId: SLOT, slot: 'sequenceMedia' }] }],
  } }
  return { bundle, requiredSlots, originals: [...originals.values()] }
}

export function avTemplatePreview(bundle: PortableProjectBundle, slots: readonly TemplateRequiredSlot[]): SequenceAvTemplatePreview | undefined {
  const plan = bundle.manifest.sequenceAv
  if (!plan) return undefined
  const timeline = validateAvTemplate(bundle, slots)
  const splitter = bundle.canvas.nodes.find(node => node.id === plan.splitterNodeId)
  const audioTrack = splitter?.type === 'local_media_recipe' && splitter.data.recipe.kind === 'separate_av' ? (splitter.data.recipe.audioStreamIndex ?? 0) + 1 : 1
  return { fixedOriginals: bundle.materials.flatMap(item => item.content.kind === 'managed' ? [{ label: item.name, sha256: item.content.sha256 }] : []),
    subtitles: timeline.data.sequence.tracks.flatMap(track => (track.cues ?? []).map(({ text, startMs, endMs }) => ({ text, startMs, endMs }))),
    input: { label: slots[0]!.label, minDurationMs: minimumAvDuration(plan), audioTrack }, clips: plan.clips }
}

/** On repeated explicit runs, use the instance's current cuts, never recopy the template cuts over edits. */
export function instanceAvPlan(timeline: Timeline, plan: SequenceAvTemplate): SequenceAvTemplate {
  const adopted = timeline.data.sequence.tracks.flatMap((track, trackIndex) => track.clips.flatMap(clip => clip.source.output ? [{ clip, trackIndex }] : []))
  if (!adopted.length) return plan
  if (adopted.length !== plan.clips.length || adopted.some(({ clip }) => clip.source.archive || clip.source.nodeId !== plan.splitterNodeId))
    throw fixedOnly('the instance no longer has the expected adopted pair')
  const clips = plan.clips.map(item => {
    const found = adopted.find(({ clip }) => clip.source.output?.port === item.port && clip.id === avPlanClipId(timeline.id, item.port))
    if (!found) throw fixedOnly(`the instance is missing ${item.port}`)
    const { startMs, inMs, outMs } = found.clip
    return { port: item.port, trackIndex: found.trackIndex, startMs, inMs, outMs }
  })
  return { ...plan, clips }
}

export async function preflightAvTemplate(workflow: WorkflowDocument, timeline: Timeline, plan: SequenceAvTemplate, renderNodeId: string,
  readOriginal: (workflow: WorkflowDocument, nodeId: string) => Promise<MediaFacts>) {
  const routes = checkAvTemplateRoutes(workflow, timeline, plan, renderNodeId)
  const label = routes.input.data.name
  const source = await readOriginal(workflow, plan.inputNodeId).catch(() => {
    throw new WorkbenchInputError('sequence_recipe_local_video_required', `${label} requires a readable local video.`)
  })
  await checkAvSlot(source, plan, routes.audioStreamIndex, label)
  for (const track of timeline.data.sequence.tracks) for (const { source } of track.clips) {
    if (source.output) continue
    const original = await readOriginal(workflow, source.nodeId).catch(() => undefined)
    if (!original || original.assetId !== source.assetId || original.contentHash !== source.contentHash || original.durationMs !== source.durationMs)
      throw new WorkbenchInputError('template_original_missing', `The fixed original SHA-256 ${source.contentHash} is missing or has changed.`)
  }
  return routes
}
