'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { waitForReadyComposer, waitForAssistantSettings } = require('./creative-assistant-ux-package-layout.cjs')

function fixture(options = {}) {
  const state = { enabled: options.enabled ?? false, sessionId: 'selected-session', saves: 0, buttonReads: 0, readinessCalls: [] }
  const readiness = options.readiness ?? { canSubmit: true, model: { state: 'ready' }, runtime: { state: 'ready' }, run: { state: 'idle' } }
  const session = { id: 'selected-session', projectId: 'actual-parent-project', revision: 7, value: { lifecycle: 'active' } }
  const project = { id: session.projectId, revision: 3, value: { lifecycle: 'active' } }
  const t = {
    s: {
      page: { getByTestId: name => {
        assert.equal(name, 'creative-composer')
        return { getAttribute: async name => { assert.equal(name, 'data-session-id'); return state.sessionId } }
      } },
      snapshot: async () => ({ sessions: [session], projects: options.missingProject ? [] : [project] }),
    },
    api: async request => { state.readinessCalls.push(request); options.afterReadiness?.(state); return { result: readiness } },
    save: () => { state.saves++ },
  }
  const primary = { isEnabled: async () => { state.buttonReads++; return state.enabled }, isDisabled: async () => !state.enabled }
  return { t, primary, state, readiness, fact: {} }
}

test('waits for the same selected-session renderer after actual Main readiness, preserving the initially disabled observation', async () => {
  const f = fixture()
  const enabled = setTimeout(() => { f.state.enabled = true }, 10)
  try { await waitForReadyComposer(f.t, f.primary, f.fact) }
  finally { clearTimeout(enabled) }
  assert.equal(f.fact.status, 'Passed')
  assert.deepEqual(f.fact.buttonBefore, { enabled: false, disabled: true })
  assert.deepEqual(f.state.readinessCalls, [{ type: 'readiness', projectId: 'actual-parent-project', sessionId: 'selected-session' }])
  assert.equal(f.fact.session.projectId, 'actual-parent-project')
  assert.equal(f.fact.mainReadiness, f.readiness)
  assert.equal(f.fact.lastObservedSessionId, 'selected-session')
  assert.equal(Date.parse(f.fact.deadlineAt) - Date.parse(f.fact.waitStartedAt), 12000)
  assert(f.fact.waitElapsedMs >= 0 && f.fact.waitElapsedMs < 12000)
  assert(f.fact.elapsedMs >= f.fact.waitElapsedMs)
  assert.equal(f.state.saves, 1)
})

test('rejects actual Main blocked or non-ready model even if the renderer button is enabled', async () => {
  for (const readiness of [
    { canSubmit: false, model: { state: 'ready' }, blockers: [{ code: 'runtime_missing' }] },
    { canSubmit: true, model: { state: 'unsupported' }, blockers: [] },
  ]) {
    const f = fixture({ enabled: true, readiness })
    await assert.rejects(waitForReadyComposer(f.t, f.primary, f.fact), /Actual selected-session Main/u)
    assert.equal(f.fact.status, 'Failed')
    assert.deepEqual(f.fact.buttonBefore, { enabled: true, disabled: false })
    assert.equal(f.fact.mainReadiness, readiness)
    assert.equal(f.fact.waitStartedAt, null)
    assert.equal(f.fact.deadlineAt, null)
    assert.equal(f.fact.waitElapsedMs, 0)
    assert.equal(f.state.saves, 1)
  }
})

test('rejects an invalid snapshot parent without making a readiness or model configuration request', async () => {
  const f = fixture({ missingProject: true })
  await assert.rejects(waitForReadyComposer(f.t, f.primary, f.fact), /actual Main parent project/u)
  assert.equal(f.fact.status, 'Failed')
  assert.equal(f.state.readinessCalls.length, 0)
  assert.equal(f.state.saves, 1)
})

