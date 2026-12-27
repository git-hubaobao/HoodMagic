import { LoadingManager, Box3, Mesh } from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'

export function parseModel(name:string,url:string,textures:Record<string,string>={}) {
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',')+1)), ch=>ch.charCodeAt(0))
  const manager = new LoadingManager()
  manager.setURLModifier(path=>{
    if (/^data:image\/(png|jpeg|webp);base64,/i.test(path)) return path
    const file = path.split(/[\\/]/).pop()!.toLowerCase()
    if (!Object.hasOwn(textures,file)) throw new Error('Missing texture')
    return textures[file]!
  })
  const model = /\.fbx$/i.test(name) ? new FBXLoader(manager).parse(bytes.buffer,'') :
    new OBJLoader(manager).parse(new TextDecoder().decode(bytes))
  let count = 0
  model.traverse(node=>{if(node instanceof Mesh) count+=node.geometry.getAttribute('position')?.count ?? 0})
  if (!count || count>3000000 || new Box3().setFromObject(model).isEmpty()) throw new Error('Invalid geometry')
  return model
}
