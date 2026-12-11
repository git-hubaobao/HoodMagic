import { WAN_GENERATION_CONTRACTS, getVideoModelInputRules, getVideoOperationDurationPolicy } from '@hoodmagic/video-core'
import { assertVideoInputMediaFacts, type VideoInputMediaFacts } from '../../../assets/VideoInputMediaFacts'

export const assertVideoModelMediaFacts = (facts: VideoInputMediaFacts | undefined, kind: 'image' | 'video' | 'audio', model: string): void => {
  const fail = (): never => { throw Object.assign(new Error('素材元数据或格式不符合当前视频型号要求。'), { code: 'video_reference_media_invalid' }) }
  if (!facts) return fail()
  if (Object.hasOwn(WAN_GENERATION_CONTRACTS,model) || ['animate-anyone-gen2','emoji-v1','emo-v1','liveportrait','wan2.7-videoedit','videoretalk','video-style-transform','wan2.1-vace-plus','wanx2.1-vace-plus','kling-2.6','kling-2.5-turbo','kling-video-o1','MiniMax-Hailuo-2.3','MiniMax-Hailuo-2.3-Fast','MiniMax-Hailuo-02','T2V-01','T2V-01-Director','I2V-01','I2V-01-live','I2V-01-Director','S2V-01','kling-3.0','kling-3.0-turbo','kling-3.0-omni','kling-avatar','kling-lip-sync','wan2.2-s2v','wan2.2-animate-move','wan2.2-animate-mix','gemini-omni-1.1-flash','veo-3.1-generate-preview','veo-3.1-fast-generate-preview','veo-3.1-lite-generate-preview','veo-3.0-generate-001','veo-3.0-fast-generate-001','happyhorse-1.0-t2v','happyhorse-1.0-i2v','happyhorse-1.0-r2v','happyhorse-1.1-t2v','happyhorse-1.1-i2v','happyhorse-1.1-r2v','happyhorse-1.0-video-edit'].includes(model)) {
    if (!Number.isSafeInteger(facts.sizeBytes) || facts.sizeBytes <= 0 || facts.sizeBytes > (model === 'videoretalk' ? 300 : 200) * 1024 * 1024 || (!facts.mimeType.startsWith(kind + '/') && !(model === 'video-style-transform' && kind === 'video' && facts.mimeType === 'application/mxf'))) return fail()
    if (kind !== 'image' && (!Number.isFinite(facts.durationSeconds) || facts.durationSeconds! <= 0)) return fail()
    if (kind !== 'audio' && (!facts.width || !facts.height || facts.width <= 0 || facts.height <= 0)) return fail()
    // Exact service limits are enforced again against these Main-owned facts by the adapter.
    return
  }
  const wan = model === 'wan3.0-video' || model === 'wan3.0-video-prime'
  const h3 = model === 'MiniMax-H3' || model === 'MiniMax-H3-Max'
  const seedance25 = model === 'doubao-seedance-2-5-260628'
  if (seedance25) {
    const maximumBytes = (kind === 'video' ? 200 : kind === 'image' ? 30 : 15) * 1024 * 1024
    if (!Number.isSafeInteger(facts.sizeBytes) || facts.sizeBytes <= 0 || facts.sizeBytes > maximumBytes || (kind === 'image' && facts.sizeBytes === maximumBytes)) return fail()
    if (kind !== 'audio') {
      const width = facts.width ?? 0, height = facts.height ?? 0
      if (![width, height].every(value => Number.isFinite(value) && value >= 300 && value <= 6000) || width / height < 0.4 || width / height > 2.5) return fail()
      if (kind === 'image' && !['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/tiff', 'image/gif', 'image/heic', 'image/heif'].includes(facts.mimeType)) return fail()
      if (kind === 'video' && (width * height < 407696 || width * height > 8295044 || !['avc1', 'avc3', 'hvc1', 'hev1'].includes(facts.codec ?? '') || !Number.isFinite(facts.framesPerSecond) || facts.framesPerSecond! < 24 || facts.framesPerSecond! > 60)) return fail()
    }
    if (kind !== 'image' && (!Number.isFinite(facts.durationSeconds) || facts.durationSeconds! < 2 || facts.durationSeconds! > 30)) return fail()
    if (kind === 'audio' && !['audio/wav', 'audio/mpeg'].includes(facts.mimeType)) return fail()
    return
  }
  if (!wan && !h3) {
    assertVideoInputMediaFacts(facts, kind)
    return
  }
  const mb = kind === 'image' ? wan ? 20 : 30 : kind === 'video' ? wan ? 100 : 50 : 15
  if (!Number.isSafeInteger(facts.sizeBytes) || facts.sizeBytes <= 0 || facts.sizeBytes > mb * 1024 * 1024) return fail()
  if (kind !== 'audio') {
    const w = facts.width ?? 0, h = facts.height ?? 0
    const min = wan ? 240 : 256, max = wan ? kind === 'video' ? 4096 : 8000 : 5760
    if (![w, h].every(v => Number.isFinite(v) && v >= min && v <= max) || w / h < (wan ? 1/8 : 0.4) || w / h > (wan ? 8 : 2.5)) return fail()
  }
  if (kind === 'image' && !(wan ? ['image/jpeg', 'image/png', 'image/bmp', 'image/webp'] : ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']).includes(facts.mimeType)) return fail()
  if (kind === 'video' && (!['avc1', 'avc3', 'hvc1', 'hev1'].includes(facts.codec ?? '') || !Number.isFinite(facts.framesPerSecond) || facts.framesPerSecond! < (wan ? 16 : 23.976) || (!wan && facts.framesPerSecond! > 60))) return fail()
  if (kind === 'audio' && !['audio/wav', 'audio/mpeg'].includes(facts.mimeType)) return fail()
  if (kind !== 'image' && (!Number.isFinite(facts.durationSeconds) || facts.durationSeconds! < (wan ? 1 : 2) || facts.durationSeconds! > 15)) return fail()
}

export const assertVideoReferenceDurations = (items: readonly Readonly<{ kind: 'image' | 'video' | 'audio'; facts?: VideoInputMediaFacts }>[], model: string, duration: number): void => {
  const rules = getVideoModelInputRules(model)
  const total = (kind: string) => items.filter(item => item.kind === kind).reduce((sum, item) => sum + (item.facts?.durationSeconds ?? 0), 0)
  if (total('video') > rules.referenceDurationMax || total('audio') > rules.referenceDurationMax ||
      (getVideoOperationDurationPolicy(model, 'reference').inputOutputBudgetSeconds !== undefined && duration > 0 && duration > getVideoOperationDurationPolicy(model, 'reference', total('video')).max))
    throw Object.assign(new Error('参考素材总时长与输出时长超出当前型号限制。'), { code: 'video_reference_media_invalid' })
}
