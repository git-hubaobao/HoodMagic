import { createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  auditBridge,
  auditButton as button,
  assertAudit as check,
  nextPaint as paint,
  runRendererAudit,
  visibleAuditElement as visible,
  waitForAudit as wait,
} from '../../test-support/rendererAuditClient'
import App from './App'
import './styles/renderer.css'
import '@xyflow/react/dist/style.css'

import { fixtureArtifacts, fixtureTasks } from './uiOptimizationFixtures'
import { appFixture, openCanvas } from './uiOptimizationAppFixture'
import { auditProjectStates } from './uiOptimizationProjectsAudit'

const fixture = appFixture('images')
const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
createRoot(host).render(h(StrictMode, null, h(App)))

import { bounds, realClick, settle, viewport, reveal } from './uiOptimizationAuditHelpers'

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content'), 'complete AppShell')
  await wait(() => !visible('.loading-pane'), 'initial state')
  check(visible('.app-navigation-rail') && visible('.workspace .view-stage'), 'Missing actual icon rail or content area')
  await settle()
  const geometry: unknown[] = []
  for (const width of [1264, 1329]) {
    await viewport(width, 781)
    const area = await wait(() => visible<HTMLElement>('.creative-messages'), 'Assistant history')
    const cards = [...area.querySelectorAll<HTMLElement>('.creative-message.assistant')]
    check(cards.length === 3, 'Expected three assistant messages')
    for (const [index, card] of cards.entries()) {
      card.scrollIntoView({ block: 'center' })
      const image = await wait(() => card.querySelector<HTMLImageElement>('.creative-image-originals img'), 'Original image ' + index)
      await wait(() => image.complete && image.naturalWidth > 1, 'Decoded original ' + index)
      check(image.src === fixtureArtifacts[index]!.fileUrl, 'Image source identity changed')
      check(getComputedStyle(image).objectFit === 'contain', 'Image aspect ratio lost')
      const prompt = card.querySelector<HTMLElement>('.creative-markdown')!
      check(prompt.textContent?.includes(fixtureTasks[index]!.request.prompt) && prompt.getBoundingClientRect().bottom <= image.getBoundingClientRect().top, 'Prompt must precede its own result')
      const action = card.querySelector<HTMLButtonElement>('[data-object-kind=image_task] button')!
      const box = bounds(action)
      check(box.width >= 28 && box.height >= 26 && action.scrollWidth <= action.clientWidth + 1, 'Image action clipped: ' + JSON.stringify(box))
    }
    await settle()
    const boxes = cards.map(card => card.getBoundingClientRect())
    check(boxes.every((r, i) => r.width <= area.clientWidth + 1 && Math.abs(r.left - boxes[0]!.left) < 1 && (!i || r.top >= boxes[i - 1]!.bottom)), 'Messages overlap or break single column')
    check(area.scrollWidth <= area.clientWidth + 1, 'Assistant content overflows')
    geometry.push({ width, area: bounds(area), cards: cards.map(bounds) })
    await auditBridge().capture('assistant-images-' + width)
  }
  const details = await wait(() => visible<HTMLDetailsElement>('[data-object-id="long-prompt"] details'), 'Long prompt document')
  const summary = details.querySelector('summary')!
  summary.scrollIntoView({ block: 'center' })
  await realClick(summary)
  check(details.open && details.querySelector('p')?.textContent === fixtureTasks[2]!.request.prompt, 'Long prompt was truncated')
  await realClick(summary)
  check(!details.open, 'Long prompt remained expanded')
  const history = visible<HTMLElement>('.creative-messages')!
  await reveal(history, history.querySelector<HTMLElement>('.creative-image-originals img')!)
  await auditBridge().capture('assistant-first-original')
  check(!visible('.app-shell .canvas-project-menu'), 'Project menu escaped Canvas')
  await realClick(button('素材库', visible('.app-navigation-rail')))
  const preview = await wait(() => visible<HTMLElement>('[data-library-entry="ui-local"] .library-card-preview'), 'Original library item')
  await realClick(preview)
  const dialog = await wait(() => visible<HTMLElement>('.library-preview-dialog'), 'Library preview')
  await wait(() => dialog.querySelector<HTMLImageElement>('.library-preview-image')?.naturalWidth, 'Library original decoded')
  check(dialog.querySelector('img')?.src === fixtureArtifacts[0]!.fileUrl, 'Preview changed original')
  await realClick(button('导出原件', dialog))
  check(fixture.state.libraryActions.join(',') === 'preview:ui-local:ui-placement,export:ui-local:ui-placement', 'Preview/export lost identity')
  await auditBridge().capture('library-original-preview')
  await realClick(button('关闭', dialog))
  await wait(() => !visible('.library-preview-dialog') && document.activeElement === preview, 'Preview focus restored')
  await openCanvas()
  check(visible('.workbench-task-panel'), 'Canvas task panel missing')
  const opener = visible<HTMLElement>('.canvas-project-menu > button')!,
    before = bounds(visible('.workspace')!),
    dimensions = [document.body.scrollWidth, document.body.scrollHeight]
  await realClick(opener)
  const projectMenu = visible<HTMLElement>('.project-command-menu')!
  check(!projectMenu.querySelector('details'), 'Export history must be directly available')
  await realClick(button('导出记录', projectMenu))
  const panel = await wait(() => visible<HTMLElement>('.project-transfer-panel'), 'project manager')
  await wait(() => visible('.project-transfer-records[aria-busy="false"]'), 'project records')
  await paint()
  await auditBridge().capture('project-dialog')
  const r = panel.getBoundingClientRect()
  check(
    r.left >= 15 && r.top >= 15 && r.right <= innerWidth - 15 && r.bottom <= innerHeight - 15,
    `Project outside viewport: ${JSON.stringify(bounds(panel))}`,
  )
  check(
    JSON.stringify(before) === JSON.stringify(bounds(visible('.workspace')!)),
    'Opening projects moved background: ' + JSON.stringify({ before, after: bounds(visible('.workspace')!) }),
  )
  check(
    JSON.stringify(dimensions) === JSON.stringify([document.body.scrollWidth, document.body.scrollHeight]),
    'Opening projects changed document dimensions: ' +
      JSON.stringify({ before: dimensions, after: [document.body.scrollWidth, document.body.scrollHeight] }),
  )
  await realClick(button('关闭', panel))
  await wait(() => document.activeElement === opener, 'focus returns to projects')
  const projectGeometry = await auditProjectStates()
  fixture.assertReadOnlyProviders()
  return { projectGeometry, checks: ['project-modal-does-not-move-shell', 'three-single-column-messages', 'original-library-preview-export', 'main-remains-interactive'], geometry }
})
