import { applyUserPreferencesPatch, assertProviderOrderMembership, parsePatchUserPreferencesRequest, userPreferenceReceipt } from '@hoodmagic/storage'
import { officialProviderBaseUrls } from '../media/installations/ProviderInstallationConnectionScopes'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WindowAppearanceTheme } from '../../shared/windowAppearance'

export function registerUserPreferenceIpc(
  registrar: { handle(channel: string, handler: (event: unknown, ...args: unknown[]) => unknown): void },
  store: Pick<VideoToolDataStore, 'transact'>,
  onAppearanceThemeSaved?: (theme: WindowAppearanceTheme, desktop?: import('@hoodmagic/storage').DesktopPreferences) => void,
): void {
  registrar.handle('video-tool:patch-user-preferences', async (_event, ...args) => {
    if (args.length !== 1) throw new TypeError('Expected one preference operation.')
    const request = parsePatchUserPreferencesRequest(args[0])
    const data = await store.transact((current) => {
      // Validate identities against the latest Main-owned catalog, including hidden entries.
      // A settled replay remains idempotent even if a provider has since been removed.
      if (request.patch.providerOrderPreferences && !current.userPreferenceMutationState?.receipts.some(item => item.operationId === request.operationId)) {
        assertProviderOrderMembership(request.patch.providerOrderPreferences, Object.keys(officialProviderBaseUrls),
          (current.providerConfigurationV5?.providerProfiles ?? []).map(item => ({ ...item, id: toProviderInstallationPublicId(item.id) })))
      }
      return applyUserPreferencesPatch(current, request)
    })
    if (request.patch.appearanceTheme !== undefined || request.patch.desktopPreferences) onAppearanceThemeSaved?.(data.settings.appearanceTheme ?? 'dark', data.settings.desktopPreferences)
    return userPreferenceReceipt(data, request.operationId)
  })
}
