import assert from 'node:assert/strict'
import { creativeScenarioReplies } from '../../creative-harness-e2e-scenario.mjs'
import { createRuntimeDiscoveryFixture } from '../../creative-runtime-discovery-fixture.mjs'

export const input = '用 Chat 生成一张黑色柴犬头像'
export const prompt = '黑色柴犬头像，正面居中构图，暖米色纯色背景，耳朵完整，适合圆形头像裁切。'
export const unsupportedSize = '128x128'
const goal = {
  purpose: 'goal_proposal', intent: 'native',
  slots: [{ id: 'finished-image', kind: 'image_task', source: 'created' }],
  requirements: [
    { id: 'finished-task', kind: 'task_terminal', sourceSlot: 'finished-image' },
    { id: 'finished-original', kind: 'originals', sourceSlot: 'finished-image', count: 1 },
  ],
}

// These are scripted model decisions. No receipt, task, artifact, or UI is synthesized here.
export function makeScenario({ baseline = false } = {}) {
  let state
  return {
    begin(failsPreflight) {
      state = { failsPreflight, receipts: [], discover: createRuntimeDiscoveryFixture(), submitted: false, collections: 0 }
      return state
    },
    selectCalls({ body, call, tools, userText }) {
      if (tools.some(tool => (tool.function?.name ?? tool.name) === 'hoodmagic_capability_probe')) return []
      assert(state && userText.includes(input), 'Unexpected scripted model input')
      const resumed = userText.includes('"source":{"kind":"continuation","inputOperationId"')
      const emit = (tool, args) => {
        const discover = state.discover(body, call, tool)
        if (discover) return [discover]
        const wire = call(tool, args)
        wire.function.arguments = JSON.stringify({ input: args })
        state.pending = { id: wire.id, tool }
        return [wire]
      }
      if (state.pending) {
        const { id, tool } = state.pending
        const receipt = creativeScenarioReplies(body).get(id)
        assert(receipt, `Missing Main receipt for ${tool}`)
        state.receipts.push({ tool, receipt })
        state.pending = undefined
        if (tool === 'project_create_task') {
          state.workspaceItemId = receipt.result?.workspaceItemId
          assert(state.workspaceItemId, 'Main did not create a native Chat')
        }
        if (tool === 'chat_image_generate') {
          state.submitted = true
          state.sourceOperationId = receipt.operationId
          state.taskId = receipt.result?.taskId
          if (receipt.error || receipt.effect === 'none' || !state.taskId) state.rejected = receipt
          else assert.equal(receipt.state, 'accepted', 'Expected admission, not verified completion')
        }
        if (tool === 'delivery_collect') {
          state.collections++
          const proof = receipt.result?.proofs?.find(candidate => candidate.state === 'completed' && candidate.originals?.length)
          if (receipt.state === 'completed' && proof) state.proof = proof
          else if (receipt.error || ['outcome_unknown', 'failed'].includes(receipt.state) || state.collections >= 4) state.collectRejected = true
        }
        if (tool === 'native_goal_read') state.readGoal = true
      }
      if (state.proof) return state.readGoal ? [] : emit('native_goal_read', {})
      if (state.rejected || state.collectRejected) return [] // Never repair/replay this negative operation.
      if (state.submitted) {
        // First let Main place the original operation into durable continuation.
        if (!resumed) return []
        return emit('delivery_collect', { sourceOperationId: state.sourceOperationId })
      }
      if (!state.receipts.some(item => item.tool === 'native_goal_propose')) return emit('native_goal_propose', goal)
      if (!state.workspaceItemId) return emit('project_create_task', { kind: 'chat', title: state.failsPreflight ? '头像预检失败 · isolated' : '黑色柴犬头像 · isolated' })
      return emit('chat_image_generate', { workspaceItemId: state.workspaceItemId, request: {
        prompt, count: 1, ...(state.failsPreflight ? { size: unsupportedSize } : {}),
      } })
    },
    finalText() {
      // The negative reply can relay Main's real localized reason, never invent it.
      const issue = baseline && state?.rejected?.diagnostics?.find(item => item.path === '$.request.size')
      if (state?.rejected) return ['本轮没有生成图片。', issue?.messageZh].filter(Boolean).join(' ')
      return '这轮请求的结果见本条回复。'
    },
  }
}
