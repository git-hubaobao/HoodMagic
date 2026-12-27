import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module = `
import '/src/renderer/src/styles/renderer.css'
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { VideoComposerSurface } from '/src/renderer/src/components/generation/VideoComposerSurface.tsx'
import {
  auditBridge,
  assertAudit as check,
  nextPaint as paint,
  waitForAudit as wait,
  runRendererAudit,
} from '/src/test-support/rendererAuditClient.ts'
const host = document.createElement('main')
host.style.cssText = 'position:fixed;left:40px;bottom:40px;width:min(620px,calc(100vw - 80px))'
document.body.append(host)
const root = createRoot(host)
runRendererAudit(async () => {
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:fixed;visibility:hidden;border:1px solid var(--border-subtle);outline:2px solid var(--focus-ring);outline-offset:2px'
  document.body.append(probe)
  const expected = getComputedStyle(probe)
  const records = []
  for (const theme of ['dark', 'light'])
    for (const zoom of [1, 1.25, 1.5]) {
      document.documentElement.dataset.theme = theme
      await auditBridge().viewport({ width: 1266, height: 813, zoom })
      for (const count of [1, 3, 9, 10, 11, 40]) {
        const choice = {
          label: '模型',
          value: 'model-' + (count - 1),
          options: Array.from({ length: count }, (_, i) => ({ value: 'model-' + i, label: 'Video Model ' + i })),
          onChange: () => {},
        }
        flushSync(() =>
          root.render(
            h(VideoComposerSurface, {
              draft: {
                prompt: 'Video model dropdown',
                modelConfigId: choice.value,
                duration: 5,
                resolution: '720p',
                outputFormat: 'mp4',
                direction: 'forward',
              },
              onChange: () => {},
              operation: 'edit',
              capabilities: {
                supportedRatios: ['adaptive'],
                supportedResolutions: ['720p'],
                durationMin: 4,
                durationMax: 12,
                outputFormats: ['mp4'],
              },
              model: choice,
              mode: {
                label: '模式',
                value: 'video',
                options: [{ value: 'video', label: '视频生成' }],
                onChange: () => {},
              },
              onChooseSource: () => {},
            }),
          ),
        )
        await paint()
        host.querySelector('.media-composer__model button').focus()
        await auditBridge().input({ type: 'keyDown', keyCode: 'Down' })
        await auditBridge().input({ type: 'keyUp', keyCode: 'Down' })
        await paint()
        await wait(() => document.querySelector('.select-menu-popover'), 'menu')
        const panel = document.querySelector('.select-menu-popover'),
          search = panel.querySelector('input'),
          selected = panel.querySelector('[aria-selected=true]')
        check(
          !!search === count > 10 && !!panel.querySelector('.select-menu-search-header') === !!search,
          'Wrong search threshold',
        )
        check(selected?.dataset.value === 'model-' + (count - 1), 'Wrong model selection')
        check(
          document.activeElement === (search ?? panel.querySelector('[role=option]')),
          'Wrong initial keyboard focus',
        )
        await auditBridge().input({ type: 'keyDown', keyCode: 'Down' })
        await auditBridge().input({ type: 'keyUp', keyCode: 'Down' })
        await new Promise((r) => setTimeout(r, 220))
        const cs = getComputedStyle(panel),
          f = getComputedStyle(document.activeElement)
        {
          check(
            cs.borderTopWidth === expected.borderTopWidth &&
              cs.borderStyle === 'solid' &&
              cs.borderColor === expected.borderColor,
            'Expected thin popup border',
          )
          check(
            document.activeElement.dataset.value === 'model-' + (search || count === 1 ? 0 : 1),
            'Down did not navigate',
          )
          check(
            f.outlineWidth === expected.outlineWidth &&
              f.outlineStyle === 'solid' &&
              f.outlineOffset === expected.outlineOffset &&
              f.outlineColor === expected.outlineColor,
            'Keyboard focus ring missing',
          )
          check(panel.querySelectorAll('[role=option]').length === count, 'Options lost')
          check(
            f.backgroundColor !== 'rgba(0, 0, 0, 0)',
            'Focus fill missing ' +
              JSON.stringify({
                count,
                active: document.activeElement.outerHTML,
                focus: document.activeElement.matches(':focus-visible'),
                token: f.getPropertyValue('--focus-bg'),
              }),
          )
        }
        records.push({
          theme,
          zoom,
          count,
          search: !!search,
          header: !!panel.querySelector('.select-menu-search-header'),
          border: cs.borderWidth,
          outline: f.outlineWidth,
          focus: document.activeElement.className,
          background: f.backgroundColor,
          shadow: f.boxShadow,
          selectedBackground: getComputedStyle(selected).backgroundColor,
        })
        if (count === 9) await auditBridge().capture('quiet-video-nine-' + theme + '-' + String(zoom).replace('.', '-'))
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await paint()
      }
    }
  root.unmount()
  probe.remove()
  return { records }
})
`
it('shows search only above ten video models and keeps keyboard focus visible at all scales', async () => {
  const { result } = await runElectronRendererAudit<{ records: Array<{ count: number; search: boolean }> }>({
    label: 'quiet-borderless-controls',
    module,
    graphics: 'warp',
    width: 1266,
    height: 813,
    evidenceDirectory: 'borderless',
  })
  expect(result.records).toHaveLength(36)
  expect(result.records.every((record) => record.search === record.count > 10)).toBe(true)
}, 90000)
