import { desktopDefaults, type DesktopPreferences } from '@hoodmagic/storage'

export function creationDimensions(preferences: DesktopPreferences = desktopDefaults) {
  const short = preferences.resolution
  const long = short === 1080 ? 1920 : 1280
  return {
    width: preferences.aspect === '16:9' ? long : short,
    height: preferences.aspect === '9:16' ? long : short,
  }
}
