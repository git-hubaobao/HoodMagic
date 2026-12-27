import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const fixture = `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import {StoryboardPlanPicker} from '/src/renderer/src/features/creative/StoryboardPlanPicker.tsx'
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts'
import {auditButton as button, assertAudit as check, clickAudit as click, nextPaint as paint, runRendererAudit, waitForAudit as wait, setAuditValue, escapeAudit, auditBridge} from '/src/test-support/rendererAuditClient.ts'
runRendererAudit(async()=>{
  const el=document.body.appendChild(document.createElement('main')), root=createRoot(el)
  el.style.cssText='width:268px;max-height:96vh;overflow:auto; padding:8px;background:var(--surface-panel);color:var(--text-primary)'
  const calls=[], writes=[], published=[]
  const scope={projectId:'p',sessionId:'s',boardId:'board',selectionRevision:3}
  const book={sourceNodeId:'source',bookId:'book',title:'分镜本'.repeat(36),revision:6,rowIds:['r1','r2','r3','r4']}
  const list={boardId:'board',workflowRevision:12,sources:[book,{...book,sourceNodeId:'short',bookId:'other',title:'Short',rowIds:['a','b']}],
    references:[{kind:'image',nodeId:'img',label:'Image'.repeat(24)},{kind:'video',nodeId:'director',label:'Rehearsal'}],
    models:[{id:'v',label:'Reference video'}]}
  const receipt=(command,extra={})=>({operationId:command.operationId,boardId:'board',workflowId:'w',graphRevision:list.workflowRevision,
    nodeIds:['n1','n2','n3'],edgeIds:Array.from({length:3+command.shots.flatMap(s=>s.referenceNodeIds||[]).length},(_,i)=>'e'+i),
    duplicate:false,current:true,...extra})
  let respond, beforeList, beforeFlush
  const api={async creative(r){
    calls.push(r.type+':'+r.action)
    check(r.type==='storyboardPlan'&&Object.keys(scope).every(k=>scope[k]===r[k]),'wrong scope or generation submitted')
    if(r.action==='list'){
      check(!('command' in r),'command on list')
      if(beforeList)await beforeList()
      return {result:structuredClone(list)}
    }
    writes.push(structuredClone(r))
    return respond(r)
  }}
  const props={...scope,api,language:'zh',locked:false,onGroup:r=>published.push(r),flush:async()=>{calls.push('flush');if(beforeFlush)await beforeFlush()}}
  const render=(changes={})=>{Object.assign(props,changes);flushSync(()=>root.render(h(StoryboardPlanPicker,props)))}
  const open=async()=>click(el.querySelector('.storyboard-plan-picker > summary'))
  const key=async keyCode=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint()}
  const pick=async(label,value)=>{const control=button(label);control.scrollIntoView({block:'center'});await paint();await setAuditValue(control,value);await escapeAudit();check(control.dataset.value===value,label)}
  const chooseThree=async()=>{
    await pick('Storyboard','source');await pick('Video model','v')
    for(let i=1;i<=3;i++)await pick('Shot '+i,'r'+i)
  }
  const text=fragment=>el.textContent.includes(fragment)
  const error=()=>el.querySelector('[role=alert]')?.textContent
`

