import { ImageIpcValidationError } from '../../images/registerImageIpcContracts'

type Sender = { id: number; once(event: 'destroyed', listener: () => void): unknown }
/** Binds transient previews to their originating webContents, including loads. */
export class ProviderPreviewWindowOwnership {
  private readonly owners = new Map<string, { senderId: number; revision: number; token?: string }>()
  private readonly observed = new Set<number>()
  private sequence = 0
  constructor(private readonly cancel: (providerInstallationId: string) => void) {}

  private sender(event: unknown): Sender {
    const sender = (event as { sender?: Sender } | undefined)?.sender
    if (!sender || !Number.isSafeInteger(sender.id) || typeof sender.once !== 'function') {
      throw new ImageIpcValidationError('provider_preview_window_invalid')
    }
    if (!this.observed.has(sender.id)) {
      this.observed.add(sender.id)
      sender.once('destroyed', () => {
        this.observed.delete(sender.id)
        for (const [installationId, owner] of this.owners) {
          if (owner.senderId !== sender.id) continue
          this.owners.delete(installationId)
          this.cancel(installationId)
        }
      })
    }
    return sender
  }

  begin(event: unknown, installationId: string): number {
    const sender = this.sender(event)
    const owner = this.owners.get(installationId)
    if (owner && owner.senderId !== sender.id) {
      throw new ImageIpcValidationError('provider_preview_busy_in_another_window')
    }
    if (this.owners.size >= 32 && !owner) throw new ImageIpcValidationError('provider_preview_limit')
    const revision = ++this.sequence
    this.owners.set(installationId, { senderId: sender.id, revision })
    return revision
  }

  complete(installationId: string, revision: number, token: string): void {
    const owner = this.owners.get(installationId)
    if (!owner || owner.revision !== revision) throw new ImageIpcValidationError('provider_preview_cancelled')
    owner.token = token
  }

  assert(event: unknown, installationId: string, token?: string): void {
    const sender = this.sender(event)
    const owner = this.owners.get(installationId)
    if (!owner || owner.senderId !== sender.id || (token !== undefined && owner.token !== token)) {
      throw new ImageIpcValidationError('provider_preview_expired')
    }
  }

  release(event: unknown, installationId: string, token?: string): void {
    if (!this.owners.has(installationId)) return
    this.assert(event, installationId, token)
    this.owners.delete(installationId)
    this.cancel(installationId)
  }
}
