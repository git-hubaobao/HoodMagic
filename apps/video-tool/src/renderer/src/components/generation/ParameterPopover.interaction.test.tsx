import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css'
import { createElement as h, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { VideoParameterPopover } from '/src/renderer/src/components/generation/VideoParameterPopover.tsx'
import { buildVideoGenerationParameterControls } from '/src/renderer/src/components/workflow/VideoGenerationParameterControls.tsx'
import { WorkflowCompactOptionMenu } from '/src/renderer/src/components/workflow/WorkflowNodeControls.tsx'
import {
  auditBridge,
  assertAudit as check,
  nextPaint as paint,
  waitForAudit as wait,
  runRendererAudit,
} from '/src/test-support/rendererAuditClient.ts'
let hostEscapes = 0,
  videoChanges = []
function VideoControls() {
  const [overlay, setOverlay] = useState('parameters'),
    [data, setData] = useState({
      label: 'Video',
      prompt: '',
      provider: 'hoodmagic',
      model: 'test-model',
      modelConfigId: 'model',
      ratio: '16:9',
      resolution: '720p',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
      generationMode: 'reference',
    })
  return buildVideoGenerationParameterControls({
    id: 'video',
    data,
    activeOverlay: overlay,
    setActiveOverlay: setOverlay,
    actions: {
      language: 'en',
      mutationsDisabled: false,
      workflow: { id: 'parameter-fixture', revision: 0, nodes: [], edges: [] },
      videoModelOptions: [
        {
          id: 'model',
          label: 'Model',
          model: 'test-model',
          provider: 'hoodmagic',
          supportedResolutions: ['720p'],
          supportedRatios: ['16:9'],
          durationMin: 4,
          durationMax: 10,
          operations: { reference: 'ready', edit: 'ready' },
        },
      ],
      onUpdateVideo: (id, patch) => {
        videoChanges.push({ id, patch })
        setData((current) => ({ ...current, ...patch }))
      },
    },
  })
}
function App() {
  const anchor = useRef(null),
    [open, setOpen] = useState(false)
  return h(
    'section',
    {
      onKeyDown: (e) => {
        if (e.key === 'Escape') hostEscapes++
      },
      style: { padding: 100 },
    },
    h('button', { ref: anchor, onClick: () => setOpen(true), id: 'parent' }, 'Parameters'),
    open
      ? h(
          VideoParameterPopover,
          { anchor, onClose: () => setOpen(false), label: 'Parameters' },
          h(WorkflowCompactOptionMenu, {
            label: 'Voice',
            emptyLabel: 'Select',
            value: '1',
            searchLabel: 'Search voices',
            options: [
              { value: '1', label: 'First voice' },
              { value: '2', label: 'Second voice' },
            ],
            onSelect: () => {},
          }),
        )
      : null,
  )
}
const host = document.createElement('main')
document.body.append(host)
createRoot(host).render(h(App))
runRendererAudit(async () => {
  await wait(() => document.querySelector('#parent'), 'parent')
  document.querySelector('#parent').click()
  await paint()
  document.querySelector('.workflow-compact-control .select-menu-button').click()
  await paint()
  await wait(() => document.querySelector('.select-menu-search') === document.activeElement, 'search focus')
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }),
  )
  await paint()
  check(!!document.querySelector('.select-menu-popover'), 'IME Escape closed menu')
  const search = document.activeElement
  const r = search.getBoundingClientRect()
  for (const type of ['mouseDown', 'mouseUp'])
    await auditBridge().input({ type, x: r.x + r.width / 2, y: r.y + r.height / 2, button: 'left' })
  await paint()
  check(!!document.querySelector('.video-parameter-popover'), 'Child click closed parent')
  await auditBridge().capture('nested-voice-menu')
  await auditBridge().input({ type: 'keyDown', keyCode: 'Escape' })
  await auditBridge().input({ type: 'keyUp', keyCode: 'Escape' })
  await paint()
  check(!!document.querySelector('.video-parameter-popover'), 'Escape closed parent with child')
  check(!document.querySelector('.select-menu-popover'), 'Child remains open')
  check(
    document.activeElement === document.querySelector('.workflow-compact-control .select-menu-button'),
    'Child focus not restored',
  )
  await auditBridge().input({ type: 'keyDown', keyCode: 'Escape' })
  await paint()
  check(!document.querySelector('.video-parameter-popover'), 'Parent remains open')
  check(document.activeElement === document.querySelector('#parent'), 'Parent focus not restored')
  check(hostEscapes === 0, 'Escape leaked to Canvas')
  const videoHost = document.createElement('section')
  document.body.append(videoHost)
  createRoot(videoHost).render(h(VideoControls))
  await paint()
  const modes = [...document.querySelectorAll('.workflow-parameter-panel [data-layout="generation-mode"] button')]
  check(
    modes.map((b) => b.getAttribute('aria-label')).join('|') === 'Omni reference|Edit video',
    'Unexpected Canvas modes',
  )
  const [reference, mode] = modes
  check(
    reference.getAttribute('aria-pressed') === 'true' && !mode.disabled && !videoChanges.length,
    'Initial reference mode changed',
  )
  mode.click()
  await paint()
  check(!!document.querySelector('.workflow-parameter-panel'), 'Video mode selection closed parameter panel')
  check(
    videoChanges.length === 1 && videoChanges[0].id === 'video' && videoChanges[0].patch.generationMode === 'edit',
    'Video mode did not commit exact selection once',
  )
  check(mode.getAttribute('aria-pressed') === 'true', 'Video mode selected semantics missing')
  reference.click()
  await paint()
  check(
    videoChanges.length === 2 &&
      videoChanges[1].patch.generationMode === 'reference' &&
      reference.getAttribute('aria-pressed') === 'true' &&
      mode.getAttribute('aria-pressed') === 'false',
    'Reference mode did not restore',
  )
  return { hostEscapes, layeredEscape: true }
})
`
describe('Parameter popup ownership', () => {
  it('closes the child then parent and restores each trigger without closing the Canvas host', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'parameter-popup-ownership',
      module,
      width: 1024,
      height: 768,
      graphics: 'warp',
      evidenceDirectory: 'visual-unification',
    })
    expect(result).toEqual({ hostEscapes: 0, layeredEscape: true })
  }, 90000)
})
