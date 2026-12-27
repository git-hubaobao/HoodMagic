import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { assertAudit, auditBridge, escapeAudit, nextPaint, runRendererAudit, waitForAudit } from '../../../../test-support/rendererAuditClient'
import type { PhotoEdit } from '../../../../shared/photo-editor'
import '../../styles/tokens.css'
import { PhotoCanvas, type PhotoTool } from './PhotoCanvas'
import type { Frame } from './photoCanvasGeometry'

runRendererAudit(async () => {
  const host = document.createElement('main')
  host.style.cssText = 'display:flex;position:absolute;inset:0;flex-direction:column'
  document.body.append(host)
  const root = createRoot(host), input = auditBridge().input
  const layer = { id: 2, name: 'Ink', kind: 'Pixel', visible: true, opacity: 1 }
  const doc = { id: 'test', title: 'Test', width: 400, height: 300, revision: 1, layers: [layer] }
  const image = document.createElement('canvas')
  image.width = doc.width; image.height = doc.height
  const context = image.getContext('2d')!
  context.fillStyle = '#2c5378'
  context.fillRect(0, 0, doc.width, doc.height)
  const preview = image.toDataURL()
  const edits: PhotoEdit[] = [], errors: string[] = []
  let crop: Frame | undefined, text: number[] = [], zoom = 1
  const render = (tool: PhotoTool, disabled = false) => flushSync(() => root.render(
    <PhotoCanvas doc={doc} preview={preview} layer={layer} tool={tool} zoom={zoom} zh={false}
      onZoom={value => { zoom = value; render(tool) }} disabled={disabled} apply={edit => edits.push(edit)}
      onText={(x, y) => { text = [x, y] }} crop={crop} onCrop={r => { crop = r }} onError={message => errors.push(message)}
      brush={{ color: '#ff3399', size: 20, opacity: 1, hardness: 0.5 }} />))
  render('brush')
  const img = host.querySelector('img')!
  await waitForAudit(() => img.complete && img.getBoundingClientRect().left > 100, 'fitted canvas')
  const mouse = async (type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number) => {
    const r = img.getBoundingClientRect()
    await input({ type, button: 'left', x: Math.round(r.left + x * zoom), y: Math.round(r.top + y * zoom),
      modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [] })
    await nextPaint()
  }
  await mouse('mouseDown', 30, 40)
  await mouse('mouseMove', 120, 85)
  assertAudit(host.querySelector('.photo-stroke polyline') && !edits.length, 'stroke preview missing or committed early')
  await auditBridge().capture('brush')
  await mouse('mouseUp', 120, 85)
  await mouse('mouseDown', 10, 10)
  await escapeAudit()
  await mouse('mouseUp', 10, 10)
  assertAudit(!host.querySelector('.photo-stroke'), 'escape left a stroke preview')
  render('eraser')
  await mouse('mouseDown', 20, 20)
  await auditBridge().capture('eraser')
  await mouse('mouseUp', 20, 20)
  render('move')
  await mouse('mouseDown', 10, 120); await mouse('mouseMove', 40, 95)
  assertAudit(host.querySelector('.photo-drag-info')?.textContent?.includes('-25'), 'move preview missing')
  await mouse('mouseUp', 40, 95)
  render('crop')
  await mouse('mouseDown', 200, 200); await mouse('mouseMove', 25, 35)
  assertAudit(host.querySelector('.photo-crop'), 'crop preview missing')
  await auditBridge().capture('crop')
  await mouse('mouseUp', 25, 35)
  zoom = 2
  render('hand')
  const before = img.getBoundingClientRect().left
  await mouse('mouseDown', 50, 50); await mouse('mouseUp', 60, 65)
  assertAudit(img.getBoundingClientRect().left === before + 20, 'pan failed')
  render('text')
  await mouse('mouseDown', 70, 75); await mouse('mouseUp', 70, 75)
  layer.visible = false
  render('brush')
  await mouse('mouseDown', 50, 50); await mouse('mouseUp', 50, 50)
  render('brush', true)
  await mouse('mouseDown', 50, 50); await mouse('mouseUp', 50, 50)
  await input({ type: 'mouseWheel', x: 120, y: 220, deltaY: 80 })
  await waitForAudit(() => zoom !== 2, 'wheel zoom')
  zoom = 0
  render('hand')
  await nextPaint()
  const fitted = img.getBoundingClientRect()
  await input({ type: 'mouseDown', x: 300, y: 200, button: 'left' })
  await input({ type: 'mouseUp', x: 330, y: 200, button: 'left' })
  await waitForAudit(() => zoom > 0, 'panning exits fit mode')
  zoom = 0
  render('hand')
  assertAudit(img.getBoundingClientRect().left === fitted.left, 'return to fit did not recenter image')
  root.unmount()
  return { edits, crop, text, errors }
})
