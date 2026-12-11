import { randomUUID } from 'node:crypto'

import type { PersistedGenerationRunEvent } from '@hoodmagic/generation-core'

import {
  type GetWorkflowRuntimeSnapshotRequest,
  parseGetWorkflowRuntimeSnapshotRequest,
  parseReadWorkflowEventsRequest,
  parseSubscribeWorkflowEventsRequest,
  parseSubscribeWorkflowEventsResponse,
  parseWorkflowEventBatch,
  parseWorkflowEventPage,
  parseWorkflowRuntimeEventEnvelope,
  parseWorkflowRuntimeSnapshot,
  type ReadWorkflowEventsRequest,
  type SubscribeWorkflowEventsRequest,
  type SubscribeWorkflowEventsResponse,
  WORKFLOW_RUNTIME_LIMITS,
  type WorkflowEventBatchDto,
  type WorkflowEventPageDto,
  type WorkflowRuntimeEventEnvelope,
  type WorkflowRuntimeSnapshotDto,
} from '../../shared/ipc/workflowRuntime'

export type WorkflowRuntimeEventSlice = Readonly<{
  events: readonly PersistedGenerationRunEvent[]
  /** Atomic watermark captured in the same read transaction as `events`. */
  watermark: number
}>

export type WorkflowRuntimeDataSource = Readonly<{
  /** The projection and event watermark must be read in one atomic boundary. */
  readAtomicSnapshot: (workflowId: string) => Promise<WorkflowRuntimeSnapshotDto>
  /** Events and watermark must be read in one atomic boundary. */
  readEventSlice: (workflowId: string, afterSequence: number, limit: number) => Promise<WorkflowRuntimeEventSlice>
  subscribePersistedEvents?: (listener: (event: WorkflowRuntimeEventEnvelope) => void) => () => void
}>

export type WorkflowRuntimeBatchSender = Readonly<{
  id: string
  isDestroyed?: () => boolean
  send: (batch: WorkflowEventBatchDto) => void | Promise<void>
}>

export type WorkflowRuntimeSubscriptionFailure = Readonly<{
  code: 'source_read_failed' | 'sender_destroyed' | 'send_failed'
  workflowId: string
  subscriptionToken: string
  cause?: unknown
}>

export type WorkflowRuntimeSchedule = (callback: () => void, delayMs: number) => () => void

export type WorkflowRuntimeSubscriptionHubOptions = Readonly<{
  source: WorkflowRuntimeDataSource
  createToken?: () => string
  schedule?: WorkflowRuntimeSchedule
  pollIntervalMs?: number
  maxBufferedEvents?: number
  onFailure?: (failure: WorkflowRuntimeSubscriptionFailure) => void
}>

type Subscription = {
  readonly token: string
  readonly workflowId: string
  readonly sender: WorkflowRuntimeBatchSender
  readonly batchLimit: number
  readonly maxBatchBytes: number
  cursor: number
  cancelScheduled: (() => void) | undefined
  draining: boolean
  wakeRequested: boolean
  closed: boolean
  resyncRequired: boolean
}

const defaultSchedule: WorkflowRuntimeSchedule = (callback, delayMs) => {
  const timer = setTimeout(callback, delayMs)
  timer.unref()
  return () => clearTimeout(timer)
}

const positiveInteger = (value: number, label: string, maximum: number): number => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new RangeError(`${label} must be a safe integer between 1 and ${maximum}.`)
  }
  return value
}

const encodedBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).byteLength

const contiguousEvents = (events: readonly WorkflowRuntimeEventEnvelope[], afterSequence: number): boolean =>
  events.every((event, index) => event.workflowSequence === afterSequence + index + 1)

export class WorkflowRuntimeSubscriptionOwnershipError extends Error {
  constructor() {
    super('Workflow runtime subscription is not owned by this sender.')
    this.name = 'WorkflowRuntimeSubscriptionOwnershipError'
  }
}

