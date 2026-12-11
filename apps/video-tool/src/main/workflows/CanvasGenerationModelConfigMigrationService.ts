import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'
import { migrateCanvasGenerationModelConfigIds } from './CanvasGenerationModelConfigMigration'
import type { WorkflowRepository } from './workflowRepository'

export type CanvasGenerationModelConfigMigrationServiceDependencies = Readonly<{
  repository: Pick<WorkflowRepository, 'migrateCanvasGenerationModelConfigIds'>
  listRuntimeCatalog(): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
  migrateStoryboardBindings?(workflow: WorkflowDocument): Promise<WorkflowDocument>
}>

/**
 * Keeps legacy Canvas identity backfill in Main, where the ready catalog and
 * workflow document lock are both authoritative.
 */
export class CanvasGenerationModelConfigMigrationService {
  constructor(private readonly dependencies: CanvasGenerationModelConfigMigrationServiceDependencies) {}

  async migrateWorkflow(workflowId: string): Promise<WorkflowDocument> {
    const catalog = await this.dependencies.listRuntimeCatalog()
    return this.dependencies.repository.migrateCanvasGenerationModelConfigIds(
      workflowId,
      async (workflow) => {
        const migrated = migrateCanvasGenerationModelConfigIds(workflow, catalog).workflow
        return this.dependencies.migrateStoryboardBindings ? this.dependencies.migrateStoryboardBindings(migrated) : migrated
      },
    )
  }
}

export type CanvasModelConfigMigrationAwareRepository = WorkflowRepository &
  Readonly<{
    getPrimaryWorkflowWithModelConfigMigration(
      ...args: Parameters<WorkflowRepository['getPrimaryWorkflow']>
    ): Promise<WorkflowDocument>
  }>

/**
 * Adds one explicit Canvas query boundary without changing the repository's
 * persistence behavior or wrapping unrelated reads and writes.
 */
export const createCanvasModelConfigMigrationAwareRepository = (
  repository: WorkflowRepository,
  migration: Pick<CanvasGenerationModelConfigMigrationService, 'migrateWorkflow'>,
): CanvasModelConfigMigrationAwareRepository => {
  const getPrimaryWorkflowWithModelConfigMigration = async (
    ...args: Parameters<WorkflowRepository['getPrimaryWorkflow']>
  ): Promise<WorkflowDocument> => {
    const workflow = await repository.getPrimaryWorkflow(...args)
    return migration.migrateWorkflow(workflow.id)
  }
  return new Proxy(repository, {
    get(target, property) {
      if (property === 'getPrimaryWorkflowWithModelConfigMigration') {
        return getPrimaryWorkflowWithModelConfigMigration
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  }) as CanvasModelConfigMigrationAwareRepository
}
