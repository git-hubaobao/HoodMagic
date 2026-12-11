import type { GenerationRunReference } from './ports/GenerationRunDirectory'

export type GenerationExecutionLease = Readonly<
  GenerationRunReference & {
    ownerId: string
    acquiredAt: string
    renewedAt: string
    expiresAt: string
    fencingToken: number
    releasedAt?: string
  }
>

export type AcquireGenerationExecutionLeaseInput = Readonly<
  GenerationRunReference & {
    ownerId: string
    acquiredAt: string
    expiresAt: string
  }
>

export type RenewGenerationExecutionLeaseInput = Readonly<
  GenerationRunReference & {
    ownerId: string
    fencingToken: number
    renewedAt: string
    expiresAt: string
  }
>

export type ReleaseGenerationExecutionLeaseInput = Readonly<
  GenerationRunReference & {
    ownerId: string
    fencingToken: number
    releasedAt: string
  }
>

export type GenerationExecutionLeaseAcquireDecision =
  | Readonly<{ kind: 'acquired'; lease: GenerationExecutionLease }>
  | Readonly<{ kind: 'held'; lease: GenerationExecutionLease }>

const requiredText: (value: unknown, label: string) => asserts value is string = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
}

const instant = (value: unknown, label: string): number => {
  requiredText(value, label)
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new Error(`${label} must be a canonical ISO timestamp.`)
  }
  return parsed
}

const positiveFencingToken: (value: unknown, label: string) => asserts value is number = (value, label) => {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new Error(`${label} must be a positive safe integer.`)
  }
}

const assertReference = (reference: GenerationRunReference): void => {
  requiredText(reference.workflowId, 'lease.workflowId')
  requiredText(reference.runId, 'lease.runId')
}

export const assertGenerationExecutionLease = (lease: GenerationExecutionLease): void => {
  assertReference(lease)
  requiredText(lease.ownerId, 'lease.ownerId')
  positiveFencingToken(lease.fencingToken, 'lease.fencingToken')
  const acquiredAt = instant(lease.acquiredAt, 'lease.acquiredAt')
  const renewedAt = instant(lease.renewedAt, 'lease.renewedAt')
  const expiresAt = instant(lease.expiresAt, 'lease.expiresAt')
  if (renewedAt < acquiredAt) throw new Error('lease.renewedAt cannot precede lease.acquiredAt.')
  if (expiresAt <= renewedAt) throw new Error('lease.expiresAt must follow lease.renewedAt.')
  if (lease.releasedAt !== undefined) {
    const releasedAt = instant(lease.releasedAt, 'lease.releasedAt')
    if (releasedAt < acquiredAt) throw new Error('lease.releasedAt cannot precede lease.acquiredAt.')
  }
}

export const generationExecutionLeaseIsActiveAt = (lease: GenerationExecutionLease, at: string): boolean => {
  assertGenerationExecutionLease(lease)
  return lease.releasedAt === undefined && Date.parse(lease.expiresAt) > instant(at, 'lease observation time')
}

export const decideGenerationExecutionLeaseAcquire = (
  current: GenerationExecutionLease | undefined,
  input: AcquireGenerationExecutionLeaseInput,
): GenerationExecutionLeaseAcquireDecision => {
  assertReference(input)
  requiredText(input.ownerId, 'lease ownerId')
  const acquiredAt = instant(input.acquiredAt, 'lease acquiredAt')
  const expiresAt = instant(input.expiresAt, 'lease expiresAt')
  if (expiresAt <= acquiredAt) throw new Error('lease expiresAt must follow acquiredAt.')
  if (current) {
    assertGenerationExecutionLease(current)
    if (current.workflowId !== input.workflowId || current.runId !== input.runId) {
      throw new Error('Generation execution lease identity does not match.')
    }
    if (generationExecutionLeaseIsActiveAt(current, input.acquiredAt)) {
      return Object.freeze({ kind: 'held', lease: current })
    }
  }
  const lease: GenerationExecutionLease = Object.freeze({
    workflowId: input.workflowId,
    runId: input.runId,
    ownerId: input.ownerId,
    acquiredAt: input.acquiredAt,
    renewedAt: input.acquiredAt,
    expiresAt: input.expiresAt,
    fencingToken: (current?.fencingToken ?? 0) + 1,
  })
  assertGenerationExecutionLease(lease)
  return Object.freeze({ kind: 'acquired', lease })
}

export const decideGenerationExecutionLeaseRenew = (
  current: GenerationExecutionLease | undefined,
  input: RenewGenerationExecutionLeaseInput,
): GenerationExecutionLease | undefined => {
  assertReference(input)
  requiredText(input.ownerId, 'lease ownerId')
  positiveFencingToken(input.fencingToken, 'lease fencingToken')
  const renewedAt = instant(input.renewedAt, 'lease renewedAt')
  const expiresAt = instant(input.expiresAt, 'lease expiresAt')
  if (expiresAt <= renewedAt) throw new Error('lease expiresAt must follow renewedAt.')
  if (current) assertGenerationExecutionLease(current)
  if (
    !current ||
    current.workflowId !== input.workflowId ||
    current.runId !== input.runId ||
    current.ownerId !== input.ownerId ||
    current.fencingToken !== input.fencingToken ||
    current.releasedAt !== undefined ||
    Date.parse(current.expiresAt) <= renewedAt
  ) {
    return undefined
  }
  if (renewedAt === Date.parse(current.renewedAt) && expiresAt === Date.parse(current.expiresAt)) return current
  if (renewedAt < Date.parse(current.renewedAt) || expiresAt <= Date.parse(current.expiresAt)) return undefined
  const lease: GenerationExecutionLease = Object.freeze({
    ...current,
    renewedAt: input.renewedAt,
    expiresAt: input.expiresAt,
  })
  assertGenerationExecutionLease(lease)
  return lease
}

export const decideGenerationExecutionLeaseRelease = (
  current: GenerationExecutionLease | undefined,
  input: ReleaseGenerationExecutionLeaseInput,
): GenerationExecutionLease | undefined => {
  assertReference(input)
  requiredText(input.ownerId, 'lease ownerId')
  positiveFencingToken(input.fencingToken, 'lease fencingToken')
  const releasedAt = instant(input.releasedAt, 'lease releasedAt')
  if (current) assertGenerationExecutionLease(current)
  if (
    !current ||
    current.workflowId !== input.workflowId ||
    current.runId !== input.runId ||
    current.ownerId !== input.ownerId ||
    current.fencingToken !== input.fencingToken ||
    current.releasedAt !== undefined
  ) {
    return undefined
  }
  if (releasedAt < Date.parse(current.acquiredAt)) {
    throw new Error('lease releasedAt cannot precede acquiredAt.')
  }
  const lease: GenerationExecutionLease = Object.freeze({ ...current, releasedAt: input.releasedAt })
  assertGenerationExecutionLease(lease)
  return lease
}
