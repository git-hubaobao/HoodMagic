import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('preserves source bindings, only retries native reads and never redirects an unknown node', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'plugin-unavailable-e1', width: 480, height: 520,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import { PluginNavigation, PluginSourceNode } from '/src/renderer/src/features/toolbox/PluginSourceNode.tsx'
import {
  auditBridge, auditButton as button, assertAudit as check, clickAudit as click,
  nextPaint as paint, runRendererAudit, waitForAudit as wait,
} from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.style.padding = '24px'
const root = createRoot(host)
const binding = Object.freeze({ documentId: 'same-id', label: '原作标题', sourceRevision: 2 })
const scene = Object.freeze({ pluginId: 'director', id: 'same-id', title: '当前场景', revision: 3, attachable: true })
const animation = { ...scene, pluginId: 'animation', title: 'Original animation' }
const requests = [], opened = []
let reply = () => { throw Error('private path') }
const api = { creative: request => { requests.push(request); return reply() } }
const render = (type, data = binding, language = 'zh', owner = api) => flushSync(() => {
  const node = h(PluginSourceNode, { id: 'node-1', type, data, selected: true })
  root.render(owner ? h(PluginNavigation.Provider, { value: { api: owner, language, open: doc => opened.push(doc) } }, node) : node)
})
const text = () => host.innerText
const status = reason => host.querySelector('[data-reason="' + reason + '"]')
const checkInert = () => check(!host.querySelector('button:enabled, video, img, a'), 'Unexpected action or preview')
runRendererAudit(async () => {
  render('director_scene', binding, 'en', null)
  check(status('unavailable') && text().includes('same-id'), 'Missing provider must not spin')
  checkInert()
  render('director_scene', { ...binding, pluginId: 'animation' })
  check(status('invalid'), 'Conflicting source data')
  checkInert()
  render('director_scene')
  await wait(() => status('unavailable'), 'known source offline')
  check(text().includes('3D 导演台') && text().includes('原作标题') && text().includes('挂入版本 2') && text().includes('same-id'), 'Original reference missing')
  check(!text().includes('private path') && button('编辑原作').disabled, 'No exception or editing while unavailable')
  await auditBridge().capture('retained-dark')
  let release
  reply = () => new Promise(resolve => { release = resolve })
  await click(button('重新读取'))
  check(text().includes('正在读取') && !host.querySelector('button:enabled'), 'No duplicate retry while pending')
  release({ result: scene })
  await wait(() => text().includes('挂入后原作已更新'), 'recovered native scene')
  check(!opened.length, 'Read must not navigate')
  await click(button('编辑原作'))

  document.documentElement.dataset.theme = 'light'
  render('future_plugin', Object.freeze({ ...binding, source: 'do not run', preview: 'file:///not-a-preview' }), 'en')
  await paint()
  check(status('unknown') && text().includes('Unknown plugin') && text().includes('原作标题') && !text().includes('Animation'), 'Unknown plugin misrouted')
  checkInert()
  await auditBridge().capture('unknown-light')
  check(requests.length === 2, 'Unknown or invalid nodes must not dispatch')

  const failures = [
    { result: scene }, { result: { ...animation, id: 'wrong' } },
    { error: { messageEn: 'private path' }, result: animation }, { result: { ...animation, revision: 1 } },
    { result: { ...animation, revision: NaN } }, { result: null },
  ]
  for (const failure of failures) {
    reply = async () => failure
    if (status('unknown')) render('animation_source', binding, 'en')
    else await click(button('Retry reading'))
    await wait(() => status('unavailable'), 'mismatched or missing read')
    check(button('Edit original').disabled && !text().includes('private path'), 'Invalid receipt enabled navigation')
  }
  reply = async () => ({ result: { ...animation, preview: 'https://example.invalid/unsafe', source: 'not metadata' } })
  await click(button('Retry reading'))
  await wait(() => text().includes('Original animation'), 'animation recovered')
  check(!host.querySelector('img, video'), 'Untrusted preview')
  await click(button('Edit original'))

  const photo = { ...scene, pluginId: 'photocraft', title: 'Poster design', preview: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=' }
  reply = async () => ({ result: photo })
  render('photocraft_source')
  await wait(() => text().includes('Poster design'), 'read PhotoEditor original')
  check(text().includes('图片编辑') && host.querySelector('img')?.src === photo.preview, 'Wrong PhotoEditor source preview')
  await click(button('打开图片编辑'))

  // Even the same document ID must be read again when switching profiles.
  let resolveOld
  const old = { creative: () => new Promise(resolve => { resolveOld = resolve }) }
  render('animation_source', binding, 'en', old)
  checkInert()
  await wait(() => resolveOld, 'pending old profile')
  reply = async () => { throw Error('no access') }
  render('animation_source', binding, 'en')
  await wait(() => status('unavailable'), 'new profile unavailable')
  resolveOld({ result: animation })
  await paint()
  check(button('Edit original').disabled && !text().includes('Original animation'), 'Late response crossed profiles')
  root.unmount()
  return { requests, opened, binding }
})`,
  })
  const read = { type: 'canvasPlugin', action: 'read', id: 'same-id' }
  expect(result).toEqual({
    requests: [
      ...Array(2).fill({ ...read, pluginId: 'director' }),
      ...Array(7).fill({ ...read, pluginId: 'animation' }),
      { ...read, pluginId: 'photocraft' },
      { ...read, pluginId: 'animation' },
    ],
    opened: [
      { pluginId: 'director', id: 'same-id', title: '当前场景', revision: 3, attachable: true },
      { pluginId: 'animation', id: 'same-id', title: 'Original animation', revision: 3, attachable: true },
      { pluginId: 'photocraft', id: 'same-id', title: 'Poster design', revision: 3, attachable: true, preview: expect.stringMatching(/^data:image\/png;base64,/) },
    ],
    binding: { documentId: 'same-id', label: '原作标题', sourceRevision: 2 },
  })
}, 90_000)