it('requires explicit ordered rows and model, pins per-shot references, reconciles one command and undoes that group', async () => {
  const { result } = await runElectronRendererAudit<{ calls: string[] }>({
    label: 'storyboard-plan-picker',
    width: 400,
    height: 830,
    module: `${fixture}
  render();await open()
  check(!calls.length,'opening must not send a request')
  await click(button('读取本板分镜'))
  await pick('分镜本','short');check(text('不足 3 行')&&button('新建三镜节点').disabled,'short source')
  await pick('分镜本','source')
  check(button('视频模型').dataset.value===''&&button('镜头 1').dataset.value==='','no implicit picks')
  await pick('镜头 1','r3')
  await click(button('镜头 2'))
  check(document.querySelector('[role=option][data-value=r3]').disabled,'duplicate row offered')
  await escapeAudit();await pick('镜头 2','r1');await pick('镜头 3','r4')
  check(button('新建三镜节点').disabled,'model must be explicit')
  button('视频模型').focus();await key('Down');await key('Enter');await key('Escape')
  check(button('视频模型').dataset.value==='v','keyboard model')
  const groups=el.querySelectorAll('.storyboard-plan-shot details')
  for(const group of groups)await click(group.querySelector('summary'))
  const refs=i=>groups[i].querySelectorAll('input[type=checkbox]')
  await click(refs(0)[1]);await click(refs(0)[0]);await click(refs(2)[0])
  check(text('已采用的导演台视频')&&text('已选 2')&&!refs(1)[0].checked,'separate references')
  check(el.scrollWidth<=el.clientWidth+1,'dark narrow layout overflow')
  await auditBridge().capture('three-shots')
  respond=({command,action})=>{
    if(writes.length===1){list.workflowRevision++;throw Error('private transport error')}
    check(JSON.stringify(command)===JSON.stringify(writes[0].command),'changed operation')
    if(action==='undo')list.workflowRevision++
    return {result:receipt(command,{duplicate:action==='create'})}
  }
  await click(button('新建三镜节点'))
  check(error()?.includes('未确认')&&!text('private')&&!el.querySelector('[role=listbox]')&&!text('新建三镜节点'),'must freeze')
  check(!published.some(Boolean),'published unverified group')
  const {command}=writes[0]
  check(command.operationId&&command.bookId==='book'&&command.sourceNodeId==='source'&&command.boardId==='board'&&command.modelConfigId==='v'&&
    command.expectedGraphRevision===12&&command.expectedBookRevision===6,'wrong source/model/revision')
  check(JSON.stringify(command.shots)===JSON.stringify([{rowId:'r3',referenceNodeIds:['director','img']},{rowId:'r1',referenceNodeIds:[]},{rowId:'r4',referenceNodeIds:['img']}]),'reference or row order')
  await click(button('核对同一操作'));check(text('画板 v13')&&text('未提交生成'),'creation proof')
  check(published.filter(Boolean).length===1&&published.at(-1)?.operationId===command.operationId&&published.at(-1).duplicate&&
    published.at(-1).graphRevision===13&&published.at(-1).nodeIds.join(',')==='n1,n2,n3','recovered group not available for review')
  await click(button('撤销本组三镜'));check(text('已撤销本组三镜')&&![...el.querySelectorAll('button')].some(b=>b.textContent==='撤销本组三镜'),'undo proof')
  check(published.at(-1)===undefined,'undo must remove the review target')
  return {calls}
})`,
  })
  expect(result.calls).toEqual([
    'flush',
    'storyboardPlan:list',
    'flush',
    'storyboardPlan:list',
    'storyboardPlan:create',
    'flush',
    'storyboardPlan:create',
    'flush',
    'storyboardPlan:list',
    'storyboardPlan:undo',
  ])
}, 90000)

it('blocks stale boards/books, revokes preflight on takeover, rejects mismatched receipts and never reuses a different scope', async () => {
  const { result } = await runElectronRendererAudit<{ writes: number; calls: string[] }>({
    label: 'storyboard-plan-guard',
    width: 400,
    height: 780,
    module: `${fixture}
  document.documentElement.dataset.theme='light'
  render({language:'en',locked:true});await open()
  check(button('Read board storyboards').disabled,'takeover')
  render({locked:false})
  const load=async()=>{await click(button('Read board storyboards'));await chooseThree()}
  const create=()=>click(button('Create three shot nodes'))
  list.boardId='foreign';await click(button('Read board storyboards'))
  check(error()&&!el.querySelector('.select-menu-button'),'cross-board response')
  list.boardId='board'
  for(const bump of [()=>book.revision++,()=>list.workflowRevision++]){
    await load();bump();await create()
    check(error()?.includes('changed')&&!writes.length&&!text('Create three shot nodes'),'version changed before create')
  }
  await load();let resume
  beforeList=()=>new Promise(resolve=>{resume=resolve})
  await create();check(button('Create three shot nodes').disabled,'single flight')
  render({locked:true});render({locked:false});resume();await paint();beforeList=undefined
  check(!writes.length,'takeover during preflight')
  respond=({command})=>{
    if(writes.length===1){list.workflowRevision++;return {result:receipt(command,{graphRevision:999})}}
    check(command.operationId===writes[0].command.operationId,'new identity after wrong receipt')
    return {result:receipt(command,{current:false,duplicate:true})}
  }
  await create();check(text('Reconcile original operation')&&!text('Undo these three shots'),'mismatched revision')
  await click(button('Reconcile original operation'));check(error()?.includes('changed')&&!text('Undo these three shots'),'stale receipt')
  beforeList=()=>{throw new Error(creativeBridgeError({scope:'permission',code:'permission_denied',messageZh:'只读',messageEn:'Read only.',retryable:false}).message)}
  await click(button('Read board storyboards'));check(error()==='Read only.','safe bridge detail')
  beforeList=undefined;await load()
  check(el.scrollWidth<=el.clientWidth+1,'light narrow layout overflow')
  beforeFlush=()=>new Promise(resolve=>{resume=resolve});await create()
  scope.selectionRevision++;render({...scope});resume();await paint();await open()
  check(!el.querySelector('.select-menu-button')&&!error(),'selection changed')
  check(!published.some(Boolean),'invalid or stale creation advertised')
  return {writes:writes.length,calls}
})`,
  })
  expect(result.writes).toBe(2)
  expect(result.calls.at(-1)).toBe('flush')
}, 90000)

