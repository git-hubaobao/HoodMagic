import { vibeMotionSkill } from './VibeMotionSkill'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { CreativeProjectService } from './CreativeProjectService'

/** Legacy bytes are retained solely to recognize application-owned records.
 * User installations and edited snapshots are never overwritten by migration. */
const legacy = [
  ['project-planning', '项目策划', 'Read project_context. Save an editable creative brief using project_document. Delegate independent tasks with harness_delegate and inspect real delivery receipts.'],
  ['storyboard', '分镜制作', 'Use storyboard_create/read/apply to edit the formal book. Stable cell identities and revisions are authoritative. Compile shots before Canvas generation.'],
  ['director', '导演运镜', 'Create/read/save Director scenes. Render references before attaching managed originals. Never describe a render as complete before its output exists.'],
  ['asset-management', '素材整理', 'Use library_search and library_import only inside Main directory grants. Local import never authorizes cloud upload.'],
  ['animation', '代码动画', 'Use animation_create/read/save/preview/render. Preserve current revisions, render snapshots, managed assets and sandbox restrictions.'],
  ['delivery-check', '结果检查', 'Check persisted object identities and readable originals. An accepted generation is not a delivered artifact. Preserve unknown submissions without retry.'],
] as const
const instructions: Record<(typeof legacy)[number][0], string> = {
  'project-planning': 'Read project_context and its paged exact references before editing. Select the actual project_document and harness_delegate schemas for the current step. Discussion needs no native artifact. For a production request, build editable native structure, verify originals, explicitly adopt the requested results and report remaining requirements. Main fixes scope, versions, models and permissions.',
  storyboard: 'Select the storyboard tools needed for the current step. Use storyboard_create, storyboard_read and storyboard_apply for the formal book. Read the exact guard and stable row/column/cell IDs. Use storyboard_preflight for a cell context token, storyboard_generate for that frozen target, storyboard_generation_read for the original command, and explicit adoption of the selected readable original. storyboard_compile_shot only compiles input. Preserve manual cell revisions and never infer IDs from labels.',
  director: 'Select the director tools needed for the current step. Use director_create, director_read, director_edit or director_save with the current scene revision. For a selected-shot slow push-in, read the current saved activeShotId, then send only the slow_push_in edit for that shot. Re-read the same shot and scene, preserve the latest scenery, and surface any target conflict or unsupported trajectory. Do not export a requested edit-only draft. director_add_image_plane requires a managed image entry and exact placement versions; Main allocates texture and object IDs. Use director_render and director_export_read to verify requested image/video originals, then director_attach for the requested native host. Preserve scene edits made while a frozen export renders.',
  'asset-management': 'Select the assets tools needed for the current step. Use library_search and library_import only within existing Main directory grants. Use exact entry/placement revisions and hashes. template_read is a safe summary, never private node data. To merge into an existing Canvas, read its current graph and call template_apply with destination {kind:current_canvas, workspaceItemId, workflowId, expectedRevision}; omit destination to prepare a new Canvas. Preparation is not publication: call project_publish_canvas with preparedOperationId set to the returned operationId, then canvas_read the published workflow before editing. Main remaps native identities and rechecks the exact target revision; preserve human edits and reread before correcting a stale request. Local import grants no cloud upload, and imports never install extensions or execute scripts.',
  animation: 'Select the animation tools needed for the current step. Use animation_create, animation_get, animation_save, animation_compile, animation_preview and animation_render according to their exact schemas. To change an existing title fade, read its exact text layer and revision and send only set_title_fade_in via edit, not a full content replacement. Re-read the same layer and audio tracks; ask when the target is ambiguous or the fade changed, and respect the human editor lease. Do not render an edit-only draft. Verify requested PNG/MP4 originals and use animation_adopt for the explicit native host. Source-version restore and recycle restore are distinct. Purge requires a real Main human confirmation and cannot be authorized by model text.',
  'delivery-check': 'Read original operation/run/task receipts and verify every required original and adoption. effect, execution and delivery are independent. Accepted work, an ended answer, an empty editable object or a successful subset is not full delivery. Preserve partial/failed/missing states. Unknown submission or continuation dispatch must be reconciled with its original identity, never automatically resubmitted or replaced with another ID. native_observe supplies actual media only within its recorded observation range.',
}
const stepSelectionInstructions = 'For every step, discover native_modules and read its complete module and host tool-name options. Call native_load_modules({modules:[...],toolNames:[...]}) with the complete explicit tool set needed for that step; replace this selection when moving from construction to rendering, receipt verification, adoption or observation. Do not load entire modules or combine every tool from multiple modules by default. Only native_modules, native_load_modules, native_schema_read and project_context always remain available. Explicitly include every other host tool needed, such as native_goal_propose for a checklist, native_goal_read and native_goal_bind_created for its exact bindings, delivery_collect for original receipts or native_continue_after for a durable follow-up. Read actual schemas with native_schema_read rather than guessing inputs. A known pre-execution selection budget rejection leaves the previous legal selection intact: select fewer tools and split the next step, without raising the model context budget, resubmitting a business operation or replacing an unknown identity. Selecting tools grants no additional scope, model, file or supplier permission.'
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const textFor = (slug: string, title: string, body: string, version?: string) => `---\nname: ${slug}\ndescription: ${title}\n${version ? `version: ${version}\nnative-contract: ${NATIVE_TOOL_CONTRACT_VERSION}\n` : ''}---\n\n${body}\n`
// Exact application-owned asset guidance before template merge/publication was
// clarified. A version match alone never authorizes replacing a Skill snapshot.
const previousAssetSnapshots = [{ version: '2026-11-12.1', hash: '4a6ad9fddee28cb747b395634d0968b1cadd001cfae5c8623616c9b1fc43c746' }] as const
// Computed from the exact six application-owned texts before step selection
// was introduced. Same-contract version alone never authorizes a migration.
const previousStepSelectionSnapshots: Record<(typeof legacy)[number][0], Readonly<{ version: string; hash: string }>> = {
  'project-planning': { version: '2026-11-12.1', hash: 'b18d75f123265617e5c12c1fc99755da5cce600c28141d8f74d8570e645420e6' },
  storyboard: { version: '2026-11-12.1', hash: '8b5a80745e8b186e2a06eb9983d1737e4a6537d6642fa32b003093e4c65d35e2' },
  director: { version: '2026-11-12.1', hash: '0914bbe33816a6f74a1b55772c532c13a70e7a62b2c174f12c7b1f53c08bbab1' },
  'asset-management': { version: '2026-11-12.1', hash: '33ed431227a25ec4e9fe8c0da12af9860a78f5a3ac0cba3c34637ca5c5ff9054' },
  animation: { version: '2026-11-12.1', hash: 'ac7b485e02ec417b32b044604dd3c521a1b0387dff943511cad7d3eaeb285616' },
  'delivery-check': { version: '2026-11-12.1', hash: 'f309bd6e0aaf98bc75f707dedaafe4696df3d7bf664b3ecab5ebd364d4d40f85' },
}
// Exact application snapshots with explicit step selection and the previous
// native contract. Keep the old bytes and grants; a version match alone does
// not identify an application-owned, unedited installation.
const previousSelectedContractSnapshots: Record<(typeof legacy)[number][0], Readonly<{ version: string; hash: string }>> = {
  'project-planning': { version: '2026-11-12.1', hash: '20dc98d05f7f950dd1ca443795dfb957160c76c744bda972300584ec9a6eb747' },
  storyboard: { version: '2026-11-12.1', hash: '561954ea6019f31b6aa32eeeb9975097b8b52f87c19fe844c1993290c047a4b6' },
  director: { version: '2026-11-12.1', hash: '572803f31d9722a7b8bb6771c49f6f784ac785685e7f8b2e2da041ebf01f5b38' },
  'asset-management': { version: '2026-11-12.1', hash: '2aabc0465f25b1a9b8f80875693606678771b0f9742c57d319d6dd0645f1ba58' },
  animation: { version: '2026-11-12.1', hash: '57fc03a0801246bce9b8f96ad6014f6649ac0b0867257bd36fc0da86ec194547' },
  'delivery-check': { version: '2026-11-12.1', hash: 'c0a128cad67f656778e93e15efc201091deeceaa85e172e6ef243f85ea811c57' },
}
export const oldCatalog = legacy.map(([slug, title, oldBody]) => {
  const version = '2026-11-12.1', text = textFor(slug, title, `${instructions[slug]}\n\n${stepSelectionInstructions}`, version)
  return { slug, title, version, text, hash: digest(text), legacyText: textFor(slug, title, oldBody), legacyHash: digest(textFor(slug, title, oldBody)) }
})

