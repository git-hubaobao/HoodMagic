import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps whole-project templates separate from prompt and canvas templates in both window types', async () => {
  const { result } = await runElectronRendererAudit<{ calls: { action: string; operationId?: string }[] }>({
    label: 'project-templates-e1',
    width: 1100,
    height: 760,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/app/app-layout.css'
import { WorkbenchTemplatesView } from '/src/renderer/src/features/templates/WorkbenchTemplatesView.tsx'
import { creativeBridgeError } from '/src/shared/creative/errorBridge.ts'
import { auditBridge, auditButton as button, assertAudit as check, clickAudit as click, setAuditValue as type,
  nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'

const bridge = auditBridge(), host = document.body.appendChild(document.createElement('main'))
host.style.height='100%'
const root = createRoot(host)
const calls = [], deny = {code:'project_template_invalid',scope:'input',retryable:false,
  messageZh:'模板内容需要检查。',messageEn:'Check the template contents.'}
const short = {id:'a'.repeat(64),title:'产品发布',boards:2,documents:3,createdAt:'2026-12-01T16:30:00.000Z',missing:[]}
const imported = {...short,id:'b'.repeat(64),title:'演示工程',missing:['动画/图层/片头', '<img src=x>','A'.repeat(100)]}
let templates = [], next
const api = projectFileWindow => ({
  projectFileWindow,
  onWorkbenchTemplatesChanged:()=>()=>{},listWorkbenchTemplateOperations:async()=>[],
  queryWorkbenchTemplates:async q => q.kind==='canvas' ? {items:[],folders:[],revision:1,total:0} : {
    items:[{id:'fixture',kind:'prompt',title:'保留筛选',description:'',tags:[],favorite:false,folderId:null,version:1,revision:1,createdAt:short.createdAt,updatedAt:short.createdAt}],
    folders:[],revision:1,total:1},
  async creative(request){
    calls.push(request)
    const reply = next; next = undefined
    if (reply) return reply(request)
    if (request.action==='import') templates=[imported,short]
    if (request.action==='save') templates=[{...short,title:request.title,id:'c'.repeat(64)}, ...templates]
    return {result:{templates,...(request.action==='instantiate'?{launched:true}:{})}}
  },
})
const standalone=api(false), project=api(true)
const render = (api,language='zh',mode='page') => flushSync(()=>root.render(h(WorkbenchTemplatesView,{api,language,mode})))
const checkTemplateGroups = () => {
  const nav = host.querySelector('.templates-tabs'), groups = [...nav.querySelectorAll('button')]
  check(groups.length===3 && groups.every(group=>group.querySelector('svg')), 'Missing template group or icon')
  const bounds = nav.getBoundingClientRect()
  let bottom = bounds.top
  for(const group of groups){
    const row = group.getBoundingClientRect()
    check(row.top>=bottom && row.left===bounds.left && row.width===bounds.width && row.height>=36, 'Template groups must occupy separate full-width rows')
    check(group.scrollWidth<=group.clientWidth+1,'Template group label overflows')
    bottom = row.bottom
  }
}
const view = () => host.querySelector('.project-templates')
const text = () => view().innerText
const input = () => view().querySelector('input')
const cards = () => [...view().querySelectorAll('.project-templates-list > li')]
const hold = () => { let release; const promise = new Promise(resolve => {release=resolve}); next=()=>promise;return release }
const enter = async el => {
  el.focus()
  for(const type of ['keyDown','keyUp']) await bridge.input({type,keyCode:'Enter'})
  await paint()
}
runRendererAudit(async()=>{
  render(standalone)
  await wait(()=>host.querySelector('.templates-search input'),'legacy template library')
  checkTemplateGroups()
  await type(host.querySelector('.templates-search input'),'保留筛选')
  check(!calls.length,'Project bridge used by prompt query')
  await enter(button('整套模板'))
  await wait(()=>view() && text().includes('还没有整套模板'),'empty local library')
  check(!input() && !view().querySelector('form') && !host.querySelector('.templates-sidebar'),'Host exposed save or old folders')
  const release=hold(), pick=button('导入 .hoodtemplate')
  flushSync(()=>{pick.click();pick.click()});await paint()
  check(pick.disabled && calls.length===2,'Duplicate picker')
  await click(button('提示词'))
  check(host.querySelector('.templates-search input').value==='保留筛选','Prompt search lost')
  await click(button('整套模板'))
  check(button('导入 .hoodtemplate').disabled && calls.length===2,'Reopening replayed the dialog')
  release({result:{templates:[],cancelled:true}})
  await wait(()=>text().includes('已取消'),'cancelled import')
  await click(button('导入 .hoodtemplate'))
  check(cards().length===2 && text().includes('2 个画板') && text().includes('3 份作品'),'Missing counts or rows')
  await enter(view().querySelector('summary'))
  check(text().includes('动画/图层/片头') && text().includes('<img src=x>') && !view().querySelector('img'),'Missing slots hidden or interpreted')
  await bridge.capture('host-library')
  await click(button('导出: 产品发布'))
  check(cards()[1].innerText.includes('已导出'),'Export not confirmed on the chosen template')
  next=()=>({result:{templates,cancelled:true}})
  await click(button('创建工程: 演示工程'))
  check(text().includes('已取消') && !text().includes('已打开新工程'),'Cancelled create shown as opened')
  next=()=>({result:{templates}})
  await click(button('创建工程: 演示工程'))
  check(view().querySelector('[role=alert]') && !text().includes('已打开新工程'),'Missing launch flag accepted')
  await click(button('创建工程: 演示工程'))
  check(cards()[0].innerText.includes('已打开新工程'),'Missing launch confirmation')

  const delayed=hold(); await click(button('刷新本机模板'))
  render(project)
  await wait(()=>input() && cards().length===2,'project save controls')
  delayed({result:{templates:[]}});await paint()
  check(cards().length===2 && text().includes('不含历史记录和素材原件') && text().includes('简介和指令') && text().includes('可见'),'Late host reply or missing disclosure')
  const save = () => button('保存为整套模板')
  await type(input(),'    '); check(save().disabled,'Accepted blank title')
  await type(input(),'  短片方案  ')
  const before=calls.length
  input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
  input().form.requestSubmit();await paint()
  check(calls.length===before,'IME dispatched save')
  input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
  next=()=>{throw new Error(creativeBridgeError(deny).message)}
  await enter(input());await wait(()=>text().includes(deny.messageZh),'safe save error')
  check(input().value==='  短片方案  ','Lost failed draft')
  render(project,'en');await paint()
  checkTemplateGroups()
  check(text().includes(deny.messageEn) && input().value==='  短片方案  ','Language reset draft or error')
  document.documentElement.dataset.theme='light'
  await click(button('Save as project template'))
  check(!input().value && cards().length===3 && cards()[0].innerText.includes('短片方案'),'Save result did not update list')
  await bridge.capture('project-library')
  host.style.width='320px';host.style.height='600px';await paint()
  checkTemplateGroups()
  await click(view().querySelector('summary'))
  const scroller=view().firstElementChild
  check(scroller.scrollWidth<=scroller.clientWidth+1 && scroller.clientHeight>0,'Narrow panel overflow')
  await bridge.capture('narrow-project')
  next=()=>{throw new Error('PRIVATE_DIAGNOSTIC')}
  await click(button('Refresh local templates'))
  check(!text().includes('PRIVATE_DIAGNOSTIC') && !cards().length && text().includes('Could not load'),'Unsafe or stale failed list')
  next=()=>({result:{templates:[short,short]}})
  await click(button('Refresh list'))
  check(!cards().length && view().querySelector('[role=alert]'),'Duplicate IDs accepted')
  await click(button('Refresh list'));check(cards().length===3,'Refresh did not recover')
  await click(button('Canvases'));check(!view() && host.querySelector('.templates-sidebar'),'Canvas mode not restored')
  const total=calls.length
  render(project,'zh','picker');await paint()
  check(document.querySelector('.template-picker-dialog') && !document.querySelector('.project-templates-tab') && calls.length===total,'Picker inherited project actions')
  root.unmount()
  return {calls}
})`,
  })
  const list = { type: 'projectTemplate', action: 'list' }
  const request = { type: 'projectTemplate', operationId: expect.stringMatching(/^[\w-]{1,96}$/) }
  const create = { ...request, action: 'instantiate', id: 'b'.repeat(64) }
  const save = { ...request, action: 'save', title: '短片方案' }
  expect(result.calls).toEqual([
    list,
    { ...request, action: 'import' },
    { ...request, action: 'import' },
    { ...request, action: 'export', id: 'a'.repeat(64) },
    create,
    create,
    create,
    list,
    list,
    save,
    save,
    list,
    list,
    list,
  ])
  const writes = result.calls.filter((item) => item.action !== 'list')
  expect(new Set(writes.map((item) => item.operationId)).size).toBe(writes.length)
}, 90_000)
