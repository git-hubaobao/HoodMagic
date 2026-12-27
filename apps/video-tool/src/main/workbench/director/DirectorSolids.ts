import { ShapeUtils, Vector2, Vector3 } from 'three'
import type { SolidModelRequest } from '../../../shared/workbench/director'

type Ring = Vector3[]
const sides = 48
const circle = (radius: number) => Array.from({length: sides}, (_, i) => {
  const angle = i * Math.PI * 2 / sides
  return new Vector2(radius * Math.cos(angle), radius * Math.sin(angle))
})
// The X,-Z basis faces up. All sections run counterclockwise in their local plane.
const horizontal = (points: Vector2[], y: number) => points.map(p => new Vector3(p.x, y, -p.y))

class Surface {
  readonly triangles: number[] = []

  triangle(a: Vector3, b: Vector3, c: Vector3) {
    // At a pole or the end of a fillet the corresponding arc collapses to a point.
    if (a.equals(b) || b.equals(c) || c.equals(a)) return
    this.triangles.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
  }

  bridge(start: Ring, end: Ring) {
    for (let i = 0; i < start.length; i++) {
      const j = (i + 1) % start.length
      this.triangle(start[i]!, start[j]!, end[j]!)
      this.triangle(start[i]!, end[j]!, end[i]!)
    }
  }

  // A triangulation is shared by both caps even when their local frames differ.
  caps(profile: Vector2[], start: Ring, end: Ring, hole?: Vector2[]) {
    const holes = hole ? [hole] : []
    if (hole) {
      const bottom = horizontal(hole, start[0]!.y)
      const top = horizontal(hole, end[0]!.y)
      this.bridge(top, bottom)
      start = start.concat(bottom)
      end = end.concat(top)
    }
    const faces = ShapeUtils.triangulateShape(profile, holes)
    if (!faces.length) throw new Error('Empty profile')
    for (const face of faces) {
      const a = face[0]!, b = face[1]!, c = face[2]!
      this.triangle(start[c]!, start[b]!, start[a]!)
      this.triangle(end[a]!, end[b]!, end[c]!)
    }
  }
}

function box(surface: Surface, [width, height, depth]: SolidModelRequest['dimensions'], bevel: number, hole?: Vector2[]) {
  const x = width / 2 - bevel, z = depth / 2 - bevel
  const face = [new Vector2(x,z), new Vector2(-x,z), new Vector2(-x,-z), new Vector2(x,-z)]
  surface.caps(face, horizontal(face, 0), horizontal(face, height), hole)
  if (!bevel) {
    surface.bridge(horizontal(face, 0), horizontal(face, height))
    return
  }

  // Three quarter-circle subdivisions in both directions form spherical corners.
  let previous: Ring | undefined
  for (const level of [-3, -2, -1, 0, 1, 2, 3, 4]) {
    const angle = (level <= 0 ? level : level - 1) * Math.PI / 6
    const y = (level <= 0 ? bevel : height - bevel) + bevel * Math.sin(angle)
    const radius = level === -3 || level === 4 ? 0 : bevel * Math.cos(angle)
    const contour = face.flatMap((p, quadrant) => [0,1,2,3].map(step => {
      const a = (quadrant * 3 + step) * Math.PI / 6
      return new Vector2(p.x + radius * Math.cos(a), p.y + radius * Math.sin(a))
    }))
    const ring = horizontal(contour, y)
    if (previous) surface.bridge(previous, ring)
    previous = ring
  }
}

function lathe(surface: Surface, profile: [number, number][], hole?: Vector2[]) {
  const rings = profile.map(([radius, y]) => horizontal(circle(radius), y))
  for (let i = 1; i < rings.length; i++) surface.bridge(rings[i-1]!, rings[i]!)
  const [r0, y0] = profile[0]!, [r1, y1] = profile.at(-1)!
  const first = rings[0]!, last = rings.at(-1)!
  if (hole) {
    surface.caps(circle(r0), first, last, hole)
    return
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    if (r0) surface.triangle(first[j]!, first[i]!, new Vector3(0,y0,0))
    if (r1) surface.triangle(last[i]!, last[j]!, new Vector3(0,y1,0))
  }
}

