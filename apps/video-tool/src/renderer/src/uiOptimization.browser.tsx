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

import { fixtureApi, fixtureControl } from './uiOptimizationFixtures'
import { auditProjectStates } from './uiOptimizationProjectsAudit'

Object.assign(window, { videoTool: fixtureApi })
const host = document.createElement('div')
host.id = 'root'
document.body.append(host)
createRoot(host).render(h(StrictMode, null, h(App)))

import { bounds, realClick, reveal, settle, viewport, wheel } from './uiOptimizationAuditHelpers'

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content'), 'complete AppShell')
  await wait(() => !visible('.loading-pane'), 'initial state')
  check(visible('.app-navigation-rail') && visible('.workbench-task-panel') && visible('.workspace .view-stage'), 'Missing actual icon rail, task panel or content area')
  await settle()
  const geometry: unknown[] = []
  for (const width of [1264, 1329]) {
    await viewport(width, 781)
    const area = await wait(() => visible<HTMLElement>('.dream-message-area'), 'Chat history')
    await wait(
      () =>
        [...area.querySelectorAll<HTMLImageElement>('img')].filter((i) => i.complete && i.naturalWidth > 1).length ===
        3,
      'three controlled protocol previews',
    )
    const cards = [...area.querySelectorAll<HTMLElement>('[data-compact-message="image"]')]
    check(cards.length === 3, 'Expected three Chat messages')
    const a = area.getBoundingClientRect(),
      boxes = cards.map((card) => card.getBoundingClientRect())
    check(
      boxes.every((r, i) => r.width <= a.width && (i === 0 || r.top >= boxes[i - 1]!.bottom)),
      'Result messages overlap or overflow: ' + JSON.stringify({ area: bounds(area), cards: cards.map(bounds) }),
    )
    check(
      boxes.every((r) => Math.abs(r.left - boxes[0]!.left) < 1),
      'Messages are not a single vertical column',
    )
    check(
      [...cards[0]!.querySelectorAll<HTMLImageElement>('img')].every(
        (i) => getComputedStyle(i).objectFit === 'contain',
      ),
      'Preview distorts original ratio',
    )
    check(
      cards.every((card) =>
        [...card.querySelectorAll<HTMLElement>('.image-task-card__output-actions button')].every((action) => {
          const r = action.getBoundingClientRect(),
            label = action.querySelector('span')
          return r.width >= 28 && r.height >= 26 && (!label || label.getBoundingClientRect().height <= 22)
        }),
      ),
      'Image action buttons shrink or vertically wrap',
    )
    for (const card of cards) {
      const gallery = card.querySelector<HTMLElement>('.generation-media-gallery')!
      const header = card.querySelector<HTMLElement>('header')!
      check(header.getBoundingClientRect().bottom <= gallery.getBoundingClientRect().top, 'Prompt and parameters must precede results')
    }
    geometry.push({ width, area: bounds(area), cards: cards.map(bounds) })
    await auditBridge().capture(`chat-three-${width}`)
  }
  await reveal(
    visible<HTMLElement>('.dream-message-area')!,
    button('展开提示词', visible('.generation-source-anchor[data-generation-source-id="ui-task-2"]')!),
  )
  await realClick(button('展开提示词', visible('.generation-source-anchor[data-generation-source-id="ui-task-2"]')!))
  check(
    visible(
      '.generation-source-anchor[data-generation-source-id="ui-task-2"] .generation-message-prompt[data-expanded="true"]',
    ),
    'Long prompt did not expand',
  )
  await realClick(button('收起提示词', visible('.generation-source-anchor[data-generation-source-id="ui-task-2"]')!))
  const first = visible<HTMLElement>('.generation-source-anchor[data-generation-source-id="ui-task-0"]')!
  await reveal(visible<HTMLElement>('.dream-message-area')!, button('下载', first))
  await realClick(button('下载', first))
  check(fixtureControl.originalActions.includes('download:ui-image-0'), 'Download lost original artifact identity')
  await reveal(
    visible<HTMLElement>('.dream-message-area')!,
    first.querySelector<HTMLElement>('.image-task-card__open-preview')!,
  )
  check(
    first.querySelector('img')?.getAttribute('src') === 'hoodmagic-image://artifact/ui-image-0',
    'Message substituted a thumbnail for the original',
  )
  await realClick(first.querySelector<HTMLElement>('.image-task-card__open-preview')!)
  await wait(() => fixtureControl.mediaWindowIntents.length === 1, 'standalone original-image window intent')
  check(
    JSON.stringify(fixtureControl.mediaWindowIntents[0]) === JSON.stringify({
      workspaceItemId: 'ui-chat', source: { kind: 'image_artifact', artifactId: 'ui-image-0' }, initialMode: 'preview',
    }),
    'Independent preview lost the original artifact identity',
  )
  check(!visible('.media-viewer') && !visible('.media-viewer-overlay'), 'Chat preview blocked the main window')
  await auditBridge().capture('chat-original-window-intent-main-interactive')
  check(!visible('.app-shell .canvas-project-menu'), 'Chat exposed global project operations')
  await realClick(visible<HTMLElement>('.workspace-item-row[data-kind="canvas"] .workspace-item-select')!)
  await wait(() => visible('.canvas-toolbar'), 'Canvas toolbar for project operations')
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
  return { projectGeometry, checks: ['project-modal-does-not-move-shell', 'three-single-column-messages', 'original-artifact-window-intent', 'main-remains-interactive'], geometry }
})
