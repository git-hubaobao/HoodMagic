import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationDocument } from '../shared/animation/contracts'
import type { CreativeRequest, CreativeToolApproval } from '../shared/creative/contracts'
import type { CreativeToolScope } from '../shared/creative/tools'
import type { NativeMcpClientBinding } from '../shared/nativeTools/mcp'
import { AnimationService } from '../main/animation/AnimationService'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../main/videoToolDataStore'
import { CreativeExtensions } from '../main/creative/CreativeExtensions'
import { CreativeHarnessService } from '../main/creative/CreativeHarnessService'
import { createCreativeProjectAdmissionBarrier } from '../main/creative/CreativeProjectAdmissionBarrier'
import { CreativeProjectService } from '../main/creative/CreativeProjectService'
import { KnownToolRejectionError } from '../main/creative/CreativeToolRejection'

export type R2ApprovalInvalidation = 'revocation' | 'expiry-revision' | 'expiry-lease'
const forbidden = async (): Promise<never> => { throw new Error('R2 invalidation fixture forbids runtime, model, media, network and provider work.') }

/** An owned real Main/SQLite/native fixture. Only transport acknowledgement
 * visibility is controlled; approval DTOs and rejection records come from Main. */
export async function createR2ApprovalInvalidationFixture(kind: R2ApprovalInvalidation) {
  const parent = path.resolve('../../tmp/creative-assistant-r2-approval-main')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, `${kind}-`))
  const repository = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  const data = new VideoToolDataStore(path.join(directory, 'data.json'))
  await data.read()
  const projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'project', title: `R2 ${kind} Main to React`, creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const binding: NativeMcpClientBinding = { clientId: `owned-client-${kind}`, ...created, revision: 1 }
  await projects.commit('explicit-owned-local-grant', {}, [{ kind: 'operation', id: binding.clientId, projectId: created.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: 'Owned local R2 fixture', ...created, credentialId: 'fixture-no-secret-no-network', revoked: false } }], null)
  const saveCalls: string[] = [], taskCalls: string[] = [], requests: CreativeRequest[] = [], publicResponses: unknown[] = []
  const animation = new AnimationService({ persistence: { execute: input => repository.workbench({ type: 'animationCall', input }) }, directory: path.join(directory, 'animation'), assets: { read: forbidden, import: forbidden, publish: forbidden, exportFile: forbidden }, createFrames: forbidden })
  const nativeSave = animation.save.bind(animation)
  animation.save = async input => { saveCalls.push(input.operationId); return nativeSave(input) }
  const service = new CreativeHarnessService({ projects, directory: path.join(directory, 'creative'), animation,
    admission: createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] }),
    ports: { createTask: async (input: { scope: CreativeToolScope; operationId: string; kind: 'canvas' | 'chat'; title: string }) => {
      taskCalls.push(input.operationId)
      return projects.createTask({ operationId: `${input.operationId}:native`, projectId: input.scope.projectId, sessionId: input.scope.sessionId, kind: input.kind, title: input.title })
    } },
    extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: forbidden, resolveModel: forbidden, runtimeCheck: forbidden,
  })
  let original: AnimationDocument | undefined, human: AnimationDocument | undefined
  if (kind !== 'revocation') original = (await service.executeExternalTool(binding, { operationId: 'original-native-animation', name: 'animation_create', args: { title: 'Original retained native animation', template: 'title' } })).result as AnimationDocument
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'manual-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'manual' } })
  const originalOperationId = `original-reviewed-${kind}`
  const tool = kind === 'revocation' ? 'project_create_task' : 'animation_save'
  const args = original ? { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Must never publish stale Agent content' } } : { kind: 'canvas', title: 'Must never create after actual revocation' }
  const pending = service.executeExternalTool(binding, { operationId: originalOperationId, name: tool, args }).catch(error => error as unknown)
  const reviews = async () => (await service.request({ type: 'toolApprovals', ...created, includeResolved: true })).result as CreativeToolApproval[]
  let item: CreativeToolApproval | undefined
  for (let attempt = 0; attempt < 150; attempt++) {
    item = (await reviews()).find(candidate => candidate.status === 'pending')
    if (item) break
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  if (!item) throw new Error('Actual Main approval did not become pending')
  const initialApproval = structuredClone(item)
  let invalidated = false, allowReceipt = false, refusal: unknown
  const bridge = async (raw: unknown): Promise<unknown> => {
    const command = raw as { fixture?: string; request?: CreativeRequest }
    if (command.fixture === 'allow-original-receipt') { allowReceipt = true; return { allowed: true } }
    const request = command.request
    if (!request || !['toolApprovals', 'resolveToolApproval', 'readToolApprovalResolution'].includes(request.type)) throw new Error('Only original review public API reads and one human verdict are permitted')
    requests.push(structuredClone(request))
    if (request.type === 'resolveToolApproval') {
      if (invalidated || request.approvalId !== initialApproval.id || request.expectedRevision !== initialApproval.revision || request.projectId !== created.projectId || request.sessionId !== created.sessionId || request.decision !== 'approve') throw new Error('Unexpected repeated or changed original approval')
      invalidated = true
      if (kind === 'revocation') {
        const grant = (await projects.get('operation', binding.clientId))!
        await projects.commit('actual-client-revocation-before-review', {}, [{ kind: 'operation', id: grant.id, projectId: grant.projectId, expectedRevision: grant.revision, value: { ...grant.value, revoked: true } }], null)
      } else {
        await animation.editorLease({ animationId: original!.id, editorId: 'actual-human-editor', action: 'acquire' })
        if (kind === 'expiry-revision') human = await animation.save({ operationId: 'actual-human-native-save', animationId: original!.id, editorId: 'actual-human-editor', expectedRevision: original!.revision, content: { ...original!.content, title: 'Human retained revision while original review waited' } })
      }
      const response = await service.request(request)
      refusal = await pending
      publicResponses.push({ request: structuredClone(request), response: structuredClone(response) })
      // Drop only the test transport acknowledgement after the real commit.
      return { fixtureLostAcknowledgement: true }
    }
    const response = await service.request(request)
    publicResponses.push({ request: structuredClone(request), response: structuredClone(response) })
    if (request.type === 'readToolApprovalResolution' && !allowReceipt) return { fixtureReceiptUnavailable: true }
    return response
  }
  const proof = async () => {
    const rejected = await projects.get('operation', originalOperationId)
    const current = original ? await animation.get(original.id) : undefined
    const versions = original ? await animation.versions(original.id) : []
    return { kind, created, directory: path.relative(path.resolve('../..'), directory), originalOperationId, tool, initialApproval,
      actualInvalidation: kind === 'revocation' ? await projects.get('operation', binding.clientId) : { original, human, current, versions, lease: await animation.deletionImpact(original!.id) },
      refusal: refusal instanceof KnownToolRejectionError ? { code: refusal.code, outcome: refusal.outcome, diagnostics: refusal.diagnostics } : { unexpected: String(refusal) },
      rejected, finalApprovals: await reviews(), gates: await service.gates.list(created.projectId), saveCalls: [...saveCalls], taskCalls: [...taskCalls], tasks: await projects.list('task', created.projectId), requests: structuredClone(requests), publicResponses: structuredClone(publicResponses) }
  }
  return { item: initialApproval, bridge, proof,
    async writeProof(output: string) { const value = await proof(); await writeFile(path.resolve('../..', output, 'real-main-native-proof.json'), JSON.stringify(value, null, 2), { flag: 'wx' }); return value },
    async close() { await service.close(); await pending; await animation.dispose(); await repository.close() },
  }
}
