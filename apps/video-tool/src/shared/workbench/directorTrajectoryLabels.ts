export type DirectorTrajectoryLabelAnchor = Readonly<{ frame: number; x: number; y: number }>
export type DirectorTrajectoryLabel = DirectorTrajectoryLabelAnchor & Readonly<{ left: number; top: number; width: number; height: number }>

/** Screen-space labels never cover each other. Path samples and direction arrows
 * are independent: exceptionally dense keyframes retain those marks even when
 * the finite image has no room for another readable time label. */
export function layoutDirectorTrajectoryLabels(anchors: readonly DirectorTrajectoryLabelAnchor[], width: number, height: number): DirectorTrajectoryLabel[] {
  const padding = 8, gap = 5, labelWidth = 76, labelHeight = 23
  if (width < labelWidth + padding * 2 || height < labelHeight + padding * 2) return []
  const result: DirectorTrajectoryLabel[] = []
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
  const free = (left: number, top: number) => result.every(label => left + labelWidth + gap <= label.left || label.left + label.width + gap <= left || top + labelHeight + gap <= label.top || label.top + label.height + gap <= top)
  // Prioritize endpoints at extreme density; preserve input order in the result.
  const ordered = anchors.length > 2 ? [anchors[0]!, anchors[anchors.length - 1]!, ...anchors.slice(1, -1)] : anchors
  for (const anchor of ordered) {
    if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) continue
    const preferred = { left: clamp(anchor.x - labelWidth / 2, padding, width - padding - labelWidth), top: clamp(anchor.y - labelHeight - 10, padding, height - padding - labelHeight) }
    let chosen: { left: number; top: number } | undefined = free(preferred.left, preferred.top) ? preferred : undefined
    if (!chosen) {
      let score = Infinity
      for (let top = padding; top + labelHeight <= height - padding; top += labelHeight + gap) for (let left = padding; left + labelWidth <= width - padding; left += labelWidth + gap) {
        const distance = (left - preferred.left) ** 2 + (top - preferred.top) ** 2
        if (distance < score && free(left, top)) { score = distance; chosen = { left, top } }
      }
    }
    if (chosen) result.push({ ...anchor, ...chosen, width: labelWidth, height: labelHeight })
  }
  return result.sort((a, b) => anchors.findIndex(anchor => anchor.frame === a.frame) - anchors.findIndex(anchor => anchor.frame === b.frame))
}
