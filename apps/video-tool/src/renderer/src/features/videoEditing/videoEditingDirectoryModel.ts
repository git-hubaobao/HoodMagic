import { type EditSequenceClip, editSequenceDurationMs } from '@hoodmagic/video-core'
import type { EditProject } from '../../../../shared/ipc/editProjects'
import { newestEditProject } from './editProjectOperation'

export function mergeDirectorySnapshot(
  previous: ReadonlyMap<string, EditProject>, snapshot: readonly EditProject[],
  publishedWhileReading: ReadonlyMap<string, EditProject>,
) {
  const next = new Map<string, EditProject>()
  for (const project of [...snapshot, ...publishedWhileReading.values()]) {
    next.set(project.id, newestEditProject(next.get(project.id) ?? previous.get(project.id), project))
  }
  return next
}

export function filterDirectoryProjects(projects: ReadonlyMap<string, EditProject>, query: string) {
  const search = query.trim().toLowerCase()
  return [...projects.values()]
    .filter(project => project.name.toLowerCase().includes(search))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
}

type Cover = { kind: 'picture'; clipId: string; timeMs: number } | { kind: 'audio' | 'empty' | 'no-picture' }

export function projectDirectoryFacts(project: EditProject) {
  let clips = 0
  let hasAudio = false
  let hasPicture = false
  let hasSubtitles = false
  let firstPicture: EditSequenceClip | undefined
  for (const track of project.sequence.tracks) {
    if (track.kind === 'subtitle') { hasSubtitles ||= Boolean(track.cues?.length); continue }
    clips += track.clips.length
    for (const clip of track.clips) {
      if (track.kind === 'audio' || clip.audioOnly || clip.source.output?.port === 'separatedAudio') { hasAudio = true; continue }
      hasPicture = true
      if (!track.hidden && clip.transform?.opacity !== 0 && (!firstPicture || clip.startMs <= firstPicture.startMs)) firstPicture = clip
    }
  }
  const cover: Cover = firstPicture ? { kind: 'picture', clipId: firstPicture.id, timeMs: firstPicture.inMs }
    : !hasPicture && hasAudio ? { kind: 'audio' }
      : !hasPicture && !hasSubtitles ? { kind: 'empty' } : { kind: 'no-picture' }
  return { clips, durationMs: editSequenceDurationMs(project.sequence), cover }
}

export function formatDirectoryDuration(ms: number) {
  const seconds = Math.floor(ms / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = String(Math.floor(seconds / 60) % 60)
  const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '')
  return `${hours ? `${hours}:${minutes.padStart(2, '0')}` : minutes}:${String(seconds % 60).padStart(2, '0')}${fraction ? `.${fraction}` : ''}`
}
