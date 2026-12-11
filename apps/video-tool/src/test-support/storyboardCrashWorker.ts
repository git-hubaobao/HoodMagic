import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { GenerationArtifact, GenerationExecutor, GenerationRun } from '@hoodmagic/generation-core'
import type { StoryboardCell, StoryboardCommandEnvelope, StoryboardCommandReceipt } from '../shared/workbench/storyboardContracts'
import { CanvasStoryboardCommandService } from '../main/features/generation/canvas/CanvasStoryboardCommandService'
import type { CanvasStoryboardInputService } from '../main/features/generation/canvas/CanvasStoryboardInputService'
import { GenerationRuntimeHost } from '../main/features/generation/GenerationRuntimeHost'
import {
  configureGenerationDatabaseLifecycle,
  migrateGenerationDatabaseLifecycle,
} from '../main/features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { createGenerationDatabaseMigrationPlan } from '../main/features/generation/sqlite/SqliteGenerationMigrationPlan'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import {
  GENERATION_DATABASE_APPLICATION_ID,
  GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V1_SQL,
  GENERATION_DATABASE_SCHEMA_VERSION,
} from '../main/features/generation/sqlite/SqliteGenerationSchema'
import { StoryboardCellGenerationService } from '../main/workbench/storyboard/StoryboardCellGenerationService'
import { StoryboardGenerationOwnerGuard } from '../main/workbench/storyboard/StoryboardGenerationOwnerGuard'
import type { WorkbenchStorePort } from '../main/workbench/WorkbenchStoreContracts'
import { WorkflowRepository } from '../main/workflows/workflowRepository'

// Invoked only by the isolated acceptance test. Abrupt self-exit never terminates another process.
const argument = (index: number): string => {
  const value = process.argv.slice(-3)[index]
  if (!value) throw new Error('Missing isolated crash-worker argument')
  return value
}
const stage = argument(0),
  action = argument(1),
  directoryInput = argument(2)
const directory = resolve(directoryInput)
const sandboxRoot = resolve(process.cwd(), '..', '..', 'tmp', 'main-tests')
const child = relative(sandboxRoot, directory)
assert(child && !child.startsWith('..') && !isAbsolute(child), 'Only a new test profile may be used')
assert(existsSync(join(directory, '.storyboard-crash-fixture')), 'Missing isolated-fixture ownership marker')
const databasePath = join(directory, 'generation.sqlite')
const journalPath = join(directory, 'events.jsonl')
const at = '2026-10-16T00:00:00.000Z'
const resultText = 'Durable isolated storyboard result'
const journal = (event: string, details: object = {}) =>
  appendFileSync(journalPath, JSON.stringify({ event, pid: process.pid, ...details }) + '\n', { flush: true })
const crash = (where: string): never => {
  journal('crash', { stage: where })
  process.exit(74)
}
const save = (name: string, value: unknown) =>
  writeFileSync(join(directory, name), JSON.stringify(value), { flush: true })
