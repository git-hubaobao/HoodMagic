import { createHash } from 'node:crypto'
import { runProgram, type SolidFiles } from './SolidFiles'
import { directorSolid } from './DirectorSolids'
import type { SolidModelRequest, SolidMesh } from '../../../shared/workbench/director'
import { z } from 'zod'
import { KnownToolRejectionError } from '../../creative/CreativeToolRejection'

const invalid = ():never => {
  throw new KnownToolRejectionError('director_asset_invalid','Choose a bounded solid with a valid profile and dimensions.')
}

const size = z.number().min(.01).max(50)
const modelRequest = z.strictObject({
  shape: z.enum(['box', 'cylinder', 'sphere', 'cone', 'extrude', 'revolve', 'sweep']),
  profile: z.array(z.tuple([z.number().min(-1).max(1), z.number().min(-1).max(1)])).min(3).max(64).optional(),
  rail: z.array(z.tuple([z.number().min(-1).max(1), z.number().min(-1).max(1), z.number().min(-1).max(1)])).min(2).max(48).optional(),
  dimensions: z.tuple([size, size, size]),
  bevel: z.number().min(0).optional(),
  holeRadius: z.number().min(0).optional()
})

/** Historical scene metadata only. This description is never evaluated. */
export function solidSource(input: unknown): string {
  const parsed = modelRequest.safeParse(input)
  if (!parsed.success) return invalid()
  const { shape, dimensions: [width, height, depth], bevel = 0, holeRadius = 0 } = parsed.data
  const {profile,rail} = parsed.data
  if (shape === 'extrude' || shape === 'revolve' || shape === 'sweep') {
    if (!profile || bevel || holeRadius || (shape === 'sweep') !== !!rail) return invalid()
    const round = (v:number) => Number(v.toFixed(5))
    const points = (rows:number[][]) => '[' + rows.map(row=>'('+row.map(round).join(',')+')').join(',') + ']'
    const distinct = (rows:number[][]) => new Set(rows.map(row=>row.map(round).join(','))).size === rows.length
    if (!distinct(profile) || (rail && !distinct(rail))) return invalid()
    if (shape === 'revolve') {
      if (depth !== width || profile.some(([r,y],i)=>r<=0 || y<0 || (i>0 && y<=profile[i-1]![1]))) return invalid()
      return 'model = revolve(' + points(profile.map(([r,y])=>[r*width/2,y*height])) + ',segs=48)'
    }
    if (rail) {
      if (profile.length*rail.length > 1400) return invalid()
      const section = points(profile.map(([x,y])=>[x*width/2,y*depth/2]))
      const path = points(rail.map(([x,y,z])=>[x*width/2,-z*depth/2,y*height]))
      return 'model = sweep(' + section + ',' + path + ')'
    }
    if (profile.some(([,y])=>y<0)) return invalid()
    const face = points(profile.map(([x,y])=>[x*width/2,y*height]))
    return 'model = extrude2d(' + face + ',' + (-depth/2) + ',' + (depth/2) + ') | rotate(90,0,0)'
  }
  if (profile || rail) return invalid()
  if (shape !== 'box' && width !== depth || shape === 'sphere' && height !== width) return invalid()
  if (bevel && (shape !== 'box' || bevel < .001 || bevel * 2 >= Math.min(width, height, depth))) return invalid()
  if (holeRadius && (shape !== 'box' && shape !== 'cylinder' || holeRadius < .001 ||
      holeRadius + bevel >= Math.min(width, depth) / 2)) return invalid()
  // Existing descriptions use Z-up. The native director mesh uses Y-up.
  const solid = {
    box: `box(${width},${depth},${height})`,
    cylinder: `cyl(${width / 2},${height})`,
    cone: `cone(${width / 2},0,${height})`,
    sphere: `sphere(${width / 2})`
  }[shape]
  let source = 'model = ' + solid
  if (bevel) source += ` | bevel("all",${bevel},3)`
  if (holeRadius) source += ` | cut(cyl(${holeRadius},${height + Math.max(.01, height * .2)}))`
  return source
}

export async function buildSolidModel(request: SolidModelRequest, files?: SolidFiles): Promise<SolidMesh> {
  if (request?.shape === 'program') return runProgram(request.source, files)
  const source = solidSource(request)
  try {
    const triangles = directorSolid(request)
    if (!triangles.length || triangles.length > 90000 || triangles.length % 9) return invalid()
    if (request.shape === 'sweep') {
      // Sweep radii extend past the path. Fit the completed mesh to the requested bounds.
      for (let axis=0;axis<3;axis++) {
        let min=Infinity, max=-Infinity
        for (let i=axis;i<triangles.length;i+=3) {
          min=Math.min(min,triangles[i]!)
          max=Math.max(max,triangles[i]!)
        }
        if (max-min < .00001) return invalid()
        for (let i=axis;i<triangles.length;i+=3)
          triangles[i]=((triangles[i]!-min)/(max-min)-.5)*request.dimensions[axis]!
      }
    }
    let floor = Infinity
    for (let i = 1; i < triangles.length; i += 3) floor = Math.min(floor, triangles[i]!)
    for (let i = 1; i < triangles.length; i += 3) triangles[i] = triangles[i]! - floor
    if (triangles.some(v => !Number.isFinite(v) || Math.abs(v) > 100)) return invalid()
    // Hash the same float positions consumed by the renderer. Historical GLB hashes stay untouched.
    const positions = Float32Array.from(triangles, v => v === 0 ? 0 : v)
    const sha256 = createHash('sha256').update(positions).digest('hex')
    return { triangles: Array.from(positions), source, version: 'hoodmagic-solid/1', sha256 }
  } catch (error) {
    if (error instanceof KnownToolRejectionError) throw error
    throw new KnownToolRejectionError('director_model_invalid', 'Check the model dimensions, profile and path.')
  }
}
