import type { CanvasLeaveResult, CanvasRecoveryCheckpoint } from '../../shared/ipc/canvasRecovery'
import { validateCanvasRecoveryCheckpoint, type CanvasRecoveryRepository } from './CanvasRecoveryRepository'

type Choice = 'stay' | 'retain' | 'export' | 'discard'
/** No write failure is treated as saved, and cancel always keeps the editor. */
export class CanvasLeaveService {
  constructor(private readonly repository: Pick<CanvasRecoveryRepository, 'checkpoint' | 'discardSession'>, private readonly decisions: {
    prompt(retained: boolean): Promise<Choice>
    exportDraft(request: CanvasRecoveryCheckpoint): Promise<boolean>
  }) {}
  async prepare(request: CanvasRecoveryCheckpoint): Promise<CanvasLeaveResult> {
    validateCanvasRecoveryCheckpoint(request)
    let retained = false
    try { await this.repository.checkpoint(request); retained = true } catch { /* offer export or explicit discard */ }
    const choice = await this.decisions.prompt(retained)
    if (choice === 'retain' && retained) return { kind: 'recovery_saved' }
    if (choice === 'export' && await this.decisions.exportDraft(request)) return { kind: 'exported' }
    if (choice === 'discard') {
      await this.repository.discardSession(request)
      return { kind: 'discarded' }
    }
    return { kind: 'stay' }
  }
}
