import { createHash, randomUUID } from 'node:crypto'
import {
  asRecord,
  callKlingOfficial,
  requireOfficialVideoMedia,
  stringValue,
  VideoProviderError,
  type KlingLipSyncSubmission,
} from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient, VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
type Face = Readonly<{ faceId: string; startMs: number; endMs: number; imageUrl?: string }>
export type VideoFaceDetectionResult = Readonly<{ detectionId: string; sourceIdentity: string; faces: readonly Face[] }>
type Detection = {
  result: VideoFaceDetectionResult
  sessionId: string
  scope: string
  expiresAt: number
  draftId: string
  revision: number
}
const fail = (code: string): never => {
  throw new VideoProviderError(code, 'Face detection or selected lip-sync range is invalid.')
}
const assertFaceScope = (request: VideoGenerationRequest, config: VideoProviderConfig): void => {
  if (
    config.provider !== 'kling' ||
    config.transportContract ||
    request.model !== 'kling-lip-sync' ||
    request.mode !== 'lip_sync' ||
    !config.routingScope
  )
    fail('video_face_scope_invalid')
}
const scopeFor = (config: VideoProviderConfig, source: string): string =>
  createHash('sha256')
    .update(JSON.stringify([config.routingScope, config.baseUrl, config.apiKey, source]))
    .digest('hex')