export class WorkflowRuntimeSubscriptionHub {
  private readonly source: WorkflowRuntimeDataSource
  private readonly createToken: () => string
  private readonly schedule: WorkflowRuntimeSchedule
  private readonly pollIntervalMs: number
  private readonly maxBufferedEvents: number
  private readonly onFailure: (failure: WorkflowRuntimeSubscriptionFailure) => void
  private readonly subscriptions = new Map<string, Subscription>()
  private readonly senderTokens = new Map<string, Set<string>>()
  private readonly unsubscribePersistedEvents: () => void
  private disposed = false

  constructor(options: WorkflowRuntimeSubscriptionHubOptions) {
    this.source = options.source
    this.createToken = options.createToken ?? randomUUID
    this.schedule = options.schedule ?? defaultSchedule
    this.pollIntervalMs = positiveInteger(options.pollIntervalMs ?? 250, 'pollIntervalMs', 60_000)
    this.maxBufferedEvents = positiveInteger(options.maxBufferedEvents ?? 1_000, 'maxBufferedEvents', 1_000)
    this.onFailure =
      options.onFailure ??
      ((failure) => console.error(`[workflow runtime] ${failure.code}: ${failure.subscriptionToken}`))
    this.unsubscribePersistedEvents =
      options.source.subscribePersistedEvents?.((event) => this.notifyPersistedEvent(event)) ?? (() => undefined)
  }

  async getSnapshot(requestValue: GetWorkflowRuntimeSnapshotRequest): Promise<WorkflowRuntimeSnapshotDto> {
    this.assertActive()
    const request = parseGetWorkflowRuntimeSnapshotRequest(requestValue)
    return parseWorkflowRuntimeSnapshot(await this.source.readAtomicSnapshot(request.workflowId), {
      workflowId: request.workflowId,
    })
  }

  async readEvents(requestValue: ReadWorkflowEventsRequest): Promise<WorkflowEventPageDto> {
    this.assertActive()
    const request = parseReadWorkflowEventsRequest(requestValue)
    const slice = await this.readSlice(request.workflowId, request.afterSequence, request.limit)
    return this.toEventPage(request, slice)
  }

  subscribe(
    sender: WorkflowRuntimeBatchSender,
    requestValue: SubscribeWorkflowEventsRequest,
  ): SubscribeWorkflowEventsResponse {
    this.assertActive()
    if (!sender.id || sender.id.trim() !== sender.id || sender.isDestroyed?.()) {
      throw new Error('Workflow runtime sender is unavailable.')
    }
    const request = parseSubscribeWorkflowEventsRequest(requestValue)
    const token = this.uniqueToken()
    const subscription: Subscription = {
      token,
      workflowId: request.workflowId,
      sender,
      batchLimit: request.batchLimit,
      maxBatchBytes: request.maxBatchBytes,
      cursor: request.afterSequence,
      cancelScheduled: undefined,
      draining: false,
      wakeRequested: false,
      closed: false,
      resyncRequired: false,
    }
    this.subscriptions.set(token, subscription)
    const tokens = this.senderTokens.get(sender.id) ?? new Set<string>()
    tokens.add(token)
    this.senderTokens.set(sender.id, tokens)
    this.scheduleDrain(subscription, 0)
    return parseSubscribeWorkflowEventsResponse({ ...request, subscriptionToken: token })
  }

  unsubscribe(senderId: string, subscriptionToken: string): void {
    const subscription = this.subscriptions.get(subscriptionToken)
    if (!subscription || subscription.sender.id !== senderId) {
      throw new WorkflowRuntimeSubscriptionOwnershipError()
    }
    this.removeSubscription(subscription)
  }

  cleanupSender(senderId: string): void {
    for (const token of [...(this.senderTokens.get(senderId) ?? [])]) {
      const subscription = this.subscriptions.get(token)
      if (subscription) this.removeSubscription(subscription)
    }
  }

  hasSubscriptionsForSender(senderId: string): boolean {
    return (this.senderTokens.get(senderId)?.size ?? 0) > 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribePersistedEvents()
    for (const subscription of [...this.subscriptions.values()]) this.removeSubscription(subscription)
  }

