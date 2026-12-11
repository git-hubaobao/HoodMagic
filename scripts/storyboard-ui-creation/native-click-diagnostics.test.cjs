'use strict'
const test = require('node:test'), assert = require('node:assert/strict')
const { beginClickTrace, finishClickTrace, tracedNativePoint } = require('./native-click-diagnostics.cjs')
test('sends exactly one native point, preserves coordinates and captures diagnostic', async () => {
  const calls = [], report = {}
  const driver = { evaluate: async (fn, ...args) => { calls.push([fn.name, args]); return { token: args[0], events: [] } }, point: async (...args) => calls.push(['point', args]) }
  await tracedNativePoint(driver, report, 'button', ['Remove'], {x:22,y:33}, 'token')
  assert.deepEqual(calls.map(x=>x[0]), ['beginClickTrace','point','finishClickTrace'])
  assert.deepEqual(calls[1][1],[22,33]); assert.equal(report.nativeClickDiagnostics.length,1)
})
test('uncertain native failure is never retried and trace is still cleaned up', async () => {
  let count=0; const failure=Error('uncertain'), report={}
  const driver={evaluate:async fn=>({phase:fn.name}),point:async()=>{count++;throw failure}}
  await assert.rejects(tracedNativePoint(driver,report,'button',null,{x:1,y:2},'x'), error=>error===failure)
  assert.equal(count,1);assert.equal(report.nativeClickDiagnostics[0].phase,'finishClickTrace')
})
test('trace installation failure does not send input', async()=>{
  let count=0;const driver={evaluate:async()=>{throw Error('install')},point:async()=>count++}
  await assert.rejects(tracedNativePoint(driver,{},'button',null,{x:1,y:2},'x'),/install/);assert.equal(count,0)
})
test('passive capture records prevented dispatch, target identity and removes all listeners',async()=>{
  const listeners=[], removed=[], target={tagName:'BUTTON',id:'b',className:'',textContent:'Remove',isConnected:true,getAttribute:()=>null,getClientRects:()=>[{}],getBoundingClientRect:()=>({toJSON:()=>({x:1,y:2,width:20,height:20})}),contains:()=>false}
  global.window={};global.document={querySelectorAll:selector=>selector==='button'?[target]:[],addEventListener:(...args)=>listeners.push(args),removeEventListener:(...args)=>removed.push(args),activeElement:target}
  try {
    beginClickTrace('x','button',['Remove'],{x:11,y:12})
    assert.equal(listeners.length,10)
    const event={type:'click',target,isTrusted:true,clientX:11,clientY:12,defaultPrevented:false,cancelBubble:false,composedPath:()=>[target]}
    listeners.find(([type,,capture])=>type==='click'&&capture)[1](event)
    event.defaultPrevented=true;await Promise.resolve()
    const result=finishClickTrace('x')
    assert.equal(result.events[0].expectedTarget,true);assert.equal(result.events[0].afterDispatchDefaultPrevented,true)
    assert.equal(removed.length,10);assert.equal(window.__storyboardNativeClickTrace,undefined)
  }finally{delete global.window;delete global.document}
})
