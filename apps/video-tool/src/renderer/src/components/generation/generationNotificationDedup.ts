// Task identities survive workspace changes and component remounts. Keep only a
// bounded recent set for this Renderer lifetime; no user content is retained.
const recent = new Map<string, true>()
const limit = 512

export function claimGenerationNotification(identity: string): boolean {
  if (recent.has(identity)) return false
  recent.set(identity, true)
  if (recent.size > limit) recent.delete(recent.keys().next().value!)
  return true
}
