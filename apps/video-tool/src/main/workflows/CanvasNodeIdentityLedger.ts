export type CanvasNodeIdentityFamily = 'audio' | 'image' | 'node' | 'text' | 'video'

export type CanvasNodeIdentityReservation = Readonly<{
  family: CanvasNodeIdentityFamily
  nodeId: string
}>

export type CanvasNodeIdentityLedgerSnapshot = Readonly<{
  workflowId: string
  reservedNodeIds: readonly string[]
}>

/**
 * Main-owned durable identity policy. The workflow repository persists its
 * snapshot with graph mutations; allocated identities are never released.
 */
export class CanvasNodeIdentityLedger {
  private readonly reserved = new Set<string>()
  private readonly nextSequenceByFamily = new Map<CanvasNodeIdentityFamily, number>()

  constructor(
    private readonly workflowId: string,
    reservations: readonly CanvasNodeIdentityReservation[] = [],
  ) {
    if (!workflowId.trim()) throw new Error('Canvas node identity workflow id is required.')
    for (const reservation of reservations) this.reserve(reservation.family, reservation.nodeId)
  }

  reserveExisting(nodeId: string): void {
    const parsed = /^(audio|image|node|text|video)-(?:asset-)?(\d+)$/u.exec(nodeId)
    if (!parsed) {
      if (!nodeId.trim()) throw new Error('Canvas node identity is required.')
      this.reserved.add(nodeId)
      return
    }
    this.reserve(parsed[1] as CanvasNodeIdentityFamily, nodeId)
  }

  allocate(family: CanvasNodeIdentityFamily, excludedNodeIds: ReadonlySet<string> = new Set()): string {
    let sequence = this.nextSequenceByFamily.get(family) ?? 1
    let nodeId = `${family}-${sequence}`
    while (this.reserved.has(nodeId) || excludedNodeIds.has(nodeId)) {
      sequence += 1
      nodeId = `${family}-${sequence}`
    }
    this.reserved.add(nodeId)
    this.nextSequenceByFamily.set(family, sequence + 1)
    return nodeId
  }

  isReserved(nodeId: string): boolean {
    return this.reserved.has(nodeId)
  }

  snapshot(): CanvasNodeIdentityLedgerSnapshot {
    return Object.freeze({ workflowId: this.workflowId, reservedNodeIds: Object.freeze([...this.reserved].sort()) })
  }

  private reserve(family: CanvasNodeIdentityFamily, nodeId: string): void {
    if (!nodeId.trim()) throw new Error('Canvas node identity is required.')
    this.reserved.add(nodeId)
    const match = new RegExp(`^${family}-(\\d+)$`, 'u').exec(nodeId)
    if (!match) return
    const sequence = Number(match[1])
    this.nextSequenceByFamily.set(family, Math.max(this.nextSequenceByFamily.get(family) ?? 1, sequence + 1))
  }
}
