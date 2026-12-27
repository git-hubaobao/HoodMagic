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
import { appFixture, openCanvas, openComposer } from './uiOptimizationAppFixture'
import './styles/renderer.css'
import '@xyflow/react/dist/style.css'

const { state, assertReadOnlyProviders } = appFixture('audio')
const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
createRoot(host).render(h(StrictMode, null, h(App)))

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content') && !visible('.loading-pane'), 'complete App')
  await settle()
  const messageGeometry = [], geometry = []
  const history = await wait(() => visible<HTMLElement>('.creative-messages'), 'Audio history')
  for (const width of [1264, 1329, 980]) {
    await viewport(width, 781)
    const cards = [...history.querySelectorAll<HTMLElement>('.creative-message.assistant')]
    check(cards.length === 3, 'Expected three audio replies')
    for (const [index, card] of cards.entries()) {
      card.scrollIntoView({ block: 'center' })
      const media = await wait(() => card.querySelector<HTMLAudioElement>('audio[controls]'), 'Native audio controls')
      await wait(() => media.readyState >= 1 && Number.isFinite(media.duration) && media.duration > 0, 'Local WAV metadata')
      check(media.src === 'hoodmagic-media://artifact/ui-audio-' + index, 'Wrong audio source')
      await settle()
      card.scrollIntoView({ block: 'nearest' })
      const box = card.getBoundingClientRect(), frame = history.getBoundingClientRect()
      check(box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1, 'Cannot reveal complete record')
      check(card.querySelector('.creative-markdown')!.getBoundingClientRect().bottom <= media.getBoundingClientRect().top, 'Audio prompt must precede media')
      const actions = [...card.querySelectorAll<HTMLElement>('.creative-artifact-card button, audio')]
      check(actions.length >= 2 && actions.every(action => {
        const r = action.getBoundingClientRect()
        return r.width >= 24 && r.height >= 24 && r.bottom <= box.bottom + 1 && r.right <= box.right + 1
      }), 'Audio actions clipped or too small')
    }
    const boxes = cards.map(card => card.getBoundingClientRect())
    check(boxes.every((r, index) => r.width <= history.clientWidth + 1 && Math.abs(r.left - boxes[0]!.left) < 1 && (!index || r.top >= boxes[index - 1]!.bottom)), 'Audio messages overlap or wrap')
    messageGeometry.push({ width, history: bounds(history), cards: cards.map(bounds) })
    await auditBridge().capture('audio-three-' + width)
  }
  await viewport(1264, 781)
  const media = history.querySelector('audio')!
  media.scrollIntoView({ block: 'center' })
  media.focus()
  await key('Space')
  await wait(() => !media.paused && media.currentTime > 0, 'Native audio playback')
  await key('Space')
  await wait(() => media.paused && !media.ended, 'Native audio pause')
  await openCanvas()
  const speech = await openComposer('speech')
  const prompt = speech.querySelector('textarea')!
  const draft = '模拟朗读草稿'
  state.fail = true
  await realClick(prompt)
  await setValue(prompt, draft)
  const failure = await wait(() => visible<HTMLButtonElement>('button.canvas-save-indicator[data-status=error]'), 'Canvas draft save failure')
  check(getComputedStyle(failure).pointerEvents !== 'none', 'Save status blocks retry')
  const attempts = state.attempts
  await realClick(failure)
  const retry = button('重试本次保存')
  await auditBridge().capture('audio-draft-save-retry')
  state.fail = false
  await realClick(retry)
  await wait(() => visible('.canvas-save-indicator[data-status=idle]') && !retry.isConnected, 'Canvas retry saved')
  check(state.attempts === attempts + 1 && state.workflow.nodes.some(node => node.id === 'speech' && node.type === 'audio_generation' && node.data.prompt === draft), 'Retry did not save original speech draft')
  const restored = await openComposer('speech')
  check(restored.querySelector('textarea')?.value === draft, 'Speech draft lost')
  await realClick(restored.querySelector<HTMLElement>('.workflow-parameter-control__trigger')!)
  const panel = await wait(() => visible<HTMLElement>('.workflow-parameter-panel'), 'Audio parameter panel')
  bounded(panel, 'Speech parameters')
  const format = panel.querySelector<HTMLButtonElement>('button[aria-label^="输出格式"],button[aria-label^="格式"]')!
  await realClick(format)
  const listId = format.getAttribute('aria-controls')
  check(listId, 'Format missing owned listbox')
  const menu = await wait(() => document.getElementById(listId), 'Audio format listbox')
  await realClick(button('OPUS', menu))
  await wait(() => panel.innerText.includes('48'), 'Opus sample rate synchronization')
  check(panel.querySelector<HTMLButtonElement>('button[aria-label^="采样率:"]')?.disabled, 'Opus sample rate not locked')
  await wait(() => !menu.isConnected && document.activeElement === format, 'Selection closes menu and restores trigger')
  await realClick(format)
  await wait(() => visible('[role=listbox]'), 'Reopened format menu')
  await key('Escape')
  check(!visible('[role=listbox]') && visible('.workflow-parameter-panel') === panel && document.activeElement === format, 'Nested Escape lost parent or focus')
  await key('Escape')
  await wait(() => !visible('.workflow-parameter-panel'), 'Native Escape closes parameters')
  const music = await openComposer('music')
  await realClick(music.querySelector<HTMLElement>('.workflow-parameter-control__trigger')!)
  const musicPanel = await wait(() => visible('.workflow-parameter-panel'), 'Music output parameters')
  check(musicPanel.querySelector('.audio-shared-parameter-fields') && !musicPanel.querySelector('.audio-creation-methods'), 'Music creation controls mixed with output parameters')
  await key('Escape')
  for (const [width, height, zoom] of [[1264,781,1],[1329,781,1],[980,640,1],[1264,781,1.25],[1264,781,1.5]] as const) {
    await viewport(width, height, zoom)
    await dismissTaskPanelOverlay()
    await settle()
    const composer = await wait(() => visible<HTMLElement>('.canvas-node-composer[data-audio-intent=music]'), 'Music controls')
    const controls = composer.querySelector<HTMLElement>('.audio-creation-methods')!
    const checkbox = controls.querySelector<HTMLInputElement>('.audio-shared-parameter-toggle input')!
    check(controls.querySelector('button[aria-haspopup=listbox]') && !visible('.workflow-parameter-panel'), 'Missing primary music authoring options')
    bounded(composer, 'Music composer')
    bounded(controls, 'Creation method')
    const r = bounds(checkbox)
    check(r.width >= 14 && r.width <= 18 && r.height >= 14 && r.height <= 18, 'Music checkbox dimensions changed')
    const initial = checkbox.checked
    await realClick(checkbox)
    check(checkbox.checked !== initial, 'Native music checkbox toggle failed')
    await realClick(checkbox)
    check(checkbox.checked === initial, 'Could not restore checkbox')
    check(composer.scrollWidth <= composer.clientWidth + 1, 'Music composer horizontal overflow')
    geometry.push({ width, height, zoom, composer: bounds(composer), controls: bounds(controls), checkbox: r })
    await auditBridge().capture('music-' + width + '-' + zoom * 100)
  }
  await key('Escape')
  await viewport(1264,781)
  await applyLightEnglishPreferences()
  await viewport(1264,781,1.25)
  const english = await openComposer('music')
  check(english.innerText.includes('Music description'), 'Music labels did not switch to English')
  bounded(english, 'English light audio controls')
  await auditBridge().capture('audio-light-english')
  return { checks: ['native-status-retry', 'native-nested-parameter-escape', 'three-single-column-audio-messages', 'native-audio-playback'], generationRequests: assertReadOnlyProviders(), messageGeometry, geometry }
})
