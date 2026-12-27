import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import { SqliteChatAudioCatalog } from '../../workbench/chatAudio/SqliteChatAudioCatalog'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { verifyProject } from '../files/ProjectFileModel'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { withLegacySource } from './LegacyAccess'
import { readLegacyHistory } from './LegacyHistory'
import { LegacyMigration } from './LegacyMigration'
import { captureLegacySource } from './LegacySourceSnapshot'
import { assembleLegacyProject } from './LegacyProjectCapture'
import { standaloneChatKey } from './LegacyStandalone'

const now = '2026-11-01T00:00:00.000Z'
const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const setup = async () => {
  const f = await createLegacyProjectFixture()
  const root = await mkdtemp(join(dirname(f.profile), 'migration-'))
  const key = standaloneChatKey(f.independentChat)
  const item = f.data.workspaceItems.find(i => i.id === f.independentChat)
  if (item?.kind !== 'chat') throw new Error('Fixture missing')
  const edit = (action: (db: DatabaseSync) => void) => {
    const db = new DatabaseSync(f.databasePath)
    try { action(db) } finally { db.close() }
  }
  const publish = async () => {
    const migration = await LegacyMigration.open(root)
    try { return await migration.copy(f, key) } finally { migration.close() }
  }
  const cold = async () => {
    const published = await publish()
    const staged = await stageProjectContainer(published.destination, join(root, 'cold'))
    try {
      const checked = await verifyProject(staged)
      const files = await Promise.all(checked.payload.originals.map(o => readFile(join(staged.directory, o.path))))
      return { ...checked, files, ...published }
    } finally { await staged.dispose() }
  }
  return { f, root, item, key, edit, publish, cold }
}

it('validates a retained image and first frame from the chosen draft without opening any live staging services', async () => {
  const { f, item, key, cold, publish } = await setup()
  const ref = 'a38f3829-28b5-42b7-b713-215be91591a2'
  const [frame, image] = [f.data.imageArtifacts[0]!, f.data.imageArtifacts[1]!]
  const directory = join(f.profile, 'image-references'), local = join(f.profile, 'local-assets')
  await mkdir(directory)
  await mkdir(local)
  const localFilePath = join(local, 'frame.png')
  await copyFile(frame.filePath, localFilePath)
  await copyFile(image.filePath, join(directory, ref + '.png'))
  const reference = { referenceId: ref, name: '旧图片', size: image.sizeBytes, mimeType: 'image/png' as const, width: 8, height: 8 }
  const index = JSON.stringify({ version: 1, entries: { [ref]: { ...reference, fileName: ref + '.png', contentHash: image.contentHash, createdAt: 100, expiresAt: 200 } } })
  await writeFile(join(directory, 'image-reference-index.json'), index)
  f.data.assetCache.items.push({ id: 'intro', assetType: 'Image', name: '首帧', status: 'Active', assetUrl: 'local', localFilePath, contentHash: frame.contentHash })
  item.videoDraft = { videoGenerationMode: 'first_frame', modelConfigId: 'private-model', resolution: '720p', ratio: '16:9',
    duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '',
    composer: { imagePrompt: '草稿图', videoPrompt: '草稿视频', videoReferences: [{ assetId: 'intro', role: 'first_frame' }], image: {
      modelConfigId: 'private-model', providerProfileId: 'private-provider', size: '1024x1024', aspectRatio: '1:1',
      quality: 'auto', resolutionTier: '1k', outputFormat: 'png', count: 1, explicitPixels: false,
      references: [{ ...reference, source: 'staged_file', retention: 'chat_draft', expiresAt: now }],
    } } }
  const { payload, files } = await cold()
  expect(files.map(hash).sort()).toEqual([frame.contentHash, image.contentHash].sort())
  expect(JSON.stringify(payload.documents)).toContain('first_frame · intro · sha256:' + frame.contentHash)
  expect(JSON.stringify(payload)).not.toMatch(/private-model|private-provider|local-assets|image-references/u)
  expect(await readFile(join(directory, 'image-reference-index.json'), 'utf8')).toEqual(index)
  f.data.assetCache.items[0]!.localAssetOwner = { kind: 'canvas_input', workspaceItemId: f.b.main.id, operationId: 'other', dependencyKey: 'dep' }
  item.videoDraft.attachments = [{ kind: 'document_asset', assetId: 'missing' }]
  await writeFile(join(directory, ref + '.png'), 'corrupted')
  expect((await captureLegacySource(f, key)).issues.map(v => v.reason)).toEqual([
    'unresolved-image-reference','unresolved-video-reference','unresolved-document-reference'])
  await expect(publish()).rejects.toThrow(/unresolved history/u)
})

