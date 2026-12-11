import type { createAssetPromotionAppLifecycle } from './MainCoreAssetDependencies'
import type { createMainVideoGenerationRuntimeComposition } from './MainVideoGenerationRuntimeComposition'

type AssetPromotionLifecycle = ReturnType<typeof createAssetPromotionAppLifecycle>
type VideoGenerationRuntimeComposition = ReturnType<typeof createMainVideoGenerationRuntimeComposition>

/** Keeps generation-result promotion wiring outside the Main Core composition root. */
export const bindMainCoreGenerationArtifactPromoter = (
  videoGenerationComposition: VideoGenerationRuntimeComposition,
  assetPromotionLifecycle: AssetPromotionLifecycle,
): void => {
  videoGenerationComposition.bindGenerationArtifactPromoter(async (input) => {
    if (input.signal?.aborted) return undefined
    const result = await assetPromotionLifecycle.promote({
      workflowId: input.workflowId,
      runId: input.runId,
      nodeId: input.nodeId,
      artifactId: input.artifactId,
      mediaKind: input.mediaKind,
      contentIdentity: input.contentIdentity,
      targetLibrary: 'public_url',
      name: `Generated ${input.mediaKind} ${input.artifactId}`.slice(0, 255),
    })
    return input.signal?.aborted ? undefined : result.asset?.assetUrl
  })
}