test('cannot satisfy the enabled wait with a different selected session', async () => {
  const f = fixture({ enabled: true, afterReadiness: state => { state.sessionId = 'other-session' } })
  await assert.rejects(waitForReadyComposer(f.t, f.primary, f.fact), /must retain the same selected session/u)
  assert.equal(f.fact.status, 'Failed')
  assert.equal(f.fact.lastObservedSessionId, 'other-session')
  assert.equal(f.fact.session.id, 'selected-session')
  assert.equal(f.state.saves, 1)
})

test('retains an explicit twelve-second deadline and fails when the same-session renderer never enables', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const f = fixture()
  const outcome = waitForReadyComposer(f.t, f.primary, f.fact).then(() => null, error => error)
  await new Promise(setImmediate)
  for (let elapsed = 0; elapsed < 12000; elapsed += 100) {
    context.mock.timers.tick(100)
    await new Promise(setImmediate)
  }
  const error = await outcome
  assert.match(error.message, /Timeout: same selected-session composer enabled/u)
  assert.equal(f.fact.status, 'Failed')
  assert.equal(f.fact.timeoutMs, 12000)
  assert.equal(f.fact.waitElapsedMs, 12000)
  assert.equal(Date.parse(f.fact.deadlineAt) - Date.parse(f.fact.waitStartedAt), 12000)
  assert.equal(f.fact.mainReadiness.canSubmit, true)
  assert.equal(f.fact.mainReadiness.model.state, 'ready')
  assert.equal(f.state.saves, 1)
})

test('assistant capture waits for actual selected panel and completed models before animation settle', async () => {
  const loading = { selectedSection: 'assistant', panelVisible: true, panelHeading: 'Creative Assistant', modelState: 'loading', modelLabel: 'Loading models…', modelDisabled: true }
  const completed = { ...loading, modelState: 'ready', modelLabel: 'Actual configured model', modelDisabled: false, runtimeState: 'ready' }
  let current = { ...loading, selectedSection: 'general' }, settled = 0, saves = 0
  const t = { s: { page: { evaluate: async () => current } }, save: () => { saves++ } }, fact = {}
  const update = setTimeout(() => { current = completed }, 10)
  try { await waitForAssistantSettings(t, async () => { assert.equal(current, completed); settled++ }, fact) }
  finally { clearTimeout(update) }
  assert.equal(fact.status, 'Passed'); assert.equal(fact.before.selectedSection, 'general'); assert.equal(fact.before.modelState, 'loading')
  assert.deepEqual(fact.settled, completed); assert.equal(settled, 1); assert.equal(saves, 1); assert.equal(fact.timeoutMs, 12000)
})

test('assistant capture preserves a completed unavailable model state without pretending readiness', async () => {
  const actual = { selectedSection: 'assistant', panelVisible: true, panelHeading: '创作助手', modelState: 'failed', modelLabel: '模型暂不可用', modelDisabled: true, runtimeState: 'missing' }
  const fact = {}, t = { s: { page: { evaluate: async () => actual } }, save() {} }
  await waitForAssistantSettings(t, async () => {}, fact)
  assert.equal(fact.status, 'Passed'); assert.equal(fact.settled.modelState, 'failed'); assert.equal(fact.settled.modelDisabled, true); assert.equal(fact.settled.runtimeState, 'missing')
})

test('assistant capture rejects a mismatched selection that reappears after settling', async () => {
  let current = { selectedSection: 'assistant', panelVisible: true, panelHeading: 'Creative Assistant', modelState: 'ready', modelLabel: 'Actual model', modelDisabled: false }
  const fact = {}, t = { s: { page: { evaluate: async () => current } }, save() {} }
  await assert.rejects(waitForAssistantSettings(t, async () => { current = { ...current, selectedSection: 'general' } }, fact), /matching navigation/u)
  assert.equal(fact.status, 'Failed'); assert.equal(fact.settled.selectedSection, 'general')
})
