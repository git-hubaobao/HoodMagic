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
    if (!capabilities || capabilities.operations?.reference !== 'ready') return false
    return kind === 'reference' || (kind === 'annotation' && capabilities.operations.edit === 'ready' && capabilities.annotationEditing === true)
  })
  return (
    eligible.find((item) => item.model.modelConfigId === selectedId) ??
    eligible.find((item) => item.model.modelConfigId === runtimeCatalogDefaultModelId(catalog, 'video')) ??
    (eligible.length === 1 ? eligible[0] : undefined)
  )
}
