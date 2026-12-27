'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')
async function provider(report) {
  const { startCreativeHarnessFixture } = await import('../creative-harness-fixture.mjs')
  const { creativeScenarioReplies } = await import('../creative-harness-e2e-scenario.mjs')
  const turns = report.agentTurns = []
  const sent = new Map()
  return startCreativeHarnessFixture({host:'127.0.0.1',delayMs:0,scenario:{
    finalText: ({body}) => JSON.stringify(body.tools).includes('harness_delegate')
      ? 'Plan: three shots, check the rehearsal on shot two, confirm the two-second intro, select candidates and edit. Await video approval.'
      : 'Check the native batch receipt. No generation submitted.',
    selectCalls({body,tools,userText,call}) {
      const names = tools.map(t=>t.function?.name ?? t.name).sort(), name=names[0]
      const turn={names};turns.push(turn)
      assert.equal(body.model,'fixture-agent')
      assert.equal(names.length,1)
      assert(['harness_delegate','canvas_bind_shots'].includes(name))
      if (name==='canvas_bind_shots') assert(!/assetId|runId|artifactId|bookId|rowId|modelConfigId|contentIdentity/.test(userText))
      if (sent.has(name)) {
        const receipt=creativeScenarioReplies(body).get(sent.get(name).id)
        turn.receipt=receipt
        assert(receipt && !receipt.error)
        return []
      }
      const args=name==='harness_delegate' ? {role:'canvas',objective:'Bind the approved storyboard rows; no generation.',
        targetRefs:[userText.match(/Target board: ([\w-]+)/)?.[1]]} : JSON.parse(userText.match(/\{"workflowId":"[^"]+","expectedGraphRevision":\d+\}/)[0])
      if (args.targetRefs) assert(args.targetRefs[0])
      const action=call(name,args); sent.set(name,action);turn.emit=name
      return [action]
    }
  }})
}
async function bind(creative,scope,trace,command) {
  const settings=await creative({type:'settings'})
  await creative({type:'saveSettings',operationId:randomUUID(),expectedRevision:settings.revision,
    settings:{...settings.settings,modelId:'fixture-agent',reviewPolicy:'automatic'}})
  const submit=()=>creative({type:'storyboardPlan',...scope,action:'delegate',command,language:'en'})
  const turn=trace.delegation=await submit();assert(turn.accepted)
  assert.deepEqual(await submit(),turn)
  await wait(async()=>{
    const workers=(await creative({type:'canvasWorker',action:'list',...scope})).workers
    trace.workers=workers
    assert(workers.length<=1)
    return workers[0]?.state==='succeeded' && workers[0].batch?.storyboardGroup
  },'one published storyboard worker batch',60000)
  const group=trace.bound=trace.workers[0].batch.storyboardGroup
  assert.equal(group.graphRevision,command.expectedGraphRevision+1)
  assert.equal(group.edgeIds.length,7);assert.equal(group.nodeIds.length,3)
  assert.deepEqual(await submit(),turn)
  return group.nodeIds
}
module.exports={provider,bind}
