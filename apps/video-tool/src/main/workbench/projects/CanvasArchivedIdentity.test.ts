import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { encodeWorkflowMaterialMention } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { portableProjectTestFixture } from './PortableProjectTestFixture'
import { allocateProjectIdentities, remapPortableProject, validatePortableReferenceClosure, portableAssetUrl } from './PortableProjectIdentityMap'
const close: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const f of close.splice(0)) await f() })
async function fixture() {
  const parent = resolve('../../tmp/canvas-identity-repair'); await mkdir(parent, {recursive: true})
  const root = await mkdtemp(join(parent, 'case-'))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); close.push(() => db.close())
  return portableProjectTestFixture(root, db)
}
function errorOf(run: () => unknown) { try {run(); return ''} catch(e) {return (e as Error).message} }
function removeOtherAReferences(bundle: any) {
  bundle.canvas.nodes = bundle.canvas.nodes.filter((n: any) => n.id !== 'old-result')
  bundle.canvas.edges = bundle.canvas.edges.filter((n: any) => n.id !== 'edge-old')
  bundle.canvas.nodes.find((n: any) => n.id === 'node-video').data.prompt = 'Animate'
}
describe('Archived graph identity mapping', () => {
  it('S03 archived incoming edge is allocated but its prompt mention cannot be remapped', async () => {
    const f = await fixture(), bundle: any = structuredClone(f.bundle); removeOtherAReferences(bundle)
    const index = bundle.canvas.nodes.findIndex((n: any) => n.id === 'node-image'), original = bundle.canvas.nodes[index]
    const incoming = { id: 'archived-edge', sourceNodeId: 'node-asset', targetNodeId: 'node-image', sourceHandle: 'image', targetHandle: 'referenceImages', order: 0, binding: { mode: 'asset', sourceNodeId: 'node-asset', assetId: 'asset-image' } }
    bundle.canvas.nodes[index] = { id: original.id, groupId: original.groupId, type: 'image_asset', position: original.position, data: { assetId: 'material-B', assetUrl: portableAssetUrl('material-B'), name: 'Converted', namespace: 'public', status: 'Active' }, materialOrigin: { node: original, incomingEdges: [incoming] } }
    bundle.canvas.edges = []
    expect(() => validatePortableReferenceClosure(bundle)).not.toThrow()
    original.data.prompt = encodeWorkflowMaterialMention('edge:archived-edge')
    const ids = allocateProjectIdentities(bundle)
    expect(ids.edges['archived-edge']).toBeDefined()
    const error = errorOf(() => remapPortableProject(bundle, ids))
    expect(error).toBe('')
  })
})