it('requires the exact animation adoption, archive and selected chat owner', async () => {
  const { f, key, edit, item, cold } = await setup()
  const file = f.data.imageArtifacts[0]!, contentId = file.contentHash + '.png'
  const suffix = hash('adoption').slice(0,40), id = 'animation-history-' + suffix
  await mkdir(join(f.profile, 'workbench', 'blobs'), { recursive: true })
  await copyFile(file.filePath, join(f.profile, 'workbench', 'blobs', contentId))
  edit(db => {
    db.prepare("INSERT INTO workbench_managed_content VALUES(?,?,'image/png','image',?,?,'pic.png',?)").run(contentId,file.contentHash,'blobs/'+contentId,file.sizeBytes,now)
    db.prepare("INSERT INTO workbench_content_roots VALUES('project',?,'original',?)").run('animation-adoption:' + suffix,contentId)
    db.prepare('INSERT INTO creative_document VALUES(?,NULL,1,?,?,?)').run(id,JSON.stringify({documentKind:'chat_media_history',workspaceItemId:item.id,sourceKind:'animation',entries:[{
      id,workspaceItemId:item.id,kind:'image',state:'succeeded',prompt:'旧动画成品',source:{ kind:'animation', animationId:'old-title',renderId:'render',sourceRevision:4 },
      outputs:[{id:id+'-original',mediaKind:'image',availability:'available',contentId,sha256:file.contentHash,mimeType:file.mimeType,sizeBytes:file.sizeBytes}]}]}),now,now)
  })
  const {payload, files} = await cold()
  expect(files.map(hash)).toEqual([file.contentHash])
  expect(JSON.stringify(payload.documents)).toContain('旧动画成品')
  edit(db => { db.prepare('UPDATE creative_document SET project_id=? WHERE id=?').run(f.b.projectId, id) })
  expect(await captureLegacySource(f,key)).toMatchObject({originalCount:0,issues:[{reason:'conflicting-chat-owner'}]})
  edit(db => { db.prepare('UPDATE creative_document SET project_id=NULL WHERE id=?').run(id); db.prepare("DELETE FROM workbench_content_roots WHERE reference_id='original'").run() })
  expect(await captureLegacySource(f,key)).toMatchObject({originalCount:0,issues:[{reason:'unresolved-archived-media'}]})
})

