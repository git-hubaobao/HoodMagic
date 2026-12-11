import type { CanvasPoint } from './canvasCommandModel'

export { resolveCompleteCanvasGroupSelection } from './canvasSelectionFrameModel'

export type CanvasMultiSelectionArrangeMode =
  | 'left'
  | 'center'
  | 'right'
  | 'top'
  | 'middle'
  | 'bottom'
  | 'distribute-horizontal'
  | 'distribute-vertical'

export type CanvasSelectionGeometry = Readonly<{
  id: string
  groupId?: string
  position: CanvasPoint
  width: number
  height: number
}>

type CanvasSelectionUnit = Readonly<{
  id: string
  nodes: readonly CanvasSelectionGeometry[]
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}>

const toSelectionUnits = (nodes: readonly CanvasSelectionGeometry[]): CanvasSelectionUnit[] => {
  const membersByUnit = new Map<string, CanvasSelectionGeometry[]>()
  for (const node of nodes) {
    const unitId = node.groupId ? `group:${node.groupId}` : `node:${node.id}`
    membersByUnit.set(unitId, [...(membersByUnit.get(unitId) ?? []), node])
  }
  return [...membersByUnit].map(([id, members]) => {
    const left = Math.min(...members.map((node) => node.position.x))
    const right = Math.max(...members.map((node) => node.position.x + node.width))
    const top = Math.min(...members.map((node) => node.position.y))
    const bottom = Math.max(...members.map((node) => node.position.y + node.height))
    return {
      id,
      nodes: members,
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
    }
  })
}

const orderedBy = (units: readonly CanvasSelectionUnit[], axis: 'x' | 'y'): CanvasSelectionUnit[] =>
  [...units].sort(
    (left, right) => (axis === 'x' ? left.left - right.left : left.top - right.top) || left.id.localeCompare(right.id),
  )

const translateUnit = (unit: CanvasSelectionUnit, delta: CanvasPoint): readonly (readonly [string, CanvasPoint])[] =>
  unit.nodes.map(
    (node) =>
      [
        node.id,
        {
          x: node.position.x + delta.x,
          y: node.position.y + delta.y,
        },
      ] as const,
  )

export const arrangeCanvasSelection = (
  nodes: readonly CanvasSelectionGeometry[],
  mode: CanvasMultiSelectionArrangeMode,
): ReadonlyMap<string, CanvasPoint> => {
  if (nodes.length < 2) return new Map()

  const units = toSelectionUnits(nodes)
  if (units.length < 2) return new Map()
  const left = Math.min(...units.map((unit) => unit.left))
  const right = Math.max(...units.map((unit) => unit.right))
  const top = Math.min(...units.map((unit) => unit.top))
  const bottom = Math.max(...units.map((unit) => unit.bottom))

  if (mode === 'left') {
    return new Map(units.flatMap((unit) => translateUnit(unit, { x: left - unit.left, y: 0 })))
  }
  if (mode === 'center') {
    const center = (left + right) / 2
    return new Map(
      units.flatMap((unit) =>
        translateUnit(unit, {
          x: center - (unit.left + unit.right) / 2,
          y: 0,
        }),
      ),
    )
  }
  if (mode === 'right') {
    return new Map(units.flatMap((unit) => translateUnit(unit, { x: right - unit.right, y: 0 })))
  }
  if (mode === 'top') {
    return new Map(units.flatMap((unit) => translateUnit(unit, { x: 0, y: top - unit.top })))
  }
  if (mode === 'middle') {
    const middle = (top + bottom) / 2
    return new Map(
      units.flatMap((unit) =>
        translateUnit(unit, {
          x: 0,
          y: middle - (unit.top + unit.bottom) / 2,
        }),
      ),
    )
  }
  if (mode === 'bottom') {
    return new Map(units.flatMap((unit) => translateUnit(unit, { x: 0, y: bottom - unit.bottom })))
  }
  if (units.length < 3) return new Map()

  if (mode === 'distribute-horizontal') {
    const ordered = orderedBy(units, 'x')
    const totalWidth = ordered.reduce((sum, unit) => sum + unit.width, 0)
    const gap = (right - left - totalWidth) / (ordered.length - 1)
    let x = left
    return new Map(
      ordered.flatMap((unit) => {
        const positions = translateUnit(unit, { x: x - unit.left, y: 0 })
        x += unit.width + gap
        return positions
      }),
    )
  }

  const ordered = orderedBy(units, 'y')
  const totalHeight = ordered.reduce((sum, unit) => sum + unit.height, 0)
  const gap = (bottom - top - totalHeight) / (ordered.length - 1)
  let y = top
  return new Map(
    ordered.flatMap((unit) => {
      const positions = translateUnit(unit, { x: 0, y: y - unit.top })
      y += unit.height + gap
      return positions
    }),
  )
}

export const expandCanvasSelectionIds = (
  nodes: readonly Readonly<{ id: string; groupId?: string }>[],
  selectedIds: ReadonlySet<string>,
  scope: 'nodes' | 'groups' = 'nodes',
): Set<string> => {
  // Membership is not selection intent. Group expansion is an explicit command,
  // while clicks, marquee, clipboard and deletion operate on the selected IDs.
  if (scope === 'nodes') return new Set(nodes.filter((node) => selectedIds.has(node.id)).map((node) => node.id))
  const selectedGroupIds = new Set(
    nodes.filter((node) => selectedIds.has(node.id) && node.groupId).map((node) => node.groupId as string),
  )
  return new Set(
    nodes
      .filter((node) => selectedIds.has(node.id) || Boolean(node.groupId && selectedGroupIds.has(node.groupId)))
      .map((node) => node.id),
  )
}
