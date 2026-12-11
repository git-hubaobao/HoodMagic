import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { isControlledMediaRecoveryQuery, withControlledMediaRecoveryUrl } from '../ControlledMediaResourceUrl'

/** Chat may display an exact verified video asset retained in managed content. */
export function withChatMediaRecoveryUrl(original: string, recoveryId: string): string {
  const url = new URL(original)
  if (url.hostname === 'artifact') return withControlledMediaRecoveryUrl(original, recoveryId)
  const locator = parseManagedContentLocator(original)
  if (!locator || !isControlledMediaRecoveryQuery(`?recovery=${recoveryId}`))
    throw new TypeError('Invalid Chat media resource.')
  const preview = managedContentPreviewUrl(locator.id)
  if (!preview.startsWith('hoodmagic-media://workbench/')) throw new TypeError('Invalid Chat media resource.')
  return `${preview}?recovery=${recoveryId}`
}