it('preserves project-local links and simple closed work as history, rejects foreign references and unresolved work per row', async () => {
  const { f, edit } = await setup()
  const workflow = f.a.main.graph.id, project = f.a.projectId
  edit(db => {
    db.prepare('INSERT INTO creative_work VALUES(?,?,1,?,?,?)').run('old-work',project,JSON.stringify({state:'succeeded',objective:'片头脚本',sessionId:f.a.sessionId,deliveries:[],targetRefs:[],runtimeSessionId:'private-runtime'}),now,now)
    const add = db.prepare('INSERT INTO creative_link VALUES(?,?,1,?,?,?)')
    add.run('old-link',project,JSON.stringify({objectKind:'workflow',objectId:workflow,relation:'owned',access:'write'}),now,now)
    add.run('old-storyboard',project,JSON.stringify({objectKind:'storyboard_book',objectId:f.sharedBook,relation:'owned',access:'write'}),now,now)
    db.prepare("UPDATE creative_session SET value_json=json_set(value_json,'$.draftContext',json(?)) WHERE id=?").run(JSON.stringify([{kind:'object',objectKind:'workflow',id:workflow,label:'拍摄工作流'}]),f.a.sessionId)
  })
  const snapshot = await captureLegacySource(f,project)
  expect(snapshot.issues).toEqual([])
  const {payload} = await assembleLegacyProject(f,project,snapshot)
  expect(payload.links[0]!.value.objectId).toEqual(payload.tasks.find(t => t.sourceWorkflowId === payload.links[0]!.value.objectId)?.sourceWorkflowId)
  expect(payload.links[1]!.value.objectId).toEqual(f.sharedBook)
  expect(JSON.stringify(payload.documents)).toContain('片头脚本')
  expect(JSON.stringify(payload.documents)).toContain('拍摄工作流')
  expect(JSON.stringify(payload)).not.toContain('private-runtime')
  edit(db => {
    db.prepare("UPDATE creative_session SET value_json=json_set(value_json,'$.draftContext[0].id',?) WHERE id=?").run(f.b.main.graph.id,f.a.sessionId)
    db.exec("UPDATE creative_work SET value_json=json_set(value_json,'$.state','running')")
    db.prepare("UPDATE creative_link SET value_json=json_set(value_json,'$.objectId',?) WHERE id='old-link'").run(f.b.main.graph.id)
  })
  const blocked = await captureLegacySource(f,project)
  expect(blocked.issues.map(i => i.reason)).toEqual(['unresolved-session-reference','unresolved-project-link','unresolved-project-work'])
  await expect(assembleLegacyProject(f,project,blocked)).rejects.toThrow(/unresolved history/u)
})

it('exports just the explicitly selected independent history with one empty board, never a new execution owner', async () => {
  const { f, item, key, edit, cold, publish } = await setup()
  item.videoDraft = { videoGenerationMode: 'first_last_frame', modelConfigId: 'not-portable', resolution: '720p', ratio: '16:9',
    duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '',
    composer: { imagePrompt: 'image-draft', videoPrompt: 'video-draft', videoReferences: [], image: {
      modelConfigId: 'not-portable', providerProfileId: 'not-portable', size: '1024x1024', aspectRatio: '1:1',
      quality: 'auto', resolutionTier: '1k', outputFormat: 'png', count: 1, explicitPixels: false, references: [],
    } } }
  item.taskIds = ['old-video']
  Object.assign(f.data.tasks[0]!, { prompt: 'Unknown result', providerTaskId: 'remote-not-portable' })
  edit(db => {
    db.prepare('INSERT INTO chat_text_drafts(workspace_item_id,text,updated_at) VALUES(?,?,?)').run(item.id,'独立正文',now)
    db.prepare('INSERT INTO chat_text_messages(id,workspace_item_id,revision,role,text,created_at,updated_at) VALUES(?,?,2,?,?,?,?)')
      .run('message',item.id,'user','独立修改版',now,now)
    db.prepare('INSERT INTO chat_text_versions VALUES(?,?,?,?)').run('message',1,'最早版本',now)
  })
  const original = await readFile(f.databasePath)
  const frozen = await captureLegacySource(f, key)
  expect(frozen.pending).toMatchObject([{ kind: 'video', id: 'old-video', status: 'unknown', action: 'unknown-no-retry', bound: true, bindingProof: expect.stringMatching(/^[a-f0-9]{64}$/u) }])
  const { payload, boards, receipt } = await cold()
  expect(payload.tasks).toMatchObject([{ kind: 'canvas', title: '主画板' }])
  expect(payload.sessions).toMatchObject([{ value: { role: 'primary', messages: [] } }])
  expect(boards.get(payload.tasks[0]!.workspaceItemId)?.canvas.nodes).toEqual([])
  const text = JSON.stringify(payload)
  for (const part of ['独立正文','独立修改版','最早版本','image-draft','video-draft','first_last_frame','Unknown result','unknown-no-retry']) expect(text).toContain(part)
  expect(text).not.toMatch(/not-portable|private-a|private-b|run-0|run-1|bindingProof|modelConfigId|workflowOwnerId/u)
  expect((await publish()).receipt).toEqual(receipt)
  expect(await readFile(f.databasePath)).toEqual(original)
  expect(JSON.stringify(receipt)).not.toContain('remote-not-portable')
})

