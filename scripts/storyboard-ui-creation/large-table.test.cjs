'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { actualCaseStatus } = require('./case-status.cjs')
const { runLargeTableCases } = require('./large-table.cjs')
test('zero observations and invalid statuses never pass', () => {
  for (const rows of [[], undefined, [{ status: 'unknown' }]]) assert.equal(actualCaseStatus(rows), 'Blocked')
})
test('status preserves failures, blockers and wholly unrun stages', () => {
  assert.equal(actualCaseStatus([{status:'Passed'},{status:'Failed'}]), 'Failed')
  assert.equal(actualCaseStatus([{status:'Passed'},{status:'Blocked'}]), 'Blocked')
  assert.equal(actualCaseStatus([{status:'Unrun'}]), 'Unrun')
  assert.equal(actualCaseStatus([{status:'Passed'},{status:'Unrun'}]), 'Passed')
})
test('all dispatch includes the real large_table module, zero-case result uses fail-closed policy', () => {
  const source=fs.readFileSync(path.join(__dirname,'actual-app.cjs'),'utf8')
  assert.match(source, /\['large_table', 'runLargeTableCases'\]/)
  assert.match(source, /name === 'large_table' \? 'large-table.cjs'/)
  assert.match(source, /report.status = actualCaseStatus\(report.observations\)/)
  assert.match(source, /process.exitCode = report.status === 'Passed' \? 0 : 1/)
})
test('wrong profile is rejected before any driver interaction', async () => {
  let touched=false
  await assert.rejects(runLargeTableCases({driver:{useWindow(){touched=true}},config:{profile:'/isolated/a',temporary:'/isolated',output:'/evidence'},report:{runtime:{profile:'/production'}},assert}), /non-isolated/)
  assert.equal(touched,false)
})
test('fixture failure produces failed observations for both sizes, not fake passes', async () => {
  const report={runtime:{profile:'/isolated/a',windowId:1}}
  const driver={useWindow(){},evaluate:async()=>{throw Error('synthetic fixture failure')},capture:async()=>{}}
  const result=await runLargeTableCases({driver,config:{profile:'/isolated/a',temporary:'/isolated',output:'/evidence'},report,wait:()=>{},assert})
  assert.equal(result.cases.length,2)
  assert.ok(result.cases.every(x=>x.status==='Failed'))
  assert.equal(actualCaseStatus(report.observations),'Failed')
})
test('action lookup uses the same visible-enabled index space as electron-driver.find', () => {
  const vm=require('node:vm')
  const source=fs.readFileSync(path.join(__dirname,'large-table.cjs'),'utf8')
  const expression=source.match(/driver\.evaluate\((\(selector, names, partial\) => \{[\s\S]*?\n    \}), selector, names, partial\)/)?.[1]
  assert.ok(expression, 'Expected clickName evaluator')
  const node=(label, visible=true, disabled=false)=>({textContent:label,disabled,getClientRects:()=>visible?[{}]:[],getAttribute:()=>null})
  const nodes=[node('target',false),node('target',true,true),node('other'),node('target')]
  const lookup=vm.runInNewContext('('+expression+')',{document:{querySelectorAll:()=>nodes}})
  const result=lookup('button',['target'],false)
  assert.equal(result.index,1)
  // Exact filter/index contract read from electron-driver.cjs find().
  const driverElements=nodes.filter(e=>e.getClientRects().length && !e.disabled)
  assert.equal(driverElements[result.index],nodes[3])
})
test('1000-row fixture uses bounded two-row evaluations and stable unique command IDs', async () => {
  const { createLargeTableFixture }=require('./large-table.cjs')
  const batches=[], calls=[]
  const driver={async evaluate(fn,args){
    calls.push(args)
    if(args.before){
      batches.push(args)
      assert.ok(args.batchCount>=1 && args.batchCount<=2)
      assert.equal(args.commandId,'large-rows-unit-'+args.before.rowCount)
      return {bookId:'book',rowCount:args.before.rowCount+args.batchCount,structureRevision:args.before.structureRevision+1}
    }
    if(args.bookId) return {bookId:args.bookId,count:args.count}
    return {bookId:'book',rowCount:1,structureRevision:1}
  }}
  assert.deepEqual(await createLargeTableFixture(driver,1000,'unit'),{bookId:'book',count:1000})
  assert.equal(batches.length,500)
  assert.equal(calls.length,502)
  assert.equal(new Set(batches.map(x=>x.commandId)).size,500)
  assert.equal(batches.at(-1).batchCount,1)
})
test('unknown batch reply is never replayed or followed by another fixture', async () => {
  const report={runtime:{profile:'/isolated/a',windowId:1}}, calls=[]
  const driver={useWindow(){},capture:async()=>{},async evaluate(fn,args){
    calls.push(args)
    if(args.before) throw Error('Inspector timeout: Runtime.evaluate')
    return {bookId:'book',rowCount:1,structureRevision:1}
  }}
  await assert.rejects(runLargeTableCases({driver,config:{profile:'/isolated/a',temporary:'/isolated',output:'/evidence'},report,wait:()=>{},assert}),/Inspector timeout/)
  assert.equal(calls.length,2)
  assert.equal(calls.filter(x=>x.before).length,1)
  assert.equal(report.observations.length,1)
  assert.equal(report.observations[0].status,'Failed')
})
