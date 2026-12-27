import * as THREE from 'three'
import type { DirectorApi, DirectorMesh } from '../../../../../shared/workbench/director'
import { DirectorInputError, parseDirectorMesh } from '../../../../../shared/workbench/directorValidation'
import { disposeDirectorObject } from './DirectorObjects'

/** Flatten a single static model. No texture, URL, file path, animation or source document enters the scene. */
export async function readDirectorProp({source, bytes}: NonNullable<Awaited<ReturnType<DirectorApi['chooseDirectorProp']>>>): Promise<DirectorMesh> {
  const invalid = () => new DirectorInputError('director_model_invalid','Use a small static mesh without external dependencies.')
  const manager = new THREE.LoadingManager()
  manager.setURLModifier(()=>{ throw invalid() })
  let group: THREE.Group | undefined
  try {
    if (source === 'obj') {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
      group = new OBJLoader(manager).parse(new TextDecoder().decode(bytes))
    } else {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
      group = new FBXLoader(manager).parse(new Uint8Array(bytes).buffer,'')
    }
    group.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(group,true)
    const center = bounds.getCenter(new THREE.Vector3())
    center.y = bounds.min.y
    const size = Math.max(...bounds.getSize(new THREE.Vector3()).toArray())
    if (!(size > 0)) throw invalid()
    const triangles: number[] = [], point = new THREE.Vector3()
    group.traverse(child=>{
      if (!(child instanceof THREE.Mesh)) return
      const coords = child.geometry.getAttribute('position'), index = child.geometry.index
      const count = index?.count ?? coords.count
      if (count%3 || count*3 + triangles.length > 90000) throw invalid()
      for (let i=0;i<count;i++) {
        point.fromBufferAttribute(coords,index ? index.getX(i) : i).applyMatrix4(child.matrixWorld).sub(center).divideScalar(size)
        triangles.push(...point.toArray().map(v=>Number(v.toFixed(6))))
      }
    })
    return parseDirectorMesh({version:1,source,triangles})
  } catch { throw invalid() }
  finally { if (group) disposeDirectorObject(group) }
}
