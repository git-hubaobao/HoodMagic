/**
 * A Main-issued cache key is not a source identity or authorization token.
 * Chromium shares a failed media resource across elements in a renderer; a
 * recovered original therefore needs a fresh resource locator. Both protocols
 * still resolve the exact artifact and independently validate its owned bytes.
 */
const RECOVERY_ID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const RECOVERY_QUERY = new RegExp(`^\\?recovery=${RECOVERY_ID}$`, 'u')
const RECOVERY_VALUE = new RegExp(`^${RECOVERY_ID}$`, 'u')

export const isControlledMediaRecoveryQuery = (search: string): boolean => search === '' || RECOVERY_QUERY.test(search)

export function withControlledMediaRecoveryUrl(original: string, recoveryId: string): string {
  const url = new URL(original)
  if (
    !RECOVERY_VALUE.test(recoveryId) ||
    !['hoodmagic-image:', 'hoodmagic-media:'].includes(url.protocol) ||
    url.hostname !== 'artifact' ||
    !/^\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(url.pathname) ||
    url.username !== '' ||
    url.password !== '' ||
    url.port !== '' ||
    url.search !== '' ||
    url.hash !== ''
  )
    throw new TypeError('Invalid controlled media resource.')
  url.search = `?recovery=${recoveryId}`
  return url.href
}
