import { createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  auditBridge,
  auditButton as button,
  assertAudit as check,
  runRendererAudit,
  setAuditValue as setValue,
  visibleAuditElement as visible,
  waitForAudit as wait,
} from '../../test-support/rendererAuditClient'
import App from './App'
import { bounded, bounds, key, realClick, settle, viewport, dismissTaskPanelOverlay, applyLightEnglishPreferences } from './uiOptimizationAuditHelpers'
import { fixtureApi, fixtureControl } from './uiOptimizationFixtures'
import './styles/renderer.css'
import '@xyflow/react/dist/style.css'

Object.assign(window, { videoTool: fixtureApi })
const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
createRoot(host).render(h(StrictMode, null, h(App)))

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content') && !visible('.loading-pane'), 'complete App')
  await settle()
  await realClick(button('生成模式'))
  await realClick(button('音频生成', visible('.media-composer__menu')!))
  await wait(() => visible('.chat-audio-composer-dock'), 'Audio Chat in AppShell')
  const modelButton = () => visible<HTMLElement>('.chat-audio-toolbar button[aria-label^="模型:"]')!
  await wait(() => modelButton() && !(modelButton() as HTMLButtonElement).disabled, 'audio model controls')
  fixtureControl.audioSaveFailure = true
  await realClick(modelButton())
  await realClick(button('speech 本地模拟', visible('.workflow-compact-control__menu')!))
  await wait(() => visible('.chat-audio-status-area [role=alert]'), 'draft save failure')
  const retry = button('重试保存'),
    slot = retry.closest<HTMLElement>('.dream-composer-status-slot')!
  check(getComputedStyle(slot).pointerEvents !== 'none', 'Status slot intercepts retry clicks')
  const writes = fixtureControl.calls.filter((value) => value === 'saveChatAudioDraft').length
  fixtureControl.audioSaveFailure = false
  await realClick(retry)
  await wait(
    () =>
      fixtureControl.calls.filter((value) => value === 'saveChatAudioDraft').length > writes &&
      !visible('.chat-audio-status-area [role=alert]'),
    'native retry saves same Chat draft',
  )
  const messageGeometry: unknown[] = []
  const checkThreeMessages = async (mode: 'speech' | 'music') => {
    for (const width of [1264, 1329]) {
      await viewport(width, 781)
      await dismissTaskPanelOverlay()
      const history = visible<HTMLElement>('.dream-message-area')!
      history.scrollTop = 0
      await settle()
      const cards = [...history.querySelectorAll<HTMLElement>('.chat-audio-message')]
      check(cards.length === 3, 'Expected three folded audio records')
      // Players load only while visible; reveal each actual result instead of requiring offscreen decoding.
      for (const card of cards) {
        card.scrollIntoView({ block: 'nearest' })
        await settle()
        await wait(() => {
          const audio = card.querySelector<HTMLAudioElement>('audio')
          return audio && audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 0
        }, 'controlled WAV metadata for revealed audio result')
        check(
          card.querySelector('header')!.getBoundingClientRect().bottom <=
            card.querySelector('.chat-audio-results')!.getBoundingClientRect().top,
          'Audio prompt must precede media',
        )
      }
      history.scrollTop = 0
      await settle()
      const area = history.getBoundingClientRect(),
        boxes = cards.map((card) => card.getBoundingClientRect())
      check(
        boxes.every(
          (r, index) =>
            r.width <= area.width + 1 &&
            Math.abs(r.left - boxes[0]!.left) < 1 &&
            (index === 0 || r.top >= boxes[index - 1]!.bottom),
        ),
        `Audio messages are not in the shared scrollable single column: ${JSON.stringify({ mode, width, area: bounds(history), cards: cards.map(bounds) })}`,
      )
      check(
        cards.every((card) =>
          [...card.querySelectorAll<HTMLElement>('button')]
            .filter((action) => !action.closest('details:not([open])'))
            .every((action) => {
              const r = action.getBoundingClientRect(),
                parent = card.getBoundingClientRect()
              return r.width >= 24 && r.height >= 24 && r.bottom <= parent.bottom + 1 && r.right <= parent.right + 1
            }),
        ),
        'Audio message actions are clipped or too small: ' +
          JSON.stringify(
            cards.flatMap((card) =>
              [...card.querySelectorAll<HTMLElement>('button')].map((action) => ({
                label: action.getAttribute('aria-label') || action.textContent,
                rect: bounds(action),
                parent: bounds(card),
              })),
            ),
          ),
      )
      for (const card of cards) {
        card.scrollIntoView({ block: 'nearest' })
        await settle()
        const rect = card.getBoundingClientRect(),
          frame = history.getBoundingClientRect()
        check(
          rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1,
          'Shared history cannot reveal a complete audio message',
        )
      }
      history.scrollTop = 0
      await settle()
      messageGeometry.push({ mode, width, history: bounds(history), cards: cards.map(bounds) })
      await auditBridge().capture(`audio-three-${mode}-${width}`)
    }
  }
  await checkThreeMessages('speech')
  const firstPlayer = visible<HTMLElement>('.chat-audio-message .compact-audio-player')!
  firstPlayer.scrollIntoView({ block: 'center' })
  await settle()
  await wait(
    () => firstPlayer.querySelector<HTMLAudioElement>('audio')!.readyState >= 1,
    'visible first player metadata',
  )
  const play = firstPlayer.querySelector<HTMLButtonElement>('button[aria-label="播放"]')!
  const media = firstPlayer.querySelector<HTMLAudioElement>('audio')!
  await realClick(play)
  await wait(() => !media.paused, 'native audio playback')
  await realClick(firstPlayer.querySelector<HTMLElement>('button[aria-label="暂停"]')!)
  await wait(() => media.paused, 'native audio pause')
  const prompt = visible<HTMLTextAreaElement>('textarea[aria-label="朗读内容"]')!
  await realClick(prompt)
  await setValue(prompt, '完整应用内的模拟草稿；不会发送生成请求。')
  await realClick(visible<HTMLElement>('.chat-audio-toolbar .workflow-parameter-control__trigger')!)
  const panel = await wait(() => visible<HTMLElement>('.workflow-parameter-panel'), 'compact audio parameter panel')
  bounded(panel, 'Audio parameter panel')
  const format =
    panel.querySelector<HTMLElement>('button[aria-label^="输出格式"]') ??
    panel.querySelector<HTMLElement>('button[aria-label^="格式"]') ??
    panel.querySelector<HTMLElement>('button[aria-haspopup="listbox"]')!
  await realClick(format)
  const formatListId = format.getAttribute('aria-controls')
  check(formatListId, 'Audio format selector has no owned listbox')
  const formatMenu = await wait(() => document.getElementById(formatListId), 'owned audio format listbox')
  await realClick(button('OPUS', formatMenu))
  await wait(() => panel.innerText.includes('48'), 'Opus sample rate synchronization')
  const sample = panel.querySelector<HTMLButtonElement>('button[aria-label^="采样率:"]')!
  check(sample.disabled, 'Opus sample rate is not locked to 48 kHz')
  check(document.getElementById(formatListId) === formatMenu, 'Selecting a format closed its persistent value menu')
  await key('Escape')
  await wait(() => !document.getElementById(formatListId), 'native Escape closes only the format listbox')
  check(visible('.workflow-parameter-panel') === panel, 'Format Escape also closed the parent parameter panel')
  check(document.activeElement === format, 'Format Escape did not restore focus to its own trigger')
  await key('Escape')
  await wait(() => !visible('.workflow-parameter-panel'), 'native Escape closes parameters')
  await realClick(visible<HTMLElement>('.chat-audio-toolbar button[aria-label^="音频生成:"]')!)
  await realClick(button('音乐', visible('.workflow-compact-control__menu')!))
  await realClick(modelButton())
  await realClick(button('music 本地模拟', visible('.workflow-compact-control__menu')!))
  await realClick(visible<HTMLElement>('.chat-audio-toolbar .workflow-parameter-control__trigger')!)
  const musicPanel = await wait(() => visible<HTMLElement>('.workflow-parameter-panel'), 'Music output parameter panel')
  check(Boolean(musicPanel.querySelector('.chat-audio-expanded-parameters')), 'Music output parameters lost their secondary panel')
  check(!musicPanel.querySelector('.chat-audio-music-controls'), 'Primary music authoring options remain hidden among output parameters')
  await key('Escape')
  await wait(() => !visible('.workflow-parameter-panel'), 'Music output parameters close independently')
  await wait(() => visible('.chat-audio-music-controls'), 'Primary music authoring options remain visible')
  await checkThreeMessages('music')
  const geometry: unknown[] = []
  for (const size of [
    { width: 1264, height: 781, zoom: 1 as const },
    { width: 1329, height: 781, zoom: 1 as const },
    { width: 980, height: 640, zoom: 1 as const },
    { width: 1264, height: 781, zoom: 1.25 as const },
    { width: 1264, height: 781, zoom: 1.5 as const },
  ]) {
    await viewport(size.width, size.height, size.zoom)
    await dismissTaskPanelOverlay()
    const composer = visible<HTMLElement>('.chat-audio-composer-dock')!,
      toolbar = visible<HTMLElement>('.chat-audio-toolbar')!,
      music = visible<HTMLElement>('.chat-audio-music-controls')!
    bounded(composer, 'Audio composer')
    bounded(toolbar, 'Audio controls')
    bounded(music, 'Music option row')
    check(music.closest('.chat-audio-writing') !== null && !music.closest('.workflow-parameter-panel'), 'Music authoring options must be first-level controls above writing')
    check(Boolean(music.querySelector('button[aria-label^="创作方式:"]')), 'Music creation mode is missing from the primary row')
    check(!visible('.workflow-parameter-panel'), 'First-level authoring requires opening output parameters')
    const checkbox = music.querySelector<HTMLInputElement>('input[type=checkbox]')!
    const r = checkbox.getBoundingClientRect()
    check(
      r.width >= 14 && r.width <= 18 && r.height >= 14 && r.height <= 18,
      'Music checkbox polluted by text-field dimensions',
    )
    const originalChecked = checkbox.checked
    await realClick(checkbox)
    check(checkbox.checked !== originalChecked, 'Music checkbox native click failed')
    await realClick(checkbox)
    check(checkbox.checked === originalChecked, 'Music checkbox native toggle back failed')
    check(composer.scrollWidth <= composer.clientWidth + 1, 'Audio composer horizontally overflows')
    geometry.push({
      ...size,
      composer: bounds(composer),
      music: bounds(music),
      toolbar: bounds(toolbar),
      checkbox: bounds(checkbox),
    })
    await auditBridge().capture(`audio-shell-${size.width}-${Math.round(size.zoom * 100)}`)
  }
  await key('Escape')
  await viewport(1264, 781)
  await applyLightEnglishPreferences()
  await wait(() => visible('.chat-audio-toolbar')?.textContent?.includes('Audio generation'), 'English Audio')
  await viewport(1264, 781, 1.25)
  bounded(visible('.chat-audio-toolbar')!, 'English light audio controls')
  await auditBridge().capture('audio-shell-light-en-125')
  check(
    fixtureControl.calls.every((value) => !/submit|generateAudio/i.test(value)),
    'Audit submitted generation',
  )
  return {
    checks: [
      'complete-app-audio',
      'native-status-retry',
      'compact-audio-parameters',
      'native-nested-parameter-escape',
      'three-single-column-audio-messages',
      'native-audio-playback',
    ],
    geometry,
    messageGeometry,
    generationRequests: 0,
    bridge: 'in-memory fixture with controlled synthetic WAV bytes',
  }
})