const load = (name: string) => JSON.parse(readFileSync(join(directory, name), 'utf8'))
const events = () =>
  existsSync(journalPath)
    ? readFileSync(journalPath, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
const plan = (version: number) =>
  createGenerationDatabaseMigrationPlan({
    applicationId: GENERATION_DATABASE_APPLICATION_ID,
    initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
    initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL,
    version,
  })

async function migration() {
  if (action === 'crash') {
    const db = new DatabaseSync(databasePath)
    configureGenerationDatabaseLifecycle(db, 1000)
    migrateGenerationDatabaseLifecycle(db, plan(18), at)
    for (const kind of ['chat', 'canvas']) {
      const scope = kind + '-scope',
        run = kind + '-run',
        node = kind + '-node'
      const owner =
        kind === 'chat'
          ? { kind, workspaceItemId: kind, messageId: node }
          : { kind, workspaceItemId: kind, workflowId: scope, nodeId: node }
      db.prepare('INSERT INTO workflows(id,created_at,updated_at) VALUES(?,?,?)').run(scope, at, at)
      db.prepare('INSERT INTO generation_execution_scopes(id,kind,workspace_item_id,created_at) VALUES(?,?,?,?)').run(
        scope,
        kind,
        kind,
        at,
      )
      db.prepare(
        "INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,completed_at,owner_json) VALUES(?,?,?,'text','succeeded',1,1,?,?,'{}','{}','user',0,?,?,?,?)",
      ).run(run, scope, node, kind + '-command', kind + '-fingerprint', at, at, at, JSON.stringify(owner))
      db.prepare(
        "INSERT INTO artifacts(id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,locator_kind,locator_value,content_identity,metadata_json,created_at) VALUES(?,?,?,?,'text','text',0,1,'available','inline_text',?,?,'{}',?)",
      ).run(
        kind + '-artifact',
        scope,
        run,
        node,
        kind + ' historical text',
        'sha256:' +
          createHash('sha256')
            .update(kind + ' historical text')
            .digest('hex'),
        at,
      )
    }
    db.prepare(
      "INSERT INTO chat_audio_messages(id,workspace_item_id,execution_scope_id,first_run_id,mode,prompt,lyrics,created_at,updated_at) VALUES('chat-node','chat','chat-scope','chat-run','speech','Retained old Chat prompt','',?,?)",
    ).run(at, at)
    const before = db.prepare('SELECT id,owner_json,input_snapshot_json FROM generation_runs ORDER BY id').all()
    save('migration-before.json', before)
    const schema = plan(19)
    const interrupted = {
      ...schema,
      migrations: schema.migrations.map((m) =>
        m.version === 19
          ? {
              ...m,
              apply(database: DatabaseSync) {
                m.apply?.(database)
                crash('migration-before-commit')
              },
            }
          : m,
      ),
    }
    migrateGenerationDatabaseLifecycle(db, interrupted, at)
    throw new Error('Migration crash point not reached')
  }
  const before = new DatabaseSync(databasePath)
  configureGenerationDatabaseLifecycle(before, 1000)
  assert.equal(before.prepare('PRAGMA user_version').get()?.user_version, 18)
  assert.equal(before.prepare("SELECT name FROM sqlite_master WHERE name='storyboard_books'").get(), undefined)
  assert.deepEqual(before.prepare('PRAGMA foreign_key_check').all(), [])
  assert.deepEqual(
    before
      .prepare('SELECT id,owner_json,input_snapshot_json FROM generation_runs ORDER BY id')
      .all()
      .map((x) => ({ ...x })),
    load('migration-before.json'),
  )
  before.close()
  const store = new SqliteGenerationRepository(databasePath)
  for (const kind of ['chat', 'canvas']) {
    const projection = await store.readAtomicProjection(kind + '-scope')
    assert.equal(projection.runs.length, 1)
    assert.equal(projection.runs[0]?.id, kind + '-run')
    assert.equal(projection.artifacts.length, 1)
    assert.deepEqual(projection.artifacts[0]?.locator, { kind: 'inline_text', text: kind + ' historical text' })
  }
  const messages = await store.workbench({ type: 'chatAudioMessages', input: { workspaceItemId: 'chat' } })
  assert.equal(messages.total, 1)
  assert.equal(messages.items[0]?.prompt, 'Retained old Chat prompt')
  const doc = await store.workbench({
    type: 'createStoryboardBook',
    input: { commandId: 'after-upgrade', title: 'New book after recovery' },
  })
  assert(doc.book.bookId)
  await store.close()
  const db = new DatabaseSync(databasePath)
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, GENERATION_DATABASE_SCHEMA_VERSION)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  db.close()
  save('report.json', {
    stage,
    rolledBackVersion: 18,
    upgradedVersion: GENERATION_DATABASE_SCHEMA_VERSION,
    chatHistory: 1,
    canvasHistory: 1,
    foreignKeys: 'passed',
    integrity: 'ok',
  })
}

