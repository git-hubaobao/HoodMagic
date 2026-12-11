'use strict'

// Observe only original, already-settled inputs. No new input, tool or verdict.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { selectConversation } = require('./creative-assistant-autonomy-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const sha = value => createHash('sha256').update(value).digest('hex')

async function run(t, { partial, unknown }) {
  const dbFile = path.join(t.media.profile, 'video-tool/generation-storage/generation-runtime.sqlite')
  const read = id => { const db = new DatabaseSync(dbFile, {readOnly:true}); try { const row=db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE id=?').get(id); assert(row); return {...row,value:JSON.parse(row.value_json),sha256:sha(row.value_json)} } finally {db.close()} }
  const before = { partial:read(partial.turnId), unknown:read(unknown.turnId) }
  assert.equal(before.partial.value.phase,'failed')
  assert(before.partial.value.internalStopOperationId)
  assert.equal(before.unknown.value.phase,'reconciliation_required')
  await t.check('S06-P-original-failure-partial-success-and-unknown-activities-retained',async()=>{
    await selectConversation(t,partial.sessionId)
    const activity=t.s.page.locator(`.creative-turn-activity[data-turn-id="${partial.turnId}"]`)
    await activity.waitFor()
    assert.equal(await activity.getAttribute('data-activity-state'),'failed')
    assert.equal(await activity.getAttribute('data-execution-dynamic'),'false')
    if(await activity.getAttribute('open')===null) await t.s.click(activity.locator(':scope > summary'),'expand original failed input and retained successful operations')
    await activity.locator('.creative-execution-receipts > summary').first().waitFor()
    for(const details of await activity.locator('.creative-execution-receipts').all()) if(await details.getAttribute('open')===null) await t.s.click(details.locator(':scope > summary'),'open original operation receipt group')
    const receipts=await waitFor(async()=>{const rows=await activity.locator('.creative-activity').evaluateAll(ns=>ns.map(n=>({partId:n.dataset.partId,tool:n.dataset.toolId,turnId:n.dataset.turnId})));return rows.length===9&&rows},'all nine original receipts remain reachable after known input failure',10000)
    assert.equal(new Set(receipts.map(r=>r.partId)).size,9)
    assert.equal(receipts.filter(r=>r.tool==='project_document').length,6)
    assert(receipts.every(r=>r.turnId===partial.turnId))
    const native=(await t.s.snapshot()).documents.find(r=>r.id===partial.documentId)
    assert(native&&native.revision===6)
    assert.equal(native.value.text,partial.text)
    await t.capture('r2-eighth-original-failed-input-successful-receipts-retained')
    const partialText=await activity.innerText()
    await selectConversation(t,unknown.sessionId)
    const unknownActivity=t.s.page.locator(`.creative-turn-activity[data-turn-id="${unknown.turnId}"]`)
    await unknownActivity.waitFor()
    await waitFor(async()=>await unknownActivity.getAttribute('data-activity-state')==='reconciliation_required','selected original session authoritative readiness reaches its real activity',10000)
    const unknownUi={state:await unknownActivity.getAttribute('data-activity-state'),phase:await unknownActivity.getAttribute('data-execution-phase'),dynamic:await unknownActivity.getAttribute('data-execution-dynamic'),text:await unknownActivity.innerText()}
    assert.equal(unknownUi.state,'reconciliation_required')
    assert.equal(unknownUi.dynamic,'false')
    assert.match(unknownUi.text,/未知|unknown|核对|review/iu)
    const readiness=(await t.api({type:'readiness',sessionId:unknown.sessionId})).result
    assert.equal(readiness.canSubmit,false)
    const queue=(await t.api({type:'inputQueue',sessionId:unknown.sessionId,includeWithdrawn:true})).result
    assert(queue.some(row=>row.operationId===unknown.queuedId))
    await t.capture('r2-eighth-original-unknown-input-activity-still-visible')
    const after={partial:read(partial.turnId),unknown:read(unknown.turnId)}
    assert.deepEqual(after,before)
    const proof={status:'Passed',partial,unknown,receipts,partialText,native,unknownUi,readiness,queue,before,after,packageIdentity:t.report.packageIdentity,originalNeverResubmitted:true,
      boundary:'Actual P only. Original failed input retains six successful native saves and three schema receipts, grouped into eight visible steps with all nine originals reachable. A distinct existing original unknown input and its FIFO remain visible and blocked. No new send, Queue, tool, verdict, SDK identity, native write or gate release. The scenarios need not be a single group; no response-loss or unknown-native-target claim.'}
    const file=path.join(t.output,'retained-original-activity-proof.json')
    fs.writeFileSync(file,JSON.stringify(proof,null,2),{flag:'wx'})
    return {proof:file,...proof}
  })
  return t
}

module.exports={run}