  private async readSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): Promise<WorkflowRuntimeEventSlice> {
    const value = await this.source.readEventSlice(workflowId, afterSequence, limit)
    if (!Number.isSafeInteger(value.watermark) || value.watermark < 0) {
      throw new Error('Workflow runtime source returned an invalid watermark.')
    }
    if (!Array.isArray(value.events) || value.events.length > limit) {
      throw new Error('Workflow runtime source returned an invalid event slice.')
    }
    const events = Object.freeze(value.events.map((event) => parseWorkflowRuntimeEventEnvelope(event, { workflowId })))
    if (events.some((event) => event.workflowSequence > value.watermark)) {
      throw new Error('Workflow runtime source returned events beyond its watermark.')
    }
    return Object.freeze({ events, watermark: value.watermark })
  }

  private toEventPage(request: ReadWorkflowEventsRequest, slice: WorkflowRuntimeEventSlice): WorkflowEventPageDto {
    if (
      request.afterSequence > slice.watermark ||
      (slice.watermark > request.afterSequence &&
        (!slice.events.length || !contiguousEvents(slice.events, request.afterSequence)))
    ) {
      return parseWorkflowEventPage({
        workflowId: request.workflowId,
        afterSequence: request.afterSequence,
        lastSequence: request.afterSequence,
        events: [],
        hasMore: false,
        resyncRequired: true,
      })
    }

    const events = [...slice.events]
    while (events.length) {
      const lastSequence = events.at(-1)?.workflowSequence ?? request.afterSequence
      const candidate = {
        workflowId: request.workflowId,
        afterSequence: request.afterSequence,
        lastSequence,
        events,
        hasMore: slice.watermark > lastSequence,
        resyncRequired: false,
      }
      if (encodedBytes(candidate) <= WORKFLOW_RUNTIME_LIMITS.pageBytes) {
        return parseWorkflowEventPage(candidate, {
          workflowId: request.workflowId,
          afterSequence: request.afterSequence,
        })
      }
      events.pop()
    }

    return parseWorkflowEventPage({
      workflowId: request.workflowId,
      afterSequence: request.afterSequence,
      lastSequence: request.afterSequence,
      events: [],
      hasMore: false,
      resyncRequired: false,
    })
  }

  private notifyPersistedEvent(eventValue: WorkflowRuntimeEventEnvelope): void {
    if (this.disposed) return
    const event = parseWorkflowRuntimeEventEnvelope(eventValue)
    for (const subscription of this.subscriptions.values()) {
      if (subscription.workflowId === event.workflowId) this.scheduleDrain(subscription, 0)
    }
  }

  private scheduleDrain(subscription: Subscription, delayMs: number): void {
    if (subscription.draining && delayMs === 0) subscription.wakeRequested = true
    if (delayMs === 0 && subscription.cancelScheduled) {
      subscription.cancelScheduled()
      subscription.cancelScheduled = undefined
    }
    if (subscription.closed || subscription.resyncRequired || subscription.draining || subscription.cancelScheduled) {
      return
    }
    subscription.cancelScheduled = this.schedule(() => {
      subscription.cancelScheduled = undefined
      void this.drain(subscription)
    }, delayMs)
  }

  private async drain(subscription: Subscription): Promise<void> {
    if (subscription.closed || subscription.resyncRequired || subscription.draining) return
    if (subscription.sender.isDestroyed?.()) {
      this.failAndRemove(subscription, 'sender_destroyed')
      return
    }
    subscription.draining = true
    let nextDelay: number | undefined
    try {
      let slice: WorkflowRuntimeEventSlice
      try {
        slice = await this.readSlice(
          subscription.workflowId,
          subscription.cursor,
          Math.min(subscription.batchLimit, this.maxBufferedEvents),
        )
      } catch (cause) {
        this.failAndRemove(subscription, 'source_read_failed', cause)
        return
      }
      if (subscription.closed) return
      const pendingEvents = slice.watermark - subscription.cursor
      if (
        pendingEvents < 0 ||
        pendingEvents > this.maxBufferedEvents ||
        (pendingEvents > 0 && (!slice.events.length || !contiguousEvents(slice.events, subscription.cursor)))
      ) {
        await this.sendResync(subscription)
        return
      }
      if (!slice.events.length) {
        nextDelay = this.pollIntervalMs
        return
      }
      const batch = this.fitBatch(subscription, slice.events)
      if (!batch) {
        await this.sendResync(subscription)
        return
      }
      try {
        await subscription.sender.send(batch)
      } catch (cause) {
        this.failAndRemove(subscription, 'send_failed', cause)
        return
      }
      if (subscription.closed) return
      subscription.cursor = batch.toSequence
      nextDelay = subscription.cursor < slice.watermark ? 0 : this.pollIntervalMs
    } finally {
      subscription.draining = false
      if (!subscription.closed && !subscription.resyncRequired && !subscription.cancelScheduled) {
        const delay = subscription.wakeRequested ? 0 : (nextDelay ?? this.pollIntervalMs)
        subscription.wakeRequested = false
        this.scheduleDrain(subscription, delay)
      }
    }
  }

  private fitBatch(
    subscription: Subscription,
    sourceEvents: readonly WorkflowRuntimeEventEnvelope[],
  ): WorkflowEventBatchDto | undefined {
    const events: WorkflowRuntimeEventEnvelope[] = []
    for (const event of sourceEvents) {
      const candidate = {
        subscriptionToken: subscription.token,
        workflowId: subscription.workflowId,
        fromSequence: subscription.cursor,
        toSequence: event.workflowSequence,
        events: [...events, event],
        resyncRequired: false,
      }
      if (encodedBytes(candidate) > subscription.maxBatchBytes) break
      events.push(event)
    }
    const last = events.at(-1)
    if (!last) return undefined
    return parseWorkflowEventBatch(
      {
        subscriptionToken: subscription.token,
        workflowId: subscription.workflowId,
        fromSequence: subscription.cursor,
        toSequence: last.workflowSequence,
        events,
        resyncRequired: false,
      },
      {
        workflowId: subscription.workflowId,
        subscriptionToken: subscription.token,
        afterSequence: subscription.cursor,
        maximumBytes: subscription.maxBatchBytes,
        maximumEvents: subscription.batchLimit,
      },
    )
  }

  private async sendResync(subscription: Subscription): Promise<void> {
    subscription.resyncRequired = true
    const batch = parseWorkflowEventBatch(
      {
        subscriptionToken: subscription.token,
        workflowId: subscription.workflowId,
        fromSequence: subscription.cursor,
        toSequence: subscription.cursor,
        events: [],
        resyncRequired: true,
      },
      {
        workflowId: subscription.workflowId,
        subscriptionToken: subscription.token,
        afterSequence: subscription.cursor,
        maximumBytes: subscription.maxBatchBytes,
        maximumEvents: subscription.batchLimit,
      },
    )
    try {
      await subscription.sender.send(batch)
    } catch (cause) {
      this.failAndRemove(subscription, 'send_failed', cause)
    }
  }

  private failAndRemove(
    subscription: Subscription,
    code: WorkflowRuntimeSubscriptionFailure['code'],
    cause?: unknown,
  ): void {
    this.removeSubscription(subscription)
    this.onFailure({
      code,
      workflowId: subscription.workflowId,
      subscriptionToken: subscription.token,
      ...(cause === undefined ? {} : { cause }),
    })
  }

  private removeSubscription(subscription: Subscription): void {
    if (subscription.closed) return
    subscription.closed = true
    subscription.cancelScheduled?.()
    subscription.cancelScheduled = undefined
    this.subscriptions.delete(subscription.token)
    const tokens = this.senderTokens.get(subscription.sender.id)
    tokens?.delete(subscription.token)
    if (!tokens?.size) this.senderTokens.delete(subscription.sender.id)
  }

  private uniqueToken(): string {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const token = this.createToken()
      if (token && token.trim() === token && token.length <= WORKFLOW_RUNTIME_LIMITS.identifierCharacters) {
        if (!this.subscriptions.has(token)) return token
      }
    }
    throw new Error('Unable to allocate a workflow runtime subscription token.')
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('Workflow runtime subscription hub is disposed.')
  }
}
