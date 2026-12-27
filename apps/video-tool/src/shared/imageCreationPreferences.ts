import { desktopDefaults, type DesktopPreferences } from '@hoodmagic/storage'

export type ImageCreationPreferences = Pick<DesktopPreferences, 'imageAspect' | 'imageResolution'>

/** Automatic uses the original blank document dimensions. Providers supply their own pixel sizes. */
export function imageCreationDimensions(preferences: ImageCreationPreferences = desktopDefaults) {
  const ratio = preferences.imageAspect === 'smart' ? '16:9' : preferences.imageAspect
  const [x, y] = ratio.split(':').map(Number) as [number, number]
  const scale = { '1k': 0.5, '2k': 1, '4k': 2 }[preferences.imageResolution]
  const longest = (ratio === '16:9' || ratio === '9:16' ? 1920 : 2048) * scale
  const unit = longest / Math.max(x, y)
  return { width: Math.round(unit * x), height: Math.round(unit * y) }
}
