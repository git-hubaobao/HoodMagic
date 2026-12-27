import { describe, expect, it } from 'vitest'
import { packSceneProject, patchSceneFiles, unpackSceneProject } from '../../../shared/animation/remotionProject'
import { compileAnimation } from '../AnimationCompiler'
import { toolOutput } from '../../creative/runtime/NativeAgentWire'
import { validateAnimationNativeInput } from '../../creative/tools/NativeAnimationToolRegistry'

const project = {
  entry: 'src/Scene.tsx',
  files: [
    {path:'src/Scene.tsx', source:'import {Card} from "./Card"; export default () => <Card />'},
    {path:'src/Card.tsx', source:'import {Star} from "@remotion/shapes"; export const Card=()=> <Star points={5}/>'},
    {path:'node_modules/local/index.js',source:'never_send_to_model'},
    {path:'public/logo.png',source:'never_send_to_model'},
  ],
}
describe('portable animation project',()=>{
  it('compiles relative JSX and package imports entirely from the version snapshot', async()=>{
    const source = packSceneProject(project)
    expect((await compileAnimation(source)).ok).toBe(true)
    const next = patchSceneFiles(source,[{path:'src/Card.tsx',source:'export const Card = () => <div />'}])
    expect(unpackSceneProject(next)?.files[0]).toEqual(project.files[0])
    expect((await compileAnimation(next)).sourceHash).not.toBe((await compileAnimation(source)).sourceHash)
    expect(unpackSceneProject(source)).toEqual(project)
  })
  it('preserves file and location for a failed edit',async()=>{
    const source=patchSceneFiles(packSceneProject(project),[{path:'src/Card.tsx',source:'export const Card = () => <'}])
    expect((await compileAnimation(source)).diagnostics[0]).toMatchObject({line:1,message:expect.stringContaining('Card.tsx')})
  })
  it.each(['../outside.ts','/index.ts','C:/project.ts','node_modules/p/index.js','public/file.ts','.env.ts','a\\file.ts'])('bounds edits to project sources %s',path=>{
    expect(()=>patchSceneFiles(packSceneProject(project),[{path,source:'x'}])).toThrow()
  })
  it.each(['../../outside','fs','node:fs','electron','https://example.org/test.js','uninstalled-package'])('does not resolve host files or remote modules %s',async name=>{
    const source=patchSceneFiles('',[{path:'Scene.tsx',source:'import "' + name + '";export default () => <div/>'}])
    expect(await compileAnimation(source)).toMatchObject({ok:false,javascript:''})
  })
  it('lets the model request source files without serializing installed modules or image bytes',()=>{
    const args = {animationId:'work', sourceFile:'src/Card.tsx', offset:3}
    validateAnimationNativeInput('animation_get',args)
    const response = {result:{revision:2,content:{source:packSceneProject(project)}}}
    const {output} = toolOutput('animation_get',response,false,args)
    expect(output).not.toContain('never_send_to_model')
    expect(JSON.parse(output).result.content.scene.source).toBe(project.files[1]!.source.slice(3))
  })
})
