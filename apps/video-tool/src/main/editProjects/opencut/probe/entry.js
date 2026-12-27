// This entry point is built only in the isolated fixture, never in the product.
import { CURRENT_PROJECT_VERSION } from '@/services/storage/migrations'
import { storageService } from '@/services/storage/service'
import { SplitElementsCommand } from '@/commands/timeline/element/split-elements'
import { ToggleTrackMuteCommand } from '@/commands/timeline/track/toggle-track-mute'
import { SceneExporter } from '@/services/renderer/scene-exporter'
import { buildScene } from '@/services/renderer/scene-builder'
import { collectAudioElements, createTimelineAudioBuffer, timelineHasAudio } from '@/media/audio'
import { buildSourceWaveformSummary, buildWaveformSampleBuckets, buildWaveformSourceKey,
  sampleSourceWaveformSummary } from '@/media/waveform-summary'
import { calculateTotalDuration } from '@/timeline'
import { TICKS_PER_SECOND, mediaTimeFromSeconds } from '@/wasm'
import { initializeGpu } from 'opencut-wasm'

const snapshot = value => JSON.parse(JSON.stringify(value))
const bytes = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0))
async function proof({ id, name, type, duration, file }) {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  const sha256 = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
  return { id, sha256, name, type, duration, size: file.size }
}

async function seed({ document, media }) {
  for (const item of [document.metadata, ...document.scenes]) {
    item.createdAt = new Date(item.createdAt)
    item.updatedAt = new Date(item.updatedAt)
  }
  for (const { data, sha256, ...asset } of media) {
    const file = new File([bytes(data)], asset.name, { type: asset.type === 'video' ? 'video/mp4' : 'audio/wav' })
    await storageService.saveMediaAsset({ projectId: document.metadata.id, mediaAsset: { ...asset, file } })
  }
  await storageService.saveProject({ project: document })
}

// Use the same source summaries and visible-range sampling as Classic's waveform component.
async function waveform(tracks, mediaAssets) {
  const audioContext = new AudioContext({ sampleRate: 44100 })
  try {
    const [clip] = await collectAudioElements({ tracks, mediaAssets, audioContext })
    const sourceKey = buildWaveformSourceKey({ kind: 'media', id: clip.timelineElement.mediaId })
    const summary = buildSourceWaveformSummary({ sourceKey, buffer: clip.buffer })
    const width = Math.round(clip.duration * 100)
    const buckets = buildWaveformSampleBuckets({ clipLeftPx: 0, clipRightPx: width, barCount: width / 2,
      pixelsPerSecond: 100, barStepPx: 2, clipDurationSec: clip.duration, sourceStartSec: clip.trimStart,
      sampleRate: summary.sampleRate, maxSampleExclusive: summary.totalSamples })
    return { sourceKey, sampleRate: summary.sampleRate, totalSamples: summary.totalSamples,
      first: buckets[0].bucketStart, end: buckets.at(-1).bucketEnd,
      peaks: sampleSourceWaveformSummary({ summary, buckets }) }
  } finally { await audioContext.close() }
}

function bindEditor(project) {
  const scene = project.scenes[0]
  // Minimal host for the two upstream commands. No DOM editor / Next app.
  globalThis.editor = {
    scenes: { getActiveScene: () => scene },
    timeline: { updateTracks(tracks) {
      scene.tracks = tracks
      project.metadata.duration = calculateTotalDuration({ tracks })
    } },
  }
  return scene
}

async function edit(project, mediaAssets, targetKind) {
  const audioCut = targetKind === 'audio'
  const scene = bindEditor(project)
  const original = snapshot(project)
  const beforeWave = audioCut ? await waveform(scene.tracks, mediaAssets) : undefined
  const mute = new ToggleTrackMuteCommand(scene.tracks.audio[0].id)
  mute.execute()
  const muted = snapshot(project)
  const mix = await createTimelineAudioBuffer({ tracks: scene.tracks, mediaAssets, duration: project.metadata.duration })
  const mutedSilent = !mix || mix.getChannelData(0).every(x => x === 0)
  mute.undo()
  const unmuted = snapshot(project)
  if (targetKind === 'mute') {
    // This run persists only the real mute command. Never combine it with a split.
    mute.redo()
    await storageService.saveProject({ project })
    return { original, muted, mutedSilent, unmuted, saved: snapshot(project) }
  }
  const target = audioCut ? scene.tracks.audio[0] : scene.tracks.main
  const split = new SplitElementsCommand({ elements: [{ trackId: target.id, elementId: target.elements[0].id }],
    splitTime: mediaTimeFromSeconds({ seconds: audioCut ? 0.7 : 1.2 }), retainSide: 'left' })
  split.execute()
  const trimmed = snapshot(project)
  split.undo()
  const undone = snapshot(project)
  split.redo()
  await storageService.saveProject({ project })
  const afterWave = audioCut ? await waveform(scene.tracks, mediaAssets) : undefined
  return { beforeWave, afterWave, original, muted, mutedSilent, unmuted, trimmed, undone, saved: snapshot(project) }
}

async function render(project, mediaAssets, muted = false) {
  const { canvasSize, background, fps } = project.settings
  const args = { tracks: project.scenes[0].tracks, mediaAssets, duration: project.metadata.duration }
  const audioBuffer = await createTimelineAudioBuffer(args)
  if (timelineHasAudio(args) !== !muted || !!audioBuffer !== !muted) throw Error('Unexpected track audibility')
  const rootNode = buildScene({ ...args, canvasSize, background })
  const exporter = new SceneExporter({ ...canvasSize, fps, format: 'webm', quality: 'medium', shouldIncludeAudio: !!audioBuffer, audioBuffer })
  const output = await exporter.export({ rootNode })
  if (!output) throw Error('Export cancelled')
  const data = new Uint8Array(output)
  let binary = ''
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
  // Compare pre-encoder PCM separately: Opus is lossy, the WAV original is not.
  const channels = []
  if (audioBuffer) {
    for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
      const samples = Int16Array.from(audioBuffer.getChannelData(i), n => Math.round(n * 32768))
      const digest = await crypto.subtle.digest('SHA-256', samples)
      channels.push(Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join(''))
    }
  }
  return { webm: btoa(binary), channels }
}

globalThis.probe = async input => {
  const { id } = input
  const previous = await storageService.loadProject({ id })
  if (input.document) {
    if (previous) throw Error('Expected a clean profile')
    await seed(input)
  }
  const { project } = await storageService.loadProject({ id })
  const media = await storageService.loadAllMediaAssets({ projectId: id })
  const result = { node: typeof process, supported: storageService.isFullySupported(), version: CURRENT_PROJECT_VERSION,
    ticks: TICKS_PER_SECOND, ms: mediaTimeFromSeconds({ seconds: 0.001 }), media: await Promise.all(media.map(proof)) }
  if (input.document) return { ...result, ...await edit(project, media, input.target) }
  await initializeGpu()
  const reopened = snapshot(project)
  if (project.scenes[0].tracks.audio[0].muted) {
    const silent = await render(project, media, true)
    return { ...result, reopened, mutedWebm: silent.webm }
  }
  const audible = await render(project, media)
  const scene = bindEditor(project)
  const coldWave = await waveform(scene.tracks, media)
  const mute = new ToggleTrackMuteCommand(scene.tracks.audio[0].id)
  mute.execute()
  const silent = await render(project, media, true)
  mute.undo()
  return { ...result, reopened, ...audible, coldWave, mutedWebm: silent.webm, restored: snapshot(project) }
}
