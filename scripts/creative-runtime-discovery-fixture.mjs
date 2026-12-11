/** Test-only deterministic model choice: discover one exact capability through
 * an actual Main directory receipt, load its complete schema, then let the
 * caller emit its original action. It never executes a business operation. */
import { createHash } from 'node:crypto'
import { creativeScenarioReplies } from './creative-harness-e2e-scenario.mjs'

const text = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(item => item?.text ?? '').join('\n') : ''
const nativeModules = new Set(['canvas', 'chat', 'storyboard', 'director', 'animation', 'assets'])

export function createRuntimeDiscoveryFixture() {
  const inputs = new Map()
  return (body, call, toolName) => {
    const names = (body.tools ?? []).map(tool => tool.function?.name ?? tool.name)
    if (names.includes(toolName)) return undefined
    if (!names.includes('native_modules') || !names.includes('native_load_modules')) throw new Error(`discovery_fixture_discovery_unavailable:${toolName}`)
    const messages = body.messages ?? body.input ?? []
    const user = [...messages].reverse().find(message => message.role === 'user')
    const key = createHash('sha256').update(text(user?.content)).digest('hex')
    const state = inputs.get(key) ?? new Map(); inputs.set(key, state)
    const requested = state.get(toolName) ?? {}; state.set(toolName, requested)
    const replies = creativeScenarioReplies(body)
    const emit = (name, args) => {
      const selected = call(name, args)
      selected.function.arguments = JSON.stringify({ input: args })
      return selected
    }
    if (!requested.directoryCallId) {
      const selected = emit('native_modules', { query: toolName, limit: 50 })
      requested.directoryCallId = selected.id
      return selected
    }
    const receipt = replies.get(requested.directoryCallId)
    if (!receipt || receipt.state !== 'read' || receipt.error) throw new Error(`discovery_fixture_directory_receipt_invalid:${toolName}:${requested.directoryCallId}`)
    const descriptor = receipt.result?.items?.find(item => item.name === toolName)
    if (!descriptor?.schemaHash) throw new Error(`discovery_fixture_exact_capability_missing:${toolName}`)
    if (requested.loadCallId) {
      const loaded = replies.get(requested.loadCallId)
      if (!loaded || loaded.state !== 'read' || loaded.error || !loaded.result?.selectedToolNames?.includes(toolName)) throw new Error(`discovery_fixture_load_receipt_invalid:${toolName}:${requested.loadCallId}`)
    }
    const selected = emit('native_load_modules', { modules: nativeModules.has(descriptor.module) ? [descriptor.module] : [], toolNames: [toolName] })
    requested.loadCallId = selected.id
    return selected
  }
}
