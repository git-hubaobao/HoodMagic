import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { oldCatalog, CREATIVE_BUILTIN_SKILLS, initializeCreativeBuiltinSkills } from './CreativeBuiltinSkills'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeProjectService } from './CreativeProjectService'
import { CREATIVE_SCHEMA_SQL, SqliteCreativeStore } from './CreativeStore'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
// Frozen bytes from the already installable application-owned asset Skill.
// Keep this independent of the current instructions so migration recognizes
// the actual previous snapshot, rather than whatever text ships next.
const previousAssetSkill = {
  version: '2026-11-12.1', hash: '4a6ad9fddee28cb747b395634d0968b1cadd001cfae5c8623616c9b1fc43c746',
  text: '---\nname: asset-management\ndescription: 素材整理\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nCall native_load_modules with assets. Use library_search and library_import only within existing Main directory grants. Use exact entry/placement revisions and hashes. template_read is a safe summary, never private node data; instantiate with template_apply, then read the resulting native graph. Preparation is not publication. Local import grants no cloud upload, and imports never install extensions or execute scripts.\n',
}
// Exact six installable application snapshots captured before step selection.
// Frozen independently of current instruction construction and verified below.
const previousStepSelectionSkills = [
  {
    "slug": "project-planning",
    "title": "项目策划",
    "version": "2026-11-12.1",
    "hash": "b18d75f123265617e5c12c1fc99755da5cce600c28141d8f74d8570e645420e6",
    "text": "---\nname: project-planning\ndescription: 项目策划\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nDiscover native_modules and load only the necessary modules with native_load_modules. Read project_context and its paged exact references before editing. Use the actual project_document and harness_delegate schemas. Discussion needs no native artifact. For a production request, build editable native structure, verify originals, explicitly adopt the requested results and report remaining requirements. Main fixes scope, versions, models and permissions.\n"
  },
  {
    "slug": "storyboard",
    "title": "分镜制作",
    "version": "2026-11-12.1",
    "hash": "8b5a80745e8b186e2a06eb9983d1737e4a6537d6642fa32b003093e4c65d35e2",
    "text": "---\nname: storyboard\ndescription: 分镜制作\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nCall native_load_modules with storyboard. Use storyboard_create, storyboard_read and storyboard_apply for the formal book. Read the exact guard and stable row/column/cell IDs. Use storyboard_preflight for a cell context token, storyboard_generate for that frozen target, storyboard_generation_read for the original command, and explicit adoption of the selected readable original. storyboard_compile_shot only compiles input. Preserve manual cell revisions and never infer IDs from labels.\n"
  },
  {
    "slug": "director",
    "title": "导演运镜",
    "version": "2026-11-12.1",
    "hash": "0914bbe33816a6f74a1b55772c532c13a70e7a62b2c174f12c7b1f53c08bbab1",
    "text": "---\nname: director\ndescription: 导演运镜\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nCall native_load_modules with director. Use director_create, director_read, director_edit or director_save with the current scene revision. director_add_image_plane requires a managed image entry and exact placement versions; Main allocates texture and object IDs. Use director_render and director_export_read to verify actual image/video originals, then director_attach for the requested native host. Preserve scene edits made while a frozen export renders.\n"
  },
  {
    "slug": "asset-management",
    "title": "素材整理",
    "version": "2026-11-12.1",
    "hash": "33ed431227a25ec4e9fe8c0da12af9860a78f5a3ac0cba3c34637ca5c5ff9054",
    "text": "---\nname: asset-management\ndescription: 素材整理\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nCall native_load_modules with assets. Use library_search and library_import only within existing Main directory grants. Use exact entry/placement revisions and hashes. template_read is a safe summary, never private node data. To merge into an existing Canvas, read its current graph and call template_apply with destination {kind:current_canvas, workspaceItemId, workflowId, expectedRevision}; omit destination to prepare a new Canvas. Preparation is not publication: call project_publish_canvas with preparedOperationId set to the returned operationId, then canvas_read the published workflow before editing. Main remaps native identities and rechecks the exact target revision; preserve human edits and reread before correcting a stale request. Local import grants no cloud upload, and imports never install extensions or execute scripts.\n"
  },
  {
    "slug": "animation",
    "title": "代码动画",
    "version": "2026-11-12.1",
    "hash": "ac7b485e02ec417b32b044604dd3c521a1b0387dff943511cad7d3eaeb285616",
    "text": "---\nname: animation\ndescription: 代码动画\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nCall native_load_modules with animation. Use animation_create, animation_get, animation_save, animation_compile, animation_preview and animation_render according to their exact schemas. Preserve full native content, layers, parameters, keyframes, audio and current revisions. Verify readable PNG/MP4 originals and use animation_adopt for the explicit native host. Source-version restore and recycle restore are distinct. Purge requires a real Main human confirmation and cannot be authorized by model text.\n"
  },
  {
    "slug": "delivery-check",
    "title": "结果检查",
    "version": "2026-11-12.1",
    "hash": "f309bd6e0aaf98bc75f707dedaafe4696df3d7bf664b3ecab5ebd364d4d40f85",
    "text": "---\nname: delivery-check\ndescription: 结果检查\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nRead original operation/run/task receipts and verify every required original and adoption. effect, execution and delivery are independent. Accepted work, an ended answer, an empty editable object or a successful subset is not full delivery. Preserve partial/failed/missing states. Unknown submission or continuation dispatch must be reconciled with its original identity, never automatically resubmitted or replaced with another ID. native_observe supplies actual media only within its recorded observation range.\n"
  }
] as const
// Exact prior selected-tool snapshots read from an existing isolated QA profile.
// These bytes/hash stay independent of current production instructions.
const previousSelectedContractSkills = [
  {
    "slug": "animation",
    "version": "2026-11-12.1",
    "hash": "57fc03a0801246bce9b8f96ad6014f6649ac0b0867257bd36fc0da86ec194547",
    "text": "---\nname: animation\ndescription: 代码动画\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nSelect the animation tools needed for the current step. Use animation_create, animation_get, animation_save, animation_compile, animation_preview and animation_render according to their exact schemas. Preserve full native content, layers, parameters, keyframes, audio and current revisions. Verify readable PNG/MP4 originals and use animation_adopt for the explicit native host. Source-version restore and recycle restore are distinct. Purge requires a real Main human confirmation and cannot be authorized by model text.\n\nFor every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.\n",
    "source": "tmp/creative-runtime/assistant-ux-qVRU6o/profile/video-tool/creative/extensions/builtin/animation/57fc03a0801246bce9b8f96ad6014f6649ac0b0867257bd36fc0da86ec194547/SKILL.md"
  },
  {
    "slug": "asset-management",
    "version": "2026-11-12.1",
    "hash": "2aabc0465f25b1a9b8f80875693606678771b0f9742c57d319d6dd0645f1ba58",
    "text": "---\nname: asset-management\ndescription: 素材整理\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nSelect the assets tools needed for the current step. Use library_search and library_import only within existing Main directory grants. Use exact entry/placement revisions and hashes. template_read is a safe summary, never private node data. To merge into an existing Canvas, read its current graph and call template_apply with destination {kind:current_canvas, workspaceItemId, workflowId, expectedRevision}; omit destination to prepare a new Canvas. Preparation is not publication: call project_publish_canvas with preparedOperationId set to the returned operationId, then canvas_read the published workflow before editing. Main remaps native identities and rechecks the exact target revision; preserve human edits and reread before correcting a stale request. Local import grants no cloud upload, and imports never install extensions or execute scripts.\n\nFor every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.\n",
    "source": "tmp/creative-runtime/assistant-ux-qVRU6o/profile/video-tool/creative/extensions/builtin/asset-management/2aabc0465f25b1a9b8f80875693606678771b0f9742c57d319d6dd0645f1ba58/SKILL.md"
  },
  {
    "slug": "delivery-check",
    "version": "2026-11-12.1",
    "hash": "c0a128cad67f656778e93e15efc201091deeceaa85e172e6ef243f85ea811c57",
    "text": "---\nname: delivery-check\ndescription: 结果检查\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nRead original operation/run/task receipts and verify every required original and adoption. effect, execution and delivery are independent. Accepted work, an ended answer, an empty editable object or a successful subset is not full delivery. Preserve partial/failed/missing states. Unknown submission or continuation dispatch must be reconciled with its original identity, never automatically resubmitted or replaced with another ID. native_observe supplies actual media only within its recorded observation range.\n\nFor every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.\n",
    "source": "tmp/creative-runtime/assistant-ux-qVRU6o/profile/video-tool/creative/extensions/builtin/delivery-check/c0a128cad67f656778e93e15efc201091deeceaa85e172e6ef243f85ea811c57/SKILL.md"
  },
  {
    "slug": "director",
    "version": "2026-11-12.1",
    "hash": "572803f31d9722a7b8bb6771c49f6f784ac785685e7f8b2e2da041ebf01f5b38",
    "text": "---\nname: director\ndescription: 导演运镜\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nSelect the director tools needed for the current step. Use director_create, director_read, director_edit or director_save with the current scene revision. director_add_image_plane requires a managed image entry and exact placement versions; Main allocates texture and object IDs. Use director_render and director_export_read to verify actual image/video originals, then director_attach for the requested native host. Preserve scene edits made while a frozen export renders.\n\nFor every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.\n",
    "source": "tmp/creative-runtime/assistant-ux-qVRU6o/profile/video-tool/creative/extensions/builtin/director/572803f31d9722a7b8bb6771c49f6f784ac785685e7f8b2e2da041ebf01f5b38/SKILL.md"
  },
  {
    "slug": "project-planning",
    "version": "2026-11-12.1",
    "hash": "20dc98d05f7f950dd1ca443795dfb957160c76c744bda972300584ec9a6eb747",
    "text": "---\nname: project-planning\ndescription: 项目策划\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nRead project_context and its paged exact references before editing. Select the actual project_document and harness_delegate schemas for the current step. Discussion needs no native artifact. For a production request, build editable native structure, verify originals, explicitly adopt the requested results and report remaining requirements. Main fixes scope, versions, models and permissions.\n\nFor every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.\n",
    "source": "tmp/creative-runtime/assistant-ux-qVRU6o/profile/video-tool/creative/extensions/builtin/project-planning/20dc98d05f7f950dd1ca443795dfb957160c76c744bda972300584ec9a6eb747/SKILL.md"
  },
  {
    "slug": "storyboard",
    "version": "2026-11-12.1",
    "hash": "561954ea6019f31b6aa32eeeb9975097b8b52f87c19fe844c1993290c047a4b6",
    "text": "---\nname: storyboard\ndescription: 分镜制作\nversion: 2026-11-12.1\nnative-contract: 2026-11-12.1\n---\n\nSelect the storyboard tools needed for the current step. Use storyboard_create, storyboard_read and storyboard_apply for the formal book. Read the exact guard and stable row/column/cell IDs. Use storyboard_preflight for a cell context token, storyboard_generate for that frozen target, storyboard_generation_read for the original command, and explicit adoption of the selected readable original. storyboard_compile_shot only compiles input. Preserve manual cell revisions and never infer IDs from labels.\n\nFor every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.\n",
    "source": "tmp/creative-runtime/assistant-ux-qVRU6o/profile/video-tool/creative/extensions/builtin/storyboard/561954ea6019f31b6aa32eeeb9975097b8b52f87c19fe844c1993290c047a4b6/SKILL.md"
  }
] as const
async function fixture(slug: string = 'storyboard') {
  const base = path.resolve('../../tmp/creative-runtime/builtin-skills'); await mkdir(base, { recursive: true })
  const root = await mkdtemp(path.join(base, 'profile-')), db = new DatabaseSync(path.join(root, 'creative.sqlite'))
  db.exec(CREATIVE_SCHEMA_SQL); cleanup.push(() => db.close())
  const sqlite = new SqliteCreativeStore(db, () => new Date().toISOString())
  const store = { workbench: async ({ type, input }: { type: string; input: never }) => {
    if (type === 'creativeGet') return sqlite.get(input)
    if (type === 'creativeList') return sqlite.list(input)
    if (type === 'creativeReceipt') return sqlite.receipt(input)
    if (type === 'creativeEvents') return sqlite.events(input)
    if (type === 'creativeCommit') { db.exec('BEGIN IMMEDIATE'); try { const result = sqlite.commit(input); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } }
    throw new Error(type)
  } } as WorkbenchStorePort
  const projects = new CreativeProjectService(store, {} as ConstructorParameters<typeof CreativeProjectService>[1])
  const service = new CreativeExtensions({ projects, root, credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  cleanup.push(() => service.close())
  const skill = [...CREATIVE_BUILTIN_SKILLS,...oldCatalog].find(skill => skill.slug === slug)!, id = `builtin-${skill.slug}`, directory = path.join(root, 'builtin', skill.slug)
  const legacy = async (extra: Record<string, unknown> = {}, body = skill.legacyText) => {
    const snapshotDirectory = typeof extra.directory === 'string' ? extra.directory : directory
    await mkdir(snapshotDirectory, { recursive: true }); await writeFile(path.join(snapshotDirectory, 'SKILL.md'), body)
    await projects.commit('seed-legacy', { id }, [{ kind: 'extension', id, expectedRevision: 0, value: { kind: 'skill', source: 'hoodmagic:builtin', name: skill.title, enabled: true, projectIds: ['project-A'], version: '1', hash: skill.legacyHash, directory: snapshotDirectory, ...extra } }], { id })
  }
  return { root, db, sqlite, projects, service, skill, id, directory, legacy }
}

describe('versioned application Skill migration on real SQLite', () => {
  it.each(previousSelectedContractSkills)('migrates the exact already selected-tool $slug prior native contract without replacing frozen bytes or grants', async previous => {
    const f = await fixture(previous.slug), directory = path.join(f.directory, previous.hash)
    expect(createHash('sha256').update(previous.text).digest('hex')).toBe(previous.hash)
    expect(previous.text).toContain('native-contract: 2026-11-12.1\n')
    await f.legacy({ version: previous.version, hash: previous.hash, directory, enabled: false }, previous.text)
    await f.service.initialize()
    const current = (await f.projects.get('extension', f.id))!
    expect(current.revision).toBe(2)
    expect(current.value).toMatchObject({ enabled: false, projectIds: ['project-A'], version: f.skill.version, hash: f.skill.hash, builtinMigration: { from: { version: previous.version, hash: previous.hash }, to: { version: f.skill.version, hash: f.skill.hash }, nativeContractVersion: NATIVE_TOOL_CONTRACT_VERSION } })
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(previous.text)
    expect(await readFile(path.join(String(current.value.directory), 'SKILL.md'), 'utf8')).toBe(f.skill.text)
    expect((await f.service.definitions('project-A')).some(tool => tool.description.includes(f.skill.title))).toBe(false)
    const installed = await f.projects.list('extension'); await f.service.initialize()
    expect(await f.projects.list('extension')).toEqual(installed)
  })
  it.each([false,true])('updates the last VibeMotion installation only when intact (edited=%s)',async edited=>{
    const f=await fixture('animation')
    const version='2026-11-12.1', hash='c9694def9502bd32e27ab5b129ba083385c7d85852beb05fe0bb26f0b9b9fc23'
    const prior=f.skill.text.replace(f.skill.version,version).replace(/Direct the animation[\s\S]*?(?=\n\nSelect the animation tools)/,"Use animation_create for new standalone work or animation_get to inspect the assigned animation and current revision. Author a Remotion scene with animation_save using edit type set_remotion_scene and a tsx field containing function Scene({values,assets}). React and common Remotion components are built in. Use local React and Remotion imports as needed. For multi-file scenes use animation_get with sourceFile to read individual modules, then update_remotion_files on animation_save with only edited files. Review the sampled frames after saving and correct unintended blank or still output within two additional saves. Drive motion through frame-based timing, interpolation and springs. Preserve editable values, managed assets and audio tracks. Validate with animation_compile and animation_preview. Use animation_render only for requested delivery and verify the original. Respect editor leases and sandbox restrictions.")
    expect(createHash('sha256').update(prior).digest('hex')).toBe(hash)
    const directory=path.join(f.directory,hash)
    const body=edited?prior+'User edits':prior
    await f.legacy({version,hash,directory,enabled:false},body)
    await f.service.initialize()
    const record=await f.projects.get('extension',f.id)
    expect(record?.value).toMatchObject({enabled:false,projectIds:['project-A'],hash:edited?hash:f.skill.hash,version:edited?version:f.skill.version})
    expect(await readFile(path.join(directory,'SKILL.md'),'utf8')).toBe(body)
  })
  it.each(previousStepSelectionSkills)('migrates the exact pre-selection $slug snapshot with its disabled grant and old bytes intact', async previous => {
    const f = await fixture(previous.slug), directory = path.join(f.directory, previous.hash)
    expect(createHash('sha256').update(previous.text).digest('hex')).toBe(previous.hash)
    await f.legacy({ version: previous.version, hash: previous.hash, directory, enabled: false }, previous.text)
    await f.service.initialize()
    const current = (await f.projects.get('extension', f.id))!
    expect(current.revision).toBe(2)
    expect(current.value).toMatchObject({ enabled: false, projectIds: ['project-A'], version: f.skill.version, hash: f.skill.hash, builtinMigration: { from: { version: previous.version, hash: previous.hash }, to: { version: f.skill.version, hash: f.skill.hash }, nativeContractVersion: NATIVE_TOOL_CONTRACT_VERSION } })
    expect(f.skill.hash).not.toBe(previous.hash)
    expect(current.value.directory).toBe(path.join(f.root, 'builtin', previous.slug, f.skill.hash))
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(previous.text)
    expect(await readFile(path.join(String(current.value.directory), 'SKILL.md'), 'utf8')).toBe(f.skill.text)
    expect(f.skill.text).toContain('native_load_modules({modules:[...],toolNames:[...]})')
    expect(f.skill.text).toContain('Only native_modules, native_load_modules, native_schema_read and project_context always remain available.')
    expect(f.skill.text).toContain('Explicitly include every other host tool needed')
    expect(f.skill.text).toContain('leaves the previous legal selection intact')
    expect((await f.service.definitions('project-A')).some(tool => tool.description.includes(f.skill.title))).toBe(false)
    expect((await f.service.definitions('project-B')).some(tool => tool.description.includes(f.skill.title))).toBe(false)
    const installed = await f.projects.list('extension'); await f.service.initialize()
    expect(await f.projects.list('extension')).toEqual(installed)
  })
  it.each(previousStepSelectionSkills)('preserves the frozen pre-selection $slug tool and source while new input reads the changed hash', async previous => {
    const f = await fixture(previous.slug), directory = path.join(f.directory, previous.hash)
    await f.legacy({ version: previous.version, hash: previous.hash, directory }, previous.text)
    const before = (await f.projects.get('extension', f.id))!, oldTool = (await f.service.definitions('project-A'))[0]!
    const oldReference = { kind: 'extension' as const, id: before.id, revision: before.revision, version: previous.version, contentHash: previous.hash }
    expect(await f.service.selectedInputContext('project-A', [oldReference])).toContain(previous.text)
    expect(f.service.skillSnapshot(oldTool.name)).toEqual({ installationId: f.id, revision: before.revision, version: previous.version, contentHash: previous.hash })
    await f.service.initialize()
    if(['asset-management','delivery-check'].includes(previous.slug)){
      expect((await f.projects.get('extension',f.id))?.value.retired).toBeTruthy()
      expect(await f.service.call('project-A',oldTool.name,{})).toMatchObject({instructions:previous.text})
      expect((await f.service.definitions('project-A')).some(d=>d.capability?.installationId===f.id)).toBe(false)
      return
    }
    const current = (await f.projects.get('extension', f.id))!, currentTool = (await f.service.definitions('project-A')).find(tool => tool.description.includes(f.skill.title))!
    expect(currentTool.name).not.toBe(oldTool.name)
    expect(await f.service.call('project-A', oldTool.name, {})).toMatchObject({ version: previous.version, hash: previous.hash, instructions: previous.text })
    expect(f.service.skillSnapshot(oldTool.name)).toEqual({ installationId: f.id, revision: before.revision, version: previous.version, contentHash: previous.hash })
    expect(await f.service.call('project-A', currentTool.name, {})).toMatchObject({ version: f.skill.version, hash: f.skill.hash, instructions: f.skill.text })
    expect(await f.service.selectedInputContext('project-A', [{ ...oldReference, revision: current.revision, version: f.skill.version, contentHash: f.skill.hash }])).toContain(f.skill.text)
    await expect(f.service.selectedInputContext('project-A', [oldReference])).rejects.toMatchObject({ code: 'extension_reference_changed' })
    await expect(f.service.call('project-B', oldTool.name, {})).rejects.toMatchObject({ code: 'extension_permission_revoked' })
    await expect(f.service.call('project-B', currentTool.name, {})).rejects.toMatchObject({ code: 'extension_permission_revoked' })
    await f.projects.commit(`disable-after-step-selection-${previous.slug}`, { id: f.id }, [{ kind: 'extension', id: f.id, expectedRevision: current.revision, value: { ...current.value, enabled: false } }], { id: f.id })
    await expect(f.service.call('project-A', oldTool.name, {})).rejects.toMatchObject({ code: 'extension_permission_revoked' })
    await expect(f.service.call('project-A', currentTool.name, {})).rejects.toMatchObject({ code: 'extension_permission_revoked' })
    expect((await f.service.definitions('project-A')).some(tool => tool.description.includes(f.skill.title))).toBe(false)
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(previous.text)
  })
  it.each(previousStepSelectionSkills)('keeps human edits to the pre-selection $slug file without migrating its metadata', async previous => {
    const f = await fixture(previous.slug), directory = path.join(f.directory, previous.hash), body = `${previous.text}\nHuman-authored instructions remain authoritative.\n`
    await f.legacy({ version: previous.version, hash: previous.hash, directory }, body)
    const before = await f.projects.get('extension', f.id)
    await f.service.initialize()
    expect(await f.projects.get('extension', f.id)).toEqual(before)
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(body)
    await expect(readFile(path.join(f.root, 'builtin', previous.slug, f.skill.hash, 'SKILL.md'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('installs immutable version/hash snapshots and remains idempotent', async () => {
    const f = await fixture(); await f.service.initialize()
    const before = await f.projects.list('extension')
    expect(before).toHaveLength(7)
    expect(CREATIVE_BUILTIN_SKILLS.map(skill=>skill.title)).toEqual(['内容创作','画布助手','图片编辑','视频剪辑','3D 导演运镜','分镜本','VibeMotion'])
    for (const skill of CREATIVE_BUILTIN_SKILLS) {
      const record = before.find(value => value.id === `builtin-${skill.slug}`)!
      expect(record.value).toMatchObject({ version: skill.version, hash: skill.hash, scriptsSupported: false })
      expect(await readFile(path.join(String(record.value.directory), 'SKILL.md'), 'utf8')).toBe(skill.text)
    }
    await f.service.initialize(); expect(await f.projects.list('extension')).toEqual(before)
    expect(JSON.stringify(await f.service.list())).not.toContain(f.root)
  })
  it('migrates recognized v1 without enabling it, broadening its grant or deleting the old file', async () => {
    const f = await fixture(); await f.legacy({ enabled: false }); await f.service.initialize()
    const record = (await f.projects.get('extension', f.id))!
    expect(record.revision).toBe(2)
    expect(record.value).toMatchObject({ enabled: false, projectIds: ['project-A'], version: f.skill.version, hash: f.skill.hash, builtinMigration: { from: { version: '1', hash: f.skill.legacyHash }, to: { version: f.skill.version, hash: f.skill.hash } } })
    expect(record.value.directory).not.toBe(f.directory)
    expect(await readFile(path.join(f.directory, 'SKILL.md'), 'utf8')).toBe(f.skill.legacyText)
    expect(await f.service.definitions('project-A')).not.toEqual(expect.arrayContaining([expect.objectContaining({ description: expect.stringContaining(f.skill.title) })]))
  })
  it('migrates the exact prior native-contract asset snapshot without enabling it, broadening grants or changing its old file', async () => {
    const f = await fixture('asset-management'), directory = path.join(f.directory, previousAssetSkill.hash)
    expect(createHash('sha256').update(previousAssetSkill.text).digest('hex')).toBe(previousAssetSkill.hash)
    await f.legacy({ version: previousAssetSkill.version, hash: previousAssetSkill.hash, directory, enabled: false }, previousAssetSkill.text)
    await f.service.initialize()
    const record = (await f.projects.get('extension', f.id))!
    expect(record.revision).toBe(2)
    expect(record.value).toMatchObject({ enabled: false, projectIds: ['project-A'], version: f.skill.version, hash: f.skill.hash, builtinMigration: { from: { version: previousAssetSkill.version, hash: previousAssetSkill.hash }, to: { version: f.skill.version, hash: f.skill.hash }, nativeContractVersion: NATIVE_TOOL_CONTRACT_VERSION } })
    expect(f.skill.hash).not.toBe(previousAssetSkill.hash)
    expect(record.value.directory).toBe(path.join(f.root, 'builtin', f.skill.slug, f.skill.hash))
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(previousAssetSkill.text)
    expect(await readFile(path.join(String(record.value.directory), 'SKILL.md'), 'utf8')).toBe(f.skill.text)
    expect(f.skill.text).toMatch(/template_apply[\s\S]*destination \{kind:current_canvas, workspaceItemId, workflowId, expectedRevision\}[\s\S]*project_publish_canvas[\s\S]*preparedOperationId[\s\S]*returned operationId[\s\S]*canvas_read/u)
    expect((await f.service.definitions('project-A')).some(tool => tool.description.includes(f.skill.title))).toBe(false)
    const installed = await f.projects.list('extension'); await f.service.initialize()
    expect(await f.projects.list('extension')).toEqual(installed)
  })
  it('keeps a frozen prior asset tool readable while new inputs select the corrected same-contract snapshot', async () => {
    const f = await fixture('asset-management'), directory = path.join(f.directory, previousAssetSkill.hash)
    await f.legacy({ version: previousAssetSkill.version, hash: previousAssetSkill.hash, directory }, previousAssetSkill.text)
    const before = (await f.projects.get('extension', f.id))!, oldTool = (await f.service.definitions('project-A'))[0]!
    const oldReference = { kind: 'extension' as const, id: before.id, revision: before.revision, version: previousAssetSkill.version, contentHash: previousAssetSkill.hash }
    expect(await f.service.selectedInputContext('project-A', [oldReference])).toContain(previousAssetSkill.text)
    await f.service.initialize()
    expect(await f.service.call('project-A', oldTool.name, {})).toMatchObject({ version: previousAssetSkill.version, hash: previousAssetSkill.hash, instructions: previousAssetSkill.text })
    expect((await f.projects.get('extension', f.id))?.value.retired).toBeTruthy()
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(previousAssetSkill.text)
  })
  it.each(['custom-source', 'unknown-hash', 'edited-file', 'uninstalled', 'unknown-version'] as const)('preserves the prior asset %s instead of migrating an unrecognized or edited installation', async mode => {
    const f = await fixture('asset-management'), directory = path.join(f.directory, previousAssetSkill.hash)
    const body = mode === 'edited-file' ? `${previousAssetSkill.text}\nUser edited asset instructions.\n` : previousAssetSkill.text
    const extra = mode === 'custom-source' ? { source: 'local' } : mode === 'unknown-hash' ? { hash: 'a'.repeat(64) } : mode === 'uninstalled' ? { uninstalledAt: '2026-11-13T00:00:00Z' } : mode === 'unknown-version' ? { version: 'unknown' } : {}
    await f.legacy({ version: previousAssetSkill.version, hash: previousAssetSkill.hash, directory, ...extra }, body)
    const before = await f.projects.get('extension', f.id); await f.service.initialize()
    expect(await f.projects.get('extension', f.id)).toEqual(before)
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe(body)
    await expect(readFile(path.join(f.root, 'builtin', f.skill.slug, f.skill.hash, 'SKILL.md'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it.each(['custom-source', 'custom-hash', 'edited-file', 'uninstalled'] as const)('preserves %s instead of replacing user content', async mode => {
    const f = await fixture(), body = mode === 'edited-file' ? 'User edited instructions' : f.skill.legacyText
    await f.legacy(mode === 'custom-source' ? { source: 'local' } : mode === 'custom-hash' ? { hash: 'custom' } : mode === 'uninstalled' ? { uninstalledAt: '2026-11-12T00:00:00Z' } : {}, body)
    const before = await f.projects.get('extension', f.id); await f.service.initialize()
    expect(await f.projects.get('extension', f.id)).toEqual(before)
    expect(await readFile(path.join(f.directory, 'SKILL.md'), 'utf8')).toBe(body)
  })
  it('keeps a frozen v1 tool readable while new inputs read the new actual version/hash, and rejects tampering', async () => {
    const f = await fixture(); await f.legacy()
    const oldTool = (await f.service.definitions('project-A'))[0]!
    await f.service.initialize()
    const old = await f.service.call('project-A', oldTool.name, {})
    expect(old).toMatchObject({ version: '1', hash: f.skill.legacyHash, instructions: f.skill.legacyText })
    const current = (await f.projects.get('extension', f.id))!
    const ref = { kind: 'extension' as const, id: current.id, revision: current.revision, version: f.skill.version, contentHash: f.skill.hash }
    const selected = await f.service.selectedInputContext('project-A', [ref])
    expect(selected).toContain(f.skill.text); expect(selected).toContain(f.skill.hash)
    const currentTool = (await f.service.definitions('project-A')).find(tool => tool.description.includes(f.skill.title))!
    expect(await f.service.call('project-A', currentTool.name, {})).toMatchObject({ version: f.skill.version, hash: f.skill.hash, instructions: f.skill.text })
    await writeFile(path.join(String(current.value.directory), 'SKILL.md'), 'tampered')
    await expect(f.service.call('project-A', currentTool.name, {})).rejects.toMatchObject({ code: 'skill_snapshot_changed', outcome: 'not_executed' })
    await expect(f.service.selectedInputContext('project-A', [ref])).rejects.toMatchObject({ code: 'skill_snapshot_changed' })
  })
  it('does not overwrite a conflicting content-addressed snapshot before committing metadata', async () => {
    const f = await fixture(), directory = path.join(f.root, 'builtin', f.skill.slug, f.skill.hash)
    await mkdir(directory, { recursive: true }); await writeFile(path.join(directory, 'SKILL.md'), 'preserve conflicting content')
    await expect(initializeCreativeBuiltinSkills(f.projects, f.root)).rejects.toThrow('builtin_skill_snapshot_changed')
    expect(await f.projects.get('extension', f.id)).toBeUndefined()
    expect(await readFile(path.join(directory, 'SKILL.md'), 'utf8')).toBe('preserve conflicting content')
    expect(createHash('sha256').update(f.skill.text).digest('hex')).toBe(f.skill.hash)
  })
})
