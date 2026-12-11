/** Visible labels never identify a frame; bindings and exact timestamps retain that responsibility. */
export function formatVideoAnnotationLabelTime(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`
}
