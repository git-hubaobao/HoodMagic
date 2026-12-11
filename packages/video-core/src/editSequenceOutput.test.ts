import { describe, expect, it } from 'vitest'
import { editSequenceDurationMs, editSequenceSourceKey, patchEditSequence, sanitizeEditSequence, sanitizeEditSequenceOutputIntent,
  type EditSequence, type EditSequenceClip, type EditSequenceOutputPort, type EditSequenceSource } from './editSequence'

const branch = (id: string, port: EditSequenceOutputPort, operationId: string, hash: string): EditSequenceClip => ({
  id, startMs: 2000, inMs: 2000, outMs: 5000, muted: port === 'silentVideo',
  source: { nodeId: 'split', assetId: hash.repeat(64) + (port === 'silentVideo' ? '.mp4' : '.wav'),
    contentHash: hash.repeat(64), durationMs: 7000, output: { port, operationId } },
})
const oldPicture = branch('inserted-picture', 'silentVideo', 'old-operation', 'a')
const oldAudio = branch('inserted-audio', 'separatedAudio', 'old-operation', 'b')
const newAudio = branch(oldAudio.id, 'separatedAudio', 'new-operation', 'c')
const intro: EditSequenceClip = { id: 'intro', startMs: 0, inMs: 0, outMs: 2000, muted: true,
  source: { nodeId: 'intro-source', assetId: 'intro-asset', contentHash: 'd'.repeat(64), durationMs: 2000 } }
const initial: EditSequence = { id: 'timeline', revision: 1, tracks: [
  { id: 'picture', kind: 'video', clips: [intro] },
  { id: 'subtitle', kind: 'subtitle', clips: [], cues: [{ id: 'title', startMs: 400, endMs: 3000, text: 'Title' }] },
  { id: 'untouched-audio', kind: 'audio', clips: [] },
] }
const insert = [{ clipChanges: [
  { trackId: 'picture', trackKind: 'video', insertClip: oldPicture },
  { trackId: 'sound', trackKind: 'audio', insertClip: oldAudio },
] }]

describe('frozen named sequence outputs', () => {
  it('preserves unrelated tracks and inverts paired edits under a single sequence revision', () => {
    const { sequence, inverse } = patchEditSequence(initial, 1, insert)
    expect(sequence.tracks).toEqual([
      { ...initial.tracks[0], clips: [intro, oldPicture] }, ...initial.tracks.slice(1),
      { id: 'sound', kind: 'audio', clips: [oldAudio] },
    ])
    expect(sequence.revision).toBe(2)
    expect(editSequenceDurationMs(sequence)).toBe(5000)
    expect(patchEditSequence(sequence, 2, inverse).sequence).toEqual({ ...initial, revision: 3 })
    expect(sanitizeEditSequence(JSON.parse(JSON.stringify(sequence)))).toEqual(sequence)
  })

  it('preserves stable clip IDs and trims on adoption, and keeps historical versions separate', () => {
    const { sequence } = patchEditSequence(initial, 1, insert)
    const { sequence: trimmed } = patchEditSequence(sequence, 2, [{ clipId: oldAudio.id, inMs: 2400 }])
    const { sequence: adopted, inverse } = patchEditSequence(trimmed, 3, [{ clipChanges: [{ clipId: oldAudio.id, source: newAudio.source }] }])
    expect(adopted.tracks[3]!.clips[0]).toEqual({ ...oldAudio, inMs: 2400, source: newAudio.source })
    expect(patchEditSequence(adopted, 4, inverse).sequence).toEqual({ ...trimmed, revision: 5 })
    const later = { ...newAudio, id: 'later', startMs: 5000 }
    expect(patchEditSequence(sequence, 2, [{ clipChanges: [{ trackId: 'sound', trackKind: 'audio', insertClip: later }] }])
      .sequence.tracks[3]!.clips).toEqual([oldAudio, later])
    expect(() => patchEditSequence(sequence, 2, [{ clipChanges: [{ clipId: oldAudio.id,
      source: { ...newAudio.source, durationMs: 4000 } }] }])).toThrow('sequence_output_too_short')
    expect(() => patchEditSequence(sequence, 2, [{ clipChanges: [{ clipId: oldAudio.id, source: oldPicture.source }] }]))
      .toThrow('sequence_output_source_conflict')
  })

  it('strictly parses public intents without content identifiers or paths', () => {
    const clip = { ...oldAudio.source.output, nodeId: 'split', clipId: oldAudio.id, trackId: 'sound', startMs: 2000, inMs: 2000, outMs: 5000 }
    expect(sanitizeEditSequenceOutputIntent([{ outputInsert: [clip] }])).toEqual([{ outputInsert: [clip] }])
    expect(sanitizeEditSequenceOutputIntent([{ outputInsert: [clip, clip] }])).toBeUndefined()
    expect(sanitizeEditSequenceOutputIntent([{ outputInsert: [{ ...clip, assetId: 'spoof' }] }])).toBeUndefined()
    expect(sanitizeEditSequenceOutputIntent([{ outputAdopt: [{ clipId: oldAudio.id, operationId: 'second', source: oldAudio.source }] }])).toBeUndefined()
  })
})

