import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import {
  PROVIDER_RUNTIME_CATALOG_LOAD_TIMEOUT_MS,
  ProviderRuntimeCatalogLoadTimeoutError,
} from './ProviderRuntimeCatalogLoadTimeout'

type RefreshOptions = Readonly<{
  load: () => Promise<ProviderRuntimeCatalogPublicDto>
  onCatalog: (catalog: ProviderRuntimeCatalogPublicDto) => void
  onError: (error: unknown) => void
  timeoutMs?: number
}>

/** Settings can close again while Main is reading the configuration. Keep one
 * actual IPC in flight, then read once more for the latest close. A deadline
 * reports failure; it cannot cancel the IPC or release its in-flight ownership. */
export class ProviderRuntimeCatalogRefresh {
  private enabled = true
  private active = false
  private pending = false
  private revision = 0
  private reportedRevision = -1
  private deadline: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly options: RefreshOptions) {}

  activate(): void { this.enabled = true }

  request(): void {
    if (!this.enabled) return
    const revision = ++this.revision
    this.pending = true
    this.clearDeadline()
    this.deadline = setTimeout(() => {
      this.deadline = undefined
      this.reportError(revision, new ProviderRuntimeCatalogLoadTimeoutError())
    }, this.options.timeoutMs ?? PROVIDER_RUNTIME_CATALOG_LOAD_TIMEOUT_MS)
    this.drain()
  }

  dispose(): void {
    this.enabled = false
    this.pending = false
    ++this.revision
    this.clearDeadline()
  }

  private drain(): void {
    if (!this.enabled || this.active || !this.pending) return
    this.active = true
    this.pending = false
    const revision = this.revision
    let operation: Promise<ProviderRuntimeCatalogPublicDto>
    try { operation = this.options.load() }
    catch (error) { operation = Promise.reject(error) }
    void operation.then(
      (catalog) => {
        if (!this.isCurrent(revision)) return
        this.clearDeadline()
        this.options.onCatalog(catalog)
      },
      (error: unknown) => {
        if (!this.isCurrent(revision)) return
        this.clearDeadline()
        this.reportError(revision, error)
      },
    ).finally(() => {
      this.active = false
      this.drain()
    })
  }

  private isCurrent(revision: number): boolean {
    return this.enabled && revision === this.revision
  }

  private reportError(revision: number, error: unknown): void {
    if (!this.isCurrent(revision) || this.reportedRevision === revision) return
    this.reportedRevision = revision
    this.options.onError(error)
  }

  private clearDeadline(): void {
    if (this.deadline !== undefined) clearTimeout(this.deadline)
    this.deadline = undefined
  }
}
