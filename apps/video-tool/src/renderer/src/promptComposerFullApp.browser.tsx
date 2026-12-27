import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { fixtureArtifacts } from './uiOptimizationFixtures'
import { appFixture, openCanvas, openComposer, type Medium } from './uiOptimizationAppFixture'
import { viewport, bounds, bounded, settle, key, applyLightEnglishPreferences } from './uiOptimizationAuditHelpers'
import { auditBridge, assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, setAuditValue, runRendererAudit } from '../../test-support/rendererAuditClient'
import './styles/renderer.css'
import '@xyflow/react/dist/style.css'

const { state, assertReadOnlyProviders } = appFixture('pair')
const host = document.body.appendChild(document.createElement('div'))
host.id = 'root'
createRoot(host).render(<StrictMode><App /></StrictMode>)

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content') && !visible('.loading-pane'), 'complete App')
  await wait(() => visible('[data-object-id="ui-task-0"] .creative-image-originals'), 'Assistant image delivery')
  const images = [...document.querySelectorAll<HTMLImageElement>('[data-object-id="ui-task-0"] .creative-image-originals img')]
  check(images.length === 2, 'Missing paired originals')
  for (const [index, image] of images.entries()) {
    image.scrollIntoView({ block: 'center' })
    await wait(() => image.naturalWidth && image.src === fixtureArtifacts[index]!.fileUrl, 'Original ' + index)
  }
  await auditBridge().capture('complete-app-two-image-results')
  await openCanvas()
  const geometry: unknown[] = []
  const draft = '音乐草稿独立保留'
  async function measure(mode: Medium, stage: string) {
    const card = await wait(() => visible<HTMLElement>('.canvas-node-composer[data-node-id="' + mode + '"]'), 'Open ' + mode)
    await settle()
    const send = card.querySelector<HTMLElement>('.media-composer__send')
    const input = card.querySelector<HTMLElement>('textarea,[contenteditable=true]')
    check(send && input, 'Composer or submit missing in ' + mode)
    bounded(card, mode + ' editor')
    bounded(send, mode + ' submit')
    check(card.scrollWidth <= card.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, 'Horizontal overflow in ' + mode)
    const node = bounds(visible('.react-flow__node[data-id="' + mode + '"]')!)
    const canvas = bounds(visible('.canvas-workbench .react-flow')!)
    const row = { mode, stage, node, canvas, viewport: [innerWidth, innerHeight], card: bounds(card), send: bounds(send), font: getComputedStyle(input).fontSize }
    const centered = node.x + (node.width - row.card.width) / 2
    const expectedX = Math.max(canvas.x + 12, Math.min(centered, canvas.x + canvas.width - row.card.width - 12))
    check(Math.abs(row.card.x - expectedX) <= 2, 'Composer detached from selected node ' + JSON.stringify(row))
    check(parseFloat(row.font) >= 14 && row.card.height >= 120 && row.card.height < innerHeight * .75, 'Unreadable composer ' + JSON.stringify(row))
    check(row.send.x >= row.card.x && row.send.x + row.send.width <= row.card.x + row.card.width + 1, 'Send outside card')
    geometry.push(row)
    if (stage !== 'responsive' || mode === 'music') await auditBridge().capture('canvas-' + mode + '-' + geometry.length)
    return row
  }
  async function cycle(stage: 'initial' | 'responsive') {
    const rows: Awaited<ReturnType<typeof measure>>[] = []
    for (const mode of ['image', 'video', 'speech', 'music'] as const) {
      const composer = await openComposer(mode, stage === 'responsive' ? 'keyboard' : 'pointer')
      if (mode === 'music' || mode === 'speech') {
        check(composer.dataset.audioIntent === mode, 'Wrong node intent')
        const value = composer.querySelector('textarea')?.value
        check(value === (mode === 'music' && stage === 'responsive' ? draft : ''), 'Audio draft lost or leaked to another node')
      }
      rows.push(await measure(mode, stage))
    }
    check(rows.every(row => Math.abs(row.card.width - rows[0]!.card.width) <= 2), 'Composer widths changed by node ' + JSON.stringify(rows))
    return rows[3]!
  }
  const original = await cycle('initial')
  state.hold = true
  await setAuditValue(visible<HTMLTextAreaElement>('.canvas-music-description textarea')!, draft)
  const release = await wait(() => state.release, 'Music draft save started')
  await wait(() => visible('.canvas-save-indicator[data-status=saving]'), 'Saving indicator')
  const saving = await measure('music', 'saving')
  state.hold = false
  release()
  await wait(() => visible('.canvas-save-indicator[data-status=idle]'), 'Music draft saved')
  const saved = await measure('music', 'saved')
  check(state.workflow.nodes.some(node => node.id === 'music' && node.type === 'audio_generation' && node.data.prompt === draft), 'Persisted draft missing')
  for (const row of [saving, saved]) {
    check(Math.abs(row.card.x - original.card.x) <= 2 && Math.abs(row.card.width - original.card.width) <= 2, 'Save moved composer')
  }
  for (const size of [[1024,768,1],[1440,900,1],[1264,781,1.25],[980,640,1.5]] as const) {
    await key('Escape')
    await viewport(size[0], size[1], size[2])
    await cycle('responsive')
  }
  await key('Escape')
  await viewport(1264,781)
  await applyLightEnglishPreferences()
  await viewport(1264,781,1.25)
  await openComposer('music')
  await measure('music', 'light-english')
  return { geometry, providerCalls: assertReadOnlyProviders(), environment: 'Electron App, in-memory workflow and local protocol originals' }
})
