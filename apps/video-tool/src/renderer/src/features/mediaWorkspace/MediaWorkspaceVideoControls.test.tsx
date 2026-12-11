import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MediaViewerContent } from '../../components/generation/MediaViewerContent'
import { handleMediaPreviewPlaybackKey, MediaWorkspaceAppVideoControls, toggleMediaPreviewPlayback } from './MediaWorkspaceVideoControls'

describe('workspace video preview uses App controls rather than opaque UA popups', () => {
  it('keeps download, transport, seek and mute in real DOM order without native controls', () => {
    const markup = renderToStaticMarkup(createElement(MediaWorkspaceAppVideoControls.Provider, { value: true },
      createElement(MediaViewerContent, { item: { kind: 'video', src: 'fixture.mp4', alt: 'Original' },
        language: 'en', onDownload: vi.fn() })))
    expect(markup).not.toMatch(/<video[^>]*\scontrols(?:=|\s|>)/u)
    expect(markup).toContain('aria-label="Play video"')
    expect(markup).toContain('aria-label="Video playback position"')
    expect(markup).toContain('aria-label="Mute video"')
    expect(markup).toContain('aria-label="Video fullscreen"')
    expect(markup).toContain('Download video')
    expect(markup.indexOf('</video>')).toBeLessThan(markup.indexOf('data-media-workspace-video-controls'))
  })
  it('preserves the native viewer outside the opted-in workspace', () => {
    const markup = renderToStaticMarkup(createElement(MediaViewerContent, {
      item: { kind: 'video', src: 'fixture.mp4', alt: 'Original' }, language: 'en',
    }))
    expect(markup).toMatch(/<video[^>]*\scontrols=/u)
  })
  it('performs real media play/pause through the element without calling a business API', async () => {
    const video = { paused: true, play: vi.fn(async () => {}), pause: vi.fn() }
    await toggleMediaPreviewPlayback(video as unknown as HTMLVideoElement)
    expect(video.play).toHaveBeenCalledOnce()
    video.paused = false
    await toggleMediaPreviewPlayback(video as unknown as HTMLVideoElement)
    expect(video.pause).toHaveBeenCalledOnce()
    video.paused = true; video.play.mockRejectedValueOnce(Error('decoder failure'))
    await expect(toggleMediaPreviewPlayback(video as unknown as HTMLVideoElement)).rejects.toThrow('decoder failure')
  })
  it('routes video Space to the same toggle as the button, without claiming Escape, IME or modified text keys', () => {
    const toggle = vi.fn(), preventDefault = vi.fn()
    const event = {
      key: ' ', isComposing: false, keyCode: 32, ctrlKey: false, altKey: false,
      metaKey: false, shiftKey: false, repeat: false, defaultPrevented: false, preventDefault,
    }
    handleMediaPreviewPlaybackKey(event, toggle)
    expect(toggle).toHaveBeenCalledOnce()
    expect(preventDefault).toHaveBeenCalledOnce()
    toggle.mockClear(); preventDefault.mockClear()
    for (const change of [
      { key: 'Escape' }, { isComposing: true }, { keyCode: 229 }, { ctrlKey: true },
      { altKey: true }, { metaKey: true }, { shiftKey: true }, { defaultPrevented: true },
    ]) handleMediaPreviewPlaybackKey({ ...event, ...change }, toggle)
    expect(toggle).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
    handleMediaPreviewPlaybackKey({ ...event, repeat: true }, toggle)
    expect(toggle).not.toHaveBeenCalled()
    expect(preventDefault).toHaveBeenCalledOnce()
  })
})
