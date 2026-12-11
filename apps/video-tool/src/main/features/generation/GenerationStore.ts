import type { ProviderConfigurationTaskReference } from '../../media/ProviderConfigurationTaskReference'
import type {
  GenerationArtifact,
  GenerationMaterializationJournal,
  GenerationRun,
  GenerationRunDirectory,
  GenerationUnitOfWorkFactory,
  RemoteAssetLink,
} from '@hoodmagic/generation-core'

export type PersistedRemoteAssetLinkMatch = Readonly<{
  artifact: GenerationArtifact
  link: RemoteAssetLink
}>

export type PersistedRemoteAssetLinkQuery = Readonly<Pick<RemoteAssetLink, 'contentHash' | 'targetKey' | 'targetKind'>>

/**
 * Main-owned durable generation boundary.
 *
 * Implementations may use JSON, SQLite, or a read-only rollback projection, but database and
 * filesystem details must not escape this interface.
 */
export interface GenerationStore
  extends GenerationUnitOfWorkFactory,
    GenerationRunDirectory,
    Partial<GenerationMaterializationJournal> {
  listProviderConfigurationTaskReferences?(includeRunIds?: readonly string[]): Promise<readonly ProviderConfigurationTaskReference[]>
  getArtifact(workflowId: string, runId: string, artifactId: string): Promise<GenerationArtifact | undefined>
  adoptReadOnlyProjection(
    run: GenerationRun,
    artifacts: readonly GenerationArtifact[],
  ): Promise<readonly GenerationArtifact[]>
  findRemoteAssetLink(query: PersistedRemoteAssetLinkQuery): Promise<PersistedRemoteAssetLinkMatch | undefined>
  listRecoverableRemoteAssetLinks(): Promise<readonly PersistedRemoteAssetLinkMatch[]>
  upsertRemoteAssetLink(
    workflowId: string,
    runId: string,
    artifactId: string,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: RemoteAssetLink,
  ): Promise<GenerationArtifact>
  close?(): Promise<void>
}
