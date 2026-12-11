/** Main-only proof attached at a local compare-and-swap check inside the owned
 * transaction (or before render admission). Error text, names and public codes
 * alone never establish whether an operation executed. */
export type AuthoritativeCasSource = 'animation' | 'chat_text' | 'creative'
export type AuthoritativeCasProof = Readonly<{ source: AuthoritativeCasSource; code: string }>
const codes: Readonly<Record<AuthoritativeCasSource, string>> = {
  animation: 'animation_revision_conflict', chat_text: 'chat_text_revision_conflict', creative: 'revision_conflict',
}
const proofs = new WeakMap<object, AuthoritativeCasProof>()

export function markAuthoritativeCasRefusal<T extends Error & { code: string }>(error: T, source: AuthoritativeCasSource): T {
  if (error.code !== codes[source]) throw new Error('Invalid authoritative CAS refusal source.')
  proofs.set(error, { source, code: error.code }); return error
}
export function authoritativeCasProof(error: unknown): AuthoritativeCasProof | undefined {
  return typeof error === 'object' && error !== null ? proofs.get(error) : undefined
}
/** Only the owned SQLite worker protocol calls this after deserializing its
 * explicit provenance field. It is never applied to remote tool responses. */
export function restoreAuthoritativeCasProof<T extends Error>(error: T, proof: unknown): T {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return error
  const candidate = proof as Partial<AuthoritativeCasProof>
  if (typeof candidate.source !== 'string' || !Object.hasOwn(codes, candidate.source) || candidate.code !== codes[candidate.source as AuthoritativeCasSource] || (error as Error & { code?: string }).code !== candidate.code) return error
  proofs.set(error, { source: candidate.source as AuthoritativeCasSource, code: candidate.code }); return error
}
