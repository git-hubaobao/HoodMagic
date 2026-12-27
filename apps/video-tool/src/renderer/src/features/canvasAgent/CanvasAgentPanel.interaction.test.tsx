import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('offers recovery without inactive tools and shows scoped production work without unrelated controls and accepts untested models', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'canvas-agent-no-model', width: 800, height: 640,
    module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/app/app-layout.css'
import {CanvasAgentPanel,CanvasAgentPreview} from '/src/renderer/src/features/canvasAgent/CanvasAgentPanel.tsx'
import {CreativeAssistantDock} from '/src/renderer/src/features/creative/CreativeAssistantDock.tsx'
import {auditBridge, auditButton as button, clickAudit as click, assertAudit as check, nextPaint as paint,
  waitForAudit as wait, runRendererAudit, setAuditValue as type, assertWithinViewport as inside} from '/src/test-support/rendererAuditClient.ts'
const host = document.body.appendChild(document.createElement('main'))
host.className='view-stage';host.dataset.assistantDock='open';host.style.cssText='width:calc(100vw - 56px);height:calc(100vh - 40px)'
const root=createRoot(host), calls=[]
const scope={projectId:'P',sessionId:'owner',boardId:'B',selectionRevision:1}
let configured=false, settings=0
const api={projectFileWindow:true,async creative(r){
  calls.push(r)
  check(r.sessionId==='owner' && r.projectId==='P','wrong scope')
  if(r.type==='readiness')return {result:{model:{state:configured?'untested':'missing'},runtime:{state:'ready'},run:{state:'idle'},models:[],blockers:[],canSubmit:configured,queue:[]}}
  if(r.action==='selection')return {result:{...scope,target:{boardId:'B',taskId:'T',taskRevision:2}}}
  if(r.action!=='list')throw Error('Unexpected write')
  if(r.type==='canvasWorker')return {result:{...scope,workflowRevision:3,takenOver:false,workers:[],delegated:[
    {workItemId:'a',role:'canvas_production',objective:'生成猫猫头像',state:'waiting_generation',answer:'已安排头像生成'},
    {workItemId:'b',role:'generation',objective:'猫猫正面照',state:'running'}]}}
  if(r.type==='canvasPlan')return {result:{...scope,workflowRevision:3,workflowId:'W',plans:[]}}
  if(r.type==='storyboardPlan')return {result:{boardId:'B',workflowRevision:3,sources:[],references:[],models:[]}}
  if(r.type==='shotAssembly')return {result:{boardId:'B',edits:[],titles:[],videos:[]}}
  throw Error('unexpected read')
}}
const common={language:'zh',onOpenSettings(){settings++}}
const render=child=>flushSync(()=>root.render(
  [h('div',{key:'board',className:'workbench-editor-pane'},'Canvas'),h(CreativeAssistantDock,{key:'dock',mode:'dock',language:'zh',id:'dock'},child)]))
const field=()=>host.querySelector('.board-agent-composer textarea')
const send=()=>host.querySelector('.board-agent-composer button')
function layout(){
  const pane=host.querySelector('.board-agent')
  check(pane.clientHeight>400 && pane.clientWidth>250 && pane.scrollWidth<=pane.clientWidth && host.scrollWidth<=host.clientWidth,'panel clipped')
  inside(button('收起助手'),'close');inside(send(),'send')
}
runRendererAudit(async()=>{
  let retries=0
  render(h(CanvasAgentPreview,{...common,title:'主画板',state:'unavailable',onRefresh(){retries++}}));await paint()
  await Promise.all(host.getAnimations().map(animation=>animation.finished))
  check(getComputedStyle(host).opacity==='1','workspace entrance did not finish')
  check(!host.querySelector('summary') && !field() && !send() && !calls.length,'inactive tools or composer visible')
  await click(button('重试'));check(retries===1,'retry unavailable')
  await auditBridge().capture('unavailable')
  document.documentElement.dataset.theme='light'
  render(h(CanvasAgentPanel,{...common,api,...scope,sessionTitle:'分镜主会话',references:[],beforeSubmit:async()=>{},
    task:{kind:'task',projectId:'P',id:'T',revision:2,value:{taskKind:'canvas',phase:'committed',sessionId:'owner',workspaceItemId:'B',title:'主画板'}}}))
  await wait(()=>host.innerText.includes('未选择助手模型') && host.innerText.includes('已安排头像生成'),'project tasks')
  await type(field(),'整理我的节点');field().dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter',ctrlKey:true}))
  check(!field().readOnly && send().disabled && host.innerText.includes('分镜主会话'),'model gate or owner missing')
  check(host.innerText.includes('画板调度 · 等待生成') && host.innerText.includes('媒体生成 · 执行中') && host.innerText.includes('生成猫猫头像'),'missing tasks')
  check(!host.innerText.includes('暂无助手工作') && !host.innerText.includes('三镜') && !host.innerText.includes('停止此工作'),'unrelated controls')
  check(!calls.some(r=>['storyboardPlan','shotAssembly'].includes(r.type)),'unrequested tool calls')
  layout()
  await auditBridge().capture('project')
  await click(button('助手设置'));configured=true;window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'))
  await wait(()=>!send().disabled,'configuration refreshed')
  check(field().value==='整理我的节点','draft lost');root.unmount()
  return {settings,writes:calls.filter(r=>r.type!=='readiness'&&!['selection','list'].includes(r.action))}
})`,
  })
  expect(result).toEqual({settings:1,writes:[]})
}, 90_000)

it('serializes board selection, revalidates write access and isolates uncertain work in the dock', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'canvas-agent-d1',
    width: 900,
    height: 700,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import { CanvasAgentPanel } from '/src/renderer/src/features/canvasAgent/CanvasAgentPanel.tsx'
import { CreativeAssistantDock } from '/src/renderer/src/features/creative/CreativeAssistantDock.tsx'
import { creativeBridgeError } from '/src/shared/creative/errorBridge.ts'
import {
  auditBridge, auditButton as button, assertAudit as check, clickAudit as click, setAuditValue as type,
  nextPaint as paint, runRendererAudit, waitForAudit as wait,
} from '/src/test-support/rendererAuditClient.ts'

// Drive only the panel's timer. Hold real promises across ticks without clock sleeps.
const timers = new Set(), interval = window.setInterval.bind(window), clear = window.clearInterval.bind(window)
window.setInterval = (fn, ms, ...args) => {
  if (ms !== 2500) return interval(fn, ms, ...args)
  timers.add(fn)
  return fn
}
window.clearInterval = id => { if (!timers.delete(id)) clear(id) }
const tick = async () => { for (const fn of [...timers]) fn(); await paint() }
const defer = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const host = document.body.appendChild(document.createElement('main'))
host.style.cssText = 'width:360px;height:680px'
const root = createRoot(host), bridge = auditBridge()
const panel = () => host.querySelector('.board-agent')
const text = () => panel().innerText
const field = () => panel().querySelector('textarea')
const send = () => panel().querySelector('.primary-button')
const key = async (keyCode, modifiers = []) => {
  for (const type of ['keyDown','keyUp']) await bridge.input({ type, keyCode, modifiers })
  await paint()
}
const shortcut = (extra = {}) => field().dispatchEvent(new KeyboardEvent('keydown', {
  bubbles: true, cancelable: true, key: 'Enter', ctrlKey: true, ...extra,
}))
const parent = { projectId: 'project', sessionId: 'parent' }
const target = { boardId: 'A', taskId: 'task-A', taskRevision: 3 }
const selected = { ...parent, selectionRevision: 9, target }
const other = { ...parent, selectionRevision: 8, target: { ...target, boardId: 'B', taskId: 'task-B' } }
const initial = { ...parent, boardId: 'A', selectionRevision: 9, workflowRevision: 14, takenOver: false,
  workers: [{ workItemId: 'first', state: 'succeeded', objective: '整理画板上的两个节点', answer: '已将两个节点对齐。' }] }
const ref = { kind: 'canvas_selection', schemaVersion: 1, ...parent, workItemId: 'A', workflowId: 'flow',
  id: 'ref-1', nodeId: 'node-1', sourceGraphRevision: 14, target: { type: 'node' } }
const second = { ...ref, id: 'ref-2', nodeId: 'node-2' }
const denied = { code: 'canvas_worker_scope_invalid', scope: 'permission', retryable: false,
  messageZh: '画板授权已过期。', messageEn: 'Board access expired.' }
const draftCache = new Map()
const calls = [], count = action => calls.filter(r => r.action === action).length
let language = 'zh', boardId = 'A', refs = [ref,second], cleared = 0, sentToParent = 0, saves = 0, leakedKeys = 0
let selection = other, work = initial, readGate, writeGate, saveGate, listError, failure
const selectGate = defer()
const api = { creative: async r => {
  if (r.type === 'readiness') return { result: { runtime:{state:'ready'}, model:{state:'ready'}, models:[], blockers:[], canSubmit:true, run:{state:'idle'}, queue:[] } }
  calls.push(r)
  if (r.action === 'selection') return { result: readGate ? await readGate.promise : selection }
  if (r.action === 'select') { await selectGate.promise; selection = selected; return { result: selection } }
  if (r.action === 'list') {
    if (listError) throw new Error(creativeBridgeError(denied).message)
    return { result: structuredClone(work) }
  }
  if (r.action === 'takeover' || r.action === 'release') {
    work = { ...work, takenOver: r.action === 'takeover' }
    return { result: work }
  }
  if (r.action === 'delegate') {
    if (failure === 'denied') return { error: denied }
    if (failure === 'lost') throw new Error('PRIVATE_TRANSPORT_DIAGNOSTIC')
    if (writeGate) await writeGate.promise
    return { result: { ...work, workItemId: 'accepted' } }
  }
  throw Error('Unexpected request')
} }
const render = () => flushSync(() => root.render(h(CreativeAssistantDock, {
  mode: 'dock', language, id: 'test-dock', onClose: close, onOpenPage() {},
}, h(CanvasAgentPanel, { api, ...parent, language,
  task: { kind: 'task', id: 'task-' + boardId, revision: 3, projectId: parent.projectId,
    value: { workspaceItemId: boardId, sessionId: parent.sessionId, taskKind: 'canvas', phase: 'committed', title: '演示画板 ' + boardId } },
  references: refs, draftCache, clearReferences() { cleared++; refs = []; render() }, onParent() { sentToParent++ },
  async beforeSubmit() { saves++; if (saveGate) await saveGate.promise },
}))))
function close() { flushSync(() => root.render(null)) }
const refresh = () => click(button(language === 'zh' ? '刷新' : 'Refresh'))
const checks = []
runRendererAudit(async () => {
  render()
  await wait(() => text().includes('切换到此画板'), 'parent has another board')
  check(field().readOnly && !count('list') && !count('select'), 'Implicit selection or stale permissions')
  readGate = defer()
  await tick(); await tick()
  check(count('selection') === 2, 'Overlapping polls')
  await click(button('将父会话切换到此画板'))
  await tick(); await tick()
  check(count('select') === 1 && count('selection') === 2, 'Poll superseded switch')
  selectGate.resolve()
  await wait(() => !field().readOnly, 'switch receipt plus worker read')
  readGate.resolve(other); readGate = null; await paint()
  check(text().includes('已将两个节点对齐') && timers.size === 1, 'Old read overwrote explicit selection')
  checks.push('selection race')

  window.addEventListener('keydown', event => { if (['Delete','Backspace','Enter'].includes(event.key)) leakedKeys++ })
  field().focus()
  await key('Tab')
  field().focus()
  const fill = () => getComputedStyle(field().parentElement).backgroundColor
  const dark = fill()
  await type(field(), '移动节点')
  field().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  await paint()
  shortcut(); shortcut({ isComposing: true }); send().click()
  field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
  await type(field(), '移动节点到左边')
  field().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '左边' }))
  await paint()
  shortcut({ keyCode: 229 }); shortcut({ repeat: true })
  check(!saves && !leakedKeys && !send().disabled && dark === fill(), 'IME, repeat or canvas shortcut leaked')
  field().setSelectionRange(1, 3)
  await tick()
  check(document.activeElement === field() && field().selectionStart === 1 && field().selectionEnd === 3, 'Poll stole editor focus or selection')
  await key('Tab')
  check(document.activeElement === send() && send().matches(':focus-visible'), 'Send not keyboard accessible')
  await bridge.capture('selected-dark')
  checks.push('IME and keyboard')

  refs = [{ ...ref, target: { type: 'port', direction: 'source', handle: 'out' } }]; render()
  check(send().disabled, 'Partial selection widened to whole node')
  await click(button('交给创作助手'))
  check(sentToParent === 1, 'Valid partial attachment cannot reach parent')
  close(); render()
  await wait(() => !field().readOnly, 'return from the assistant page')
  check(field().value === '移动节点到左边' && !count('delegate'), 'Handoff lost or sent the private instruction')
  for (const bad of [{sourceGraphRevision: 13}, {workItemId: 'B'}, {sessionId:'foreign'}, {workflowId:'another'}]) {
    refs = [ref, { ...second, ...bad }]; render()
    check(send().disabled && button('交给创作助手').disabled, 'Invalid selection leaked')
  }
  refs = [ref,second,ref]; render()
  saveGate = defer()
  await click(send()); await tick()
  refs = [second]; render(); saveGate.resolve(); saveGate = null
  await wait(() => !!panel().querySelector('[role=alert]'), 'changed attachment during save')
  check(!count('delegate') && !cleared && field().value === '移动节点到左边', 'Stale write crossed save barrier')
  refs = [ref,second,ref]; render(); await refresh()
  work = { ...initial, workflowRevision: 15 }
  await click(send())
  check(!count('delegate') && field().readOnly, 'Changed graph submitted')
  await refresh()
  check(send().disabled && text().includes('重新附加'), 'Expired nodes still active')
  work = initial; await refresh()
  checks.push('selection and save barrier')

  listError = true; await tick()
  check(text().includes(denied.messageZh) && !text().includes('已将两个节点对齐') && send().disabled && !timers.size, 'Stale grant after bridge error')
  language = 'en'; render(); await paint()
  check(text().includes(denied.messageEn) && field().value === '移动节点到左边', 'Bridge error or draft relocalization')
  listError = false; selection = { ...selected, target: { ...target, taskRevision: 4 } }
  const lists = count('list'); await refresh()
  check(count('list') === lists && field().readOnly, 'Stale task revision accepted')
  selection = selected; work = { ...initial, sessionId: 'foreign' }; await refresh()
  check(field().readOnly && !text().includes('已将两个节点对齐'), 'Wrong parent work rendered')
  work = initial; await refresh()
  failure = 'denied'; await click(send())
  check(count('delegate') === 1 && !cleared && text().includes(denied.messageEn) && send().disabled, 'Denied submission cleared draft or retained grants')
  failure = null; await refresh()
  checks.push('revocation')

  await click(button('Stop and take over'))
  check(field().readOnly && send().disabled && text().includes('You have control'), 'Takeover failed')
  await click(button('Release'))
  check(!send().disabled && count('delegate') === 1, 'Release resubmitted input')
  document.documentElement.dataset.theme = 'light'
  host.style.cssText = 'width:270px;height:360px'
  work = { ...initial, workers: Array.from({ length: 8 }, (_, i) => ({ workItemId: 'work-' + i,
    objective: 'LongWord'.repeat(24), answer: '长回复'.repeat(80), state: i ? 'running' : 'reconciliation_required' })) }
  await tick()
  check(fill() !== dark && panel().scrollWidth <= panel().clientWidth && host.scrollWidth <= host.clientWidth, 'Light theme or horizontal overflow')
  const log = panel().querySelector('[role=log]')
  check(log.scrollHeight > log.clientHeight && log.scrollWidth <= log.clientWidth && log.querySelector('[data-work-state="reconciliation_required"]')?.textContent === 'Needs reconciliation', 'Long work clipped')
  panel().scrollTop = panel().scrollHeight; await paint()
  check(send().getBoundingClientRect().bottom <= host.getBoundingClientRect().bottom, 'Send unreachable')
  await bridge.capture('narrow-light')
  checks.push('takeover and narrow layout')

  work = initial; writeGate = defer()
  field().focus(); await key('Enter', ['control']); shortcut(); await tick()
  check(count('delegate') === 2 && send().disabled && !leakedKeys, 'Duplicate or missing keyboard submission')
  refs = [second]; render(); writeGate.resolve(); writeGate = null
  await wait(() => !field().value, 'accepted instruction')
  check(!cleared && refs.length === 1, 'Receipt cleared newer attachments')
  await type(field(), '保存选区'); await click(send())
  check(cleared === 1 && !field().value && !refs.length && text().includes('No nodes attached'), 'Confirmed selection not cleared')
  await type(field(), '未知结果'); failure = 'lost'; await click(send())
  const lost = calls.at(-1)
  check(field().value === '未知结果' && text().includes(lost.operationId) && !text().includes('PRIVATE_TRANSPORT'), 'Unknown outcome hidden or leaked exception')
  await refresh(); await tick(); shortcut(); send().click(); await paint()
  check(send().disabled && count('delegate') === 4 && field().value === '未知结果', 'Refresh unlocked uncertain submission')
  checks.push('receipts')

  const stale = defer(); readGate = stale; await tick()
  boardId = 'B'; readGate = null; selection = other; work = { ...initial, boardId, selectionRevision: 8, workers: [] }
  render(); await wait(() => !field().readOnly, 'board B')
  stale.resolve(selected); await paint()
  check(!field().value && !text().includes(lost.operationId) && !text().includes('已将两个节点对齐'), 'Board A data leaked')
  await type(field(), '不应提交'); saveGate = defer(); await click(send())
  const requestsBeforeClose = calls.length; close(); saveGate.resolve(); await paint()
  check(!timers.size && calls.length === requestsBeforeClose, 'Unmount cancelled work or continued saving')
  boardId = 'A'; selection = selected; work = initial; render()
  await wait(() => text().includes(lost.operationId) && !!panel().querySelector('[role=log]'), 'unknown operation after reopening')
  check(send().disabled && field().readOnly && count('delegate') === 4, 'Remount lost unknown fence')
  root.unmount()
  checks.push('board and dock lifetime')
  return { checks, writes: calls.filter(r => !['selection','list'].includes(r.action)) }
})`,
  })
  const base = {
    type: 'canvasWorker',
    projectId: 'project',
    sessionId: 'parent',
    boardId: 'A',
    selectionRevision: 9,
    operationId: expect.any(String),
  }
  const delegate = {
    ...base,
    action: 'delegate',
    reviewChanges: true,
    selectedNodeIds: ['node-1', 'node-2'],
    objective: '移动节点到左边',
    expectedWorkflowRevision: 14,
  }
  expect(result).toEqual({
    checks: [
      'selection race',
      'IME and keyboard',
      'selection and save barrier',
      'revocation',
      'takeover and narrow layout',
      'receipts',
      'board and dock lifetime',
    ],
    writes: [
      {
        type: 'canvasIntent',
        action: 'select',
        projectId: 'project',
        sessionId: 'parent',
        selectionRevision: 8,
        boardId: 'A',
        taskId: 'task-A',
        taskRevision: 3,
      },
      delegate,
      { ...base, action: 'takeover' },
      { ...base, action: 'release' },
      delegate,
      { ...delegate, selectedNodeIds: ['node-2'], objective: '保存选区' },
      { ...delegate, selectedNodeIds: [], objective: '未知结果' },
    ],
  })
}, 90_000)

