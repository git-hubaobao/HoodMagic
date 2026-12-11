import { describe, expect, it } from 'vitest'
import { createCanvasTemplatePreview, parseCanvasTemplatePreview } from './canvasTemplatePreview'
import type { PortableProjectBundle } from './portableProject'

describe('immutable Canvas template preview', () => {
  it('uses the saved positions, connections, labels and original images without inventing nodes', () => {
    const image = 'a'.repeat(64) + '.png'
    const bundle = {canvas:{nodes:[{id:'a',type:'prompt',position:{x:-20,y:40},data:{label:'Actual prompt',text:'Private body'}},{id:'b',type:'image_asset',position:{x:430,y:90},data:{name:'Actual image',assetId:'asset-A',width:300,height:400}}],edges:[{sourceNodeId:'a',targetNodeId:'b'}]},materials:[{id:'asset-A',content:{kind:'managed',contentId:image,width:300,height:400}}],results:[]} as unknown as PortableProjectBundle
    const preview = createCanvasTemplatePreview(bundle)!
    expect(preview.nodes).toHaveLength(2)
    expect(preview.nodes[0]).toMatchObject({id:'a',x:-20,y:40,label:'Actual prompt'})
    expect(preview.nodes[1]).toMatchObject({id:'b',x:430,y:90,width:192,height:256,imageContentId:image})
    expect(preview.edges).toEqual([{source:'a',target:'b'}])
    expect(JSON.stringify(preview)).not.toContain('Private body')
    bundle.canvas.nodes[0]!.position.x=999
    expect(preview.nodes[0]!.x).toBe(-20)
    expect(parseCanvasTemplatePreview(preview)).toEqual(preview)
  })
  it('leaves an honest empty preview and rejects external locators or invalid geometry', () => {
    expect(createCanvasTemplatePreview({canvas:{nodes:[]}} as unknown as PortableProjectBundle)).toBeUndefined()
    const node={id:'a',x:0,y:0,width:200,height:100,label:'A',kind:'image_asset'}
    expect(parseCanvasTemplatePreview({version:1,nodes:[{...node,imageContentId:'https://remote.invalid/image.png'}],edges:[]})).toBeUndefined()
    expect(parseCanvasTemplatePreview({version:1,nodes:[{...node,x:NaN}],edges:[]})).toBeUndefined()
  })
})
