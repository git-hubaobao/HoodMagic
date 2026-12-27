import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps native works and board writes scoped to the current toolbox catalog', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'toolbox-c1',
    width: 1040,
    height: 680,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/app/app-layout.css'
import { ToolboxWorkspace } from '/src/renderer/src/features/toolbox/ToolboxWorkspace.tsx'
import {
  auditBridge, auditButton as button, assertAudit as check, clickAudit as click,
  nextPaint as paint, runRendererAudit, waitForAudit as wait,
} from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.className = 'view-stage'
host.style.cssText = 'height:100%;animation:none'
const root = createRoot(host)
const bridge = auditBridge()
const key = async keyCode => {
  for (const type of ['keyDown', 'keyUp']) await bridge.input({ type, keyCode })
  await paint()
}
const directories = [], requests = [], opened = [], visits = []
const book = { pluginId: 'storyboard', id: 'shared', title: '窗边', revision: 3, attachable: true }
const edit = { pluginId: 'editing', id: 'shared', title: '初剪', revision: 0, attachable: false }
const boards = [{ id: 'a', title: '草稿', revision: 1 }, { id: 'b', title: '主画板', revision: 7 }]
const first = { ...book, id:'first', title:'草稿作品', boardId:'a', nodeId:'source-a', attachable:false }
const second = { ...edit, id:'second', title:'主画板作品', boardId:'b', nodeId:'source-b' }
let catalog = { project: { id: 'p', title: '合成项目' }, activeBoardId:'b', available: ['storyboard', 'editing'], documents: [book, edit, first, second], boards }
let listError = true, release, wrongRead = false, invalidAttachment = false
const api = { creative: async r => {
  requests.push(r)
  if (r.action === 'list') return listError ? { error: { messageZh: '列表暂不可用', messageEn: 'List unavailable' } } : { result: catalog }
  if (r.action === 'create') return new Promise(resolve => { release = resolve })
  if (r.action === 'read') return { result: wrongRead ? edit : { ...book, revision: 4 } }
  if (r.action === 'attach') return { result: invalidAttachment ? {} : { nodeId: 'node-b', graphRevision: 8 } }
  throw Error('unexpected request')
} }
const render = (language, owner = api) => flushSync(() => root.render(h(ToolboxWorkspace, {
  api: owner, language, onManagePlugins:()=>{}, onDirectory: id => directories.push(id), onOpen: doc => opened.push(doc), onBoard: (...args) => visits.push(args),
})))
const text = () => host.innerText
const picker = () => host.querySelector('.toolbox-target [aria-haspopup=listbox]')
const scope = () => host.querySelector('.toolbox-board [aria-haspopup=listbox]')
const chooseScope = async index => {
  await click(scope())
  await wait(() => document.querySelectorAll('[role=option]').length > index, 'board options')
  await click(document.querySelectorAll('[role=option]')[index])
  if (scope().getAttribute('aria-expanded') === 'true') await key('Escape')
}
const page = () => host.querySelector('.toolbox')
const noOverflow = () => check(page().scrollWidth <= page().clientWidth && host.scrollWidth <= host.clientWidth, 'Horizontal overflow')
runRendererAudit(async () => {
  render('zh')
  await wait(() => text().includes('列表暂不可用'), 'localized list failure')
  check(!host.querySelector('.toolbox-create'), 'Failed catalog cannot enable tools')
  listError = false
  await click(button('刷新'))
  await wait(() => host.querySelector('.toolbox-directory'), 'project works')
  check(!picker(), 'Board picker opened before attach')
  check(text().includes('项目 · 合成项目') && !text().includes('独立工作'), 'Wrong project group')
  check(host.querySelectorAll('.toolbox-directory svg:first-child').length === 5, 'Expected five local tool icons')
  check(button('图片编辑: 当前不可用').disabled, 'PhotoEditor availability ignored')
  const disabled = button('动画制作: 当前不可用')
  check(disabled.disabled && button('3D 导演台: 当前不可用').disabled, 'Tool availability ignored')
  disabled.click()
  check(scope().dataset.value==='b' && text().includes('主画板作品') && !text().includes('草稿作品') && !text().includes('窗边'), 'Active board isolation')
  await click(button('在画板中定位'))
  check(visits.pop().join('/')==='b/source-b','Wrong original node')
  await chooseScope(0)
  check(text().includes('草稿作品') && !text().includes('主画板作品') && !text().includes('添加到画板'), 'Cross-board mounting exposed')
  noOverflow()
  await bridge.capture('project-dark')
  const dark = getComputedStyle(page()).backgroundColor
  button('刷新').focus()
  await key('Tab')
  check(document.activeElement === scope(), 'Tab to board')
  await key('Tab')
  check(document.activeElement === button('新建画板'), 'Tab to add board')
  await key('Tab')
  check(document.activeElement === button('分镜本'), 'Tab to directory')
  await key('Enter')
  check(!directories.length && button('分镜本').getAttribute('aria-pressed')==='true' && requests.length===2,'Scoped directory')
  await key('Tab')
  const create = button('新建分镜本')
  check(document.activeElement === create && create.matches(':focus-visible'), 'Tab to create')
  check(getComputedStyle(create).backgroundColor !== getComputedStyle(button('新建剪辑工程')).backgroundColor, 'Focus not visible')
  await key('Enter')
  create.click()
  check(create.disabled && requests.filter(r => r.action === 'create').length === 1, 'Duplicate create')
  const created = { ...first, id: 'new', title: '新建分镜本', revision: 1, nodeId:'new-node' }
  release({ result: created })
  await wait(() => opened.length === 1, 'created original')
  check(opened[0] === created, 'Create must open the returned document')
  await click(button('分镜本'))
  await chooseScope(2)
  check(!button('添加到画板: 窗边').disabled && !button('打开原作: 初剪').disabled && button('新建分镜本').disabled, 'Legacy works')
  check(!host.querySelector('[aria-label="添加到画板: 初剪"]'), 'Non-attachable work can be attached')
  wrongRead = true
  await click(button('打开原作: 窗边'))
  check(opened.length === 1 && text().includes('无法打开原作'), 'Wrong plugin opened for shared id')
  wrongRead = false
  await click(button('打开原作: 窗边'))
  check(opened[1]?.revision === 4, 'Stale list document opened')
  await click(button('添加到画板: 窗边'))
  picker().focus()
  await key('Space')
  await wait(() => document.activeElement?.tagName === 'INPUT', 'Searchable boards')
  await key('Down')
  await key('End')
  await wait(() => document.activeElement?.dataset.value === 'b', 'End to board B')
  check(button('确认添加').disabled, 'Focus changed the board')
  await key('Enter')
  if (picker().getAttribute('aria-expanded') === 'true') await key('Escape')
  check(document.activeElement === picker() && picker().dataset.value === 'b', 'Selection or Escape focus return')
  invalidAttachment = true
  await click(button('确认添加'))
  check(visits.length === 0 && text().includes('未能确认添加结果'), 'Missing receipt treated as success')
  const count = requests.length
  document.documentElement.dataset.theme = 'light'
  render('en')
  await paint()
  check(getComputedStyle(page()).backgroundColor !== dark && text().includes('Addition not confirmed'), 'Theme or language switch')
  check(picker().dataset.value === 'b' && requests.length === count, 'Preference switch reset selection or made a request')
  invalidAttachment = false
  await click(button('Confirm addition'))
  check(visits.length === 1 && visits[0].join('/') === 'b/node-b' && !text().includes('窗边'), 'Wrong board navigation or repeated mount')
  catalog = { ...catalog, boards: [boards[0]] }
  await click(button('Refresh'))
  check(text().includes('selected board is unavailable') && button('Confirm addition').disabled, 'Missing selection silently replaced')
  await chooseScope(0)
  await click(button('New video edit'))
  const delayed = release
  const independent = { available: ['storyboard'], documents: [], boards: [] }
  const other = { creative: async r => { requests.push(r); return { result: structuredClone(independent) } } }
  render('en', other)
  delayed({ result: edit })
  await wait(() => text().includes('No works yet'), 'standalone empty state')
  check(opened.length === 2 && !text().includes('合成项目') && !text().includes('Independent work'), 'Late result crossed scope')
  check(!host.querySelector('.toolbox-plugins,.toolbox-scope') && button('Manage plugins').closest('header'), 'Empty plugin or standalone section')
  host.style.width = '320px'
  host.style.height = '480px'
  independent.documents = [{ ...book, title: 'WideTitle'.repeat(12) }, edit]
  await click(button('Refresh'))
  await click(button('Add to board: ' + independent.documents[0].title))
  check(text().includes('No boards available') && button('Open original: 初剪').disabled, 'Unavailable work or no-board state')
  independent.boards = [{ ...boards[0], title: 'LongBoard'.repeat(12) }, boards[1]]
  await click(button('Refresh'))
  noOverflow()
  await bridge.capture('independent-light-narrow')
  picker().focus()
  await key('Space')
  await wait(() => document.activeElement?.tagName === 'INPUT', 'Space opens picker')
  await key('Down')
  await key('End')
  await key('Home')
  await wait(() => document.activeElement?.dataset.value === 'a', 'Home to first board')
  await key('Enter')
  if (picker().getAttribute('aria-expanded') === 'true') await key('Escape')
  check(picker().dataset.value === 'a' && picker().title === independent.boards[0].title, 'Long board selection')
  page().scrollTop = page().scrollHeight
  await paint()
  noOverflow()
  check(button('Open original: 初剪').getBoundingClientRect().bottom <= host.getBoundingClientRect().bottom, 'Last work unreachable')
  await bridge.capture('independent-light-last')
  const photo = { ...book, pluginId: 'photocraft', title: 'Poster', id: 'p-1' }
  independent.documents.push(photo)
  independent.available.push('photocraft')
  await click(button('Refresh'))
  await click(button('Image editor'))
  check(directories.at(-1)==='photocraft', 'Image editor opens the dedicated directory')
  noOverflow()
  check(!text().includes('Agent') && text().includes('初剪'), 'Toolbox is a manual directory and work launcher')
  root.unmount()
  return requests
})`,
  })
  const operationId = expect.stringMatching(/^[\w-]{1,96}$/)
  const list = { type: 'canvasPlugin', action: 'list' }
  const create = { type: 'canvasPlugin', action: 'create', operationId }
  const read = { type: 'canvasPlugin', action: 'read', pluginId: 'storyboard', id: 'shared' }
  const attach = { ...read, action: 'attach', operationId, boardId: 'b', expectedRevision: 4 }
  expect(result).toEqual([
    list,
    list,
    { ...create, pluginId: 'storyboard', title: '新建分镜本', boardId:'a', expectedGraphRevision:1 },
    read,
    read,
    { ...attach, expectedGraphRevision: 7 },
    { ...attach, expectedGraphRevision: 7 },
    list,
    { ...create, pluginId: 'editing', title: 'New video edit', boardId:'a', expectedGraphRevision:1 },
    list,
    list,
    list,
    list,
  ])
}, 90_000)

it('opens the first work from a project tool name and keeps subsequent creation on the plus button', async () => {
  const {result} = await runElectronRendererAudit({label:'toolbox-first-work',width:1100,height:760,module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import {ToolboxWorkspace} from '/src/renderer/src/features/toolbox/ToolboxWorkspace.tsx'
import {auditButton as button, assertAudit as check, clickAudit as click, runRendererAudit, waitForAudit as wait, setAuditValue as value} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('main'))
const root=createRoot(host),opened=[],created=[]
const tools={storyboard:'分镜本',editing:'视频剪辑',director:'3D 导演台',photocraft:'图片编辑',animation:'动画制作'}
runRendererAudit(async()=>{
  for(const local of [true,false]){
    let revision=5
    const api={projectFileWindow:!local,async creative(r){
      check(r.localSessionId===(local?'local':undefined),'incorrect session scope')
      if(r.action==='list')return {result:{project:{id:'p',title:'项目'},activeBoardId:'a',available:Object.keys(tools),
        boards:[{id:'a',title:'主画板',revision:5},{id:'b',title:'其他画板',revision:7}],
        documents:[{pluginId:'storyboard',boardId:'b',nodeId:'n',title:'其他画板分镜',id:'existing',revision:1,attachable:false}]}}
      if(r.action==='createBoard')return {result:{board:{id:'c',title:r.title,revision:0}}}
      check(r.action==='create'&&r.boardId==='a'&&r.expectedGraphRevision===revision,'wrong board or action')
      created.push(r.pluginId)
      return {result:{...r,id:'id-'+created.length,nodeId:'node-'+created.length,revision:1,graphRevision:++revision,attachable:false}}
    }}
    flushSync(()=>root.render(h(ToolboxWorkspace,{api,language:'zh',localSessionId:local?'local':undefined,
      onDirectory(){throw Error('unexpected directory')},onOpen(doc){opened.push(doc)}})))
    await wait(()=>host.querySelector('.toolbox-directory'),'catalog')
    for(const [id,label] of Object.entries(tools)){
      const count=opened.length
      await click(button(label))
      await wait(()=>opened.length===count+1,'first work '+id)
      check(opened.at(-1).pluginId===id,'wrong editor')
      await value(host.querySelector('input[type=search]'),'no-match')
      await click(button(label))
      check(opened.length===count+1&&created.length===opened.length&&host.innerText.includes(opened.at(-1).title),'duplicate creation or stale filters')
      check(button(label).getAttribute('aria-pressed')==='true','expected only the selected tool')
      await click(button(opened.at(-1).title))
      await wait(()=>opened.length===count+2,'plus creates '+id)
      check(opened.at(-1).title.endsWith(' 2'),'duplicate title')
    }
    const scope=()=>host.querySelector('.toolbox-board [aria-haspopup=listbox]')
    await click(button('新建画板'))
    await wait(()=>scope().dataset.value==='c','new board selected')
    check(!host.querySelector('.toolbox-original')&&host.innerText.includes('画板 3'),'new board should be empty')
    await click(scope())
    await wait(()=>document.querySelectorAll('[role=option]').length>=3,'old boards retained')
    await click(document.querySelectorAll('[role=option]')[0])
    await wait(()=>host.querySelectorAll('.toolbox-list:not(.toolbox-recent) .toolbox-original').length===10,'all ten works retained')
  }
  root.unmount()
  return created
})`})
  const sequence = ['storyboard','editing','director','photocraft','animation'].flatMap(id=>[id,id])
  expect(result).toEqual([...sequence,...sequence])
},90_000)

