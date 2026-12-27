export const ANIMATION_MAX_DIMENSION = 3840
export const ANIMATION_MAX_PIXELS = 3840 * 2160
export const ANIMATION_MAX_SECONDS = 600
export const ANIMATION_MAX_FPS = 60
export const ANIMATION_MAX_FRAMES = ANIMATION_MAX_FPS * ANIMATION_MAX_SECONDS

/** The composition keeps its logical size even when the preview surface is smaller. */
export function animationPreviewSize({ width, height }: { width: number; height: number }) {
  const scale = Math.min(1, 960 / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
