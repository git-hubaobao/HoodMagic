import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps the transport operable at narrow widths and restores the monitoring level after mute', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'animation-transport', width: 900, height: 440,
    module: `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import { AnimationTransport } from '/src/renderer/src/features/animation/AnimationTransport.tsx'
import { AnimationPreviewAudio } from '/src/renderer/src/features/animation/AnimationPreviewAudio.ts'
import '/src/renderer/src/features/animation/animation.css'
import { auditBridge, auditButton as button, clickAudit as click, assertAudit as check, runRendererAudit, waitForAudit, nextPaint, setAuditValue } from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.className = 'animation-editor'
const seeks = []
function Player({ language }) {
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [volume, setVolume] = useState(1)
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState(false)
  return h(AnimationTransport, {
    frame, fps: 30, frameCount: 90, language, playing, startingPlayback: false,
    onToggle: () => setPlaying(!playing), onSeek: value => { seeks.push(value); setFrame(value) },
    volume, onVolume: setVolume, rate, onRate: setRate, loop, onLoop: setLoop,
  })
}
const root = createRoot(host)
root.render(h(Player, { language: 'en' }))
runRendererAudit(async () => {
  const bar = await waitForAudit(() => host.querySelector('.animation-transport-bar'), 'transport')
  check(button('First frame').disabled && button('Previous frame').disabled, 'start bounds')
  const time = button('Switch seconds and frames')
  check(time.textContent === '00:00.00 / 00:03.00', 'initial time')
  await click(button('Next frame'))
  await click(time)
  check(time.textContent === '1 / 89 frames', 'frame mode')
  await click(button('Last frame'))
  check(button('Next frame').disabled && button('Last frame').disabled, 'end bounds')
  await click(button('Previous frame'))
  await click(button('First frame'))
  await click(button('Play'))
  await click(button('Pause'))
  await click(button('Loop playback'))
  check(button('Loop playback').getAttribute('aria-pressed') === 'true', 'loop')
  const volume = host.querySelector('[aria-label="Preview volume"]')
  await setAuditValue(volume, '0.37')
  await click(button('Mute'))
  check(volume.value === '0', 'mute')
  await click(button('Unmute'))
  check(volume.value === '0.37', 'restore volume')
  await setAuditValue(button('Playback speed'), '1.25')
  check(button('Playback speed').textContent === '1.25×', 'rate')
  await click(time)
  await auditBridge().capture('transport-en')
  document.documentElement.dataset.theme = 'light'
  root.render(h(Player, { language: 'zh' }))
  for (const width of [700, 540, 491, 400, 320]) {
    host.style.width = width + 'px'
    await nextPaint()
    check(bar.scrollWidth <= width, 'overflow at ' + width)
    if (width > 490) check(bar.clientHeight <= 40, 'wrapped at ' + width)
    check(button('播放速度').querySelector('span').scrollWidth <= button('播放速度').querySelector('span').clientWidth, 'speed clipped at ' + width)
    if (width === 540) await auditBridge().capture('transport-zh')
  }
  // Check real Chromium buffer scheduling at both speeds without using audio hardware.
  for (const rate of [0.5, 2]) {
    const sampleRate = 8000
    const context = new OfflineAudioContext(1, 5 * sampleRate, sampleRate)
    const buffer = context.createBuffer(1, 3 * sampleRate, sampleRate)
    buffer.getChannelData(0).fill(0.5)
    const asset = { id: 'sound', contentId: 'test.wav', mimeType: 'audio/wav' }
    const track = { assetId: asset.id, startFrame: 30, durationFrames: 30, trimStartSeconds: 0.5, volume: 1 }
    const clip = { id: 'clip', revision: 1, content: { fps: 30, frameCount: 90, assets: [asset], audio: [track] } }
    const preview = new AnimationPreviewAudio({
      createContext: () => ({
        state: 'running', currentTime: 0, destination: context.destination,
        createBufferSource: () => context.createBufferSource(), createGain: () => context.createGain(),
        decodeAudioData: async () => buffer, close: async () => {},
      }),
      read: async () => ({ animationId: clip.id, revision: clip.revision, assetId: asset.id, ...asset, bytes: new Uint8Array() }),
    })
    preview.setVolume(0.5)
    await preview.play(clip, 0, rate)
    const data = (await context.startRendering()).getChannelData(0)
    const onset = data.findIndex(sample => sample > 0.1)
    const end = data.findLastIndex(sample => sample > 0.1) + 1
    check(Math.abs(onset - (0.04 + 1 / rate) * sampleRate) <= 1, 'audio start at speed ' + rate)
    check(Math.abs(end - (0.04 + 2 / rate) * sampleRate) <= 1, 'audio end at speed ' + rate)
    check(data[onset + 1] === 0.25, 'preview gain at speed ' + rate)
    preview.dispose()
  }
  return seeks
})`,
  })
  expect(result).toEqual([1, 89, 88, 0])
}, 70_000)