it('restores the exact filtered row, keyboard focus and scroll after leaving the toolbox', async () => {
  const {result}=await runElectronRendererAudit({label:'toolbox-return',width:800,height:640,module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import {ToolboxWorkspace} from '/src/renderer/src/features/toolbox/ToolboxWorkspace.tsx'
import {auditButton as button, assertAudit as check, clickAudit as click, runRendererAudit, waitForAudit as wait, setAuditValue as value, nextPaint as paint, auditBridge} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('main'))
host.style.height='100vh'
const root=createRoot(host),log=[]
const docs=Array.from({length:40},(_,i)=>({title:'Scene '+i,id:'id-'+i,pluginId:'storyboard',revision:1,attachable:true}))
const api={creative:async r=>{log.push(r.action);return {result:r.action==='list'?{documents:docs,available:['storyboard'],boards:[]}:docs.find(d=>d.id===r.id)}}}
const render=()=>flushSync(()=>root.render(h(ToolboxWorkspace,{api,language:'en',onDirectory(){},onOpen(){root.render(null)}})))
const page=()=>host.querySelector('.toolbox')
runRendererAudit(async()=>{
 render();await wait(()=>host.querySelector('input'),'catalog')
 await value(host.querySelector('input'),'Scene 2')
 const row=button('Open original: Scene 28')
 row.scrollIntoView({block:'center'});await paint()
 const top=page().scrollTop
 check(top>0,'scrollable fixture')
 await click(row);await wait(()=>!page(),'leave toolbox')
 render();await wait(()=>host.querySelector('input'),'reload catalog')
 check(host.querySelector('input').value==='Scene 2','search restored')
 check(document.activeElement===button('Open original: Scene 28'),'exact focus restored')
 check(Math.abs(page().scrollTop-top)<2,'scroll restored')
 await auditBridge().capture('toolbox-filtered-return')
 await value(host.querySelector('input'),'')
 const next=button('Open original: Scene 33')
 next.scrollIntoView({block:'center'});await paint()
 const offset=next.getBoundingClientRect().top
 await click(next);await wait(()=>!page(),'leave unfiltered toolbox')
 render();await wait(()=>host.querySelector('input'),'reload unfiltered catalog')
 check(document.activeElement===button('Open original: Scene 33'),'focus stays in full list')
 check(Math.abs(document.activeElement.getBoundingClientRect().top-offset)<2,'recent entries displaced the selected row')
 await auditBridge().capture('toolbox-full-return')
 return log
})`})
  expect(result).toEqual(['list','read','list','read','list'])
},60000)
