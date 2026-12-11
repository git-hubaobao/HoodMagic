import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { isControlledMediaRecoveryQuery, withControlledMediaRecoveryUrl } from '../ControlledMediaResourceUrl'

/** Canvas previews include verified immutable native inputs and retained
 * workbench originals. This is not a source parser or a broader Chat minting
 * policy: only Main-resolved, canonical display locators acquire a cache key. */
export function withCanvasMediaRecoveryUrl(original: string, recoveryId: string): string {
  const url = new URL(original)
  if (!isControlledMediaRecoveryQuery(`?recovery=${recoveryId}`) || url.username || url.password || url.port || url.search || url.hash || url.href !== original) throw new TypeError('Invalid Canvas media resource.')
  if (url.hostname === 'artifact') return withControlledMediaRecoveryUrl(original, recoveryId)
  let preview: string | undefined
  if (url.protocol === 'hoodmagic-image:' && url.hostname === 'generation-content' && /^\/[a-f0-9]{64}$/u.test(url.pathname)) preview = original
  else {
    const managed = parseManagedContentLocator(original)
    if (managed) {
      const normalized = managedContentPreviewUrl(managed.id)
      if (normalized.startsWith('hoodmagic-image://workbench/') || normalized.startsWith('hoodmagic-media://workbench/')) preview = normalized
    }
  }
  if (!preview) throw new TypeError('Invalid Canvas media resource.')
  return `${preview}?recovery=${recoveryId}`
}