it('undoes only the exact published batch, never a later revision or a replacement operation', async () => {
  const { result } = await runElectronRendererAudit<{ writes: { operationId: string }[]; saves: number }>({
    label: 'canvas-agent-rollback',
    width: 440,
    height: 740,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import { CanvasAgentPanel } from '/src/renderer/src/features/canvasAgent/CanvasAgentPanel.tsx'
import { CreativeAssistantDock } from '/src/renderer/src/features/creative/CreativeAssistantDock.tsx'
import { auditBridge, auditButton as button, assertAudit as check, clickAudit as click, setAuditValue as type,
  nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.style.height = '100%'
const root = createRoot(host)
const scope = { projectId: 'P', sessionId: 'S', boardId: 'board', selectionRevision: 5 }
const batch = { operationId: 'apply-42', workflowRevision: 42, changedNodeIds: ['left', 'right'], canRollback: true, rolledBack: false }
const published = { workItemId: 'work-2', objective: '将节点对齐', state: 'succeeded', batch }
const previous = { workItemId: 'work-1', objective: '添加提示词', state: 'succeeded', batch: { ...batch, operationId: 'apply-41', workflowRevision: 41, canRollback: false } }
const snapshot = { ...scope, workflowRevision: 42, takenOver: false, workers: [previous, published] }
let result = snapshot, saves = 0, clearCount = 0, respond
const writes = []
const api = { creative: async r => {
  if (r.type === 'readiness') return { result: { runtime:{state:'ready'}, model:{state:'ready'}, models:[], blockers:[], canSubmit:true, run:{state:'idle'}, queue:[] } }
  if (r.action === 'selection') return { result: { projectId: 'P', sessionId: 'S', selectionRevision: 5,
    target: { boardId: 'board', taskId: 'task', taskRevision: 2 } } }
  if (r.action === 'list') return { result: structuredClone(result) }
  writes.push(r)
  return new Promise(resolve => { respond = value => resolve({ result: value }) })
} }
const undo = () => [...host.querySelectorAll('button')].filter(b => b.textContent.includes('撤销本次更改'))
const field = () => host.querySelector('textarea')
const refresh = () => click(button('刷新'))
const render = () => flushSync(() => root.render(h(CreativeAssistantDock, { language: 'zh', mode: 'dock', id: 'dock' },
  h(CanvasAgentPanel, { api, language: 'zh', projectId: 'P', sessionId: 'S',
    task: { kind: 'task', projectId:'P', id: 'task', revision: 2, value: { taskKind: 'canvas', phase: 'committed', title: '场景调度', workspaceItemId: 'board' } },
    references: [], clearReferences(){ clearCount++ }, onParent(){}, beforeSubmit: async () => { saves++ },
  }))))
runRendererAudit(async () => {
  render()
  await wait(() => undo().length === 1, 'one published batch')
  check(undo()[0].closest('article').textContent.includes('将节点对齐') && host.innerText.includes('画板已变化'), 'Undo not local to source')
  await type(field(), '下一条指令保留')
  await auditBridge().capture('published-batch')
  for (const invalid of [{ ...snapshot, takenOver: true }, { ...snapshot, workflowRevision: 43 },
    { ...snapshot, workers: [{ ...published, state: 'running' }] },
    { ...snapshot, workers: [{ ...published, batch: { ...batch, canRollback: false } }] }]) {
    result = invalid; await refresh()
    check(!undo().length && !writes.length, 'Stale or blocked batch exposed undo')
  }
  result = snapshot; await refresh()
  result = { ...snapshot, workers: [{ ...published, batch: { ...batch, operationId: 'other-source' } }] }
  await click(undo()[0]); await wait(() => field().readOnly, 'changed batch rejected after save')
  check(!writes.length && field().value === '下一条指令保留', 'Undo retargeted to a newer operation')
  result = snapshot; await refresh()
  result = { ...snapshot, workers: [{ ...published, historical: true }] }
  await click(undo()[0]); await wait(() => host.querySelector('[role=alert]'), 'history blocked after save')
  check(!writes.length && !undo().length, 'Historical batch authorized via live undo')
  result = snapshot; await refresh()
  const action = undo()[0]
  action.focus()
  flushSync(() => { action.click(); action.click() })
  await wait(() => writes.length && host.innerText.includes('撤销中'), 'single rollback dispatch')
  check(writes.length === 1 && field().readOnly, 'Duplicate rollback')
  const rolled = { ...published, batch: { ...batch, canRollback: false, rolledBack: true } }
  result = { ...snapshot, workflowRevision: 43, workers: [previous, rolled] }
  respond({ ...result, workItemId: 'work-2' })
  await wait(() => host.innerText.includes('已撤销'), 'published inverse')
  check(!undo().length && !clearCount && field().value === '下一条指令保留' && !field().readOnly, 'Undo changed composer state')
  await auditBridge().capture('confirmed-undo')
  const last = { ...published, workItemId: 'work-3', batch: { ...batch, operationId: 'apply-44', workflowRevision: 44 } }
  result = { ...snapshot, workflowRevision: 44, workers: [last] }; await refresh()
  await click(undo()[0]); await wait(() => writes.length === 2, 'second batch')
  respond({ ...result, workItemId: 'work-3', workflowRevision: 45, workers: [{ ...rolled, workItemId: 'work-3' }] })
  await wait(() => host.querySelector('[role=alert]'), 'wrong inverse receipt rejected')
  check(host.innerText.includes('已阻止重复撤销'), 'Unclear rollback outcome')
  await refresh(); await paint()
  check(host.innerText.includes('撤销回执待核对') && !undo().length && !host.innerText.includes('已撤销'), 'Wrong receipt allowed another inverse')
  root.unmount()
  return { writes, saves }
})`,
  })
  const scope = {
    type: 'canvasWorker',
    action: 'rollback',
    projectId: 'P',
    sessionId: 'S',
    boardId: 'board',
    selectionRevision: 5,
    operationId: expect.stringMatching(/^[\w-]{1,96}$/),
  }
  expect(result.saves).toBe(4)
  expect(result.writes).toEqual([
    { ...scope, workItemId: 'work-2', sourceOperationId: 'apply-42', expectedWorkflowRevision: 42 },
    { ...scope, workItemId: 'work-3', sourceOperationId: 'apply-44', expectedWorkflowRevision: 44 },
  ])
  expect(new Set(result.writes.map((r) => r.operationId)).size).toBe(2)
}, 90_000)

it('stops only the requested live job and never gives reopened history write controls', async () => {
  const { result } = await runElectronRendererAudit<{ writes: { operationId: string }[] }>({
    label: 'canvas-agent-stop-history',
    width: 420,
    height: 800,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import { CanvasAgentPanel } from '/src/renderer/src/features/canvasAgent/CanvasAgentPanel.tsx'
import { CreativeAssistantDock } from '/src/renderer/src/features/creative/CreativeAssistantDock.tsx'
import { auditBridge, auditButton as button, assertAudit as check, clickAudit as click, setAuditValue as type,
  nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.style.cssText = 'width:300px;height:790px'
const root = createRoot(host), bridge = auditBridge()
const scope = { projectId:'P', sessionId:'S', boardId:'A', selectionRevision:7 }
const first = { workItemId:'one', state:'running', objective:'整理所选节点' }
const second = { ...first, workItemId:'two', state:'waiting_generation' }
const batch = { operationId:'published', workflowRevision:9, changedNodeIds:['a','b'], canRollback:true, rolledBack:false }
const archived = { workItemId:'old', state:'succeeded', objective:'补充提示词', answer:'已添加提示词。', historical:true, batch }
const workers = [archived, first, second]
const snapshot = { ...scope, takenOver:false, workflowRevision:9, workers }
let state = snapshot, respond, saves = 0, cleared = 0
const writes = []
const api = { creative: async r => {
  if (r.type === 'readiness') return { result: { runtime:{state:'ready'}, model:{state:'ready'}, models:[], blockers:[], canSubmit:true, run:{state:'idle'}, queue:[] } }
  if (r.action === 'selection') return { result: { ...scope, target: {boardId:'A', taskId:'task', taskRevision:4} } }
  if (r.action === 'list') return { result: structuredClone(state) }
  writes.push(r)
  return new Promise(resolve => { respond = result => resolve({ result }) })
} }
const render = (language='zh') => flushSync(() => root.render(h(CreativeAssistantDock, { mode:'dock', language, id:'dock' },
  h(CanvasAgentPanel, { api, language, projectId:'P', sessionId:'S',
    task: { kind:'task', id:'task', revision:4, projectId:'P', value: { taskKind:'canvas', phase:'committed', workspaceItemId:'A', title:'分镜细化' } },
    references:[], beforeSubmit:async () => { saves++ }, clearReferences(){ cleared++ }, onParent() {},
  }))))
const history = () => host.querySelector('.board-agent-history')
const actions = () => [...host.querySelectorAll('[role=log] article button')]
const field = () => host.querySelector('textarea')
const refresh = () => click(button('刷新'))
const enter = async el => {
  el.focus()
  for (const type of ['keyDown','keyUp']) await bridge.input({ type, keyCode:'Enter' })
  await paint()
}
runRendererAudit(async () => {
  render()
  await wait(() => actions().length === 2, 'two stoppable jobs')
  check(!history().querySelector('button') && history().innerText.includes('已添加提示词。'), 'Historical batch actionable or missing')
  await type(field(), '保留下一条指令')
  await bridge.capture('live-and-history')
  // A former live row can disappear, finish or turn into imported history while the user clicks.
  for (const replacement of [[], [{...second,state:'succeeded'}], [{...second,historical:true}]]) {
    state = {...snapshot, workers:[first, ...replacement]}
    await click(actions()[1]); await wait(() => actions().length === 1, 'target no longer stoppable')
    check(!writes.length, 'Stale stop dispatched or retargeted')
    state = snapshot; await refresh()
  }
  state = {...snapshot, workers:[second, first, archived]}
  await enter(actions()[1])
  await wait(() => writes.length === 1 && host.innerText.includes('正在停止'), 'keyboard stop')
  check(actions().length === 1 && actions()[0].disabled && field().readOnly, 'Parallel stop enabled')
  actions()[0].click()
  const cancelled = {...second, state:'cancelled'}
  state = {...snapshot, workers:[first, cancelled, archived]}
  respond(state)
  await wait(() => host.querySelector('[data-work-state="cancelled"]')?.textContent === '已取消' && !field().readOnly, 'cancelled target')
  check(actions().length === 1 && actions()[0].closest('article').innerText.includes('执行中'), 'Stopped unrelated job')
  const last = actions()[0]
  flushSync(() => { last.click(); last.click() })
  await wait(() => writes.length === 2, 'second stop')
  state = {...snapshot, workers:[{...first, state:'reconciliation_required'}, archived]}
  respond(state)
  await wait(() => host.innerText.includes('待核对'), 'uncertain remote effect')
  check(!actions().length && !host.querySelector('[data-work-state="cancelled"]') && !host.innerText.includes('已取消'), 'Reconciliation presented as cancellation')
  check(!cleared && !saves && field().value === '保留下一条指令', 'Stop submitted draft or flushed edits')
  const third = {...first,workItemId:'three',state:'queued'}
  state = {...snapshot, workers:[third]}; await refresh()
  await click(actions()[0]); await wait(() => writes.length === 3, 'unconfirmed stop')
  respond({...snapshot, workers:[cancelled]})
  await wait(() => host.innerText.includes('阻止重复停止'), 'missing target rejected')
  flushSync(() => root.render(null)); render()
  await wait(() => host.innerText.includes('停止回执待核对'), 'unknown stop survives remount')
  check(!actions().length, 'Unknown stop repeated')
  state = {...snapshot, workers:[archived, {...cancelled,historical:true},
    {...first,state:'succeeded',historical:true,batch:{...batch,rolledBack:true}}]}
  flushSync(() => root.render(null)); render('en')
  await wait(() => history()?.open, 'history on reopen')
  check(!actions().length && history().innerText.includes('read-only') && history().innerText.includes('Undone') &&
    history().innerText.includes('Nodes changed: 2') && history().innerText.includes('Cancelled'), 'Incorrect read-only history')
  check(history().scrollWidth <= history().clientWidth + 1, 'History overflows narrow dock')
  await bridge.capture('reopened-history')
  await enter(history().querySelector('summary'))
  await click(button('Refresh'))
  check(!history().open && writes.length === 3, 'Refresh reset disclosure or replayed work')
  state = {...snapshot, workers:[{...first,historical:'false'}]}; await click(button('Refresh'))
  check(!actions().length && field().readOnly && host.querySelector('[role=alert]'), 'Malformed history flag trusted')
  root.unmount()
  return { writes }
})`,
  })
  expect(result.writes).toEqual(
    ['two', 'one', 'three'].map((workItemId) => ({
      type: 'canvasWorker',
      action: 'stop',
      projectId: 'P',
      sessionId: 'S',
      boardId: 'A',
      selectionRevision: 7,
      operationId: expect.stringMatching(/^[\w-]{1,96}$/),
      workItemId,
    })),
  )
  expect(new Set(result.writes.map((r) => r.operationId)).size).toBe(3)
}, 90_000)

it('offers the worker group in the project dock only after publication and never auto-approves it', async () => {
  const { result } = await runElectronRendererAudit<{ writes: unknown[]; saves: number }>({
    label: 'canvas-agent-storyboard-delegate',
    width: 440,
    height: 800,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import { CanvasAgentPanel } from '/src/renderer/src/features/canvasAgent/CanvasAgentPanel.tsx'
import { CreativeAssistantDock } from '/src/renderer/src/features/creative/CreativeAssistantDock.tsx'
import { auditButton as button, assertAudit as check, clickAudit as click, escapeAudit, setAuditValue as choose,
  nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.style.height = '100%'
const root = createRoot(host)
const scope = {projectId:'P',sessionId:'S',boardId:'board',selectionRevision:5}
const source = {sourceNodeId:'source',bookId:'book',title:'分镜本 A',revision:6,rowIds:['a','b','c']}
const group = {operationId:'worker-binding',boardId:'board',workflowId:'flow',graphRevision:15,
  nodeIds:['shot-b','shot-c','shot-a'],edgeIds:['e1','e2','e3'],current:true,duplicate:false}
const batch = {operationId:group.operationId,workflowRevision:15,changedNodeIds:group.nodeIds,
  canRollback:true,rolledBack:false,storyboardGroup:group}
const published = {workItemId:'worker',state:'succeeded',objective:'绑定所选三镜',batch}
const plan = {...scope,workflowId:'flow',workflowRevision:15,operationId:'storyboard-worker-binding',targetNodeIds:group.nodeIds,
  state:'ready',fingerprint:'f'.repeat(64),budget:{maxCalls:3,uploadNodeIds:['source']},canResume:false,diagnostics:[],
  steps:group.nodeIds.map(nodeId=>({nodeId,label:nodeId,kind:'video',modelLabel:'fixture',sourceNodeIds:['source'],
    dependsOn:[],state:'ready',attempt:0,outputRefs:[],diagnostics:[]}))}
const writes=[]
let workflowRevision=14,workers=[{workItemId:'worker',state:'running',objective:published.objective}],takenOver=false,plans=[],saves=0,releaseSave
const api={projectFileWindow:true,async creative(r){
  if (r.type === 'readiness') return { result: { runtime:{state:'ready'}, model:{state:'ready'}, models:[], blockers:[], canSubmit:true, run:{state:'idle'}, queue:[] } }
  const key=r.type+':'+r.action
  if(key==='canvasIntent:selection')return {result:{projectId:'P',sessionId:'S',selectionRevision:5,
    target:{boardId:'board',taskId:'task',taskRevision:2}}}
  if(key==='canvasWorker:list')return {result:structuredClone({...scope,workflowRevision,takenOver,workers})}
  if(key==='storyboardPlan:list')return {result:{boardId:'board',workflowRevision,sources:[source],references:[],
    models:[{id:'video',label:'视频模型 A'}]}}
  if(key!=='canvasPlan:list')writes.push(structuredClone(r))
  if(key==='canvasPlan:prepare')plans=[plan]
  if(key==='canvasPlan:list'||key==='canvasPlan:prepare')return {result:structuredClone({...scope,workflowId:'flow',workflowRevision,plans})}
  throw Error('Unexpected request: '+key)
}}
const render=()=>flushSync(()=>root.render(h(CreativeAssistantDock,{language:'zh',mode:'dock',id:'dock'},
  h(CanvasAgentPanel,{api,language:'zh',projectId:'P',sessionId:'S',
    task:{kind:'task',projectId:'P',id:'task',revision:2,value:{taskKind:'canvas',phase:'committed',title:'场景',workspaceItemId:'board'}},
    references:[],clearReferences(){},onParent(){},async beforeSubmit(){
      saves++
      if(saves===1)await new Promise(resolve=>{releaseSave=resolve})
    },
  }))))
const log=()=>host.querySelector('.board-agent-log')
const review='预检刚创建的三镜',approval='确认执行本轮'
const visible=label=>log()?.innerText.includes(label)
const refresh=()=>click(button('刷新'))
runRendererAudit(async()=>{
  render()
  await wait(()=>visible('执行中'),'parent delegation')
  check(!visible(review)&&!visible(approval)&&!visible('撤销本组三镜')&&writes.length===0,'accepted turn mistaken for publication')
  workflowRevision=15
  for(const invalid of [
    {...published,historical:true},
    {...published,batch:{...batch,storyboardGroup:undefined,canRollback:false}},
    ...[{current:false},{boardId:'other'},{workflowId:'other'},{graphRevision:14}].map(patch=>
      ({...published,batch:{...batch,storyboardGroup:{...group,...patch}}})),
  ]){
    workers=[invalid];await refresh()
    check(!visible(review)&&!visible(approval)&&writes.length===0,'invalid worker group offered for review')
  }
  workers=[{...published,workItemId:'history',historical:true},published]
  takenOver=true;await refresh()
  check(!visible(review)||button(review).disabled,'group enabled during takeover')
  takenOver=false;await refresh()
  await wait(()=>visible(review)&&!button(review).disabled,'live published group without attached selection')
  check(!visible('预检所选生成节点')&&writes.length===0&&!visible(approval),'worker publication dispatched or required a manual selection')
  await click(button(review))
  check(button(review).disabled&&writes.length===0&&typeof releaseSave==='function','preflight bypassed save')
  releaseSave();await wait(()=>visible(approval),'manual approval after group preflight')
  check(visible('最多调用 3 次')&&!visible(review)&&writes.length===1,'auto-approved or repeated group')
  flushSync(()=>root.render(null));render()
  await wait(()=>visible(approval),'existing preflight on dock reopen')
  check(!visible(review)&&writes.length===1,'duplicate on reopen')
  workers=[];workflowRevision=16;plans=[{...plan,state:'stale',fingerprint:undefined}];await refresh()
  check(!visible(approval)&&!visible(review),'outdated group survived a graph change')
  root.unmount()
  return {writes,saves}
})`,
  })
  const scope = { projectId: 'P', sessionId: 'S', boardId: 'board', selectionRevision: 5 }
  expect(result.writes).toEqual([
    {
      ...scope,
      type: 'canvasPlan',
      action: 'prepare',
      operationId: 'storyboard-worker-binding',
      expectedWorkflowRevision: 15,
      targetNodeIds: ['shot-b', 'shot-c', 'shot-a'],
    },
  ])
  expect(result.saves).toBe(1)
}, 90_000)
