import { authoritativeCasProof, type AuthoritativeCasSource } from '../persistence/AuthoritativeCasRefusal'
import { authoritativePreflightProof, type AuthoritativePreflightSource } from '../persistence/AuthoritativePreflightRefusal'
import { KnownToolRejectionError } from './CreativeToolRejection'

/** Call only around the trusted store/current await, before notifications,
 * artifact linking or receipt publication. Explicit native preflight proof
 * shares this boundary. A later failure stays unknown. */
export function localCasRejection(error: unknown, source: AuthoritativeCasSource | AuthoritativePreflightSource): unknown {
  const preflight = authoritativePreflightProof(error)
  const proof = authoritativeCasProof(error) ?? preflight
  if (proof?.source !== source || !(error instanceof Error)) return error
  const path = proof === preflight ? preflight?.path : undefined
  const changedInput = ['storyboard_input_changed', 'workflow_revision_conflict', 'library_revision_conflict', 'folder_impact_changed', 'library_page_changed'].includes(proof.code)
  return new KnownToolRejectionError(proof.code, error.message, 'not_executed', path ? [{
    code: proof.code, category: changedInput ? 'conflict' : 'parameter', path, effect: 'none', recovery: changedInput ? 'after_reread' : 'after_correction',
    messageZh: changedInput ? `字段 ${path} 的版本或输入已变化，尚未执行，请重新读取后合并。` : `字段 ${path} 的参数无效，尚未执行，请修正后重试。`, messageEn: error.message,
  }] : [])
}
export async function atLocalCasBoundary<T>(source: AuthoritativeCasSource | AuthoritativePreflightSource, execute: () => Promise<T>): Promise<T> {
  try { return await execute() } catch (error) { throw localCasRejection(error, source) }
}
/** A notification runs after the native result is committed. Even a nested
 * notification that throws another operation's known rejection cannot turn
 * this already published operation into a not-executed result. */
export function notifyAfterLocalPublication(notify: () => void): void {
  try { notify() } catch (error) { throw new Error(error instanceof Error ? error.message : 'Publication notification failed.', { cause: error }) }
}
