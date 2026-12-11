'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const native = require('./creative-native-tools-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const anchor = page => page.locator('.creative-messages').evaluate(node => {
  const box = node.getBoundingClientRect(), first = [...node.querySelectorAll('[data-message-id]')].find(row => row.getBoundingClientRect().bottom > box.top + 2)
  return { id: first?.dataset.messageId, offset: first ? first.getBoundingClientRect().top - box.top : null, top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }
})
const frames = page => page.evaluate(async () => { for (let i = 0; i < 8; i++) await new Promise(done => requestAnimationFrame(done)) })

async function run(t) {
  const p = t.s.page, file = path.join(t.output, 'history-pagination-checkpoint.json')
  await native.policy(t, 'automatic')
  let state
  if (fs.existsSync(file)) state = JSON.parse(fs.readFileSync(file, 'utf8'))
  else {
    await ui.selectConversation(t, t.identity.sessionId)
    const before = (await t.s.snapshot()).sessions.map(row => row.id)
    await t.s.click(p.getByRole('button', { name: rx('新会话', 'New chat'), exact: true }).first(), 'create actual isolated history conversation')
    const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !before.includes(row.id) && row.value.role === 'primary'), 'new history owner')
    state = { status: 'Unrun', sessionId: session.id, projectId: session.projectId, turns: [], boundary: 'Actual composer sends ordinary text to the existing local deterministic model through the fixed official runtime. Every history row comes from production admission and actual model response; no store or DOM seeding.' }
    fs.writeFileSync(file, JSON.stringify(state, null, 2))
  }
  await ui.selectConversation(t, state.sessionId)
  const readiness = async () => (await t.api({ type: 'readiness', sessionId: state.sessionId })).result
  const save = () => fs.writeFileSync(file, JSON.stringify(state, null, 2))
  await t.check('L06-eighth-actual-history-pagination-retains-reading-anchor', async () => {
    for (let index = state.turns.length; index < 53; index++) {
      const marker = `UX_TEXT R2_ACTUAL_HISTORY_${index}`, before = (await t.s.snapshot()).sessions.find(row => row.id === state.sessionId).value.messages.filter(row => row.role === 'user').map(row => row.turnId)
      await p.getByRole('textbox', { name: rx('创作需求', 'Creative request'), exact: true }).fill(marker + ' Discuss the product script. Do not save or create native work.')
      await t.s.click(p.getByRole('button', { name: rx('发送', 'Send'), exact: true }), 'admit actual ordinary text history ' + index)
      const input = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === state.sessionId).value.messages.find(row => row.role === 'user' && !before.includes(row.turnId)), 'original history input identity')
      state.turns.push({ index, marker, turnId: input.turnId, state: 'admitted' }); save()
      await waitFor(async () => { const value = await readiness(); if (['failed', 'failed_before_submit', 'reconciliation_required'].includes(value.run.state)) throw Error(JSON.stringify(value.run)); return value.run.turnId === input.turnId && value.run.state === 'completed' }, 'original history reply ' + index, 60000)
      state.turns.at(-1).state = 'completed'; save()
    }
    // Force a real unmount/remount. The public snapshot only injects its latest
    // bounded page; earlier messages must be fetched through the actual UI.
    await p.reload({ waitUntil: 'domcontentloaded' }); await ui.selectConversation(t, state.sessionId)
    const earlier = p.getByRole('button', { name: rx('加载更早消息', 'Load earlier messages'), exact: true })
    await earlier.waitFor()
    const messages = p.locator('.creative-messages')
    await messages.hover(); await p.mouse.wheel(0, -100000)
    await waitFor(async () => messages.evaluate(node => node.scrollTop < 1), 'real human wheel reaches the visible history-page control')
    await frames(p)
    const before = await anchor(p), idsBefore = await messages.locator('[data-message-id]').evaluateAll(nodes => nodes.map(node => node.dataset.messageId))
    assert(before.id && before.maximum - before.top > 60)
    await t.s.click(earlier, 'prepend the actual older production message page')
    await waitFor(async () => (await messages.locator('[data-message-id]').count()) > idsBefore.length, 'older real message page inserted')
    await frames(p)
    const after = await anchor(p), idsAfter = await messages.locator('[data-message-id]').evaluateAll(nodes => nodes.map(node => node.dataset.messageId))
    // The older-page control can disappear when the last page is inserted. A
    // newly prepended message tail may then occupy its former viewport space,
    // while the reader's original message remains at the exact saved offset.
    // First-visible is useful diagnostic data; the invariant belongs to the
    // original message identity, rather than whichever row now intersects top.
    const afterExact = await messages.evaluate((node, id) => {
      const box = node.getBoundingClientRect(), matches = [...node.querySelectorAll('[data-message-id]')].filter(row => row.dataset.messageId === id), row = matches[0]
      return { id, count: matches.length, offset: row ? row.getBoundingClientRect().top - box.top : null, top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }
    }, before.id)
    fs.writeFileSync(path.join(t.output, `history-pagination-observation-${Date.now()}.json`), JSON.stringify({ before, after, afterExact, idsBefore, idsAfter, setup: 'Real wheel at scrollTop0; Load earlier is already visible before capture. The exact original message offset is authoritative; first-visible can change when the page control disappears and an older message tail becomes visible.' }, null, 2))
    assert.equal(afterExact.count, 1, 'The exact original reading message remains present once.')
    assert(afterExact.offset !== null && Math.abs(afterExact.offset - before.offset) < 4, JSON.stringify({ before, after, afterExact }))
    assert.equal(new Set(idsBefore).size, idsBefore.length)
    assert.equal(new Set(idsAfter).size, idsAfter.length)
    assert(idsBefore.every(id => idsAfter.includes(id)))
    await t.capture('r2-eighth-history-page-original-message-anchor')
    state.status = 'Passed'; state.before = before; state.after = after; state.afterExact = afterExact; state.messageCounts = { before: idsBefore.length, after: idsAfter.length }; save()
    return { ...state, originalTurns: state.turns.length, duplicateRows: 0, models: 'existing deterministic fixture', realModel: 'Unrun' }
  })
  return t
}
module.exports = { run }