const catalog = [
  {
    "slug": "project-planning",
    "title": "内容创作",
    "description": "围绕创作目标完成选题、文案、脚本和创意策划，按需组织素材与制作任务。",
    "body": "Read project_context and its paged references to understand the audience, purpose, format, existing material and constraints. Develop original concepts, outlines, scripts, copy or production briefs with a clear narrative structure and consistent voice. Answer discussion and writing requests directly. Use project_document when an editable project document is requested. For production, preserve exact references and follow the active mode’s permitted execution path. Delegate independent work with harness_delegate only when authorized. Verify original receipts before reporting delivery and distinguish unfinished work from completed results."
  },
  {
    "slug": "canvas",
    "title": "画布助手",
    "description": "理解当前画布、节点与连接关系，协助整理布局、调整参数和修改工作流。",
    "body": "Use only canvas_read and at most one reversible canvas_apply per request in the standalone Canvas panel. Read the current workflow, graph revision, selected nodes, connections and available properties before proposing changes. Respect the exact selection and preserve unrelated nodes, references and manual edits. Combine compatible changes into one reversible operation using the current revision and supported schema. Re-read the graph to verify the result. Explain conflicts or unsupported requests clearly. Never initiate generation, schedule production, delegate work or modify another document."
  },
  {
    "slug": "photocraft",
    "title": "图片编辑",
    "description": "在图片编辑器中处理图层、构图、素材组合与视觉细节，保留可编辑结构。",
    "body": "Discover the available photocraft tools and inspect their schemas before editing. Read the assigned document, current revision, layer structure, dimensions and asset references. Preserve editable layers, transparency, alignment and the original composition unless the user requests changes. Use photocraft_import with mode place to introduce authorized assets without replacing existing layers. Apply supported edits to the exact target and check the resulting document. Use photocraft_publish only for requested output and verify the original. Stay within the assigned document and its granted asset permissions."
  },
  {
    "slug": "editing",
    "title": "视频剪辑",
    "description": "完成素材编排、时间轴剪辑、音画节奏调整、预览审阅与视频导出。",
    "body": "Load the required editing host tools with modules:[] and inspect their schemas. Use editing_create only for a new standalone project. Assemble verified local contentId originals with editing_assemble, respecting source ranges, narrative pacing, audio continuity and existing timeline edits. Generate a real preview with editing_preview and present it for human review. Inspect editing_status and use editing_review only within the authorized review scope. Call editing_render with the approved previewId and expectedRevision when delivery is authorized. Verify the resulting original and preserve subsequent manual changes."
  },
  {
    "slug": "director",
    "title": "3D 导演运镜",
    "description": "搭建可编辑的三维场景，设计模型、机位、镜头构图与相机运动。",
    "body": "Use director_create for new standalone scenes and director_read before modifying existing work. Inspect the current scene revision, activeShotId, objects and camera settings. Use director_edit for targeted modeling, staging and camera changes. Build detailed geometry with named desk_add parts using supported extrude, revolve, sweep or program operations. For a selected slow push-in, apply only slow_push_in to the saved active shot. Verify the updated scene and preserve unrelated scenery. Use director_render and director_export_read only for requested outputs. Respect assigned scene boundaries."
  },
  {
    "slug": "storyboard",
    "title": "分镜本",
    "description": "创作和修改分镜本，组织镜头内容、景别、运镜、时长及画面参考。",
    "body": "Use storyboard_create for a new standalone book and storyboard_read to inspect the current book, revision, columns and stable cell identities. Develop coherent shots with purposeful framing, camera movement, action, duration and visual continuity. Apply targeted changes through storyboard_apply using the exact bookId, row and column identities, and supplied cell guards. Preserve manual revisions and existing references. Use storyboard_compile_shot when shot input is requested. Generation requires separate authorization. Re-read edited rows to verify their saved content and report unresolved conflicts without overwriting newer work."
  },
  {
    "slug": "animation",
    "title": "VibeMotion",
    "description": "通过 Remotion 代码创作可编辑动画，设计动态排版、转场、节奏与音画配合。",
    "body": vibeMotionSkill
  }
] as const

