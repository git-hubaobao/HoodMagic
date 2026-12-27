import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CreativeToolDescriptor, CreativeToolScope } from '../../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../../shared/nativeTools/contracts'
import type { NativeCanvasCreateNode } from '../../../shared/nativeTools/canvasContract'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import { AnimationService } from '../../animation/AnimationService'
import { createAnimationManagedAssets } from '../../animation/AnimationManagedAssets'
import { EditProjectService } from '../../editProjects/EditProjectService'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { NATIVE_MCP_MODULES, nativeModuleGuide } from '../../mcp/NativeMcpGuides'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { CREATIVE_BUILTIN_SKILLS } from '../CreativeBuiltinSkills'
import { createNativeCanvasNodes } from './NativeCanvasCreation'
import { nativeObservationFields } from './NativeMediaObservation'
import { NATIVE_TOOL_MODULES, nativeToolModule } from './NativeModuleCatalog'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { CreativeDeliveryVerifier } from './CreativeDeliveryVerifier'
import { PhotoEditorService } from '../../photo-editor/PhotoEditorService'
import { PhotoEditorEngine } from '../../photo-editor/PhotoEditorEngine'
import { validateAnimationNativeInput } from './NativeAnimationToolRegistry'
import { validateNativeDomainSchema } from './CreativeDomainToolContract'
import type { RuntimeToolDefinition } from '../runtime/contracts'