it('reconciles a lost undo with the original command and never publishes a late creation to a different board', async () => {
  const { result } = await runElectronRendererAudit<{ actions: string[] }>({
    label: 'storyboard-plan-undo',
    width: 400,
    height: 780,
    module: `${fixture}
  render({language:'en'});await open()
  const create=async()=>{
    await click(button('Read board storyboards'));await chooseThree()
    await click(button('Create three shot nodes'))
  }
  let release
  respond=({action,command})=>{
    if(action==='create'){
      list.workflowRevision++
      const result=receipt(command)
      if(writes.length===1)return {result}
      return new Promise(resolve=>{release=()=>resolve({result})})
    }
    check(JSON.stringify(command)===JSON.stringify(writes[0].command),'changed undo target')
    if(writes.length===2){list.workflowRevision++;throw Error('lost undo receipt')}
    return {result:receipt(command,{duplicate:true})}
  }
  await create();check(published.at(-1)?.operationId===writes[0].command.operationId,'missing group')
  await click(button('Undo these three shots'))
  check(text('Reconcile original operation')&&!text('Undid this group')&&!text('Create three shot nodes'),'undo must remain unknown')
  await click(button('Reconcile original operation'))
  check(text('Undid this group')&&published.at(-1)===undefined&&!text('Undo these three shots'),'reconciled undo')
  await create();check(typeof release==='function','second create not dispatched')
  scope.boardId='second';render({...scope});release();await paint();await open()
  check(published.filter(Boolean).length===1&&!text('Undo these three shots')&&!text('Created 3 video nodes'),'late group crossed boards')
  return {actions:writes.map(w=>w.action)}
})`,
  })
  expect(result.actions).toEqual(['create', 'undo', 'undo', 'create'])
}, 90_000)

it.each(['en', 'zh'] as const)(
  'reconciles an uncertain delegation with the frozen request (UI: %s)',
  async (language) => {
    const { result } = await runElectronRendererAudit<{ calls: string[]; writes: unknown[] }>({
      label: `storyboard-plan-delegate-${language}`,
      width: 400,
      height: 780,
      module: `${fixture}
  const delegate='Plan and bind via assistant (uses text model)'
  render({language:'en'});await open();await click(button('Read board storyboards'))
  check(button(delegate).disabled,'delegation enabled without explicit choices')
  await chooseThree()
  const middle=el.querySelectorAll('.storyboard-plan-shot')[1]
  await click(middle.querySelector('summary'));await click(middle.querySelectorAll('input')[1])
  render({locked:true});check(button(delegate).disabled,'takeover allowed delegation')
  render({locked:false});check(!writes.length&&!button(delegate).disabled,'implicit delegation')
  let release
  beforeFlush=()=>new Promise(resolve=>{release=resolve})
  respond=()=>{
    if(writes.length===1){list.workflowRevision++;throw Error('PRIVATE_TRANSPORT')}
    if(writes.length===2)return {result:{accepted:true}}
    return {result:{accepted:true,turnId:'parent-turn',operationId:'parent-turn',queued:true}}
  }
  await click(button(delegate))
  check(button(delegate).disabled&&button('Create three shot nodes').disabled&&!writes.length,'save barrier')
  await click(button(delegate));beforeFlush=undefined;release();await paint()
  const frozen=()=>error()?.includes('unknown')&&!text('PRIVATE_TRANSPORT')&&!text(delegate)&&
    !text('Create three shot nodes')&&!text('Read board storyboards')&&!el.querySelector('.select-menu-button')&&
    el.querySelectorAll('button').length===1&&!published.some(Boolean)
  check(frozen()&&writes.length===1,'unknown delegation must leave only reconciliation')
  await click(button('Reconcile original operation'))
  check(frozen()&&writes.length===2,'acceptance without a turn identity was trusted')
  render({language:'${language}'})
  await click(button('${language === 'zh' ? '核对同一操作' : 'Reconcile original operation'}'))
  check(!error()&&text('${language === 'zh' ? '尚未提交生成' : 'No generation submitted'}')&&
    !text('Undo these three shots')&&!text('撤销本组三镜')&&!published.some(Boolean),'acceptance is not a created group')
  return {calls,writes}
})`,
    })
    expect(result.calls).toEqual([
      'flush',
      'storyboardPlan:list',
      'flush',
      'storyboardPlan:list',
      'storyboardPlan:delegate',
      'flush',
      'storyboardPlan:delegate',
      'flush',
      'storyboardPlan:delegate',
    ])
    const [original, incomplete, reconciled] = result.writes
    expect(original).toEqual({
      type: 'storyboardPlan',
      action: 'delegate',
      language: 'en',
      projectId: 'p',
      sessionId: 's',
      boardId: 'board',
      selectionRevision: 3,
      command: {
        operationId: expect.stringMatching(/^[\w-]+$/),
        boardId: 'board',
        sourceNodeId: 'source',
        bookId: 'book',
        expectedGraphRevision: 12,
        expectedBookRevision: 6,
        modelConfigId: 'v',
        shots: [
          { rowId: 'r1', referenceNodeIds: [] },
          { rowId: 'r2', referenceNodeIds: ['director'] },
          { rowId: 'r3', referenceNodeIds: [] },
        ],
      },
    })
    expect(incomplete).toEqual(original)
    // Main fingerprints the complete request, including the parent prompt language.
    expect(reconciled).toEqual(original)
  },
  90_000,
)