function polygon(profile: number[][], x: number, y: number) {
  const points = profile.map(pair => new Vector2(pair[0]! * x, pair[1]! * y))
  const area = ShapeUtils.area(points)
  if (!area) throw new Error('Flat profile')
  // Reject self-crossing outlines before triangulating; a partial cap is not a solid.
  const side = (a: Vector2, b: Vector2, c: Vector2) => (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x)
  const apart = (a:number,b:number,c:number,d:number) => Math.max(a,b)<Math.min(c,d) || Math.max(c,d)<Math.min(a,b)
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i+1)%points.length]!
    for (let j = i+2; j < points.length; j++) {
      if (!i && j === points.length - 1) continue
      const c = points[j]!, d = points[(j+1)%points.length]!
      if (apart(a.x,b.x,c.x,d.x) || apart(a.y,b.y,c.y,d.y)) continue
      if (side(a,b,c)*side(a,b,d)<=0 && side(c,d,a)*side(c,d,b)<=0) throw new Error('Crossed outline')
    }
  }
  return area < 0 ? points.reverse() : points
}

function sweep(surface: Surface, profile: Vector2[], rail: Ring) {
  // Parallel transport the section to avoid twists where the rail changes curvature.
  const tangents = rail.slice(1).map((p,i) => p.clone().sub(rail[i]!).normalize())
  let previous = tangents[0]!
  const up = Math.abs(previous.y) < .99 ? new Vector3(0,1,0) : new Vector3(0,0,1)
  const u = up.cross(previous).normalize()
  const rings = rail.map((p,i) => {
    const incoming = tangents[i-1] ?? tangents[0]!
    const tangent = incoming.clone().add(tangents[i] ?? incoming).normalize()
    if (!tangent.lengthSq()) throw new Error('Reversing rail')
    const axis = previous.clone().cross(tangent)
    if (axis.lengthSq()) u.applyAxisAngle(axis.normalize(), previous.angleTo(tangent))
    const v = tangent.clone().cross(u).normalize()
    previous = tangent
    return profile.map(q => p.clone().addScaledVector(u,q.x).addScaledVector(v,q.y))
  })
  for (let i = 1; i < rings.length; i++) surface.bridge(rings[i-1]!, rings[i]!)
  surface.caps(profile, rings[0]!, rings.at(-1)!)
}

/** Build only the seven validated director shapes. No script parsing, I/O or external geometry. */
export function directorSolid(input: SolidModelRequest) {
  const surface = new Surface()
  const [width,height,depth] = input.dimensions
  const radius = width / 2
  const hole = input.holeRadius ? circle(input.holeRadius) : undefined
  switch (input.shape) {
    case 'box': box(surface, input.dimensions, input.bevel ?? 0, hole); break
    case 'cylinder': lathe(surface, [[radius,0],[radius,height]], hole); break
    case 'cone': lathe(surface, [[radius,0],[0,height]]); break
    case 'sphere':
      lathe(surface, Array.from({length:25}, (_, i) => {
        const a = i * Math.PI / 24
        return [i === 24 ? 0 : radius * Math.sin(a), radius * (1 - Math.cos(a))]
      }))
      break
    case 'revolve':
      lathe(surface, input.profile!.map(p => [p[0]! * radius, p[1]! * height]))
      break
    case 'extrude': {
      const section = polygon(input.profile!, radius, height)
      const back = section.map(p => new Vector3(p.x,p.y,-depth/2))
      const front = section.map(p => new Vector3(p.x,p.y,depth/2))
      surface.bridge(back, front)
      surface.caps(section, back, front)
      break
    }
    case 'sweep':
      sweep(surface, polygon(input.profile!, radius, depth/2), input.rail!.map(p =>
        new Vector3(p[0]! * radius, p[1]! * height, p[2]! * depth/2)))
      break
  }
  return surface.triangles
}
