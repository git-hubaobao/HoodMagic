import { DEFAULT_EDIT_TRANSFORM, type EditSequenceClip, type EditSequenceTrack } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { EditProject } from '../../../../shared/ipc/editProjects'
import { filterDirectoryProjects, formatDirectoryDuration, mergeDirectorySnapshot, projectDirectoryFacts } from './videoEditingDirectoryModel'

const clip = (id: string, startMs: number, inMs: number, outMs: number): EditSequenceClip => ({
  id, startMs, inMs, outMs, muted: false, source: { nodeId: id, assetId: id, contentHash: 'a'.repeat(64), durationMs: 12_000 },
})
const project = (id: string, tracks: readonly EditSequenceTrack[] = []): EditProject => ({
  id, name: id, revision: 0, sequence: { id, revision: 0, tracks },
  createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z', canUndo: false, canRedo: false,
})

describe('video editing directory projection', () => {
  it('counts only media clips and takes duration from the last end across overlapping tracks and subtitles', () => {
    const p = project('Time line', [
      { id: 'hidden', kind: 'video', hidden: true, clips: [clip('hidden', 0, 0, 5_000)] },
      { id: 'picture', kind: 'video', clips: [clip('later', 4_000, 0, 3_500), clip('first', 1_000, 200, 4_000)] },
      { id: 'transparent', kind: 'video', clips: [{ ...clip('transparent', 0, 0, 5_000), transform: { ...DEFAULT_EDIT_TRANSFORM, opacity: 0 } }] },
      { id: 'sound', kind: 'audio', clips: [clip('sound', 0, 0, 6_000)] },
      { id: 'subtitles', kind: 'subtitle', clips: [], cues: [{ id: 'cue', startMs: 5_000, endMs: 8_120, text: 'Caption' }] },
    ])
    expect(projectDirectoryFacts(p)).toEqual({ clips: 5, durationMs: 8_120, cover: { kind: 'picture', clipId: 'first', timeMs: 200 } })
    expect(formatDirectoryDuration(8_120)).toBe('0:08.12')
    expect(formatDirectoryDuration(3_600_002)).toBe('1:00:00.002')
  })

  it('distinguishes empty, audio-only, and non-empty projects with no visible picture', () => {
    expect(projectDirectoryFacts(project('Empty')).cover).toEqual({ kind: 'empty' })
    const audioOnly = { ...clip('sound', 0, 0, 5_000), audioOnly: true as const }
    expect(projectDirectoryFacts(project('Audio', [{ id: 'picture', kind: 'video', clips: [audioOnly] }])).cover).toEqual({ kind: 'audio' })
    expect(projectDirectoryFacts(project('Hidden', [{ id: 'picture', kind: 'video', hidden: true, clips: [clip('hidden', 0, 0, 5_000)] }])).cover).toEqual({ kind: 'no-picture' })
    expect(projectDirectoryFacts(project('Captions', [{ id: 'captions', kind: 'subtitle', clips: [], cues: [{ id: 'cue', startMs: 0, endMs: 900, text: 'Text' }] }])).cover).toEqual({ kind: 'no-picture' })
  })

  it('filters the original name case-insensitively and sorts by modification time, then ID', () => {
    const a = { ...project('a'), name: 'Old Cut' }; const b = { ...project('b'), name: 'Time CUT' }
    const recent = { ...project('c'), name: 'Another cut', updatedAt: '2026-12-08T01:00:00.000Z' }
    const projects = new Map([b, recent, a, project('时间轴')].map(item => [item.id, item]))
    expect(filterDirectoryProjects(projects, ' CuT ').map(item => item.name)).toEqual(['Another cut', 'Old Cut', 'Time CUT'])
    expect(filterDirectoryProjects(projects, '时间轴').map(item => item.name)).toEqual(['时间轴'])
  })

  it('reconciles snapshots by membership without dropping concurrent publications or rolling back revisions', () => {
    const current = { ...project('current'), revision: 3 }
    const concurrent = { ...project('concurrent'), revision: 2 }
    const old = new Map([current, project('removed')].map(item => [item.id, item]))
    const result = mergeDirectorySnapshot(old, [project('current'), project('fresh')], new Map([[concurrent.id, concurrent]]))
    expect([...result.keys()]).toEqual(['current', 'fresh', 'concurrent'])
    expect(result.get('current')).toBe(current)
  })
})
