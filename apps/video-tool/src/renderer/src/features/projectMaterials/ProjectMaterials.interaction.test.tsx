import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('requires an explicit, current personal selection, handles cancellations and keeps stale completions out of the picker', async () => {
  const { result } = await runElectronRendererAudit<{ writes: number; copied: number }>({
    label: 'project-materials-e1', width: 400, height: 610,
    module: `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import { ProjectMaterials } from '/src/renderer/src/features/projectMaterials/ProjectMaterials.tsx'
import { creativeBridgeError } from '/src/shared/creative/errorBridge.ts'
import { auditBridge, auditButton as button, assertAudit as check, clickAudit as click, escapeAudit, setAuditValue as type,
  assertWithinViewport, nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'
const bridge = auditBridge(), host = document.body.appendChild(document.createElement('main'))
const root = createRoot(host), calls = []
const first = { token: 'one', title: '样例'.repeat(24), kind: 'text', sizeBytes: 95 }
const second = { token: 'two', title: '合成音频', kind: 'audio' }
let next, copied = 0
const api = {projectFileWindow: true, async creative(r) {
  calls.push(r)
  const action = next; next = null
  if (action) return action(r)
  return r.cursor ? {result:{items:[second]}} : {result:{items:[first], nextCursor:'page2'}}
}}
const render = (api, language='zh') => flushSync(() => root.render(h(ProjectMaterials,{api,language,onCopied:()=>copied++})))
const picker = () => document.querySelector('.project-material-picker')
const radio = () => document.querySelector('.project-material-picker input[type=radio]')
const copy = () => button('复制到当前工程')
const writes = () => calls.filter(c=>c.action==='copy')
const settle = () => wait(radio,'current material')
const key = async keyCode => { for (const type of ['keyDown','keyUp']) await bridge.input({type,keyCode}); await paint() }
const hold = () => { let release; const job = new Promise(resolve=>{release=resolve}); next = () => job; return release }
runRendererAudit(async()=>{
  render({...api,projectFileWindow:false})
  check(!host.firstChild && !calls.length,'host exposed project copy')
  render(api)
  await paint()
  check(!calls.length,'queried personal library before user request')
  const open = button('从个人素材库复制')
  open.focus(); await key('Enter'); await settle()
  check(copy().disabled && calls.length===1 && document.activeElement.type==='search','selection inferred or search not focused')
  radio().focus(); await key('Space')
  check(!copy().disabled && !writes().length,'selection must not write')
  await bridge.capture('narrow-selection')
  assertWithinViewport(copy(),'copy')
  const search = picker().querySelector('input[type=search]')
  await type(search,'样例')
  check(!radio() && copy().disabled,'search retained a stale selection')
  const composing = new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true})
  search.dispatchEvent(composing)
  check(composing.defaultPrevented && calls.length===1,'IME submitted')
  await click(button('搜索')); await settle()
  await click(button('下一页')); await settle()
  check(calls.at(-1).search==='样例' && calls.at(-1).cursor==='page2' && copy().disabled,'pagination lost the query or selection isolation')
  await click(radio())
  const release = hold(), submit = copy()
  flushSync(()=>{submit.click();submit.click()}); await paint()
  check(writes().length===1 && writes()[0].token==='two' && !!writes()[0].operationId && Object.keys(writes()[0]).length===4,'duplicate or unsafe copy')
  await escapeAudit();check(!!picker(),'pending copy vanished')
  release({result:{cancelled:true}}); await wait(()=>picker().innerText.includes('已取消'),'cancelled')
  check(!copied && copy().disabled,'cancel counted as success')
  await click(button('搜索'));await settle();await click(radio())
  next=()=>{throw creativeBridgeError({code:'library_selection_changed',scope:'input',retryable:false,messageZh:'素材已变更。',messageEn:'Item changed.'})}
  await click(copy());check(picker().innerText.includes('素材已变更') && !copied && copy().disabled,'bridge error or stale token')
  await click(button('搜索'));await settle();await click(radio())
  next=()=>({result:{batch:{scope:{kind:'local'},state:'completed',items:[{state:'succeeded',entryId:'new',placementId:'local'}]}}})
  await click(copy());check(copied===1 && picker().innerText.includes('请保存工程文件'),'completion')
  await escapeAudit();check(document.activeElement===open,'focus not restored')
  const stale=hold();await click(open);await escapeAudit()
  render(api,'en');await click(button('Copy from personal library'));await settle()
  stale({result:{items:[second]}});await paint()
  check(!picker().innerText.includes('合成音频') && button('Copy to this project').disabled,'late response overwrote new list')
  check(new Set(writes().map(r=>r.operationId)).size===writes().length,'operation ID reuse')
  await bridge.capture('english')
  return {writes:writes().length,copied}
})`,
  })
  expect(result).toEqual({ writes: 3, copied: 1 })
}, 90000)