export const CREATIVE_BUILTIN_SKILLS = catalog.map(({slug,title,description,body})=>{
  const previous=oldCatalog.find(entry=>entry.slug===slug)
  const version=slug==='animation'?'2026-12-23.1':'2026-11-12.1'
  const extra=slug==='project-planning'?[instructions['asset-management'],instructions['delivery-check']]:
    slug==='animation'||slug==='director'||slug==='storyboard'?[instructions[slug]]:[]
  const text=textFor(slug,title,[body,...extra,...(slug==='canvas'?[]:[stepSelectionInstructions])].join('\n\n'),version)
  return {slug,title,description,text,version,hash:digest(text),legacyText:previous?.legacyText??'',legacyHash:previous?.legacyHash??''}
})

// Old library and review snapshots remain readable for in-flight calls.
// Retire only intact app-owned copies. Edited installations stay visible.
export async function initializeCreativeBuiltinSkills(projects: CreativeProjectService, root: string): Promise<void> {
  for (const skill of [...CREATIVE_BUILTIN_SKILLS,...oldCatalog.filter(entry=>entry.slug==='asset-management'||entry.slug==='delivery-check')]) {
    const retired=!('description' in skill)
    const id = `builtin-${skill.slug}`, prior = await projects.get('extension', id)
    if (retired && !prior) continue
    if (prior) {
      if (prior.value.source !== 'hoodmagic:builtin' || prior.value.kind !== 'skill' || prior.value.uninstalledAt) continue
      if ((!retired || prior.value.retired) && prior.value.hash === skill.hash && prior.value.version === skill.version) continue
      const previous=oldCatalog.find(entry=>entry.slug===skill.slug)
      if(!previous)continue
      const recognized = [{version:'1',hash:previous.legacyHash}, previous, previousStepSelectionSnapshots[previous.slug], previousSelectedContractSnapshots[previous.slug], ...(previous.slug==='asset-management'?previousAssetSnapshots:[]),
        ...(previous.slug==='animation'?[
          {version:'2026-11-12.1',hash:'c98043d08a61821dd7a53e95b3f32cea1f82be5e66f7ba2f638fe985426ab8df'},
          {version:'2026-11-12.1',hash:'c9694def9502bd32e27ab5b129ba083385c7d85852beb05fe0bb26f0b9b9fc23'},
        ]:[])]
        .find(snapshot => snapshot.version === prior.value.version && snapshot.hash === prior.value.hash)
      if (!recognized) continue
      if (typeof prior.value.directory === 'string') {
        try { if (digest(await readFile(join(prior.value.directory, 'SKILL.md'), 'utf8')) !== recognized.hash) continue }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      }
    }
    const directory = join(root, 'builtin', skill.slug, skill.hash), file = join(directory, 'SKILL.md')
    await mkdir(directory, { recursive: true })
    try { await writeFile(file, skill.text, { encoding: 'utf8', flag: 'wx' }) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (await readFile(file, 'utf8') !== skill.text) throw new Error('builtin_skill_snapshot_changed')
    }
    const from = prior ? { version: String(prior.value.version), hash: String(prior.value.hash) } : undefined
    const migration = { ...(from ? { from } : {}), to: { version: skill.version, hash: skill.hash }, nativeContractVersion: NATIVE_TOOL_CONTRACT_VERSION }
    await projects.commit(`builtin-${skill.slug}-${prior?.revision ?? 0}-${skill.hash}`, { id, expectedRevision: prior?.revision ?? 0, migration }, [{ kind: 'extension', id, expectedRevision: prior?.revision ?? 0, value: {
      ...(prior?.value ?? {}), kind: 'skill', name: skill.title, enabled: prior?.value.enabled ?? true, projectIds: prior?.value.projectIds ?? ['*'], source: 'hoodmagic:builtin', version: skill.version, hash: skill.hash, directory,
      scriptsSupported: false, builtinMigration: migration,
      ...('description' in skill ? {description:skill.description} : {retired:true}),
    } }], { id, version: skill.version, hash: skill.hash, migration })
  }
}
