import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { collectTransferredInputRetentionRoots } from './SqliteGenerationInputRetention'

import type {
  GenerationArtifactPathResolution,
  WorkspaceFileRetentionRoot,
  GenerationMaterializationRetentionInput,
  GenerationOrphanCandidate,
  GenerationOrphanSweepEvidence,
  GenerationOrphanSweepPlan,
  MarkGenerationOrphansInput,
  SweepGenerationOrphansInput,
} from './SqliteGenerationMaintenanceContracts'

type SqliteRow = Record<string, string | number | bigint | null>

const requiredText = (value: string, label: string): string => {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${label} is required.`)
  return normalized
}
const timestampMs = (value: string, label: string): number => {
  const normalized = requiredText(value, label)
  const result = Date.parse(normalized)
  if (!Number.isFinite(result)) throw new Error(`${label} is invalid.`)
  return result
}
const isPathInside = (root: string, candidate: string): boolean => {
  const child = relative(root, candidate)
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
}
const immutableJson = async (path: string, value: unknown): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
}
const sha256File = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256')
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', rejectPromise)
    stream.on('end', resolvePromise)
  })
  return hash.digest('hex')
}

const controlledArtifactIds = (database: DatabaseSync): readonly string[] =>
  Object.freeze(
    (
      database
        .prepare("SELECT id FROM artifacts WHERE locator_kind = 'controlled_local' ORDER BY id")
        .all() as SqliteRow[]
    ).map((row) => String(row.id)),
  )

const validateResolutions = async (
  database: DatabaseSync,
  resolutions: readonly GenerationArtifactPathResolution[],
  workspaceRoots: readonly WorkspaceFileRetentionRoot[] = [],
): Promise<Readonly<{ referencedPaths: ReadonlySet<string>; unresolvedArtifactIds: readonly string[] }>> => {
  const expectedIds = controlledArtifactIds(database)
  const byId = new Map<string, GenerationArtifactPathResolution>()
  for (const resolution of resolutions) {
    const artifactId = requiredText(resolution.artifactId, 'Generation artifact resolution id')
    if (byId.has(artifactId)) throw new Error(`Duplicate generation artifact resolution: ${artifactId}.`)
    byId.set(artifactId, resolution)
  }
  if (byId.size !== expectedIds.length || expectedIds.some((artifactId) => !byId.has(artifactId))) {
    throw new Error('Generation artifact resolutions do not exactly cover controlled local database artifacts.')
  }
  const referencedPaths = new Set<string>()
  const unresolvedArtifactIds: string[] = []
  for (const artifactId of expectedIds) {
    const filePath = byId.get(artifactId)?.filePath
    if (!filePath) {
      unresolvedArtifactIds.push(artifactId)
      continue
    }
    try {
      const info = await lstat(resolve(filePath))
      if (!info.isFile() || info.isSymbolicLink()) {
        unresolvedArtifactIds.push(artifactId)
        continue
      }
      referencedPaths.add(await realpath(resolve(filePath)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') unresolvedArtifactIds.push(artifactId)
      else throw error
    }
  }
  if (!Array.isArray(workspaceRoots) || workspaceRoots.length > 200_000) throw new Error('Workspace retention roots exceed the safety limit.')
  const seen = new Set<string>()
  for (const root of workspaceRoots) {
    if (!root || typeof root.rootId !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/u.test(root.rootId) || seen.has(root.rootId)) throw new Error('Invalid or duplicate workspace retention identity.')
    seen.add(root.rootId)
    const unresolvedId = `root:${root.rootId}`
    if (!root.filePath) { unresolvedArtifactIds.push(unresolvedId); continue }
    try {
      const info = await lstat(resolve(root.filePath))
      if (!info.isFile() || info.isSymbolicLink()) { unresolvedArtifactIds.push(unresolvedId); continue }
      referencedPaths.add(await realpath(resolve(root.filePath)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') unresolvedArtifactIds.push(unresolvedId)
      else throw error
    }
  }
  return Object.freeze({
    referencedPaths,
    unresolvedArtifactIds: Object.freeze(unresolvedArtifactIds),
  })
}

const listRegularFiles = async (managedRoot: string): Promise<readonly string[]> => {
  const rootInfo = await lstat(managedRoot)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error('Generation orphan managed root must be a regular non-symbolic directory.')
  }
  const canonicalRoot = await realpath(managedRoot)
  const files: string[] = []
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const candidate = join(directory, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) await visit(candidate)
      else if (entry.isFile()) {
        const canonical = await realpath(candidate)
        if (!isPathInside(canonicalRoot, canonical))
          throw new Error('Generation orphan candidate escaped its managed root.')
        files.push(canonical)
      }
    }
  }
  await visit(canonicalRoot)
  return Object.freeze(files)
}

const planCore = (plan: Omit<GenerationOrphanSweepPlan, 'planId' | 'planSha256'>): string => JSON.stringify(plan)

export const markGenerationArtifactOrphans = async (
  database: DatabaseSync,
  input: MarkGenerationOrphansInput,
): Promise<GenerationOrphanSweepPlan> => {
  const markedAtMs = timestampMs(input.markedAt, 'Generation orphan mark timestamp')
  if (
    !Number.isSafeInteger(input.gracePeriodMs) ||
    input.gracePeriodMs < 60_000 ||
    input.gracePeriodMs > 365 * 86_400_000
  ) {
    throw new RangeError('Generation orphan grace period must be between one minute and 365 days.')
  }
  const maximumCandidates = input.maximumCandidates ?? 10_000
  if (!Number.isSafeInteger(maximumCandidates) || maximumCandidates < 1 || maximumCandidates > 100_000) {
    throw new RangeError('Generation orphan candidate limit must be between 1 and 100000.')
  }
  const managedRoot = await realpath(resolve(requiredText(input.managedRoot, 'Generation orphan managed root')))
  const reportPath = resolve(requiredText(input.reportPath, 'Generation orphan mark report path'))
  if (isPathInside(managedRoot, reportPath))
    throw new Error('Generation orphan report must be stored outside the managed root.')
  const nativeRoots = input.dataDirectory
    ? await collectTransferredInputRetentionRoots(database, input.dataDirectory, managedRoot) : []
  const { referencedPaths, unresolvedArtifactIds } = await validateResolutions(
    database, input.resolutions, [...(input.workspaceRetentionRoots ?? []), ...nativeRoots],
  )
  const files = await listRegularFiles(managedRoot)
  const unreferenced = files.filter((filePath) => !referencedPaths.has(filePath))
  if (unreferenced.length > maximumCandidates) {
    throw new Error('Generation orphan candidate count exceeds the configured bounded report size.')
  }
  const candidates: GenerationOrphanCandidate[] = []
  for (const filePath of unreferenced) {
    const info = await lstat(filePath)
    candidates.push(
      Object.freeze({
        relativePath: relative(managedRoot, filePath).split(sep).join('/'),
        bytes: info.size,
        modifiedAtMs: info.mtimeMs,
        sha256: await sha256File(filePath),
      }),
    )
  }
  const core = Object.freeze({
    format: 'hoodmagic-generation-orphan-plan-v1' as const,
    managedRoot,
    markedAt: requiredText(input.markedAt, 'Generation orphan mark timestamp'),
    deleteAfter: new Date(markedAtMs + input.gracePeriodMs).toISOString(),
    gracePeriodMs: input.gracePeriodMs,
    databaseArtifactCount: controlledArtifactIds(database).length,
    unresolvedArtifactIds: Object.freeze([...unresolvedArtifactIds]),
    candidates: Object.freeze(candidates),
  })
  const planSha256 = createHash('sha256').update(planCore(core)).digest('hex')
  const plan = Object.freeze({ ...core, planId: `orphan-${planSha256.slice(0, 24)}`, planSha256 })
  await immutableJson(reportPath, plan)
  return plan
}

const parseOrphanPlan = (value: unknown): GenerationOrphanSweepPlan => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Generation orphan plan is invalid.')
  const plan = value as GenerationOrphanSweepPlan
  if (plan.format !== 'hoodmagic-generation-orphan-plan-v1' || !/^orphan-[a-f0-9]{24}$/u.test(plan.planId)) {
    throw new Error('Generation orphan plan format is unsupported.')
  }
  if (!Array.isArray(plan.candidates) || !Array.isArray(plan.unresolvedArtifactIds)) {
    throw new Error('Generation orphan plan arrays are invalid.')
  }
  const { planId: _planId, planSha256: _planSha256, ...core } = plan
  const hash = createHash('sha256').update(planCore(core)).digest('hex')
  if (hash !== plan.planSha256 || plan.planId !== `orphan-${hash.slice(0, 24)}`) {
    throw new Error('Generation orphan plan hash is invalid.')
  }
  return Object.freeze(plan)
}

export const sweepGenerationArtifactOrphans = async (
  database: DatabaseSync,
  input: SweepGenerationOrphansInput,
): Promise<GenerationOrphanSweepEvidence> => {
  const plan = parseOrphanPlan(JSON.parse(await readFile(resolve(input.planPath), 'utf8')) as unknown)
  const sweptAtMs = timestampMs(input.sweptAt, 'Generation orphan sweep timestamp')
  if (sweptAtMs < timestampMs(plan.deleteAfter, 'Generation orphan deletion timestamp')) {
    throw new Error('Generation orphan grace period has not elapsed.')
  }
  if (plan.unresolvedArtifactIds.length > 0) {
    throw new Error('Generation orphan sweep is blocked by unresolved controlled local artifacts.')
  }
  const nativeRoots = input.dataDirectory
    ? await collectTransferredInputRetentionRoots(database, input.dataDirectory, plan.managedRoot) : []
  const { referencedPaths, unresolvedArtifactIds } = await validateResolutions(
    database, input.resolutions, [...(input.workspaceRetentionRoots ?? []), ...nativeRoots],
  )
  if (unresolvedArtifactIds.length > 0) {
    throw new Error('Generation orphan sweep is blocked by current unresolved controlled local artifacts.')
  }
  const managedRoot = await realpath(plan.managedRoot)
  const deleted: string[] = []
  const missing: string[] = []
  const changed: string[] = []
  const referenced: string[] = []
  let bytesFreed = 0
  for (const candidate of plan.candidates) {
    if (
      !candidate.relativePath ||
      isAbsolute(candidate.relativePath) ||
      candidate.relativePath.split('/').includes('..')
    ) {
      throw new Error('Generation orphan candidate path is invalid.')
    }
    const candidatePath = resolve(managedRoot, ...candidate.relativePath.split('/'))
    if (!isPathInside(managedRoot, candidatePath))
      throw new Error('Generation orphan candidate escaped its managed root.')
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(candidatePath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        missing.push(candidate.relativePath)
        continue
      }
      throw error
    }
    if (!info.isFile() || info.isSymbolicLink()) {
      changed.push(candidate.relativePath)
      continue
    }
    const canonicalPath = await realpath(candidatePath)
    if (referencedPaths.has(canonicalPath)) {
      referenced.push(candidate.relativePath)
      continue
    }
    if (
      info.size !== candidate.bytes ||
      info.mtimeMs !== candidate.modifiedAtMs ||
      (await sha256File(candidatePath)) !== candidate.sha256
    ) {
      changed.push(candidate.relativePath)
      continue
    }
    const rechecked = await lstat(candidatePath)
    if (
      rechecked.size !== info.size ||
      rechecked.mtimeMs !== info.mtimeMs ||
      !rechecked.isFile() ||
      rechecked.isSymbolicLink()
    ) {
      changed.push(candidate.relativePath)
      continue
    }
    await rm(candidatePath)
    deleted.push(candidate.relativePath)
    bytesFreed += candidate.bytes
  }
  const evidence = Object.freeze({
    format: 'hoodmagic-generation-orphan-sweep-v1' as const,
    planId: plan.planId,
    sweptAt: requiredText(input.sweptAt, 'Generation orphan sweep timestamp'),
    deleted: Object.freeze(deleted),
    missing: Object.freeze(missing),
    changed: Object.freeze(changed),
    referenced: Object.freeze(referenced),
    bytesFreed,
  })
  await immutableJson(resolve(input.reportPath), evidence)
  return evidence
}

export const purgeCompletedGenerationMaterializations = (
  database: DatabaseSync,
  input: GenerationMaterializationRetentionInput,
): number => {
  timestampMs(input.completedBefore, 'Generation materialization retention cutoff')
  const limit = input.limit ?? 1_000
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) {
    throw new RangeError('Generation materialization retention limit must be between 1 and 10000.')
  }
  const rows = database
    .prepare(
      "SELECT operation_id FROM materialization_journal WHERE state = 'completed' AND updated_at < ? ORDER BY updated_at, operation_id LIMIT ?",
    )
    .all(input.completedBefore, limit) as SqliteRow[]
  const remove = database.prepare("DELETE FROM materialization_journal WHERE operation_id = ? AND state = 'completed'")
  let removed = 0
  for (const row of rows) removed += Number(remove.run(String(row.operation_id)).changes)
  return removed
}
