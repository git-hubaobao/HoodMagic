import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkflowRepository } from './workflowRepository'
import { CanvasRecoveryRepository } from './CanvasRecoveryRepository'
import { CanvasCommandClient } from '../../renderer/src/features/canvas/application/CanvasCommandClient'
import { deriveCanvasOperations } from '../../renderer/src/features/canvas/application/canvasOperationDerivation'

describe('Canvas recovery retains request identity independently of the editable graph', () => {
  it('restores a lost reply and newer full draft across repository/client restart without a duplicate commit', async () => {
    await mkdir(resolve('../../tmp/canvas-save-fix'), { recursive: true })
    const root = await mkdtemp(resolve('../../tmp/canvas-save-fix/recovery-'))
    let repository = new WorkflowRepository({ dataDirectory: root })
    const initial = await repository.getPrimaryWorkflow('recovery-restart')
    const target = structuredClone(initial)
    target.nodes[0]!.position.x = 100
    const requests: string[] = []
    const client = new CanvasCommandClient({ applyCanvasCommand: async (command) => {
      requests.push(command.commandId)
      await repository.applyCanvasCommand(command)
      throw new Error('Injected lost IPC response')
    } }, initial, () => 'frozen-request')
    await expect(client.save(target, initial.revision)).rejects.toThrow()
    const newest = structuredClone(target)
    newest.nodes[0]!.position.y = 200
    const recovery = new CanvasRecoveryRepository(root, (id) => repository.getWorkflow(id))
    const metadata = { title: 'Recover template', description: '', tags: [], favorite: false, folderId: null }
    const receipt = await recovery.checkpoint({ sessionId: 'editing-session', draftRevision: 1, baseRevision: initial.revision, workflow: newest, pendingCommand: client.exportPendingCommand()!, templateDraft: { operationId: 'template-original', metadata } })
    repository = new WorkflowRepository({ dataDirectory: root })
    const reopened = new CanvasRecoveryRepository(root, (id) => repository.getWorkflow(id))
    const [draft] = await reopened.list(initial.id)
    expect(draft).toMatchObject({ ...receipt, workflow: newest, templateDraft: { operationId: 'template-original', metadata } })
    const authority = await repository.getWorkflow(initial.id)
    expect(authority.revision).toBe(initial.revision + 1)
    const restored = new CanvasCommandClient({ applyCanvasCommand: async (command) => {
      requests.push(command.commandId)
      return { ok: true, result: await repository.applyCanvasCommand(command) }
    } }, authority, () => 'newer-edit')
    restored.restorePendingCommand(draft!.pendingCommand)
    const saved = await restored.save(draft!.workflow, authority.revision)
    expect(requests).toEqual(['frozen-request', 'frozen-request', 'newer-edit'])
    expect(saved.revision).toBe(initial.revision + 2)
    expect(saved.nodes[0]!.position).toEqual({ x: 100, y: 200 })
    expect(await reopened.confirm({ ...receipt, acknowledgedRevision: saved.revision })).toBe(false)
    expect(await reopened.list(initial.id)).toHaveLength(1) // template metadata is still a recovery root
  })

  it('checksums frozen request payload and prevents cleaning up unknown identities merely because graphs match', async () => {
    await mkdir(resolve('../../tmp/canvas-save-fix'), { recursive: true })
    const root = await mkdtemp(resolve('../../tmp/canvas-save-fix/checksum-'))
    const repository = new WorkflowRepository({ dataDirectory: root })
    const initial = await repository.getPrimaryWorkflow('recovery-checksum')
    const target = structuredClone(initial); target.nodes[0]!.position.x += 1
    const pendingCommand = { envelope: { commandId: 'still-unknown', workflowId: initial.id, expectedGraphRevision: initial.revision, operations: deriveCanvasOperations(initial, target) }, target }
    const recovery = new CanvasRecoveryRepository(root, (id) => repository.getWorkflow(id))
    const receipt = await recovery.checkpoint({ sessionId: 'same-graph', draftRevision: 1, baseRevision: initial.revision, workflow: initial, pendingCommand })
    expect(await recovery.confirm({ ...receipt, acknowledgedRevision: initial.revision })).toBe(false)
    const path = resolve(recovery.directory, `${receipt.id}.json`)
    const altered = JSON.parse(await readFile(path, 'utf8')); altered.pendingCommand.envelope.commandId = 'different'
    await writeFile(path, JSON.stringify(altered))
    await expect(recovery.list(initial.id)).rejects.toThrow('checksum')
  })
})
