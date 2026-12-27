import { defaultDeskProject, readDeskProject } from '../../../shared/workbench/agenticProject'
import { templates } from '../../../shared/workbench/solidTemplates'
import { describe, expect, it, vi } from 'vitest'
import { buildSolidModel } from './SolidModel'
import { SolidFiles, runProgram } from './SolidFiles'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const dialogs = vi.hoisted(() => ({ showOpenDialog:vi.fn(), showSaveDialog:vi.fn() }))
vi.mock('electron', () => ({dialog:dialogs}))
const dir = await mkdtemp(resolve('../../output/solid-'))
const files = new SolidFiles(dir)
const source = 'body = box(2,2,1) | cut(cyl(0.4,2))'

describe('director embedded geometry', () => {
  it('reads the old prop field without modifying its source', async () => {
    const before = defaultDeskProject()
    const shape = await runProgram('m = box(1,1,1)')
    const legacy = {...before.objects[0]!, kind:'prop', sculta:shape}
    const next = readDeskProject({...before,objects:[legacy,...before.objects.slice(1)]})
    expect(next.objects[0]?.solid).toEqual(shape)
    expect(legacy).not.toHaveProperty('solid')
  })
  it.each(templates)('compiles preset $en', async ({source}) => {
    expect((await runProgram(source)).triangles.length).toBeGreaterThan(0)
  })
  it.each([source, 'rod = thread(0.2,0.25,0.15,4)', 'legs = box(0.1,0.1,1) | radial(4,r=0.5)',
    'ring = torus(1,0.2)', 'left = box(1,1,1)\nright = sphere(0.5) | move(2,0,0)'])('builds %s', async program => {
    const mesh = await buildSolidModel({ shape:'program', dimensions:[1,1,1], source:program })
    expect(mesh.triangles.length).toBeGreaterThan(108)
    expect(mesh.diagnostics).toBeTruthy()
    expect(mesh.source).toBe(program)
  })
  it('rejects invalid code and file paths and recovers', async () => {
    await expect(runProgram('m = nonsense(')).rejects.toThrow()
    await expect(runProgram('m = load("C:/private.obj")', files)).rejects.toThrow()
    const mesh = await runProgram('m = box(1,2,3)')
    expect(Math.max(...mesh.triangles)).toBe(3)
    expect(Math.min(...mesh.triangles.filter((_,i)=>i%3===1))).toBe(0)
  })
  it.each(['obj','stl','glb','3mf','step','png','svg'] as const)('exports %s through Main', async format => {
    const filePath = join(dir,'model.'+format)
    dialogs.showSaveDialog.mockResolvedValue({filePath})
    expect(await files.export({source,format})).toBe(true)
    expect((await readFile(filePath)).length).toBeGreaterThan(100)
    if (['obj','stl','glb'].includes(format)) {
      dialogs.showOpenDialog.mockResolvedValue({filePaths:[filePath]})
      const token = await files.pick()
      const code = 'part = load("' + token + '")'
      expect((await runProgram(code, new SolidFiles(dir))).triangles.length).toBeGreaterThan(108)
      await writeFile(join(dir,'solid-assets', token!), 'corrupt')
      await expect(runProgram(code,files)).rejects.toThrow('素材内容')
    }
  })
})
