export type AudioReferenceDraftMedia = 'image' | 'video' | 'audio'

export type AudioReferenceDraftPolicy = Readonly<{
  acceptedMedia: readonly string[]
  maxTotal: number
  maxByMedia: Readonly<Partial<Record<AudioReferenceDraftMedia, number>>>
}>

type SelectedPolicy = Readonly<{
  acceptedMedia: readonly string[]
  maxTotal?: number
  maxByMedia?: Readonly<Partial<Record<AudioReferenceDraftMedia, number>>>
}>

const emptyPolicy: AudioReferenceDraftPolicy = Object.freeze({
  acceptedMedia: Object.freeze([]),
  maxTotal: 0,
  maxByMedia: Object.freeze({}),
})
const videoDraftPolicy: AudioReferenceDraftPolicy = Object.freeze({
  acceptedMedia: Object.freeze(['video']),
  maxTotal: 1,
  maxByMedia: Object.freeze({ video: 1 }),
})

/** Editor admission only. Main must still validate the executable model and originals. */
export function audioReferenceDraftPolicy(mode: string, selectedPolicy?: SelectedPolicy): AudioReferenceDraftPolicy {
  if (mode === 'video_to_sound') return videoDraftPolicy
  if (!selectedPolicy) return emptyPolicy
  const maxByMedia = selectedPolicy.maxByMedia ?? {}
  const maxTotal = selectedPolicy.maxTotal ?? Object.values(maxByMedia).reduce((sum, value) => sum + (value ?? 0), 0)
  return { acceptedMedia: selectedPolicy.acceptedMedia, maxTotal, maxByMedia }
}
