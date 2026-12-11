import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import { sanitizeChatVideoDraft } from '@hoodmagic/storage'
import { VideoSpecializedControls } from './VideoSpecializedControls'
import { projectVideoParameters, videoParameterSummary } from './videoParameterProjection'
import { buildVideoGenerationRequest, videoMaterialIssue, videoModeSupported } from '../../views/generation/videoGenerationModel'
describe('specialized video operation intent', () => {
  it('does not perform an auxiliary or paid call when the controls render', () => {
    const detect = vi.fn(), onChange = vi.fn()
    const html = renderToStaticMarkup(createElement(VideoSpecializedControls, { mode: 'lip_sync', value: {}, chinese: false, context: 'source:A', policy: { preferredInputLibrary: 'public_url', specializedParameters: ['lipSync'], durationSource: 'video', resolutionSource: 'source', ratioSource: 'source' }, detect, onChange }))
    expect(html).toContain('Detect faces')
    expect(detect).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })
  it('projects source-driven fields and discrete durations without rewriting a saved draft', () => {
    const avatar = { preferredInputLibrary: 'public_url' as const, specializedParameters: [] as const, durationSource: 'audio' as const, resolutionSource: 'source' as const, ratioSource: 'source' as const }
    const projection = projectVideoParameters({}, { parameterPolicies: { avatar } }, 'avatar')
    expect(projection.needsConfiguration).toBe(false)
    expect(videoParameterSummary(projection, 'avatar', false)).toContain('Audio duration')
    const user = { ...avatar, durationSource: 'user' as const, durationOptions: [4, 6, 8] }
    expect(projectVideoParameters({ duration: 5 }, { parameterPolicies: { text_only: user } }, 'text_only').duration).toBeUndefined()
    expect(projectVideoParameters({ duration: 6 }, { parameterPolicies: { text_only: user } }, 'text_only').duration).toBe(6)
    const html = renderToStaticMarkup(createElement(VideoSpecializedControls, { mode: 'avatar', value: {}, chinese: false, context: 'wan', policy: avatar, onChange: vi.fn() }))
    expect(html).not.toContain('<select')
    expect(html).not.toContain('Detect faces')
  })
  it('requires exact media combinations rather than falling through to omni', () => {
    const image = { id: 'i', name: 'image', url: 'https://fixture.invalid/i', type: 'Image' as const, role: 'reference_image' as const }
    const audio = { id: 'a', name: 'audio', url: 'https://fixture.invalid/a', type: 'Audio' as const, role: 'reference_audio' as const }
    const video = { id: 'v', name: 'video', url: 'https://fixture.invalid/v', type: 'Video' as const, role: 'reference_video' as const }
    expect(videoMaterialIssue('avatar', [image, audio], '', false)).toBeUndefined()
    expect(videoMaterialIssue('avatar', [image, audio, video], '', false)).toBe('avatar')
    expect(videoMaterialIssue('lip_sync', [video, audio], '', false)).toBeUndefined()
    expect(videoMaterialIssue('motion_control', [image, video], '', false)).toBeUndefined()
    expect(videoModeSupported('avatar', { supportsOmniReference: true, supportsFirstFrame: true, supportsFirstLastFrame: true })).toBe(false)
    expect(videoModeSupported('avatar', { operations: { avatar: 'ready' }, supportsOmniReference: false, supportsFirstFrame: false, supportsFirstLastFrame: false })).toBe(true)
  })
  it('preserves specialized values but emits only the selected operation fields', () => {
    const params = { avatar: { quality: 'pro' as const }, lipSync: { audioStartMs: 100, audioEndMs: 500, soundVolume: 0.7 }, motionControl: { orientation: 'video' as const } }
    const request = buildVideoGenerationRequest({ workspaceItemId: 'chat', modelConfigId: 'm', model: 'model', prompt: '', videoGenerationMode: 'avatar', selectedMedia: [], resolution: '720p', ratio: '16:9', duration: '5', generateAudio: false, seed: '', watermark: false, returnLastFrame: false, useWebSearch: false, specializedVideoParameters: params })
    expect(request.avatar).toEqual({ quality: 'pro' })
    expect(request.lipSync).toBeUndefined()
    expect(request.motionControl).toBeUndefined()
    const draft = sanitizeChatVideoDraft({ ...params, videoGenerationMode: 'avatar', modelConfigId: 'm', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '' })
    expect(draft?.avatar).toEqual(params.avatar)
    expect(draft?.lipSync).toEqual(params.lipSync)
    expect(parseVideoOperationParameters({ lipSync: { audioStartMs: 500, audioEndMs: 100 } })).toBeUndefined()
    expect(parseVideoOperationParameters({ lipSync: { originalAudioVolume: 3 } })).toBeUndefined()
    expect(parseVideoOperationParameters({ avatar: { providerPayload: {} } })).toBeUndefined()
  })
})
