import type { ProviderResourceReference, VideoOperationParameters } from './shared/types/videoGenerationPrimitives'

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const fields = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every(k => keys.includes(k))
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v)
export const BAILIAN_EMOJI_PRESETS = ["mengwa_kaixin","mengwa_dengyan","mengwa_gandong","mengwa_renzhen_1","mengwa_jidong","mengwa_kun_1","mengwa_jiaoxie","dagong_kaixin","dagong_yangwang","dagong_kunhuo","dagong_zhuakuang","dagong_wunai","dagong_weixiao","dagong_ganji","jingdian_tiaopi","jingdian_deyi_1","jingdian_qidai","jingdian_landuo_1","jingdian_xianqi","jingdian_lei"] as const
const integer = (v: unknown, min: number, max: number) => Number.isInteger(v) && Number(v) >= min && Number(v) <= max

export const parseProviderResourceReferences = (v: unknown): readonly ProviderResourceReference[] | undefined => {
  if (!Array.isArray(v) || v.length > 50 || Object.keys(v).length !== v.length) return undefined
  const ids = new Set<string>(), result: ProviderResourceReference[] = []
  for (const item of v) {
    if (!record(item) || Object.keys(item).length !== 5 ||
      !fields(item, ['kind','receiptId','scope','version','mediaKind']) || item.kind !== 'provider_resource' ||
      typeof item.receiptId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(item.receiptId) ||
      !hash(item.scope) || !hash(item.version) || !['image','video','audio'].includes(String(item.mediaKind)) ||
      ids.has(item.receiptId)) return undefined
    ids.add(item.receiptId)
    result.push(Object.freeze({kind:'provider_resource',receiptId:item.receiptId,scope:item.scope,version:item.version,mediaKind:item.mediaKind as ProviderResourceReference['mediaKind']}))
  }
  return Object.freeze(result)
}