it('keeps a delegation frozen when Main returns review_operation during reconciliation', async () => {
  const { result } = await runElectronRendererAudit<{ writes: unknown[]; calls: string[] }>({
    label: 'storyboard-plan-delegate-review',
    width: 400,
    height: 780,
    module: `${fixture}
  render({language:'en'});await open();await click(button('Read board storyboards'));await chooseThree()
  respond=()=>{
    if(writes.length===1)throw Error('lost reply')
    if(writes.length===2)return {error:{scope:'runtime',code:'runtime_connection_interrupted',action:'review_operation',
      retryable:false,messageZh:'请核对提交结果。',messageEn:'Review the saved result.'}}
    return {result:{accepted:true,turnId:'turn',operationId:'turn'}}
  }
  await click(button('Plan and bind via assistant (uses text model)'))
  await click(button('Reconcile original operation'))
  check(error()&&text('Reconcile original operation')&&!text('Read board storyboards')&&
    !text('Create three shot nodes')&&!published.some(Boolean),'review_operation discarded the pending delegation')
  await click(button('Reconcile original operation'))
  check(!error()&&text('No generation submitted')&&!published.some(Boolean),'wrong recovery state')
  return {writes,calls}
})`,
  })
  expect(result.calls.filter((call) => call !== 'flush')).toEqual([
    'storyboardPlan:list',
    'storyboardPlan:list',
    'storyboardPlan:delegate',
    'storyboardPlan:delegate',
    'storyboardPlan:delegate',
  ])
  expect(result.writes).toEqual(Array(3).fill(result.writes[0]))
}, 90_000)

it('requires delegation for a detached original, freezes its attachment choice and reports the exact accepted parent', async () => {
  const { result } = await runElectronRendererAudit<{ writes: unknown[]; turns: string[] }>({
    label: 'storyboard-plan-detached',width:400,height:800,
    module:`${fixture}
  book.attachSource=true
  const turns=[],holding=[]
  render({language:'en',onDelegated:id=>turns.push(id),onFrozen:b=>holding.push(b)})
  await open();await click(button('Read board storyboards'));await chooseThree()
  check(button('Create three shot nodes').disabled&&text('Undo keeps the original'),'missing explicit attachment consent')
  respond=()=>{if(writes.length===1)throw Error('lost reply');return {result:{accepted:true,turnId:'parent'}}}
  await click(button('Plan and bind via assistant (uses text model)'))
  check(holding.at(-1)===true&&turns.length===0&&writes[0].command.attachSource===true,'must freeze attachment')
  await click(button('Reconcile original operation'))
  check(holding.at(-1)===false&&!published.some(Boolean),'submission is not a graph receipt')
  return {writes,turns}
})`,
  })
  expect(result.turns).toEqual(['parent'])
  expect(result.writes).toEqual(Array(2).fill(result.writes[0]))
  expect(result.writes[0]).toMatchObject({action:'delegate',command:{attachSource:true,bookId:'book',expectedBookRevision:6}})
},90000)
