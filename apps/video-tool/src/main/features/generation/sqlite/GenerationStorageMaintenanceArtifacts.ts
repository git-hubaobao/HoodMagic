import { lstat, mkdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { GenerationStorageMaintenanceRoot } from '../../../../shared/ipc/generationStorageMaintenance'
import { createControlledGenerationArtifactPathResolver } from './ControlledGenerationArtifactPathResolver'
import type { GenerationStorageMaintenancePort } from './GenerationStorageRuntime'

const managedRootPath = (dataDirectory: string, root: GenerationStorageMaintenanceRoot): string => {
  const base = resolve(dataDirectory)
  switch (root) {
    case 'generated_results':
      return join(base, 'generated-results')
    case 'legacy_image_artifacts':
      return join(base, 'image-artifacts')
    case 'local_assets':
      return join(base, 'local-assets')
    case 'text_content':
      return join(base, 'generation-v2', 'text-content')
  }
}

export const resolveGenerationStorageManagedRoot = async (
  dataDirectory: string,
  root: GenerationStorageMaintenanceRoot,
): Promise<string> => {
  const candidate = managedRootPath(dataDirectory, root)
  await mkdir(candidate, { recursive: true, mode: 0o700 })
  const info = await lstat(candidate)
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error('Generation storage maintenance root is not a controlled directory.')
  }
  return realpath(candidate)
}

export const resolveGenerationStorageControlledArtifacts = async (
  dataDirectory: string,
  maintenance: GenerationStorageMaintenancePort,
) => {
  const resolver = createControlledGenerationArtifactPathResolver(dataDirectory)
  return Object.freeze(
    await Promise.all(
      (await maintenance.listControlledArtifacts()).map(async (artifact) => {
        const filePath = await resolver(artifact)
        return Object.freeze({ artifactId: artifact.id, ...(filePath ? { filePath } : {}) })
      }),
    ),
  )
}
