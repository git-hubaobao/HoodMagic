import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import {
  flattenReadyRuntimeCatalogModels,
  runtimeCatalogDefaultModelId,
  runtimeCatalogVideoCapabilities,
} from '../../../media/mediaCatalogModel'

/** Never chooses an arbitrary connection when several eligible configurations exist. */
export function canvasVideoDerivedModel(
  catalog: ProviderRuntimeCatalogPublicDto,
  kind: 'annotation' | 'reference' | 'extend',
  selectedId?: string,
) {
  const eligible = flattenReadyRuntimeCatalogModels(catalog, 'video', 'canvas').filter((item) => {
    const capabilities = runtimeCatalogVideoCapabilities(item)
    if (!capabilities) return false
    return kind === 'extend' ? capabilities.operations?.extend === 'ready' : kind === 'annotation'
      ? capabilities.annotationEditing === true
      : capabilities.supportsOmniReference && (capabilities.inputRules?.videoMax ?? 0) > 0
  })
  return (
    eligible.find((item) => item.model.modelConfigId === selectedId) ??
    eligible.find((item) => item.model.modelConfigId === runtimeCatalogDefaultModelId(catalog, 'video')) ??
    (eligible.length === 1 ? eligible[0] : undefined)
  )
}