type Example = Readonly<{ tool: string; input: Record<string, unknown> }>
type Examples = Record<string, unknown> & { canvasReferenceDraft: Example }
const toolNames = (text: string): string[] => [...new Set(text.match(/\b(?:chat_|canvas_|project_|harness_|native_|storyboard_|director_|animation_|photocraft_(?!structure)|library_|template_)[a-z_]+\b/gu) ?? [])]
// Delivery owner references and observation sources have different identities.
// The animation delivery owner is the native animation; observation resolves
// the exact animation_render original through the current source schema.
const validateGuideReferenceKinds = (text: string, name: string, observationKinds: ReadonlySet<string>): string => {
  const withoutDeliveryKinds = text.replace(/(`proof\.ref`[^`{}\r\n]*`?\{kind:\s*)"([a-z_]+)"/gu, (_literal, prefix: string, kind: string) => {
    expect(name, 'documented delivery owner guide').toBe('animation.md')
    expect(kind, 'animation delivery owner kind').toBe('animation')
    return prefix
  })
  return withoutDeliveryKinds.replace(/\bkind:\s*"([a-z_]+)"/gu, (_literal, kind: string) => {
    expect(observationKinds.has(kind), `${name}: observation source kind ${kind}`).toBe(true)
    return ''
  })
}

describe('published six-module examples and current guides', () => {
  let f: Awaited<ReturnType<typeof templateServiceTestFixture>>, harness: CreativeHarnessService, animation: AnimationService
  let examples: Examples, catalog: readonly CreativeToolDescriptor[], builtin: readonly RuntimeToolDefinition[]
  const scope: CreativeToolScope = { projectId: 'schema-project', sessionId: 'schema-session', operationId: 'schema-validation' }
  beforeAll(async () => {
    examples = JSON.parse(await readFile(path.resolve('../../docs/native-tools/examples.json'), 'utf8')) as Examples
    f = await templateServiceTestFixture()
    const projects = new CreativeProjectService(f.store, f.data)
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
    const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository } as MainWorkflowRuntime
    const editProjects = new EditProjectService(f.dataDirectory, f.repository)
    const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, editProjects, deliveryVerifier: new CreativeDeliveryVerifier({ projects, inspect: async () => [] }),
      // Only public descriptors and pure fingerprint/parser validation run here.
      // These optional bindings must never be invoked to validate a document.
      canvas: { application: {} as CanvasGenerationApplicationService, assetAdoption: {} as CanvasAssetAdoptionService },
      importGrantedFiles: async () => { throw new Error('Example validation cannot import files.') },
    })
    animation = new AnimationService({ persistence: { execute: request => f.store.workbench({ type: 'animationCall', input: request }) }, assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }), directory: path.join(f.root, 'animation') })
    const extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
    const photoEditor = new PhotoEditorService({ projects, projectId: scope.projectId, engine: new PhotoEditorEngine(), data: f.dataDirectory, dialog: f.dialog as never, publish: f.notCalled })
    harness = new CreativeHarnessService({ projects, photoEditor, publishPhoto: photoEditor.publishForAgent.bind(photoEditor), directory: path.join(f.root, 'creative'), ports, animation, extensions, resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
    catalog = harness.nativeCatalog()
    builtin = (harness as unknown as { definitions(): readonly RuntimeToolDefinition[] }).definitions()
  })
  afterAll(async () => { await harness.close(); await animation.dispose(); await f.close() })

  it('accepts every complete public input through the actual production catalog and pure native parser, with all six modules covered', () => {
    expect(examples.contractVersion).toBe(NATIVE_TOOL_CONTRACT_VERSION)
    expect(examples.modules).toEqual(NATIVE_TOOL_MODULES)
    const represented = new Set<string>()
    const executable = Object.entries(examples).filter((entry): entry is [string, Example] => !!entry[1] && typeof entry[1] === 'object' && 'tool' in entry[1])
    expect(executable.length).toBeGreaterThan(20)
    for (const [key, example] of executable) {
      const descriptor = catalog.find(tool => tool.name === example.tool)
      expect(descriptor, `${key}: registered public tool`).toBeDefined()
      expect(descriptor!.contractVersion, key).toBe(NATIVE_TOOL_CONTRACT_VERSION)
      expect(() => validateNativeDomainSchema(descriptor!.inputSchema, example.input), `${key}: complete public root`).not.toThrow()
      if (example.tool.startsWith('animation_')) expect(() => validateAnimationNativeInput(example.tool, example.input), `${key}: animation parser`).not.toThrow()
      else expect(() => harness.business.fingerprint(example.tool, example.input, scope), `${key}: production native parser`).not.toThrow()
      represented.add(nativeToolModule(example.tool)!)
    }
    expect([...represented].sort()).toEqual([...NATIVE_TOOL_MODULES].sort())
    expect(f.notCalled).not.toHaveBeenCalled()
  })

  it('rejects retired tools, hostile task kinds and missing per-cell guards', () => {
    expect(catalog.some(tool => tool.name.startsWith('chat_'))).toBe(false)
    for (const name of ['chat_image_generate','chat_text_write','chat_video_generate','chat_audio_generate','chat_result_to_canvas']) {
      expect(() => harness.business.fingerprint(name, { workspaceItemId:'legacy' }, scope)).toThrow()
    }
    expect(() => harness.business.fingerprint('project_create_task', { kind:'chat', title:'unsafe' }, scope)).toThrow()
    expect(() => harness.business.fingerprint('project_create_task', { kind:'canvas', title:'Board' }, scope)).not.toThrow()
    const cell = examples.storyboardSetCellValue as Example
    expect(() => harness.business.fingerprint('storyboard_apply', { ...cell.input, guard: {} }, scope)).toThrow()
  })

  it('keeps ordinary reference generation separate from masked editing and constructs an editable native reference draft', () => {
    const nodes = createNativeCanvasNodes({ schemaVersion: 1, retiredModels: [], defaults: {}, models: [] }, examples.canvasReferenceDraft.input.nodes as NativeCanvasCreateNode[])
    expect(nodes).toHaveLength(3)
    expect(nodes[0]).toMatchObject({ type: 'image_asset', data: { placeholder: true, assetUrl: '' } })
    expect(nodes[1]).toMatchObject({ type: 'prompt', data: { text: 'Preserve the subject and use a green background' } })
    expect(nodes[2]).toMatchObject({ type: 'image_generation', data: { modelConfigId: '', functionMode: 'generate' } })
  })

  it('rejects confusing an observation render source with its delivery owner in a guide', () => {
    const schema = (nativeObservationFields.source!.properties as Record<string, { enum: readonly string[] }>).kind!
    const observationKinds = new Set(schema.enum)
    expect(() => validateGuideReferenceKinds('`proof.ref` is {kind: "animation"}', 'animation.md', observationKinds)).not.toThrow()
    expect(() => validateGuideReferenceKinds('`source` is {kind: "animation_render"}', 'animation.md', observationKinds)).not.toThrow()
    expect(() => validateGuideReferenceKinds('`source` is {kind: "director_export"}', 'director.md', observationKinds)).not.toThrow()
    expect(() => validateGuideReferenceKinds('`source` is {kind: "animation"}', 'animation.md', observationKinds)).toThrow()
    expect(() => validateGuideReferenceKinds('`proof.ref` is {kind: "animation_render"}', 'animation.md', observationKinds)).toThrow()
    expect(() => validateGuideReferenceKinds('`source` is {kind: "invented_render"}', 'animation.md', observationKinds)).toThrow()
    expect(() => validateGuideReferenceKinds('`proof.ref` owner has no literal; `source` is {kind: "animation"}', 'animation.md', observationKinds)).toThrow()
    expect(() => validateGuideReferenceKinds('`proof.ref` is `{kind: "animation"}`; `source` is {kind: "animation"}', 'animation.md', observationKinds)).toThrow()
    expect(() => validateGuideReferenceKinds('`proof.ref` is {kind: "animation"}', 'director.md', observationKinds)).toThrow()
  })

  it('keeps local module guides and all seven current builtin Skills bound to real tool names and their release versions', async () => {
    const available = new Set([...catalog.map(tool => tool.name), ...builtin.map(tool => tool.name)])
    const guideFiles = ['canvas.md', 'storyboard.md', 'director.md', 'animation.md', 'photo-editor.md', 'assets-and-templates.md']
    const observationKindSchema = (nativeObservationFields.source!.properties as Record<string, { enum: readonly string[] }>).kind!
    const observationKinds = new Set(observationKindSchema.enum)
    for (const name of guideFiles) {
      const text = await readFile(path.resolve('../../docs/native-tools', name), 'utf8')
      expect(text, name).toMatch(new RegExp(`契约版本[^\n]*\`${NATIVE_TOOL_CONTRACT_VERSION.replaceAll('.', '\\.')}\``))
      // This exact sentence documents an intentionally absent name. Every
      // affirmative tool reference still has to resolve in the current registry.
      const affirmativeTools = name === 'animation.md' ? text.replace('工具名称中没有 `animation_read`。', '') : text
      // A source kind is a schema value, not a tool reference. Validate only
      // explicitly labelled literals against the current source schema, then
      // keep checking every remaining identifier as an actual tool name.
      const affirmative = validateGuideReferenceKinds(affirmativeTools, name, observationKinds)
      if (name === 'animation.md') expect(available.has('animation_read')).toBe(false)
      expect(toolNames(affirmative).filter(tool => !available.has(tool)), name).toEqual([])
    }
    expect(CREATIVE_BUILTIN_SKILLS.map(skill => skill.slug).sort()).toEqual([
      'animation', 'canvas', 'director', 'editing', 'photocraft', 'project-planning', 'storyboard',
    ])
    for (const skill of CREATIVE_BUILTIN_SKILLS) {
      // Skill release metadata and native tool schema version are independent.
      // Old immutable snapshots keep their original bytes/version/hash.
      expect(skill.version, skill.slug).toBe(skill.slug === 'animation' ? '2026-12-23.1' : '2026-11-12.1')
      expect(skill.text, skill.slug).toContain(`version: ${skill.version}\n`)
      expect(skill.text, skill.slug).toContain(`native-contract: ${NATIVE_TOOL_CONTRACT_VERSION}\n`)
      expect(toolNames(skill.text).filter(tool => !available.has(tool)), skill.slug).toEqual([])
    }
    // MCP currently advertises four module guides; assets remain available from
    // the executable catalog and their own local guide/builtin Skill.
    expect(NATIVE_MCP_MODULES).toEqual(['canvas', 'storyboard', 'director', 'animation'])
    for (const module of NATIVE_MCP_MODULES) {
      const guide = nativeModuleGuide(module, catalog)
      // The prose guide retains its own release version; every executable
      // descriptor above is checked against the current native schema version.
      expect(guide).toContain('Guide version: 2026-11-12.1')
      const listed = [...guide.matchAll(/^- ([a-z_]+):/gmu)].map(match => match[1])
      expect(listed.length, module).toBeGreaterThan(0)
      expect(listed.filter(tool => !catalog.some(item => item.name === tool)), module).toEqual([])
    }
    expect(f.notCalled).not.toHaveBeenCalled()
  })
})
