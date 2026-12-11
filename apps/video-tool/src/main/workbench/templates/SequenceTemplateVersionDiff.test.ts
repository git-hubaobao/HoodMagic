import type { EditSequence, EditSequenceClip, WorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { PortableExternalDependency, PortableProjectMaterial } from '../../../shared/workbench/portableProject'
import type { TemplateRequiredSlot } from '../../../shared/workbench/templates'
import { assemblePortableProject } from '../projects/PortableProjectAssembly'
import { portableAssetUrl } from '../projects/PortableProjectIdentityMap'
import { createBlankCanvasBlueprint } from './CanvasTemplateBlueprint'
import { compareSequenceTemplateVersions } from './SequenceTemplateVersionDiff'
import type { StoredCanvasTemplateVersion } from './TemplateStoreContracts'

const media = ['video', 'image', 'audio'] as const
type Kind = typeof media[number]
const hash = '0'.repeat(64)

function snapshot(version: number, picture: 'video' | 'image', options: { audio?: boolean; edited?: boolean; identity?: string; subtitles?: boolean } = {}): StoredCanvasTemplateVersion {
  const identity = options.identity ?? 'base'
  const id = (part: string) => `${identity}-${part}`
  const clip = (kind: Kind, name: string, startMs: number, inMs: number, outMs: number, muted = false): EditSequenceClip => ({
    id: id(name), startMs, inMs, outMs, muted,
    source: { assetId: id(kind), nodeId: id(kind), contentHash: hash, durationMs: outMs },
  })
  const tracks: EditSequence['tracks'] = [
    { id: id('picture'), kind: 'video', clips: [clip(picture, 'shot', 0, 0, 3000)] },
    ...(options.audio ? [{ id: id('sound'), kind: 'audio' as const,
      clips: [clip('audio', 'sound-clip', options.edited ? 500 : 0, 200, options.edited ? 2600 : 2200, options.edited)] }] : []),
    ...(options.subtitles ? [{ id: id('captions'), kind: 'subtitle' as const, clips: [],
      cues: [{ id: id('cue'), startMs: 1000, endMs: options.edited ? 3500 : 2500, text: options.edited ? 'Updated subtitle' : 'Original subtitle' }] }] : []),
  ]
  const empty = createBlankCanvasBlueprint('Mixed timeline').bundle
  const kinds: Kind[] = options.audio ? [picture, 'audio'] : [picture]
  const output: WorkflowNode = { id: id('timeline'), type: 'edit_sequence', position: { x: 0, y: 0 }, data: {
    name: 'Timeline', sequence: { id: id('sequence'), revision: version, tracks },
  } }
  // Identical display labels make sure a slot category change is not inferred from label text.
  const requiredSlots: TemplateRequiredSlot[] = kinds.map(kind => ({ id: id(kind), nodeId: id(kind), field: 'sequenceMedia',
    label: 'Source', mediaKind: kind, required: true, reason: kind === 'video' ? 'bind_sequence_video' : 'bind_sequence_media' }))
  const sources = kinds.map((kind): WorkflowNode => ({ id: id(kind), type: `${kind}_asset`, position: { x: 0, y: 0 },
    data: { name: 'Source', assetId: id(kind), assetUrl: portableAssetUrl(id(kind)), namespace: 'public', status: 'Unknown' } }))
  const materials = kinds.map((kind): PortableProjectMaterial => ({ id: id(kind), name: 'Source', mediaKind: kind,
    content: { kind: 'missing', dependencyId: id(kind), label: 'Source' } }))
  const externalDependencies = kinds.map((kind): PortableExternalDependency => ({ id: id(kind), kind: 'missing_original',
    label: 'Source', reason: 'Bind a local original.', references: [{ nodeId: id(kind), slot: 'sequenceMedia' }] }))
  const bundle = assemblePortableProject({ ...empty, materials, manifest: { ...empty.manifest, externalDependencies }, canvas: {
    ...empty.canvas, nodes: [...sources, output], edges: kinds.map((kind, order) => ({ id: id(`edge-${kind}`), sourceNodeId: id(kind),
      sourceHandle: kind, targetNodeId: output.id, targetHandle: 'sequenceMedia', order })),
  } }, []).bundle
  return { bundle, summary: { templateId: 'template', version, title: 'Mixed timeline', createdAt: bundle.manifest.createdAt,
    nodeCount: bundle.canvas.nodes.length, edgeCount: kinds.length, outputCount: 0, originalBytes: 0,
    includesExamples: false, requiredSlots, externalDependencies, runtimeBindingHints: [] } }
}

const videoClip = { videoTrack: 1, slot: 1, startMs: 0, inMs: 0, outMs: 3000, muted: false }
const imageClip = { videoTrack: 1, slot: 1, startMs: 0, inMs: 0, outMs: 3000, mediaKind: 'image' }
const audioClip = { audioTrack: 1, slot: 2, startMs: 0, inMs: 200, outMs: 2200, muted: false }
const cue = { subtitleTrack: 1, startMs: 1000, endMs: 2500, text: 'Original subtitle' }

describe('mixed sequence template version comparison', () => {
  it('shows a still-image substitution and added audio and cues without changing the overall duration', () => {
    const before = snapshot(1, 'video'), after = snapshot(2, 'image', { audio: true, subtitles: true })
    expect(compareSequenceTemplateVersions(after, before)).toEqual({
      fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 3000, after: 3000 },
      clips: [{ position: 1, before: videoClip, after: imageClip }],
      slots: [
        { position: 1, before: { label: 'Source', minDurationMs: 3000 }, after: { label: 'Source', mediaKind: 'image' } },
        { position: 2, after: { label: 'Source', mediaKind: 'audio', minDurationMs: 2200 } },
      ],
      audioClips: [{ position: 1, after: audioClip }],
      subtitleCues: [{ position: 1, after: cue }],
    })
  })

  it('reports independent audio timing and mute changes and subtitle text and timing changes', () => {
    const before = snapshot(1, 'image', { audio: true, subtitles: true })
    const after = snapshot(2, 'image', { audio: true, subtitles: true, edited: true })
    expect(compareSequenceTemplateVersions(after, before)).toEqual({
      fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 3000, after: 3500 }, clips: [],
      slots: [{ position: 2, before: { label: 'Source', mediaKind: 'audio', minDurationMs: 2200 }, after: { label: 'Source', mediaKind: 'audio', minDurationMs: 2600 } }],
      audioClips: [{ position: 1, before: audioClip, after: { ...audioClip, startMs: 500, outMs: 2600, muted: true } }],
      subtitleCues: [{ position: 1, before: cue, after: { ...cue, endMs: 3500, text: 'Updated subtitle' } }],
    })
  })

  it('reports removals without turning unchanged picture clips into edits', () => {
    const before = snapshot(1, 'image', { audio: true, subtitles: true }), after = snapshot(2, 'image')
    expect(compareSequenceTemplateVersions(after, before)).toEqual({
      fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 3000, after: 3000 }, clips: [],
      slots: [{ position: 2, before: { label: 'Source', mediaKind: 'audio', minDurationMs: 2200 } }],
      audioClips: [{ position: 1, before: audioClip }],
      subtitleCues: [{ position: 1, before: cue }],
    })
  })

  it('ignores remapped portable identities and preserves the no-change DTO shape', () => {
    const options = { audio: true, subtitles: true }
    const before = snapshot(1, 'image', options), after = snapshot(2, 'image', { ...options, identity: 'remapped' })
    expect(compareSequenceTemplateVersions(after, before)).toEqual({
      fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 3000, after: 3000 }, clips: [], slots: [],
    })
  })
})
