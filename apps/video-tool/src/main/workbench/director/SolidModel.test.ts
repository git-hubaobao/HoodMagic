import { it, expect } from 'vitest'
import { buildSolidModel, solidSource } from './SolidModel'
import { archProfile, vaseProfile, railSection, curvedRail } from '../../../shared/workbench/modelProfiles'
import type { SolidModelRequest } from '../../../shared/workbench/director'
import { Vector3 } from 'three'

it('limits solid dimensions and forbids arbitrary Solid source and file paths', () => {
  const base = {shape:'box', dimensions:[1,2,3]}
  for (const patch of [{source:'raw'}, {path:'x'}, {shape:'sphere'}, {dimensions:[Infinity,1,1]},
    {dimensions:[0,1,1]}, {holeRadius:.4,bevel:.1}, {bevel:.5}, {shape:'cone',dimensions:[1,1,1],holeRadius:.1}])
    expect(()=>solidSource({...base,...patch})).toThrow()
})

it('builds four solids on the ground in memory', async () => {
  for (const shape of ['box','cylinder','cone','sphere'] as const) {
    const mesh = await buildSolidModel({shape,dimensions:[2,shape==='sphere'?2:1,shape==='box'?3:2],
      bevel:shape==='box'?.05:0,holeRadius:shape==='box'||shape==='cylinder'?.2:0})
    expect(mesh.version).toBe('hoodmagic-solid/1')
    expect(mesh.triangles.length % 9).toBe(0)
    expect(mesh.triangles.length).toBeGreaterThan(108)
    const axes = [0,1,2].map(axis=>mesh.triangles.filter((_,i)=>i%3===axis))
    expect(Math.min(...axes[1]!)).toBeCloseTo(0)
    expect(Math.max(...axes[1]!)).toBeCloseTo(shape==='sphere'?2:1,1)
    expect(Math.max(...axes[2]!)).toBeCloseTo(shape==='box'?1.5:1,1)
    if (shape==='box'||shape==='cylinder')
      expect(Math.min(...axes[0]!.map((x,i)=>Math.hypot(x,axes[2]![i]!)))).toBeCloseTo(.2)
  }
})

const solids: SolidModelRequest[] = [
  {shape:'box', dimensions:[2,1,3]},
  {shape:'box', dimensions:[2,1,3], bevel:.07, holeRadius:.25},
  {shape:'cylinder', dimensions:[2,1,2], holeRadius:.2},
  {shape:'cone', dimensions:[2,1,2]},
  {shape:'sphere', dimensions:[2,2,2]},
  {shape:'extrude', dimensions:[3,4,.5], profile:archProfile},
  {shape:'revolve', dimensions:[1,1.6,1], profile:vaseProfile},
  {shape:'sweep', dimensions:[4,1.5,1], profile:railSection, rail:curvedRail},
]

it.each(solids)('produces a closed outward-facing $shape with repeatable native positions', async request => {
  const {triangles, sha256} = await buildSolidModel(request)
  expect((await buildSolidModel(request)).sha256).toBe(sha256)
  const boundaries = new Set<string>()
  let volume = 0
  for (let i=0; i<triangles.length; i+=9) {
    const point = (j:number) => new Vector3().fromArray(triangles,i+3*j)
    const a = point(0), b = point(1), c = point(2)
    volume += a.dot(b.clone().cross(c)) / 6
    for (const [start,end] of [[a,b],[b,c],[c,a]] as const) {
      const forward = start.toArray() + '|' + end.toArray()
      const reverse = end.toArray() + '|' + start.toArray()
      if (forward === reverse || boundaries.has(forward)) throw new Error('Invalid edge ' + forward)
      if (!boundaries.delete(reverse)) boundaries.add(forward)
    }
  }
  expect([...boundaries].slice(0,4)).toEqual([])
  expect(volume).toBeGreaterThan(0)
  if (request.shape === 'box' && !request.bevel) expect(volume).toBeCloseTo(6)
  if (request.shape === 'cylinder') expect(volume).toBeCloseTo(Math.PI * .96, 1)
})

it('rejects self-intersecting sections and reversing sweep rails', async () => {
  await expect(buildSolidModel({shape:'extrude',dimensions:[1,1,1],profile:[[0,0],[1,1],[0,1],[.5,0]]}))
    .rejects.toMatchObject({outcome:'not_executed'})
  await expect(buildSolidModel({shape:'sweep',dimensions:[1,1,1],profile:railSection,rail:[[0,0,0],[1,0,0],[.5,0,0]]}))
    .rejects.toMatchObject({outcome:'not_executed'})
})
