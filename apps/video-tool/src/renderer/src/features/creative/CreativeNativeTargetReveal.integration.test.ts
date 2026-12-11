import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../../../main/features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../../../main/videoToolDataStore'
import { CreativeProjectService } from '../../../../main/creative/CreativeProjectService'
import { ChatTextService } from '../../../../main/workbench/chatText/ChatTextService'
import type { ChatTextMessage } from '../../../../shared/workbench/chatText'
import { CreativeChatTextRevealStore, readCreativeChatTextReveal, retainRevealedCreativeChatText } from './CreativeNativeTargetReveal'

it('reveals an older native Chat text through the real Main service and SQLite without re-generating or rewriting it', async () => {
  const parent = path.resolve('../../tmp/creative-harness/native-target'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(directory, 'generation.sqlite')
  const output = path.resolve('../../output/creative-harness/native-target-reveal-proof.json'), evidence: Record<string, unknown> = { status: 'Unrun' }
  let repository = new SqliteGenerationRepository(databasePath)
  try {
    const data = new VideoToolDataStore(path.join(directory, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data)
    const project = await projects.createProject({ operationId: 'native-target-project', title: 'Native target fixture', creationMode: 'chat' }) as { projectId: string }
    const task = await projects.createTask({ operationId: 'native-target-chat', projectId: project.projectId, kind: 'chat', title: 'Native target Chat' }) as { workspaceItemId: string }
    let changes = 0
    const makeText = () => new ChatTextService({ store: repository, chatExists: async id => (await data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat'), changed: () => { changes++ } })
    let text = makeText()
    const saved: ChatTextMessage[] = []
    for (let index = 0; index < 207; index++) saved.push(await text.write({ operationId: `native-text-${index}`, workspaceItemId: task.workspaceItemId, expectedRevision: 0, role: 'assistant', text: `Saved formal native message ${index}` }))
    const page = await text.messages({ workspaceItemId: task.workspaceItemId, limit: 100 })
    const older = saved.find(message => !page.items.some(item => item.id === message.id))!
    expect(older).toBeDefined(); expect(page.items).toHaveLength(100); expect(page.total).toBe(207)
    const s = new CreativeChatTextRevealStore(); s.request(task.workspaceItemId, older.id)
    const writesBeforeReveal = changes, exact = await readCreativeChatTextReveal(s.snapshot()!, task.workspaceItemId, { getChatTextMessage: text.get }, s)
    expect(exact).toEqual(older); expect(changes).toBe(writesBeforeReveal)
    const displayed = retainRevealedCreativeChatText([exact!], page.items, { workspaceItemId: task.workspaceItemId, messageId: older.id })
    expect(displayed).toHaveLength(101); expect(displayed.at(-1)).toEqual(older)
    expect((await text.messages({ workspaceItemId: task.workspaceItemId, limit: 100 })).total).toBe(207)
    await repository.close(); repository = new SqliteGenerationRepository(databasePath); text = makeText()
    const restored = await readCreativeChatTextReveal(s.snapshot()!, task.workspaceItemId, { getChatTextMessage: text.get }, s)
    expect(restored).toEqual(older)
    Object.assign(evidence, { status: 'Passed', observedAt: new Date().toISOString(), evidenceClass: 'Actual production CreativeProjectService + native ChatTextService + SqliteGenerationRepository + renderer reveal read/retention policy; Node only, no Electron or DOM UI.', directory, projectId: project.projectId, workspaceItemId: task.workspaceItemId, messageCount: 207, newestPageCount: 100, exactMessageId: older.id, exactMessageRevision: older.revision, exactMessageWasOutsideNewestPage: true, revealReads: 2, revealWrites: changes - writesBeforeReveal, restartExactIdentityAndContentRetained: true, renderedFocus: 'Unrun', paidRequests: 0, generatedRequests: 0 })
  } catch (error) { evidence.status = 'Failed'; evidence.error = error instanceof Error ? error.message : String(error); throw error }
  finally { await repository.close(); await mkdir(path.dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2)) }
}, 30_000)