it('verifies a Main-granted offline layout and isolates independent histories from damaged sibling workflow files', async () => {
  const { f, key } = await setup()
  const root = await mkdtemp(join(dirname(f.profile), 'offline-'))
  await mkdir(join(root,'generation-storage'))
  await writeFile(join(root,'generation-storage','generation-runtime.sqlite'),await readFile(f.databasePath))
  await writeFile(join(root,'data.json'), JSON.stringify({ workspaceItems: f.data.workspaceItems, tasks: f.data.tasks, imageTasks: [], imageArtifacts: [] }))
  const selected = await withLegacySource(root, async (source, check) => {
    expect((await readLegacyHistory(source, key)).chats).toMatchObject([{ id: f.independentChat }])
    const frozen = await captureLegacySource(source,key)
    expect(frozen.counts).toMatchObject({ chats: 1, boards: 0 })
    await check()
    return source
  })
  await expect(captureLegacySource(selected, key)).rejects.toThrow(/unsafe/i)
})

it('rejects a project-owned conversation and an ambiguous reassignment even after explicit selection', async () => {
  const { f, key, edit, item, publish } = await setup()
  await expect(captureLegacySource(f, standaloneChatKey(f.a.chat))).rejects.toThrow(/conflict/i)
  await captureLegacySource(f, key)
  edit(db => { db.prepare("UPDATE creative_task SET value_json=json_set(value_json,'$.workspaceItemId',?) WHERE value_json->>'workspaceItemId'=?").run(item.id,f.a.chat) })
  await expect(publish()).rejects.toThrow(/conflict/i)
})

async function nativeFixture() {
  const c = await setup(), { f, item, edit } = c
  const store = new AudioArtifactStore(join(f.profile,'generated-results','audio'), f.profile)
  const sink = await store.createSink({ artifactId: 'sound', runId: 'music', correlationId: 'offline', createdAt: now, format: 'mp3', contentType: 'audio/mpeg' })
  await sink.write(mp3)
  await sink.close()
  const file = await sink.result()
  const text = '保留未采用的文本候选'
  edit(db => {
    new SqliteChatAudioCatalog(db, () => now).ensure({ workspaceItemId: item.id, proposedExecutionScopeId: 'standalone' })
    const run = db.prepare(`INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,
      input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,completed_at,owner_json)
      VALUES(?,'standalone',?,?,?,1,?,?,?,?,'{}','user',0,?,?,?,?)`)
    const artifact = db.prepare(`INSERT INTO artifacts(id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,locator_kind,
      locator_value,content_identity,metadata_json,created_at) VALUES(?,'standalone',?,?,?,'primary',0,1,'available',?,?,?,?,?)`)
    for (const [i,id] of ['music','text','pending'].entries()) {
      const message = id + '-message', type = i === 1 ? 'text' : 'audio'
      run.run(id,message,type,i === 2 ? 'accepted' : 'succeeded',i + 1,id + '-command',id + '-fingerprint',
        JSON.stringify({ prompt: '生成', creation: { intent: 'music', speechInstruction: '轻声' } }),now,now,i === 2 ? null : now,
        JSON.stringify({ kind: 'chat', workspaceItemId: item.id, messageId: message }))
      if (type === 'audio') db.prepare(`INSERT INTO chat_audio_messages(id,workspace_item_id,execution_scope_id,first_run_id,mode,prompt,lyrics,created_at,updated_at)
         VALUES(?,?,'standalone',?,'music','合成旋律','雨后歌词',?,?)`).run(message,item.id,id,now,now)
      else {
        db.prepare('INSERT INTO chat_text_drafts(workspace_item_id,text,updated_at) VALUES(?,?,?)').run(item.id,'正文',now)
        db.prepare("INSERT INTO chat_text_messages(id,workspace_item_id,revision,role,text,created_at,updated_at) VALUES(?,?,1,'assistant','人工修改',?,?)").run(message,item.id,now,now)
      }
      if (i === 2) continue
      if (i === 0) artifact.run('sound',id,message,type,'controlled_local',file.fileUrl,file.contentIdentity,
        JSON.stringify({ ...file.metadata, sha256: file.contentHash, sizeBytes: file.sizeBytes, mimeType: file.mimeType }),now)
      else artifact.run('written',id,message,type,'inline_text',text,'sha256:' + hash(text),'{}',now)
      db.prepare("INSERT INTO run_artifact_refs VALUES(?,?,'standalone',?,0)").run(id,i === 0 ? 'sound' : 'written',message)
    }
    db.prepare("INSERT INTO chat_text_generation_outputs VALUES('text','written','text-message',?,'user_edited',NULL)").run(text)
    db.prepare(`INSERT INTO selections(workflow_id,node_id,selection_id,policy,availability,revision,has_newer_version,run_id,artifact_id,submission_sequence,accepted_at,updated_at)
      VALUES('standalone','music-message','selected','pinned','available',1,0,'music','sound',1,?,?)`).run(now,now)
  })
  return { ...c, file, text }
}