export const parseBailianVideoParameters = (v: unknown): VideoOperationParameters['bailian'] => {
  if (!record(v) || !fields(v,['promptExtend','negativePrompt','shotType','audioSetting','style','retalk','vace','reference','emojiPreset','emo','livePortrait','animateAnyone'])) return undefined
  if (v.promptExtend !== undefined && typeof v.promptExtend !== 'boolean' ||
    v.negativePrompt !== undefined && (typeof v.negativePrompt !== 'string' || v.negativePrompt.length > 500) ||
    v.shotType !== undefined && !['single','multi'].includes(String(v.shotType)) ||
    v.audioSetting !== undefined && !['auto','origin'].includes(String(v.audioSetting))) return undefined
  if (v.animateAnyone !== undefined) {
    const p = v.animateAnyone
    if (!record(p) || !fields(p,['templateReceiptId','useReferenceImageBackground','videoRatio']) ||
      typeof p.templateReceiptId !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/u.test(p.templateReceiptId) ||
      p.useReferenceImageBackground !== undefined && typeof p.useReferenceImageBackground !== 'boolean' ||
      p.videoRatio !== undefined && !['9:16','3:4'].includes(String(p.videoRatio)) ||
      p.videoRatio !== undefined && p.useReferenceImageBackground !== true) return undefined
  }
  if (v.emojiPreset !== undefined && !(BAILIAN_EMOJI_PRESETS as readonly unknown[]).includes(v.emojiPreset)) return undefined
  if (v.emo !== undefined && (!record(v.emo) || !fields(v.emo,['styleLevel']) ||
    v.emo.styleLevel !== undefined && !['normal','calm','active'].includes(String(v.emo.styleLevel)))) return undefined
  if (v.livePortrait !== undefined) {
    const p = v.livePortrait
    const range = (n: unknown, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max
    if (!record(p) || !fields(p,['template','eyeMoveFrequency','framesPerSecond','mouthMoveStrength','pasteBack','headMoveStrength']) ||
      p.template !== undefined && !['normal','calm','active'].includes(String(p.template)) ||
      p.eyeMoveFrequency !== undefined && !range(p.eyeMoveFrequency,1) ||
      p.framesPerSecond !== undefined && !integer(p.framesPerSecond,15,30) ||
      p.mouthMoveStrength !== undefined && !range(p.mouthMoveStrength,1.5) ||
      p.pasteBack !== undefined && typeof p.pasteBack !== 'boolean' ||
      p.headMoveStrength !== undefined && !range(p.headMoveStrength,1)) return undefined
  }
  if (v.style !== undefined) {
    const s = v.style
    if (!record(s) || !fields(s,['id','framesPerSecond','animateEmotion','superResolution']) || !integer(s.id,0,7) ||
      s.framesPerSecond !== undefined && !integer(s.framesPerSecond,15,25) ||
      s.animateEmotion !== undefined && typeof s.animateEmotion !== 'boolean' ||
      s.superResolution !== undefined && typeof s.superResolution !== 'boolean') return undefined
  }
  if (v.retalk !== undefined) {
    const r = v.retalk
    if (!record(r) || !fields(r,['extendVideo','faceMatchThreshold']) ||
      r.extendVideo !== undefined && typeof r.extendVideo !== 'boolean' ||
      r.faceMatchThreshold !== undefined && !integer(r.faceMatchThreshold,120,200)) return undefined
  }
  if (v.reference !== undefined) {
    const r = v.reference
    if (!record(r) || !fields(r,['firstFrameImageIndex','voices']) ||
      r.firstFrameImageIndex !== undefined && !integer(r.firstFrameImageIndex,0,5)) return undefined
    if (r.voices !== undefined && (!Array.isArray(r.voices) || r.voices.length > 5 ||
      r.voices.some(x => !record(x) || !fields(x,['mediaKind','referenceIndex','audioIndex']) ||
        !['image','video'].includes(String(x.mediaKind)) || !integer(x.referenceIndex,0,5) || !integer(x.audioIndex,0,4)) ||
      new Set(r.voices.map(x => String(x.mediaKind)+':'+String(x.referenceIndex))).size !== r.voices.length)) return undefined
  }
  if (v.vace !== undefined) {
    const x = v.vace
    const unit = (n: unknown, min = 0, max = 1) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
    if (!record(x) || !fields(x,['function','imageRoles','controlCondition','strength','mask','maskType','expandRatio','expandMode','outpaint','extensionFrames','extensionMedia']) ||
      !['image_reference','video_repainting','video_edit','video_extension','video_outpainting'].includes(String(x.function)) ||
      x.controlCondition !== undefined && !['posebodyface','posebody','depth','scribble'].includes(String(x.controlCondition)) ||
      x.strength !== undefined && !unit(x.strength) ||
      x.maskType !== undefined && !['tracking','fixed'].includes(String(x.maskType)) ||
      x.expandRatio !== undefined && !unit(x.expandRatio) ||
      x.expandMode !== undefined && !['hull','bbox','original'].includes(String(x.expandMode))) return undefined
    if (x.imageRoles !== undefined && (!Array.isArray(x.imageRoles) || x.imageRoles.length < 1 || x.imageRoles.length > 3 ||
      x.imageRoles.some(r => r !== 'obj' && r !== 'bg') || x.imageRoles.filter(r => r === 'bg').length > 1)) return undefined
    if (x.mask !== undefined && (!record(x.mask) || !fields(x.mask,['kind','referenceIndex','frameId']) ||
      !['image','video'].includes(String(x.mask.kind)) || !integer(x.mask.referenceIndex,0,2) ||
      x.mask.frameId !== undefined && !integer(x.mask.frameId,1,100000))) return undefined
    if (x.outpaint !== undefined && (!record(x.outpaint) || !fields(x.outpaint,['top','bottom','left','right']) ||
      !Object.values(x.outpaint).every(n => unit(n,1,2)))) return undefined
    if (x.extensionFrames !== undefined && (!Array.isArray(x.extensionFrames) || x.extensionFrames.length > 2 ||
      x.extensionFrames.some(e => !record(e) || !fields(e,['kind','referenceIndex']) ||
        !['first_frame','last_frame'].includes(String(e.kind)) || !integer(e.referenceIndex,0,1)) ||
      new Set(x.extensionFrames.map(e => e.kind)).size !== x.extensionFrames.length ||
      new Set(x.extensionFrames.map(e => e.referenceIndex)).size !== x.extensionFrames.length)) return undefined
    if (x.extensionMedia !== undefined && (!Array.isArray(x.extensionMedia) || x.extensionMedia.length > 3 ||
      x.extensionMedia.some(e => !record(e) || !fields(e,['kind','referenceIndex']) ||
        !['first_clip','last_clip','control_video'].includes(String(e.kind)) || !integer(e.referenceIndex,0,2)) ||
      new Set(x.extensionMedia.map(e => e.kind)).size !== x.extensionMedia.length ||
      new Set(x.extensionMedia.map(e => e.referenceIndex)).size !== x.extensionMedia.length)) return undefined
  }
  return structuredClone(v) as NonNullable<VideoOperationParameters['bailian']>
}
