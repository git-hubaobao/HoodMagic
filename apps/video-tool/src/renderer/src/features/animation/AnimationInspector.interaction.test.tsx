import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('edits the selected frame, validates project ranges and switches to audio in a narrow inspector', async () => {
  const { result } = await runElectronRendererAudit({ label: 'animation-inspector', width: 960, height: 800, module: `
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createAnimationContent, parseAnimationContent, resizeAnimationTimeline } from '/src/shared/animation/model.ts'
import { AnimationInspector } from '/src/renderer/src/features/animation/AnimationInspector.tsx'
import { assertAudit, auditBridge, clickAudit, nextPaint, runRendererAudit, setAuditValue } from '/src/test-support/rendererAuditClient.ts'
import '/src/renderer/src/styles/tokens.css'
import '/src/renderer/src/features/animation/animation.css'
const host = document.createElement('div')
host.className = 'animation-editor'
host.style.cssText = 'width:240px; height:780px'
document.body.append(host)
const root = createRoot(host)
let content = parseAnimationContent({ ...createAnimationContent('Example', 'title', id => id),
  assets: [{ id: 'wav', contentId: 'original', mimeType: 'audio/wav', sha256: '1'.repeat(64), name: 'a'.repeat(130) }],
  audio: [{ id: 'audio', assetId: 'wav', trimStartSeconds: 0, durationFrames: 60, startFrame: 0, volume: 1 }],
})
let selected, frame = 15
function render() {
  root.render(createElement('aside', { className: 'animation-side animation-inspector' }, createElement(AnimationInspector, {
    content, selected, frame, language: 'zh', onEdit: change => { content = parseAnimationContent(change(content)); render() },
    onSelect: id => { selected = id; render() }, onSeek: next => { frame = next; render() }, onClose: () => {},
    onResize: count => { content = parseAnimationContent(resizeAnimationTimeline(content, count)); render() },
  })))
}
const field = name => [...host.querySelectorAll('label')].find(label => label.firstElementChild?.textContent === name)?.querySelector('input')
const select = async id => { selected = id; flushSync(render); await nextPaint() }
const commit = async (input, value) => {
  input.focus()
  await setAuditValue(input, value)
  assertAudit(document.activeElement === input, 'Failed to focus ' + input.outerHTML)
  await auditBridge().input({ type: 'keyDown', keyCode: 'Enter' })
  await auditBridge().input({ type: 'keyUp', keyCode: 'Enter' })
  await nextPaint()
}
const fits = () => assertAudit(host.querySelector('aside').scrollWidth <= host.querySelector('aside').clientWidth, 'Inspector overflows')
runRendererAudit(async () => {
  await select(undefined)
  assertAudit(field('总帧数').getClientRects().length, 'Inspector should be visible')
  fits()
  await commit(field('总帧数'), '32')
  assertAudit(content.frameCount === 120, 'Project cannot drop a keyframe')
  await commit(field('时长（秒）'), '3')
  assertAudit(content.frameCount === 90, 'Incorrect seconds conversion')
  await clickAudit(field('宽'))
  await setAuditValue(field('宽'), '800')
  await clickAudit(field('高'))
  await nextPaint()
  assertAudit(content.width === 800, 'Clicking another field must commit a valid width')
  await select('text')
  assertAudit(field('位置 Y').value === '187.5', 'Interpolated value missing')
  await commit(field('位置 Y'), '250')
  const keys = () => content.layers.find(layer => layer.id === 'text').keyframes.y
  assertAudit(keys()[1].value === 250 && keys()[1].frame === 15, 'New key not inserted')
  await commit(field('位置 Y'), '255')
  assertAudit(keys().length === 3 && keys()[1].value === 255, 'Edit must update existing key')
  await commit(host.querySelector('.animation-key-frame'), '18')
  assertAudit(frame === 18 && keys()[1].frame === 18, 'Moving a key must seek to it')
  await setAuditValue(host.querySelector('[aria-label="缓动 · 位置 Y"]'), 'ease-in')
  assertAudit(keys()[1].easing === 'ease-in', 'Selected easing did not persist')
  fits()
  await auditBridge().capture('transform')
  host.querySelector('[aria-label="删除关键帧 · 位置 Y"]').click()
  await nextPaint()
  assertAudit(keys().length === 2, 'Key was not removed')
  await select('audio')
  fits()
  await commit(field('音量 %'), '80')
  return { volume: content.audio[0].volume, frameCount: content.frameCount }
})` })
  expect(result).toEqual({ volume: 0.8, frameCount: 90 })
}, 70_000)