it('checks the owned native manifest and media SHA, preserves text candidates alongside edits, and carries only offline receipts', async () => {
  const { f, file, text, key, cold } = await nativeFixture()
  const frozen = await captureLegacySource(f,key)
  expect(frozen).toMatchObject({ issues: [], originalCount: 1, originalBytes: mp3.length, counts: { generationRuns: 3, audioArtifacts: 1 } })
  expect(frozen.pending).toMatchObject([{ kind: 'run', id: 'pending', action: 'do-not-submit' }, { kind: 'video', id: 'old-video', action: 'unknown-no-retry' }])
  const { files, payload, receipt } = await cold()
  expect(files).toEqual([mp3])
  expect(receipt.idMap['chat-original:sound']).toBe(file.contentHash + '.mp3')
  expect(payload.library?.entries).toMatchObject([{ contentKind: 'audio', contentId: file.contentHash + '.mp3' }])
  const content = JSON.stringify(payload.documents)
  for (const part of ['人工修改',text,'user_edited','轻声','合成旋律','雨后歌词','已选','do-not-submit']) expect(content).toContain(part)
  expect(content).not.toMatch(/command|fingerprint|filePath|modelConfigId|hoodmagic-media/u)
  expect((await captureLegacySource(f,f.b.projectId)).counts.audioArtifacts).toBe(0)
})

it.each(['hash','missing','owner','output','selection'] as const)('refuses to publish a corrupt or ambiguous audio/text history (%s)', async kind => {
  const { f, file, edit, key, publish } = await nativeFixture()
  if (kind === 'hash') await writeFile(file.filePath, Buffer.from('not an mp3'))
  if (kind === 'missing') edit(db => { db.exec("UPDATE artifacts SET availability='missing' WHERE id='sound'") })
  if (kind === 'owner') edit(db => { db.exec("UPDATE chat_audio_messages SET workspace_item_id='other' WHERE id='music-message'") })
  if (kind === 'output') edit(db => { db.exec("UPDATE chat_text_generation_outputs SET text='wrong'") })
  if (kind === 'selection') edit(db => { db.exec("UPDATE run_artifact_refs SET ordinal=1 WHERE artifact_id='sound'") })
  expect((await captureLegacySource(f,key)).issues.length).toBeGreaterThan(0)
  await expect(publish()).rejects.toThrow(/unresolved history/u)
})
