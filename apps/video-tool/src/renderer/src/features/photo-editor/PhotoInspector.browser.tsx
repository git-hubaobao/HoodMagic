import { useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { PhotoEdit } from '../../../../shared/photo-editor'
import { assertAudit, auditBridge, auditButton, clickAudit, nextPaint, runRendererAudit, setAuditValue } from '../../../../test-support/rendererAuditClient'
import '../../styles/tokens.css'
import './photo-editor.css'
import { PhotoInspector } from './PhotoInspector'

type Props = ComponentProps<typeof PhotoInspector>
runRendererAudit(async () => {
  const host = document.createElement('div')
  host.className = 'photo-workspace'
  host.style.cssText = 'position:absolute;inset:0;align-items:end'
  document.body.append(host)
  const root = createRoot(host)
  const layers = [
    { id: 1, kind: 'Type', visible: true, name: 'Title', text: 'Hello', size: 24, opacity: 1 },
    { id: 2, kind: 'Pixel', visible: true, name: 'Background', opacity: 1 },
  ]
  const doc = { id: 'test', title: 'Test', width: 400, height: 300, revision: 2, layers }
  const fonts=async()=>['Arial','Microsoft YaHei','Courier New']
  const edits: PhotoEdit[] = []
  let restored = 0
  const versions = [{ revision: 1, action: 'create', updatedAt: '2026-12-18T12:00:00Z' }]
  function Page({ tool, zh }: { tool: Props['tool']; zh: boolean }) {
    const [selected, select] = useState(1)
    const [brush, setBrush] = useState({ size: 20, color: '#123456', opacity: 1, hardness: 0.5 })
    const [crop, setCrop] = useState({ x: 10, y: 20, width: 300, height: 140 })
    const [textPosition, setTextPosition] = useState({ x: 50, y: 80 })
    return <div className="photo-body" style={{ width: '100%', justifyContent: 'end' }}>
      <PhotoInspector fonts={fonts} zh={zh} disabled={false} doc={doc} versions={versions} tool={tool} layer={layers.find(l => l.id === selected)} select={select}
        apply={edit => edits.push(edit)} restore={rev => { restored = rev }} brush={brush} setBrush={setBrush} crop={crop} setCrop={setCrop}
        textPosition={textPosition} setTextPosition={setTextPosition}/>
    </div>
  }
  const render = (tool: Props['tool'], zh = true) => flushSync(() => root.render(<Page tool={tool} zh={zh}/>))
  const click = (label: string) => clickAudit(auditButton(label, host))
  const field = (name: string) => host.querySelector<HTMLInputElement>('[name="' + name + '"]')!
  const set = (name: string, value: string) => setAuditValue(field(name), value)
  render('hand')
  await click('图层下移')
  await click('复制图层')
  await click('删除图层'); await click('取消')
  await click('删除图层'); await click('确认删除')
  const pick=async(name:string,query:string)=>{
    await nextPaint()
    await clickAudit(host.querySelector<HTMLButtonElement>('button[aria-label="字体"]')!)
    await nextPaint()
    await setAuditValue(document.querySelector<HTMLInputElement>('input[aria-label="搜索字体"]')!,query)
    await nextPaint()
    const options=document.querySelectorAll<HTMLButtonElement>('[role="option"]')
    assertAudit(options.length===1 && options[0]?.dataset.value===name,'font search mismatch')
    await clickAudit(options[0]!)
  }
  await pick('Courier New','cour')
  await set('size', '34'); await click('应用文字样式')
  await click('版本'); await click('恢复')
  render('crop')
  await set('x', '200')
  assertAudit(field('width').value === '200', 'crop did not stay inside image bounds')
  await click('应用裁切')
  render('shape')
  await click('星形'); await set('width', '100'); await click('创建形状图层')
  render('text')
  await pick('Microsoft YaHei','微软雅黑')
  await set('text', '可编辑'); await click('创建文字图层')
  render('adjust')
  await set('brightness', '-12'); await click('应用亮度与对比度'); await click('垂直翻转')
  render('brush')
  await set('opacity', '75')
  assertAudit(host.querySelector<HTMLInputElement>('input[type=range][aria-label="不透明度 %"]')?.value === '75', 'brush slider did not follow field')
  await click('图层'); await click('新建图层')
  await auditBridge().capture('layers')
  await auditBridge().viewport({ width: 800, height: 640, zoom: 1.25 })
  document.documentElement.dataset.theme = 'light'
  for (const tool of ['shape','crop','text','brush','adjust','hand'] as const) {
    render(tool, false)
    await nextPaint()
    const fields = host.querySelector('fieldset')!
    assertAudit(fields.scrollWidth <= fields.clientWidth + 1, tool + ' overflows narrow inspector')
  }
  await auditBridge().capture('narrow')
  root.unmount()
  return { edits, restored }
})
