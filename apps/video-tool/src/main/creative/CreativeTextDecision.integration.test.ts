import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeDecisionService } from './CreativeDecisionService'

const repositories: SqliteGenerationRepository[] = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(repositories.splice(0).map(repository => repository.close())) })

it('persists bounded human free text, rejects stale overwrites, and reads the same lost acknowledgement after restart', async () => {
  const parent = resolve('../../tmp/creative-harness/text-decisions'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'profile-')), database = join(root, 'generation.sqlite')
  const repository = new SqliteGenerationRepository(database); repositories.push(repository)
  const data = new VideoToolDataStore(join(root, 'data.json')), projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'text-project', title: 'Text decisions', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const scope = { ...created, operationId: 'text-decision' }, decisions = new CreativeDecisionService(projects)
  const requested = await decisions.request(scope, { question: '请确认对白与风格', choices: [], answerType: 'text', maxLength: 48 })
  expect(requested).toMatchObject({ answerType: 'text', maxLength: 48, revision: 1, state: 'waiting_user' })
  const input = { operationId: 'text-human-answer', projectId: created.projectId, decisionId: requested.decisionId, expectedRevision: 1, answer: '保留中文对白\nEnglish subtitle · 温柔而克制。' }
  for (const answer of ['  \n ', '文'.repeat(49)]) await expect(decisions.answerHuman({ ...input, answer })).rejects.toThrow()
  await expect(decisions.answerHuman({ ...input, expectedRevision: 99 })).rejects.toThrow('changed')
  expect((await projects.get('document', requested.decisionId))?.revision).toBe(1)
  const commit = projects.commit.bind(projects)
  vi.spyOn(projects, 'commit').mockImplementationOnce(async (...values) => { await commit(...values); throw new Error('Lost free text acknowledgement') })
  await expect(decisions.answerHuman(input)).rejects.toThrow('Lost free text acknowledgement')
  const answered = await decisions.answerHuman(input)
  expect(answered).toMatchObject({ answer: input.answer, revision: 2, status: 'answered' })
  await expect(decisions.answerHuman({ ...input, answer: 'Changed under same identity' })).rejects.toThrow('different input')
  await expect(decisions.reviseHuman({ ...input, operationId: 'stale-text-revision', answer: 'An unsaved stale revision' })).rejects.toThrow('changed')
  const revisedInput = { ...input, operationId: 'text-human-revise', expectedRevision: 2, answer: '保留中文对白，字幕改为双语。' }
  const revised = await decisions.reviseHuman(revisedInput)
  expect(revised).toMatchObject({ answer: revisedInput.answer, revision: 3, reviewRequired: true, contextRevision: 2 })
  await repository.close()
  const reopened = new SqliteGenerationRepository(database); repositories.push(reopened)
  const restoredProjects = new CreativeProjectService(reopened, data), restored = new CreativeDecisionService(restoredProjects)
  expect(await restored.read(scope, requested.decisionId)).toEqual(revised)
  expect(await restored.answerHuman(input)).toEqual(answered)
  expect(await restored.reviseHuman(revisedInput)).toEqual(revised)
  const saved = await restoredProjects.get('document', requested.decisionId)
  expect(saved?.value).toMatchObject({ answer: revisedInput.answer, previousAnswers: [{ answer: input.answer, revision: 2 }], answeredBy: 'human' })
  expect((await restoredProjects.snapshot(created.projectId)).events.filter(event => event.type === 'decision_answered_by_human')).toHaveLength(1)
})
