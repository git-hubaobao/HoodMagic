const documentedRatios = ['1:1', '16:9', '4:3', '3:2', '2:3', '3:4', '9:16', '21:9'] as const

/** Return the documented spelling, including 21:9 for mathematically equivalent 7:3 sizes. */
export const resolveMiniMaxImageAspectRatio = (width: number, height: number): string | undefined => {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return undefined
  return documentedRatios.find((ratio) => {
    const [horizontal, vertical] = ratio.split(':').map(Number)
    return horizontal !== undefined && vertical !== undefined && width * vertical === height * horizontal
  })
}
