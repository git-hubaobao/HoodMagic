/** Presentation aliases reuse the application's existing image/media schemes.
 * Content identities and the immutable bytes do not change; no CSP exception,
 * filesystem URL, credential or renderer network permission is introduced. */
const CONTENT_ID = /^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u
const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])
const mediaExtensions = new Set(['mp4', 'mov', 'webm', 'mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus'])
export function managedContentPreviewUrl(id: string): string {
  if (!CONTENT_ID.test(id)) throw new TypeError('A managed content identity is required.')
  const extension = id.slice(id.lastIndexOf('.') + 1)
  return imageExtensions.has(extension) ? `hoodmagic-image://workbench/${id}`
    : mediaExtensions.has(extension) ? `hoodmagic-media://workbench/${id}`
      : `hoodmagic-workbench://content/${id}`
}
export function parseManagedContentLocator(value: string): { id: string; presentation: 'original' | 'image' | 'media' } | undefined {
  try {
    const url = new URL(value)
    if (url.username || url.password || url.port || url.search || url.hash || url.pathname.includes('%')) return undefined
    const id = url.pathname.slice(1)
    if (!CONTENT_ID.test(id)) return undefined
    if (url.protocol === 'hoodmagic-workbench:' && url.hostname === 'content') return { id, presentation: 'original' }
    if (url.hostname !== 'workbench') return undefined
    if (url.protocol === 'hoodmagic-image:' && imageExtensions.has(id.slice(id.lastIndexOf('.') + 1))) return { id, presentation: 'image' }
    if (url.protocol === 'hoodmagic-media:' && mediaExtensions.has(id.slice(id.lastIndexOf('.') + 1))) return { id, presentation: 'media' }
  } catch { /* Malformed locators are not paths or missing-file fallbacks. */ }
  return undefined
}
export function normalizeManagedContentPreviewUrl(value: string): string {
  const locator = parseManagedContentLocator(value)
  return locator ? managedContentPreviewUrl(locator.id) : value
}
