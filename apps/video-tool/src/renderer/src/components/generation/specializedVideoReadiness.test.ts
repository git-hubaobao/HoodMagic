import { describe, expect, it } from 'vitest'
import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import { videoReadinessLabel } from '../../views/generation/videoGenerationModel'
import { specializedVideoIssue } from './specializedVideoReadiness'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
const policy = (specializedParameters: VideoOperationParameterPolicy['specializedParameters']): VideoOperationParameterPolicy => ({ specializedParameters, preferredInputLibrary: 'public_url', durationSource: 'provider', ratioSource: 'source', resolutionSource: 'source' })
describe('specialized video intent admission', () => {
  it('requires an explicit Emoji preset without applying a default', () => {
    const p = {...policy([]), bailianParameters: ['emojiPreset'] as const}
    const draft = {}
    expect(specializedVideoIssue('first_frame', draft, p)).toBe('emoji_required')
    expect(draft).toEqual({})
    expect(specializedVideoIssue('first_frame', {bailian: {emojiPreset: 'mengwa_kaixin'}}, p)).toBeUndefined()
  })
  it('requires VACE function and contract-specific mandatory fields without changing intent', () => {
    const p={...policy([]),bailianParameters:['vace'] as const}
    expect(specializedVideoIssue('edit',{},p)).toBe('vace_required')
    expect(specializedVideoIssue('edit',{bailian:{vace:{function:'video_repainting'}}},p)).toBe('vace_invalid')
    expect(specializedVideoIssue('edit',{bailian:{vace:{function:'video_repainting',controlCondition:'depth'}}},p)).toBeUndefined()
    expect(specializedVideoIssue('edit',{bailian:{vace:{function:'video_edit',mask:{kind:'image',referenceIndex:0},maskType:'fixed',expandRatio:0.5}}},p)).toBe('vace_invalid')
    expect(specializedVideoIssue('extend',{bailian:{vace:{function:'video_extension',extensionMedia:[{kind:'control_video',referenceIndex:0}]}}},p)).toBe('vace_invalid')
    expect(specializedVideoIssue('first_last_frame',{bailian:{vace:{function:'video_extension'}}},p)).toBeUndefined()
  })
  it('requires an explicit documented motion orientation without editing the draft', () => {
    const draft = { motionControl: { keepOriginalSound: false } }
    expect(specializedVideoIssue('motion_control', draft, policy(['motionOrientation','keepOriginalSound']))).toBe('motion_orientation')
    expect(draft).toEqual({ motionControl: { keepOriginalSound: false } })
    expect(specializedVideoIssue('motion_control', { motionControl: { orientation: 'image' } }, policy(['motionOrientation']))).toBeUndefined()
  })
  it('requires a complete face selection only for the detection contract', () => {
    expect(specializedVideoIssue('lip_sync', {}, policy(['lipSync']))).toBe('face_required')
    expect(specializedVideoIssue('lip_sync', { lipSync: { detectionId: 'detected' } }, policy(['lipSync']))).toBe('face_required')
    expect(specializedVideoIssue('lip_sync', { lipSync: { detectionId: 'detected', faceId: 'face' } }, policy(['lipSync']))).toBeUndefined()
    expect(specializedVideoIssue('lip_sync', {}, policy([]))).toBeUndefined()
  })

  it.each([
    { audioStartMs: 4000, audioEndMs: 3000 },
    { audioStartMs: 3000, audioEndMs: 3000 },
    { audioEndMs: 0 },
    { audioStartMs: -1 },
    { audioStartMs: 0.5 },
    { insertAtMs: -1 },
    { soundVolume: 2.1 },
    { originalAudioVolume: -0.1 },
  ])('blocks invalid lip-sync parameters without changing local intent: %j', parameters => {
    const lipSync = { detectionId: 'detected', faceId: 'face', ...parameters }
    const draft = { lipSync }, before = structuredClone(draft)
    expect(parseVideoOperationParameters(draft)).toBeUndefined()
    expect(specializedVideoIssue('lip_sync', draft, policy(['lipSync']))).toBe('lip_sync_invalid')
    expect(draft).toEqual(before)
  })
  it.each([
    {},
    { audioStartMs: 0, audioEndMs: 1, insertAtMs: 0, soundVolume: 0, originalAudioVolume: 2 },
    { audioEndMs: 3000 },
  ])('admits valid optional lip-sync parameters: %j', parameters => {
    expect(specializedVideoIssue('lip_sync', {
      lipSync: { detectionId: 'detected', faceId: 'face', ...parameters },
    }, policy(['lipSync']))).toBeUndefined()
  })
  it('restores readiness only after the explicit current interval is corrected', () => {
    const draft = { lipSync: { detectionId: 'detected', faceId: 'face', audioStartMs: 4000, audioEndMs: 3000 } }
    expect(specializedVideoIssue('lip_sync', draft, policy(['lipSync']))).toBe('lip_sync_invalid')
    expect(parseVideoOperationParameters(draft)).toBeUndefined()
    draft.lipSync.audioStartMs = 1000
    expect(specializedVideoIssue('lip_sync', draft, policy(['lipSync']))).toBeUndefined()
    expect(parseVideoOperationParameters(draft)?.lipSync).toEqual(draft.lipSync)
    expect(draft.lipSync.audioStartMs).toBe(1000)
  })
  it('explains invalid lip-sync timing without hiding the readiness failure', () => {
    expect(videoReadinessLabel('lip_sync_invalid', true)).toContain('音频终点必须晚于起点')
    expect(videoReadinessLabel('lip_sync_invalid', false)).toContain('audio end must be after start')
  })
  it('retains but blocks incompatible saved settings after switching contracts', () => {
    expect(specializedVideoIssue('lip_sync', { lipSync: { detectionId: 'old', faceId: 'old' } }, policy([]))).toBe('specialized_unsupported')
    expect(specializedVideoIssue('motion_control', { motionControl: { orientation: 'video' } }, policy(['motionQuality']))).toBe('specialized_unsupported')
    expect(specializedVideoIssue('avatar', { avatar: { quality: 'pro' } }, policy([]))).toBe('specialized_unsupported')
    expect(specializedVideoIssue('text_only', { draft: true }, policy([]))).toBe('draft_unsupported')
    expect(specializedVideoIssue('text_only', { draft: true }, policy([]), true)).toBeUndefined()
  })
})