const archive = { packageId: 'export-package', projectId: 'source-project', workflowId: 'source-workflow', nodeId: 'source-split' }
const archivedPicture = { ...oldPicture, source: { ...oldPicture.source, nodeId: 'remapped-split', archive } }
const sequenceWithPicture = (clip: EditSequenceClip): EditSequence => ({ ...initial,
  tracks: [{ ...initial.tracks[0]!, clips: [intro, clip] }, ...initial.tracks.slice(1)],
})

describe('portable named sequence output identity', () => {
  it('preserves the archived origin alongside the remapped node and rejects malformed or injected origins', () => {
    const sequence = sequenceWithPicture(archivedPicture)
    expect(sanitizeEditSequence(JSON.parse(JSON.stringify(sequence)))).toEqual(sequence)
    const { output: _output, ...withoutOutput } = archivedPicture.source
    const invalidSources = [
      withoutOutput,
      { ...archivedPicture.source, archive: { packageId: archive.packageId } },
      { ...archivedPicture.source, archive: { ...archive, workflowId: ' ' } },
      { ...archivedPicture.source, archive: { ...archive, localPath: 'C:/profile/blob.mp4' } },
    ]
    for (const source of invalidSources) {
      expect(sanitizeEditSequence(sequenceWithPicture({ ...archivedPicture, source: source as EditSequenceSource }))).toBeUndefined()
    }
    const insert = { nodeId: 'remapped-split', ...oldPicture.source.output, trackId: 'picture',
      clipId: 'new-clip', startMs: 2000, inMs: 2000, outMs: 5000, archive }
    expect(sanitizeEditSequenceOutputIntent([{ outputInsert: [insert] }])).toBeUndefined()
    expect(sanitizeEditSequenceOutputIntent([{ outputAdopt: [{ clipId: 'new-clip', operationId: 'old-operation', archive }] }])).toBeUndefined()
  })

  it('keeps identical media from distinct archived origins separate through split and join', () => {
    const source = archivedPicture.source
    const { archive: _archive, ...liveSource } = source
    const variants = [oldPicture.source, liveSource, ...Object.keys(archive).map(field => ({
      ...source, archive: { ...archive, [field]: 'other-origin' },
    }))]
    for (const variant of variants) expect(editSequenceSourceKey(variant)).not.toBe(editSequenceSourceKey(source))
    const original = sequenceWithPicture(archivedPicture)
    const { sequence, inverse } = patchEditSequence(original, 1, [{ clipId: archivedPicture.id, splitAtMs: 3500, newClipId: 'right' }])
    expect(sequence.tracks[0]!.clips.slice(1).map(clip => clip.source)).toEqual([source, source])
    expect(patchEditSequence(sequence, 2, inverse).sequence).toEqual({ ...original, revision: 3 })
    const [introClip, left, right] = sequence.tracks[0]!.clips
    const differentOrigin = { ...sequence, tracks: [{ ...sequence.tracks[0]!, clips: [introClip!, left!, {
      ...right!, source: { ...source, archive: { ...archive, packageId: 'other-package' } },
    }] }, ...sequence.tracks.slice(1)] }
    expect(sanitizeEditSequence(differentOrigin)).toEqual(differentOrigin)
    expect(() => patchEditSequence(differentOrigin, 2, inverse)).toThrow()
  })
})
