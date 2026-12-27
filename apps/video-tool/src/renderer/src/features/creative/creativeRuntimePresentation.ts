import type { CreativeAssistantError, CreativeConversationEvent, CreativeReadiness, CreativeRunState } from '../../../../shared/creative/contracts'
import { readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import { creativeActivityIsRead, creativeRunStatusLabel, creativeToolActionLabel } from './creativeActivityLabel'

const sameError = (left: CreativeAssistantError, right: CreativeAssistantError) => left.scope === right.scope && left.code === right.code && left.messageZh === right.messageZh && left.messageEn === right.messageEn

export function creativeSetupErrors(readiness: CreativeReadiness): readonly CreativeAssistantError[] {
  const errors = [...(readiness.runtime.error ? [readiness.runtime.error] : []), ...readiness.blockers.filter(error => error.scope === 'runtime' || error.scope === 'model')]
  return errors.filter((error, index) => !errors.slice(0, index).some(previous => sameError(previous, error)))
}

/** A setup card can own only the exact safe runtime error it actually renders. */
export function creativeReadinessOwnsRuntimeError(cause: unknown, readiness: CreativeReadiness | undefined): boolean {
  const error = readCreativeBridgeError(cause)
  return !!readiness && error?.scope === 'runtime' && creativeSetupErrors(readiness).some(candidate => sameError(error, candidate))
}

export function creativeRuntimeStateLabel(state: CreativeReadiness['runtime']['state'] | undefined, language: 'zh' | 'en'): string {
  const values = {
    checking: ['正在检查助手环境', 'Checking assistant environment'], missing: ['需要安装助手环境', 'Install the assistant environment'],
    installing: ['正在准备助手环境', 'Preparing assistant environment'], ready: ['助手环境已准备好', 'Assistant environment ready'],
    corrupt: ['助手环境需要修复', 'Assistant environment needs repair'], unsupported: ['此系统暂不支持助手环境', 'Assistant environment is unsupported on this system'],
    failed: ['助手环境准备失败', 'Assistant environment setup failed'],
  } as const
  return values[state ?? 'checking'][language === 'zh' ? 0 : 1]
}

export function creativeRuntimePhaseLabel(phase: string | undefined, language: 'zh' | 'en'): string | undefined {
  const values: Record<string, readonly [string, string]> = {
    preparing: ['准备中', 'Preparing'], downloading: ['下载中', 'Downloading'], verifying: ['校验中', 'Verifying'],
    extracting: ['正在准备文件', 'Preparing files'], installing: ['安装中', 'Installing'], ready: ['完成', 'Complete'], complete: ['完成', 'Complete'],
  }
  return phase ? values[phase]?.[language === 'zh' ? 0 : 1] : undefined
}

export function creativeRuntimeCanUpdate(runtime: CreativeReadiness['runtime'] | undefined): boolean {
  return runtime?.state === 'ready' && runtime.updateAvailable === true && !!runtime.installedVersion && runtime.installedVersion !== (runtime.compatibleVersion ?? runtime.version)
}

export type CreativeTurnExecution = Readonly<{
  sessionId: string; turnId: string; state: CreativeRunState
  outcome?: 'stopped' | 'failed'; waitingReason?: 'approval' | 'decision'; error?: CreativeAssistantError
  /** The last confirmed facts remain visible, with motion suspended while the
   * owning session catches up from its original sequence. */
  synchronizing?: boolean
  /** Empty is authoritative: previous unknown outcomes remain in history but
   * no longer block this scope. Missing keeps conservative legacy behavior. */
  unresolvedOperationIds?: readonly string[]
}>

const unresolvedRunStates = new Set<CreativeRunState>(['interrupted', 'reconciliation_required'])
const dynamicRunStates = new Set<CreativeRunState>(['submitting', 'running', 'waiting_tool', 'waiting_media', 'stopping'])

/** A final successful response cannot resolve an earlier unknown operation. */
export function creativeTurnActivityState(tools: readonly CreativeConversationEvent[], status?: CreativeConversationEvent): CreativeRunState {
  const states = [...tools.map(tool => tool.state), status?.state].filter((state): state is CreativeRunState => !!state)
  return states.find(state => unresolvedRunStates.has(state))
    ?? states.find(state => state === 'failed')
    ?? (status?.state === 'completed' ? 'completed' : undefined)
    ?? states.find(state => state === 'failed_before_submit')
    ?? (status?.state && !['idle', 'completed'].includes(status.state) ? status.state : undefined)
    ?? states.find(state => dynamicRunStates.has(state))
    ?? states.find(state => state === 'waiting_user' || state === 'paused' || state === 'queued')
    ?? 'completed'
}

/** Facts from another session/turn never affect the current activity. Paused
 * alone is not evidence of a completed stop, and a tool receipt is not delivery. */
export function creativeTurnExecutionPresentation(input: Readonly<{
  tools: readonly CreativeConversationEvent[]; status?: CreativeConversationEvent | undefined; execution?: CreativeTurnExecution | undefined
  sessionId: string; turnId: string; language: 'zh' | 'en'
}>) {
  const { sessionId, turnId, language } = input
  const inScope = (event: Readonly<{ sessionId: string; turnId: string }>) => event.sessionId === sessionId && event.turnId === turnId
  const tools = input.tools.filter(inScope).sort((a, b) => a.sequence - b.sequence)
  const status = input.status && inScope(input.status) ? input.status : undefined
  const execution = input.execution && inScope(input.execution) ? input.execution : undefined
  const unknownIds = execution?.unresolvedOperationIds
  const stateTools = unknownIds ? tools.filter(tool => {
    if (!tool.state || !unresolvedRunStates.has(tool.state)) return true
    const operationId = 'operationId' in tool && typeof tool.operationId === 'string' ? tool.operationId : tool.partId
    return !!operationId && unknownIds.includes(operationId)
  }) : tools
  const stateStatus = unknownIds && status?.state && unresolvedRunStates.has(status.state) ? undefined : status
  const legacyState = creativeTurnActivityState(stateTools, stateStatus)
  const state = unresolvedRunStates.has(legacyState) ? legacyState
    : execution && execution.state !== 'idle' ? execution.state : legacyState
  const outcome = unresolvedRunStates.has(state) ? undefined : execution?.outcome ?? (state === 'paused' && status?.state === 'paused' ? status.outcome : undefined)
  const phase = outcome ?? (state === 'waiting_user' ? execution?.waitingReason ?? 'waiting_user' : state)
  const dynamic = dynamicRunStates.has(state) && !outcome && !execution?.synchronizing
  const label = execution?.synchronizing ? language === 'zh' ? '正在同步 · 最近已知状态' : 'Synchronizing · Last confirmed state'
    : phase === 'stopped' ? language === 'zh' ? '已停止' : 'Stopped'
    : phase === 'completed' ? language === 'zh' ? '已结束' : 'Ended'
    : phase === 'approval' ? language === 'zh' ? '等待审核' : 'Waiting for review'
    : phase === 'decision' ? language === 'zh' ? '等待你的决定' : 'Waiting for your decision'
    : creativeRunStatusLabel(phase as CreativeRunState, language)
  const current = [...tools].reverse().find(tool => tool.state === state)
    ?? (execution && dynamic && !['waiting_media', 'stopping'].includes(state) ? undefined : tools.at(-1))
  const currentAction = current ? [creativeToolActionLabel(current, language), current.activity?.object?.[language]].filter(Boolean).join(' · ')
    : (language === 'zh' ? status?.messageZh : status?.messageEn) ?? status?.text
      ?? (state === 'running' ? language === 'zh' ? '正在处理你的请求' : 'Processing your request' : label)
  return {
    tools, status, execution, state, phase, label, dynamic,
    action: state === 'completed' && !outcome ? undefined : currentAction,
    error: execution?.error,
    unsubmitted: tools.filter(tool => tool.state === 'failed_before_submit').length,
    failed: tools.filter(tool => tool.state === 'failed').length,
  }
}

export type CreativeActivityStep = Readonly<{
  key: string; events: readonly CreativeConversationEvent[]; latest: CreativeConversationEvent
}>

/** Only identical, consecutive, successful reads coalesce. Writes, failures and
 * unknown results retain individual steps; every receipt remains in its group. */
export function creativeActivitySteps(tools: readonly CreativeConversationEvent[]): readonly CreativeActivityStep[] {
  const steps: { key: string; events: CreativeConversationEvent[]; latest: CreativeConversationEvent }[] = []
  const readKey = (event: CreativeConversationEvent) => JSON.stringify([event.tool, event.activity?.action, event.activity?.object, event.activity?.detail])
  for (const event of tools) {
    const previous = steps.at(-1)
    if (previous && event.state === 'completed' && previous.latest.state === 'completed' && creativeActivityIsRead(event) && creativeActivityIsRead(previous.latest) && readKey(previous.latest) === readKey(event)) {
      previous.events.push(event); previous.latest = event
    } else steps.push({ key: `${event.sessionId}:${event.turnId}:${event.partId ?? event.sequence}`, events: [event], latest: event })
  }
  return steps
}

export function creativeVisibleActivitySteps(steps: readonly CreativeActivityStep[], recentLimit = 8) {
  const earlier: CreativeActivityStep[] = [], visible: CreativeActivityStep[] = []
  steps.forEach((step, index) => {
    // Attention states cannot disappear inside the older successful history.
    if (index >= steps.length - recentLimit || step.latest.state && step.latest.state !== 'completed') visible.push(step)
    else earlier.push(step)
  })
  return { earlier, visible }
}

/** The latest scoped tool facts can explain the delivery even after the reply
 * ends. Do not translate run success, a container or a task ID into delivery. */
export function creativeReplyDeliveryFeedback(tools: readonly CreativeConversationEvent[], hasChatImage: boolean, language: 'zh' | 'en') {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const latest = (tool: string) => tools.reduce<CreativeConversationEvent | undefined>((previous, event) =>
    event.tool === tool && (!previous || event.sequence > previous.sequence) ? event : previous, undefined)
  const image = latest('chat_image_generate')
  const checked = latest('native_delivery_check')
  const message = (event: CreativeConversationEvent) => {
    const summary = language === 'zh' ? event.messageZh : event.messageEn
    return event.activity?.result?.[language] || (summary !== event.activity?.action[language] ? summary : undefined)
  }
  if (!hasChatImage && image?.state === 'failed_before_submit')
    return { label: message(image) || c('未提交图片生成。', 'Image generation was not submitted.'), severity: 'error', compactTasks: true } as const
  if (!hasChatImage && image?.state === 'failed')
    return { label: message(image) || c('图片生成失败。', 'Image generation failed.'), severity: 'error', compactTasks: true } as const
  if (!hasChatImage && image?.state && unresolvedRunStates.has(image.state))
    return { label: c('图片执行结果待核对。', 'Image outcome requires reconciliation.'), severity: 'warning', compactTasks: true } as const
  if (!hasChatImage && image?.state === 'waiting_media')
    return { label: c('正在生成图片，尚无可用原图。', 'Generating image; no original available yet.'), severity: 'neutral', compactTasks: true } as const
  // Main supplies the localized content check. Keep its actual qualification;
  // a per-task original count cannot speak for the root goal.
  const deliveryDetail = checked && checked.state !== 'completed' ? message(checked) : undefined
  if (deliveryDetail) return { label: deliveryDetail, severity: 'neutral', compactTasks: !!image && !hasChatImage } as const
  // The assistant can finish writing before the scheduler settles. Main's
  // per-work final summaries supersede progress without rewriting the transcript.
  const tasks = new Map<string, CreativeConversationEvent>()
  for (const event of tools) {
    if (event.tool !== 'harness_delegate' || !event.partId) continue
    const previous = tasks.get(event.partId)
    if (!previous || previous.sequence < event.sequence) tasks.set(event.partId, event)
  }
  if (tasks.size) {
    const results = [...tasks.values()]
    const unknown = results.some(t => t.state && unresolvedRunStates.has(t.state))
    if (unknown) return { label: c('子任务结果待核对，请先查看原任务。', 'Check the original subtask before retrying.'), severity: 'warning', compactTasks: false } as const
    const failed = results.find(t => t.state === 'failed' && t.final && !t.activity)
    if (failed) return { label: message(failed) || c('子任务未完成，请查看任务面板。', 'A subtask failed. Check the task panel.'), severity: 'error', compactTasks: false } as const
    if (results.every(t => t.state === 'completed' && t.final && !t.activity)) {
      const label = tasks.size === 1 ? message(results[0]!) : undefined
      return { label: label || c(`已有 ${tasks.size} 个子任务通过交付检查。`, `${tasks.size} subtask deliveries verified.`), severity: 'neutral', compactTasks: false } as const
    }
  }
  // Review and stop controls already belong to the original turn. Keep the
  // workspace shell available on demand, without adding a second prompt.
  return image && !hasChatImage ? { label: undefined, severity: 'neutral', compactTasks: true } as const : undefined
}
