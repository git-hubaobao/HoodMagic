/**
 * Created only by trusted Main adapters after an authoritative refusal/terminal
 * result, or before a tool invocation enters its transport. Never infer this
 * type from arbitrary thrown objects, message text, or remote MCP content.
 */
export class KnownToolRejectionError extends Error {
  constructor(readonly code: string, message: string, readonly outcome: 'not_executed' | 'failed' = 'not_executed', readonly diagnostics: readonly import('../../shared/nativeTools/contracts').NativeDiagnostic[] = []) {
    super(message)
    this.name = 'KnownToolRejectionError'
  }
}
