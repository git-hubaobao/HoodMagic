export type WindowAppearanceTheme = 'dark' | 'light'
export const WINDOW_TITLEBAR_HEIGHT = 28
export const WINDOW_FRAME_FULLSCREEN_CHANGED = 'hoodmagic:window-frame:fullscreen-changed'
export const WINDOW_FRAME_BACKDROP_CHANGED = 'hoodmagic:window-frame:backdrop-changed'

export type WindowBackdropLayer = Readonly<{
  red: number
  green: number
  blue: number
  alpha: number
}>

/** Only bounded display hints cross this IPC: no CSS, theme, window ID or persisted preference. */
export function parseWindowBackdropLayers(value: unknown): readonly WindowBackdropLayer[] | undefined {
  if (!Array.isArray(value) || value.length > 16) return undefined
  const result: WindowBackdropLayer[] = []
  for (const layer of value) {
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return undefined
    const candidate = layer as Record<string, unknown>
    if (Object.keys(candidate).sort().join(',') !== 'alpha,blue,green,red') return undefined
    const { red, green, blue, alpha } = candidate
    const channel = (value: unknown): value is number =>
      typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255
    if (
      !channel(red) || !channel(green) || !channel(blue) ||
      typeof alpha !== 'number' || !Number.isFinite(alpha) || alpha < 0 || alpha > 1
    ) return undefined
    result.push(Object.freeze({ red, green, blue, alpha }))
  }
  return Object.freeze(result)
}

/** CSS source-over in paint order. Round once, not once per nested scrim. */
export function windowBackdropColor(baseHex: string, layers: readonly WindowBackdropLayer[]): string {
  if (!/^#[0-9a-f]{6}$/iu.test(baseHex)) throw new TypeError('Expected a six-digit window surface color.')
  let red = Number.parseInt(baseHex.slice(1, 3), 16)
  let green = Number.parseInt(baseHex.slice(3, 5), 16)
  let blue = Number.parseInt(baseHex.slice(5, 7), 16)
  for (const layer of layers) {
    red = red * (1 - layer.alpha) + layer.red * layer.alpha
    green = green * (1 - layer.alpha) + layer.green * layer.alpha
    blue = blue * (1 - layer.alpha) + layer.blue * layer.alpha
  }
  return `#${[red, green, blue].map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`
}

/** Window controls and persisted settings stay in Main; backdrop hints are transient and sender-scoped. */
export type WindowFrame = Readonly<{
  titleBarOverlay: boolean
  initialTheme: WindowAppearanceTheme
  isFullScreen(): boolean
  onFullScreenChanged(listener: (fullScreen: boolean) => void): () => void
  setBackdrop(layers: readonly WindowBackdropLayer[]): void
}>
