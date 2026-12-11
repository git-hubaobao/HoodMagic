import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { canonicalWorkbenchJson } from '../SqliteWorkbenchRecords'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import { assemblePortableProject, type AssembledPortableProject, type PortableProjectOriginal } from '../projects/PortableProjectAssembly'

export async function resolveTemplateOriginals(bundle: PortableProjectBundle, managed: ManagedContentStore, signal: AbortSignal): Promise<PortableProjectOriginal[]> {
  const originals: PortableProjectOriginal[] = []
  for (const file of bundle.manifest.files.filter((value) => value.path.startsWith('blobs/'))) {
    signal.throwIfAborted()
    const original = await managed.resolve(file.path.slice(6)).catch(() => undefined)
    if (!original || original.content.sha256 !== file.sha256 || original.content.sizeBytes !== file.sizeBytes || original.content.mimeType !== file.mimeType)
      throw new WorkbenchInputError('template_original_missing', `The fixed original ${file.path.slice(6)} is missing or has changed.`)
    originals.push(original)
  }
  return originals
}

/** Canonicalize before assembly, not after hashing its documents, so journal replay preserves checksums. */
export function assembleTemplateSnapshot(bundle: PortableProjectBundle, originals: readonly PortableProjectOriginal[]): AssembledPortableProject {
  return assemblePortableProject(JSON.parse(canonicalWorkbenchJson(bundle)) as PortableProjectBundle, originals)
}