async function generation() {
  const store = new SqliteGenerationRepository(databasePath)
  const doc =
    action === 'crash'
      ? await store.workbench({
          type: 'createStoryboardBook',
          input: { commandId: 'book', title: 'Isolated crash acceptance' },
        })
      : undefined
  const cell = doc?.cells.find((c) => doc.columns.find((column) => column.columnId === c.columnId)?.kind === 'text')
  if (action === 'crash') {
    assert(cell, 'The isolated fixture must have a text cell')
    save('cell-before.json', cell)
  }
  const originalCell: StoryboardCell = load('cell-before.json')
  const request = cell
    ? {
        commandId: 'original-command',
        target: { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId },
        expectedValueRevision: 0,
        expectedDraftRevision: 0,
        expectedContextToken: 'context',
      }
    : load('request.json')
  if (action === 'crash') save('request.json', request)
  const artifact = (run: GenerationRun): GenerationArtifact => ({
    id: 'artifact-' + run.id,
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'text',
    role: 'text',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    origin: 'provider_generation',
    locator: { kind: 'inline_text', text: resultText },
    contentIdentity: 'sha256:' + createHash('sha256').update(resultText).digest('hex'),
    metadata: {},
    createdAt: at,
  })
  const executor: GenerationExecutor<null> = {
    mediaKind: 'text',
    capabilities: {
      mediaKind: 'text',
      asynchronous: false,
      supportsCancellation: true,
      supportsReconciliation: false,
      supportsMultipleOutputs: false,
      supportsIdempotencyKey: false,
      maxOutputs: 1,
      acceptedInputMedia: [],
    },
    prepare: async () => {
      journal('executor-prepare')
      if (action === 'crash' && stage === 'accepted') crash(stage)
      return null
    },
    submit: async (_prepared, context) => {
      journal('provider-submit', { runId: context.run.id, commandId: context.run.commandId })
      return { disposition: 'completed', artifacts: [artifact(context.run)] }
    },
    reconcile: async () => ({ status: 'unknown' }),
    cancel: async () => ({ disposition: 'cancelled' }),
    materialize: async (run) => [artifact(run)],
  }
  const host = new GenerationRuntimeHost({
    dataDirectory: directory,
    store,
    getWorkflow: async () => {
      throw new Error('Storyboard must not query Canvas')
    },
    reconcileDelayMs: 0,
  })
  host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store))
  host.registerExecutor(executor)
  const preparationStage = stage === 'prepared' || stage === 'submission_unknown'
  const port: WorkbenchStorePort = {
    async workbench(call) {
      const result = await store.workbench(call)
      if (action === 'crash' && preparationStage && call.type === 'prepareStoryboardGeneration') {
        if (stage === 'submission_unknown')
          await store.workbench({
            type: 'updateStoryboardGeneration',
            input: {
              commandId: request.commandId,
              target: request.target,
              state: 'submission_unknown',
              errorCode: 'storyboard_acceptance_unknown',
            },
          })
        crash(stage)
      }
      if (action === 'crash' && stage === 'adopted' && call.type === 'applyStoryboardCommand') {
        const command = call.input as StoryboardCommandEnvelope
        assert.equal(command.operation.kind, 'adoptCellVersion')
        save('adoption-receipt.json', result)
        journal('explicit-adoption-committed', { commandId: command.commandId })
        // The real worker transaction committed, but its caller never receives the receipt.
        crash(stage)
      }
      return result
    },
  }
  const service = new StoryboardCellGenerationService({
    store: port,
    host,
    prepare: async () => ({
      mediaKind: 'text',
      inputSnapshot: { prompt: 'Frozen crash recipe' },
      configurationSnapshot: { modelConfigId: 'mock-only' },
      dependencyGuard: {
        cells: [{ cellId: request.target.cellId, expectedValueRevision: 0, expectedDraftRevision: 0 }],
      },
      contextToken: 'context',
      contentIds: [],
      diagnostics: [],
    }),
    materialize: async (run, item) => {
      if (action === 'crash' && stage === 'artifact') crash(stage)
      if (action === 'crash' && stage === 'edited') {
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'manual-edit-before-result', clientId: 'crash-fixture', bookId: request.target.bookId,
            guard: { cells: [{ cellId: request.target.cellId, expectedValueRevision: 0 }] },
            operation: { kind: 'setCellValue', cellId: request.target.cellId, value: { kind: 'text', text: 'Keep the later manual edit' } },
          },
        })
        save('cell-edited.json', await store.workbench({ type: 'getStoryboardCell', input: { target: request.target } }))
        journal('manual-edit-before-late-result')
        crash(stage)
      }
      return {
        versionId: 'version-' + run.id,
        cellId: run.nodeId,
        origin: 'generation',
        text: resultText,
        createdAt: item.createdAt,
        sourceRunId: run.id,
        sourceArtifactId: item.id,
        frozenInputId: run.commandId,
      }
    },
    adopted: () => journal('generated-result-placed'),
    changed: () => {},
  })
  if (action === 'crash') {
    await service.start(request)
    await host.waitForIdle()
    const completed = await service.get({ commandId: request.commandId, target: request.target })
    if (stage === 'candidate' || stage === 'adopted') {
      assert.equal(completed?.state, 'succeeded')
      assert.equal(completed?.versionIds.length, 1)
      const current = await store.workbench({ type: 'getStoryboardCell', input: { target: request.target } })
      assert.deepEqual(current.value, { kind: 'text', text: resultText }, 'An unchanged new generation writes its original cell')
      assert.equal(current.valueRevision, 1)
      assert.deepEqual(current.draft, originalCell.draft)
      assert.equal(current.draftRevision, originalCell.draftRevision)
      const versions = await store.workbench({ type: 'listStoryboardCellVersions', input: request.target })
      assert.equal(versions.length, 2, 'One artifact identity and its directly generated body snapshot are durable')
      const candidate = versions.find(version => version.versionId === completed?.versionIds[0])
      assert(candidate)
      assert.equal(candidate.text, resultText)
      assert.equal(candidate.value, undefined)
      assert.equal(versions.filter(version => version.sourceArtifactId !== undefined).length, 1)
      journal('generated-result-saved-before-crash', { versionId: candidate.versionId, valueRevision: current.valueRevision })
      if (stage === 'candidate') crash(stage)
      const adoption: StoryboardCommandEnvelope = {
        commandId: 'explicit-adoption',
        clientId: 'crash-fixture',
        bookId: request.target.bookId,
        guard: { cells: [{ cellId: request.target.cellId, expectedValueRevision: current.valueRevision }] },
        operation: { kind: 'adoptCellVersion', cellId: request.target.cellId, versionId: candidate.versionId },
      }
      save('adoption-request.json', adoption)
      await port.workbench({ type: 'applyStoryboardCommand', input: adoption })
    }
    throw new Error('Crash point not reached: ' + stage)
  }
  await host.recoverOnStartup()
  await host.waitForIdle()
  let lookupFailurePreservedState = false
  if (preparationStage) {
    const queries = host.queries as typeof host.queries & {
      getCommandRun(workflowId: string, commandId: string): Promise<GenerationRun | undefined>
    }
    assert.equal(typeof queries.getCommandRun, 'function', 'Recovery must query durable Host command admission')
    const lookup = queries.getCommandRun.bind(queries)
    queries.getCommandRun = async () => {
      throw new Error('Injected admission lookup unavailable')
    }
    await service.initialize()
    await assert.rejects(
      service.get({ commandId: request.commandId, target: request.target }),
      /Injected admission lookup unavailable/,
    )
    const pending = await store.workbench({
      type: 'getStoryboardGenerationRecord',
      input: { commandId: request.commandId, target: request.target },
    })
    assert.equal(pending?.view.state, stage === 'prepared' ? 'preparing' : 'submission_unknown')
    assert.equal(events().filter((item) => item.event === 'provider-submit').length, 0)
    lookupFailurePreservedState = true
    queries.getCommandRun = lookup
  }
  await service.initialize()
  await service.initialize()
  const first = await service.get({ commandId: request.commandId, target: request.target })
  const repeated = await service.start(request)
  const repeatedAgain = await service.start(request)
  assert.equal(repeated.runId, first?.runId)
  assert.equal(repeatedAgain.runId, first?.runId)
  let explicitNewCommandAccepted = false
  if (preparationStage) {
    assert.equal(first?.state, 'failed')
    assert.equal(first?.errorCode, 'storyboard_preparation_interrupted')
    assert.equal(events().filter((item) => item.event === 'provider-submit').length, 0)
    const freshAttempt = await service.start({ ...request, commandId: 'new-command-after-restart' })
    assert.equal(freshAttempt.commandId, 'new-command-after-restart')
    await host.waitForIdle()
    assert.equal((await service.get({ commandId: freshAttempt.commandId, target: request.target }))?.state, 'succeeded')
    explicitNewCommandAccepted = true
  }
  let current = await store.workbench({ type: 'getStoryboardCell', input: { target: request.target } })
  const records = await store.workbench({ type: 'listStoryboardGenerationRecords', input: { target: request.target } })
  assert.equal(records.length, preparationStage ? 2 : 1)
  const calls = events().filter((item) => item.event === 'provider-submit')
  assert.equal(calls.length, preparationStage || ['artifact', 'candidate', 'adopted', 'edited'].includes(stage) ? 1 : 0)
  if (preparationStage) assert.equal(calls.filter((item) => item.commandId === request.commandId).length, 0)
  const automaticPlacements = events().filter((item) => item.event === 'generated-result-placed').length
  assert.equal(automaticPlacements, preparationStage || ['artifact', 'candidate', 'adopted'].includes(stage) ? 1 : 0, 'Recovery does not repeat a committed direct placement')
  if (stage === 'accepted') assert.deepEqual(current, originalCell, 'An interrupted pre-submission task cannot change the cell')
  if (preparationStage || stage === 'artifact' || stage === 'candidate') {
    assert.deepEqual(current.value, { kind: 'text', text: resultText })
    assert.equal(current.valueRevision, 1)
  }
  let editConflictProtected = false
  if (stage === 'edited') {
    assert(first)
    assert.deepEqual(current, load('cell-edited.json'), 'A late result after restart must preserve the later manual edit')
    assert.deepEqual(current.value, { kind: 'text', text: 'Keep the later manual edit' })
    assert.equal(current.valueRevision, 1)
    assert.equal(first?.state, 'succeeded')
    assert.equal(first.versionIds.length, 1)
    const versions = await store.workbench({ type: 'listStoryboardCellVersions', input: request.target })
    assert.equal(versions.length, 2, 'One manual body snapshot and one late artifact candidate are retained')
    assert.equal(versions.filter(version => version.sourceArtifactId !== undefined).length, 1)
    assert.equal(versions.find(version => version.versionId === first.versionIds[0])?.text, resultText)
    assert.equal(events().filter(item => item.event === 'manual-edit-before-late-result').length, 1)
    editConflictProtected = true
  }
  const completedStage = ['artifact', 'candidate', 'adopted'].includes(stage)
  let adoption: StoryboardCommandEnvelope | undefined
  let adoptionReceipt: StoryboardCommandReceipt | undefined
  let candidatePreservedBeforeAdopt = false
  let adoptedHistoryReadable = false
  if (completedStage) {
    assert(first)
    assert.equal(first?.state, 'succeeded')
    assert.equal(first?.versionIds.length, 1)
    const beforeAdoption = await store.workbench({ type: 'listStoryboardCellVersions', input: request.target })
    assert.equal(beforeAdoption.length, stage === 'adopted' ? 3 : 2)
    const candidate = beforeAdoption.find((version) => version.versionId === first.versionIds[0])
    assert(candidate, 'The durable artifact candidate must be independently readable')
    assert.equal(candidate.value, undefined)
    assert.equal(candidate.text, resultText)
    assert.equal(candidate.sourceRunId, first.runId)
    assert.equal(candidate.sourceArtifactId, 'artifact-' + first.runId)
    assert.equal(candidate.frozenInputId, request.commandId)
    if (stage === 'adopted') {
      assert.equal(events().filter((item) => item.event === 'generated-result-saved-before-crash').length, 1)
      assert.equal(events().filter((item) => item.event === 'explicit-adoption-committed').length, 1)
      adoption = load('adoption-request.json')
      adoptionReceipt = load('adoption-receipt.json')
    } else {
      assert.deepEqual(current.value, { kind: 'text', text: resultText })
      assert.equal(current.valueRevision, 1, 'Cold recovery cannot write the generated body twice')
      adoption = {
        commandId: 'explicit-adoption',
        clientId: 'crash-fixture',
        bookId: request.target.bookId,
        guard: { cells: [{ cellId: request.target.cellId, expectedValueRevision: current.valueRevision }] },
        operation: { kind: 'adoptCellVersion', cellId: request.target.cellId, versionId: candidate.versionId },
      }
      adoptionReceipt = await store.workbench({ type: 'applyStoryboardCommand', input: adoption })
      current = await store.workbench({ type: 'getStoryboardCell', input: { target: request.target } })
    }
    candidatePreservedBeforeAdopt = true
    assert.deepEqual(current.value, { kind: 'text', text: resultText })
    assert.equal(current.valueRevision, 2, 'One direct generation and one explicit history adoption each write once')
    assert.deepEqual(current.draft, originalCell.draft)
    assert.equal(current.draftRevision, originalCell.draftRevision)
    const versions = await store.workbench({ type: 'listStoryboardCellVersions', input: request.target })
    assert.equal(versions.length, 3, 'One artifact identity, one generated body and one explicit restore are retained')
    const candidates = versions.filter((version) => version.sourceArtifactId !== undefined)
    const adoptedValues = versions.filter((version) => version.sourceArtifactId === undefined)
    assert.equal(candidates.length, 1)
    assert.equal(adoptedValues.length, 2)
    const generatedBody = adoptedValues.find(version => version.origin === 'generation')
    const restoredBody = adoptedValues.find(version => version.versionId === current.currentValueVersionId)
    assert(generatedBody)
    assert.equal(restoredBody?.origin, 'restore')
    for (const valueVersion of adoptedValues) {
      assert.deepEqual(valueVersion.value, current.value)
      assert.equal(valueVersion.sourceRunId, first?.runId)
      assert.equal(valueVersion.frozenInputId, request.commandId)
    }
    assert.equal(candidates[0]?.versionId, first?.versionIds[0])
    assert.equal(candidates[0]?.text, resultText)
    assert.equal(candidates[0]?.sourceRunId, first?.runId)
    assert.equal(candidates[0]?.sourceArtifactId, 'artifact-' + first?.runId)
    assert.equal(candidates[0]?.frozenInputId, request.commandId)
    assert(adoption && adoptionReceipt)
    for (let replay = 0; replay < 2; replay += 1) {
      assert.deepEqual(await store.workbench({ type: 'applyStoryboardCommand', input: adoption }), adoptionReceipt)
      assert.deepEqual(await store.workbench({ type: 'getStoryboardCell', input: { target: request.target } }), current)
      assert.deepEqual(await store.workbench({ type: 'listStoryboardCellVersions', input: request.target }), versions)
    }
    assert.equal((await service.start(request)).runId, first.runId, 'Generation replay after adoption retains its run')
    await host.waitForIdle()
    assert.equal(events().filter((item) => item.event === 'provider-submit').length, 1)
    adoptedHistoryReadable = true
  }
  const persistedView = (await store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: request.commandId, target: request.target } }))?.view
  await service.dispose()
  await host.dispose()
  await store.close()
  let coldAdoptionReplay = false
  if (adoption && adoptionReceipt) {
    const cold = new SqliteGenerationRepository(databasePath)
    try {
      assert.deepEqual(await cold.workbench({ type: 'getStoryboardCell', input: { target: request.target } }), current)
      const before = await cold.workbench({ type: 'listStoryboardCellVersions', input: request.target })
      assert.equal(before.length, 3)
      assert.deepEqual(await cold.workbench({ type: 'applyStoryboardCommand', input: adoption }), adoptionReceipt)
      assert.deepEqual(await cold.workbench({ type: 'getStoryboardCell', input: { target: request.target } }), current)
      assert.deepEqual(await cold.workbench({ type: 'listStoryboardCellVersions', input: request.target }), before)
      const saved = await cold.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: request.commandId, target: request.target } })
      assert.deepEqual(saved?.view, persistedView, 'Cold replay preserves the durable view without transient process capability DTOs')
      coldAdoptionReplay = true
    } finally {
      await cold.close()
    }
  }
  const db = new DatabaseSync(databasePath)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  const runs = Number(db.prepare('SELECT COUNT(*) AS n FROM generation_runs').get()?.n)
  const artifacts = Number(db.prepare('SELECT COUNT(*) AS n FROM artifacts').get()?.n)
  assert.equal(runs, 1)
  db.close()
  save('report.json', {
    stage,
    state: first?.state,
    runId: first?.runId ?? null,
    requests: records.length,
    providerCalls: calls.length,
    runs,
    artifacts,
    valueRevision: current.valueRevision,
    versions: first?.versionIds,
    foreignKeys: 'passed',
    sameCommandReplays: 2,
    automaticPlacements,
    ...(stage === 'edited' ? { editConflictProtected, lateResultHistoryOnly: true, artifactVersionCount: 1 } : {}),
    ...(completedStage ? {
      savedCandidateReadable: true,
      candidatePreservedBeforeAdopt,
      explicitAdoption: true,
      adoptedHistoryReadable,
      adoptionCommandReplays: 3,
      coldAdoptionReplay,
      directResultPreservedBeforeAdopt: true,
      artifactVersionCount: 1,
      bodyVersionCount: 2,
    } : {}),
    ...(preparationStage
      ? { originalProviderCalls: 0, explicitNewCommandAccepted, lookupFailurePreservedState, repeatedInitialize: true }
      : {}),
  })
}
async function graph() {
  const store = new SqliteGenerationRepository(databasePath)
  const doc = await store.workbench({
    type: 'createStoryboardBook',
    input: { commandId: 'graph-book', title: 'Isolated graph' },
  })
  const repository = new WorkflowRepository({ dataDirectory: directory })
  const workflow = await repository.getPrimaryWorkflow('isolated-canvas')
  const request =
    action === 'crash'
      ? {
          commandId: 'publish-original',
          bookId: doc.book.bookId,
          workspaceItemId: 'isolated-canvas',
          expectedGraphRevision: workflow.revision,
          rowIds: [doc.rows[0]!.rowId],
          createVideoNodes: true,
        }
      : load('request.json')
  if (action === 'crash') {
    save('request.json', request)
    save('graph-before.json', { nodeIds: workflow.nodes.map((n) => n.id), edgeIds: workflow.edges.map((e) => e.id) })
  }
  const commands = new CanvasStoryboardCommandService({
    inputs: { d: { runtime: { documents: { get: async () => doc } } } } as unknown as CanvasStoryboardInputService,
    workflows: {
      getWorkflow: repository.getWorkflow.bind(repository),
      applyCanvasCommand: async (command) => {
        const result = await repository.applyCanvasCommand(command)
        if (action === 'crash') crash('graph-published')
        return result
      },
    },
    resolveCanvasWorkspace: async () => ({ workspaceItemId: 'isolated-canvas', workflowId: workflow.id, workflowOwnerId: workflow.projectId }),
  })
  const first = await commands.addStoryboardToCanvas(request)
  const replay = await commands.addStoryboardToCanvas(request)
  assert.deepEqual(replay, first)
  const saved = await repository.getWorkflow(workflow.id)
  const baseline = load('graph-before.json')
  const newNodes = saved.nodes.filter((n) => !baseline.nodeIds.includes(n.id)),
    newEdges = saved.edges.filter((e) => !baseline.edgeIds.includes(e.id))
  assert.equal(newNodes.filter((n) => n.type === 'storyboard_source').length, 1)
  assert.equal(newNodes.filter((n) => n.type === 'video_generation').length, 1)
  assert.equal(newNodes.length, 2)
  assert.equal(newEdges.length, 1)
  assert.equal(saved.nodes.length, baseline.nodeIds.length + 2)
  assert.equal(saved.appliedCanvasCommands?.filter((r) => r.commandId === request.commandId).length, 1)
  assert.equal(newEdges[0]?.sourceNodeId, first.nodeId)
  assert.equal(newEdges[0]?.targetNodeId, first.createdVideoNodeIds[0])
  assert.equal(events().filter((item) => item.event === 'provider-submit').length, 0)
  await store.close()
  save('report.json', {
    stage,
    sourceNodes: 1,
    videoNodes: 1,
    edges: 1,
    receipts: 1,
    providerCalls: 0,
    graphRevision: saved.revision,
  })
}
await mkdir(directory, { recursive: true })
if (stage === 'migration') await migration()
else if (stage === 'graph') await graph()
else await generation()