/** Main-owned, bounded resource cache. Sessions never cross the public IPC boundary. */
export class VideoFaceDetectionService {
  private readonly detections = new Map<string, Detection>()
  private readonly revisions = new Map<string, number>()
  constructor(
    private readonly client: ProviderHttpClient,
    private readonly now = () => Date.now(),
  ) {}
  invalidate(draftId: string): void {
    this.revisions.set(draftId, (this.revisions.get(draftId) ?? 0) + 1)
    for (const [id, detection] of this.detections) if (detection.draftId === draftId) this.detections.delete(id)
    // Removing an old revision also makes its in-flight response fail closed.
    if (this.revisions.size > 1024) this.revisions.delete(this.revisions.keys().next().value!)
  }
  begin(draftId: string): number {
    this.invalidate(draftId)
    return this.revisions.get(draftId)!
  }
  async detect(
    request: VideoGenerationRequest,
    config: VideoProviderConfig,
    draftId: string,
    signal?: AbortSignal,
    expectedRevision?: number,
  ): Promise<VideoFaceDetectionResult> {
    assertFaceScope(request, config)
    const source = requireOfficialVideoMedia(request, 'video')
    if (
      !['video/mp4', 'video/quicktime'].includes(source.mimeType) ||
      source.sizeBytes > 100 * 1024 * 1024 ||
      !source.durationSeconds ||
      source.durationSeconds < 2 ||
      source.durationSeconds > 60 ||
      !source.width ||
      !source.height ||
      Math.min(source.width, source.height) < 512 ||
      Math.max(source.width, source.height) > 2160 ||
      ![720, 1080].includes(Math.min(source.width, source.height))
    )
      return fail('video_face_source_invalid')
    if (expectedRevision !== undefined && this.revisions.get(draftId) !== expectedRevision)
      return fail('video_face_detection_stale')
    const revision = expectedRevision ?? this.begin(draftId)
    const body = await callKlingOfficial(
      this.client,
      config.baseUrl,
      config.apiKey,
      '/v1/videos/identify-face',
      { video_url: source.url },
      signal ? { signal } : undefined,
    ).catch(() => fail('video_face_detection_failed'))
    if (signal?.aborted || this.revisions.get(draftId) !== revision) return fail('video_face_detection_stale')
    const data = asRecord(body.data),
      sessionId = stringValue(data.session_id)
    if (!sessionId || !Array.isArray(data.face_data) || data.face_data.length > 100)
      return fail('video_face_detection_invalid')
    const faces: Face[] = data.face_data.map((item) => {
      const face = asRecord(item),
        faceId = stringValue(face.face_id),
        startMs = face.start_time,
        endMs = face.end_time
      if (
        !faceId ||
        typeof startMs !== 'number' ||
        typeof endMs !== 'number' ||
        !Number.isSafeInteger(startMs) ||
        !Number.isSafeInteger(endMs) ||
        startMs < 0 ||
        endMs <= startMs ||
        endMs > source.durationSeconds! * 1000
      )
        return fail('video_face_detection_invalid')
      return { faceId, startMs, endMs }
    })
    if (!faces.length || new Set(faces.map((face) => face.faceId)).size !== faces.length)
      return fail('video_face_detection_empty')
    for (const [id, detection] of this.detections) if (detection.expiresAt < this.now()) this.detections.delete(id)
    if (this.detections.size >= 128) this.detections.delete(this.detections.keys().next().value!)
    const result = Object.freeze({
      detectionId: randomUUID(),
      sourceIdentity: source.contentIdentity,
      faces: Object.freeze(faces),
    })
    this.detections.set(result.detectionId, {
      result,
      sessionId,
      scope: scopeFor(config, source.contentIdentity),
      expiresAt: this.now() + 30 * 60 * 1000,
      draftId,
      revision,
    })
    return result
  }
  async prepare(
    request: VideoGenerationRequest,
    config: VideoProviderConfig,
    signal?: AbortSignal,
  ): Promise<KlingLipSyncSubmission> {
    assertFaceScope(request, config)
    const source = requireOfficialVideoMedia(request, 'video'),
      audio = requireOfficialVideoMedia(request, 'audio')
    if (
      !['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/aac', 'audio/x-m4a'].includes(audio.mimeType) ||
      audio.sizeBytes > 5 * 1024 * 1024 ||
      !audio.durationSeconds ||
      audio.durationSeconds < 2 ||
      audio.durationSeconds > 60
    )
      return fail('video_lip_sync_audio_invalid')
    const params = request.lipSync ?? {}
    const result = params.detectionId
      ? this.detections.get(params.detectionId)?.result
      : await this.detect(request, config, 'run:' + randomUUID(), signal)
    const stored = result && this.detections.get(result.detectionId)
    if (
      !stored ||
      this.revisions.get(stored.draftId) !== stored.revision ||
      stored.expiresAt < this.now() ||
      stored.scope !== scopeFor(config, source.contentIdentity)
    )
      return fail('video_face_detection_stale')
    const faceId = params.faceId ?? (stored.result.faces.length === 1 ? stored.result.faces[0]!.faceId : undefined)
    if (!faceId) return fail('video_face_selection_required')
    const face = stored.result.faces.find((item) => item.faceId === faceId)
    if (!face) return fail('video_face_selection_invalid')
    const start = params.audioStartMs ?? 0,
      end = params.audioEndMs ?? Math.floor(audio.durationSeconds * 1000),
      insert = params.insertAtMs ?? 0
    if (
      ![start, end, insert].every(Number.isSafeInteger) ||
      start < 0 ||
      end > audio.durationSeconds * 1000 ||
      end - start < 2000 ||
      insert < 0 ||
      !source.durationSeconds ||
      insert + end - start > source.durationSeconds * 1000 ||
      Math.min(insert + end - start, face.endMs) - Math.max(insert, face.startMs) < 2000 ||
      [params.soundVolume, params.originalAudioVolume].some(
        (v) => v !== undefined && (!Number.isFinite(v) || v < 0 || v > 2),
      )
    )
      return fail('video_lip_sync_range_invalid')
    return {
      sessionId: stored.sessionId,
      faceId,
      soundFile: audio.url,
      audioStartMs: start,
      audioEndMs: end,
      insertAtMs: insert,
      ...(params.soundVolume !== undefined ? { soundVolume: params.soundVolume } : {}),
      ...(params.originalAudioVolume !== undefined ? { originalAudioVolume: params.originalAudioVolume } : {}),
    }
  }
}
