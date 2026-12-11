import {
  parseGetWorkflowRuntimeSnapshotRequest,
  parseReadWorkflowEventsRequest,
  parseSubscribeWorkflowEventsRequest,
  parseUnsubscribeWorkflowEventsRequest,
  parseUnsubscribeWorkflowEventsResponse,
  parseWorkflowEventBatch,
  WORKFLOW_RUNTIME_IPC_CHANNELS,
} from '../../shared/ipc/workflowRuntime'
import type { WorkflowRuntimeSenderFrame, WorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'
import type { WorkflowRuntimeBatchSender, WorkflowRuntimeSubscriptionHub } from './WorkflowRuntimeSubscriptionHub'

export type WorkflowRuntimeIpcSender = Readonly<{
  id: number
  mainFrame?: WorkflowRuntimeSenderFrame
  isDestroyed: () => boolean
  send: (channel: string, value: unknown) => void
  once: (event: 'destroyed', listener: () => void) => void
  removeListener: (event: 'destroyed', listener: () => void) => void
}>

export type WorkflowRuntimeIpcEvent = Readonly<{
  sender: WorkflowRuntimeIpcSender
  senderFrame?: WorkflowRuntimeSenderFrame
}>

export type WorkflowRuntimeIpcHandler = (event: WorkflowRuntimeIpcEvent, ...args: unknown[]) => unknown

export type WorkflowRuntimeIpcRegistrar = Readonly<{
  handle: (channel: string, handler: WorkflowRuntimeIpcHandler) => void
  removeHandler?: (channel: string) => void
}>

export type WorkflowRuntimeIpcRegistration = Readonly<{
  dispose: () => void
}>

type TrackedSender = {
  readonly sender: WorkflowRuntimeIpcSender
  readonly senderId: string
  readonly onDestroyed: () => void
}

const channels = Object.freeze([
  WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot,
  WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents,
  WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents,
  WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents,
])

const singleArgument = (args: readonly unknown[]): unknown => {
  if (args.length !== 1) {
    throw new TypeError('Workflow runtime IPC handlers require exactly one argument.')
  }
  return args[0]
}

const senderIdentity = (sender: WorkflowRuntimeIpcSender): string => {
  if (!Number.isSafeInteger(sender.id) || sender.id < 0) {
    throw new TypeError('Workflow runtime IPC sender identity is invalid.')
  }
  return String(sender.id)
}

export const registerWorkflowRuntimeIpc = (
  registrar: WorkflowRuntimeIpcRegistrar,
  hub: WorkflowRuntimeSubscriptionHub,
  isTrustedSender: WorkflowRuntimeSenderTrustPolicy,
): WorkflowRuntimeIpcRegistration => {
  const trackedSenders = new Map<string, TrackedSender>()
  let disposed = false

  const untrackSender = (senderId: string): void => {
    const tracked = trackedSenders.get(senderId)
    if (!tracked) return
    tracked.sender.removeListener('destroyed', tracked.onDestroyed)
    trackedSenders.delete(senderId)
  }

  const trackSender = (sender: WorkflowRuntimeIpcSender): string => {
    const senderId = senderIdentity(sender)
    const existing = trackedSenders.get(senderId)
    if (existing?.sender === sender) return senderId
    if (existing) {
      hub.cleanupSender(senderId)
      untrackSender(senderId)
    }
    const onDestroyed = (): void => {
      hub.cleanupSender(senderId)
      trackedSenders.delete(senderId)
    }
    trackedSenders.set(senderId, { sender, senderId, onDestroyed })
    sender.once('destroyed', onDestroyed)
    return senderId
  }

  const assertTrustedSender = (event: WorkflowRuntimeIpcEvent): void => {
    if (!isTrustedSender(event)) throw new Error('Workflow runtime IPC sender is not trusted.')
  }

  registrar.handle(WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot, (event, ...args) => {
    assertTrustedSender(event)
    return hub.getSnapshot(parseGetWorkflowRuntimeSnapshotRequest(singleArgument(args)))
  })

  registrar.handle(WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents, (event, ...args) => {
    assertTrustedSender(event)
    return hub.readEvents(parseReadWorkflowEventsRequest(singleArgument(args)))
  })

  registrar.handle(WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, (event, ...args) => {
    assertTrustedSender(event)
    if (disposed || event.sender.isDestroyed()) {
      throw new Error('Workflow runtime IPC sender is unavailable.')
    }
    const request = parseSubscribeWorkflowEventsRequest(singleArgument(args))
    const senderId = trackSender(event.sender)
    const senderFrame = event.senderFrame
    if (!senderFrame?.send) throw new Error('Workflow runtime IPC sender frame is unavailable.')
    const sender: WorkflowRuntimeBatchSender = {
      id: senderId,
      isDestroyed: () => event.sender.isDestroyed(),
      send: (batch) => {
        assertTrustedSender(event)
        const validated = parseWorkflowEventBatch(batch, {
          workflowId: request.workflowId,
          subscriptionToken: batch.subscriptionToken,
          maximumBytes: request.maxBatchBytes,
          maximumEvents: request.batchLimit,
        })
        senderFrame.send?.(WORKFLOW_RUNTIME_IPC_CHANNELS.eventBatch, validated)
      },
    }
    return hub.subscribe(sender, request)
  })

  registrar.handle(WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents, (event, ...args) => {
    assertTrustedSender(event)
    const request = parseUnsubscribeWorkflowEventsRequest(singleArgument(args))
    const senderId = senderIdentity(event.sender)
    hub.unsubscribe(senderId, request.subscriptionToken)
    if (!hub.hasSubscriptionsForSender(senderId)) untrackSender(senderId)
    return parseUnsubscribeWorkflowEventsResponse({
      subscriptionToken: request.subscriptionToken,
      unsubscribed: true,
    })
  })

  return Object.freeze({
    dispose: () => {
      if (disposed) return
      disposed = true
      for (const tracked of trackedSenders.values()) {
        tracked.sender.removeListener('destroyed', tracked.onDestroyed)
      }
      trackedSenders.clear()
      hub.dispose()
      for (const channel of channels) registrar.removeHandler?.(channel)
    },
  })
}
