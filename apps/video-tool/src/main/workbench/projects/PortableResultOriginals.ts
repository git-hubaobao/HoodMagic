import { createHash } from 'node:crypto'
import type { PortableProjectBundle, PortableProjectMaterial } from '../../../shared/workbench/portableProject'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'

/**
 * Older valid projects may contain full historical originals without asset IDs.
 * Give every non-text output a declared material before allocating local identities.
 */
export function withPortableResultOriginals(bundle: PortableProjectBundle): PortableProjectBundle {
  const materials = [...bundle.materials]
  const results = bundle.results.map(snapshot => ({ ...snapshot, outputs: snapshot.outputs.map(output => {
    const content = output.content
    if (output.mediaKind === 'text' || content.kind !== 'managed' || content.assetId) return output
    const reference = { snapshotId: snapshot.id, outputId: output.id }
    const existing = materials.find(material => material.fromResult?.snapshotId === snapshot.id &&
      material.fromResult.outputId === output.id)
    const id = existing?.id ?? `result-material-${createHash('sha256')
      .update(JSON.stringify([snapshot.id, output.id])).digest('hex')}`
    const candidate = existing ?? materials.find(material => material.id === id)
    if (candidate && (candidate.mediaKind !== output.mediaKind || candidate.content.kind !== 'managed' ||
        candidate.content.contentId !== content.contentId || candidate.content.sha256 !== content.sha256 ||
        candidate.content.mimeType !== content.mimeType || candidate.content.sizeBytes !== content.sizeBytes ||
        candidate.fromResult?.snapshotId !== snapshot.id || candidate.fromResult.outputId !== output.id ||
        candidate.directorExportId !== snapshot.directorExportId)) {
      throw new WorkbenchInputError('project_result_material_conflict',
        'A historical original conflicts with its declared material identity.')
    }
    if (!candidate) {
      const material: PortableProjectMaterial = {
        id, name: output.name, mediaKind: output.mediaKind, content, fromResult: reference,
        ...(snapshot.directorExportId ? { directorExportId: snapshot.directorExportId } : {}),
      }
      materials.push(material)
    }
    return { ...output, content: { ...content, assetId: id } }
  }) }))
  return { ...bundle, materials, results }
}
