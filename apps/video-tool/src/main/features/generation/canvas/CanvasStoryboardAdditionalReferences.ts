import { compileCanvasGraphContextPrompts, compileCanvasGraphMaterialReferences, type AssetItem, type CanvasCatalogModelCapability, type GenerationInputSnapshot, type WorkflowDocument, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { StoryboardValidationReference } from '../../../workbench/storyboard/StoryboardShotCompiler'
import type { CanvasGenerationBindingResolver } from './CanvasGenerationBindingResolver'
import type { FrozenCanvasStoryboardReference } from '../../../workbench/storyboard/StoryboardCanvasReferenceOriginals'

export type StoryboardAdditionalReferences = Readonly<{ references: GenerationInputSnapshot['references']; prompts?: readonly GenerationInputSnapshot['prompt'][]; validation: readonly StoryboardValidationReference[]; freeze?: () => Promise<readonly FrozenCanvasStoryboardReference[]> }>
export type ResolveStoryboardAdditionalReferences = (workflow: WorkflowDocument, node: WorkflowVideoGenerationNode, capability: CanvasCatalogModelCapability | undefined) => Promise<StoryboardAdditionalReferences>

/** The ordinary Canvas resolver verifies identities; no references are copied into the book. */
export function createStoryboardAdditionalReferenceResolver(bindings: CanvasGenerationBindingResolver, getAsset: (id: string) => Promise<AssetItem>, freeze?: (reference: GenerationInputSnapshot['references'][number], asset?: AssetItem) => Promise<FrozenCanvasStoryboardReference>): ResolveStoryboardAdditionalReferences {
  return async (workflow,node,capability) => {
    const state = await bindings.resolve(workflow,node)
    if (state.diagnostics.length) throw Object.assign(new Error(state.diagnostics.map(item=>item.message).join('\n')),{...state.diagnostics[0]})
    const context = compileCanvasGraphContextPrompts({ workflow, targetNodeId: node.id, selections: state.selections, candidates: state.candidates, artifacts: state.artifacts, catalog: () => capability })
    if(context.diagnostics.length) { const first = context.diagnostics[0]!; throw Object.assign(new Error(first.message),{...first,code:first.code === 'missing_input' ? 'upstream_text_empty' : first.code}) }
    // Show the composed row/context before model selection. Submission still validates its exact capability.
    if (!capability) return { references: [], prompts: context.prompts, validation: [] }
    const sources = new Set(workflow.edges.filter(edge=>edge.targetNodeId===node.id && edge.targetHandle!=='shotInput').map(edge=>edge.sourceNodeId))
    const ids = new Set<string>(node.data.operationReferenceAssets?.map(asset=>asset.assetId))
    for (const source of workflow.nodes) if (sources.has(source.id) && 'assetId' in source.data && typeof source.data.assetId==='string') ids.add(source.data.assetId)
    for (const edge of workflow.edges) if (edge.targetNodeId===node.id && edge.binding?.mode==='asset') ids.add(edge.binding.assetId)
    const assets = new Map<string,AssetItem>()
    const readAsset = async (id: string) => {
      try { return await getAsset(id) }
      catch { const edge = workflow.edges.find(edge => edge.targetNodeId === node.id && (edge.binding?.mode === 'asset' && edge.binding.assetId === id || workflow.nodes.some(source => source.id === edge.sourceNodeId && 'assetId' in source.data && source.data.assetId === id)))
        throw Object.assign(new Error('The Canvas reference original is missing.'), { code: 'material_source_missing', nodeId: node.id, ...(edge ? { edgeId: edge.id, portId: edge.targetHandle } : {}) }) }
    }
    await Promise.all([...ids].map(async id=>{const asset=await readAsset(id);if(asset.status!=='Active'||!/^[a-f0-9]{64}$/u.test(asset.contentHash??'')) throw Object.assign(new Error('A Canvas reference original is unavailable or has no verified hash.'),{code:'material_hash_missing'});assets.set(id,asset)}))
    const compiled=compileCanvasGraphMaterialReferences({workflow,targetNodeId:node.id,selections:state.selections,candidates:state.candidates,artifacts:state.artifacts,catalog:()=>capability,
      staticAssetContentIdentities:Object.fromEntries([...assets].map(([id,asset])=>[id,'sha256:'+asset.contentHash])),
      assetMediaKinds:Object.fromEntries([...assets].map(([id,asset])=>[id,asset.assetType==='Image'?'image':asset.assetType==='Video'?'video':'audio'])),
    })
    if(compiled.diagnostics.length) throw Object.assign(new Error(compiled.diagnostics.map(item=>item.message).join('\n')),{...compiled.diagnostics[0]})
    for (const ref of compiled.references) if (ref.source.kind==='asset' && !assets.has(ref.source.assetId)) {
      const asset=await readAsset(ref.source.assetId)
      if(asset.status!=='Active'||asset.contentHash!==ref.contentHash) throw Object.assign(new Error('The Canvas reference identity changed.'),{code:'material_hash_missing'})
      assets.set(asset.id,asset)
    }
    return {references:compiled.references,prompts:context.prompts,validation:compiled.references.map(ref=>{const asset=ref.assetId?assets.get(ref.assetId):undefined;const seconds=asset?.videoInputMediaFacts?.durationSeconds;return {role:ref.role,original:{mediaKind:ref.mediaKind as 'image'|'video'|'audio',...(seconds===undefined?{}:{durationMs:seconds*1000})}}}), ...(freeze ? {freeze:()=>Promise.all(compiled.references.map(ref=>freeze(ref,ref.source.kind==='asset'?assets.get(ref.source.assetId):undefined)))} : {})}
  }
}
