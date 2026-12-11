import type { AnimationApi } from '../../../shared/animation/contracts'
import type { AnimationService } from '../../animation/AnimationService'
import type { CreativeObjectRef, CreativeToolScope } from '../../../shared/creative/tools'
import type { RuntimeToolDefinition } from '../runtime/contracts'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { creativeAnimationContentSchema, creativeAnimationFadeEditSchema, validateCreativeDomainToolInput, validateNativeDomainSchema, type NativeDomainJsonSchema } from './CreativeDomainToolContract'

type Schema = NativeDomainJsonSchema
const id: Schema = { type: 'string', minLength: 1, maxLength: 180, pattern: '^[\\w:.-]+$' }, revision: Schema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
const obj = (properties: Record<string, Schema>, required: string[] = Object.keys(properties)): Record<string, unknown> => ({ type: 'object', properties, required, additionalProperties: false })
const owner = { animationId: id }, guarded = { ...owner, expectedRevision: revision }
export type AnimationNativeDefinition = RuntimeToolDefinition & Readonly<{ access: 'read' | 'write'; action: keyof AnimationApi; cancellable: boolean; destructive?: boolean }>
const definition = (name: string, action: keyof AnimationApi, access: 'read' | 'write', description: string, fields: Record<string, Schema>, required?: string[], extra?: Pick<AnimationNativeDefinition, 'cancellable' | 'destructive'>): AnimationNativeDefinition => ({ name: `animation_${name}`, action, access, description, parameters: obj(fields, required), cancellable: false, ...extra })
export type AnimationNativeApi = AnimationApi & Partial<Pick<AnimationService, 'saveFade'>>
const saveFields = { ...guarded, content: creativeAnimationContentSchema, edit: creativeAnimationFadeEditSchema }
const saveDefinition = definition('save', 'save', 'write', 'Save complete native content at the exact revision OR edit one existing text layer fade with {type:set_title_fade_in,layerId,durationSeconds}. Read the layer ID and revision with animation_get; for a one-second fade use durationSeconds:1. Main preserves other tracks, source and frozen renders. On a conflict, reread and resolve it. Compile and preview the saved revision without exporting.', saveFields, ['animationId', 'expectedRevision'])

/** Main/runtime/MCP use this table. editorId is deliberately absent: manual
 * editor leases cannot be impersonated by a model or an external client. */
export const animationNativeDefinitions: readonly AnimationNativeDefinition[] = [
  definition('create', 'create', 'write', 'Create an editable animation using the installed title/product/information template. Main assigns identities; optional dimensions are even and total pixels at most 1920×1080.', { title: { type: 'string', maxLength: 180 }, template: { enum: ['title', 'product', 'information'] }, width: { type: 'integer', minimum: 2, maximum: 1920, multipleOf: 2 }, height: { type: 'integer', minimum: 2, maximum: 1920, multipleOf: 2 }, frameCount: { type: 'integer', minimum: 1, maximum: 1800 } }, ['title', 'template']),
  definition('list_catalog', 'listCatalog', 'read', 'Read this authorized project’s animation catalog. trash selects the recycle bin. nextCursor explicitly reads the next page; filters never change ownership.', { search: { type: 'string', maxLength: 500 }, trash: { type: 'boolean' }, sort: { enum: ['updated', 'title'] }, limit: { type: 'integer', minimum: 1, maximum: 100 }, cursor: { type: 'string', maxLength: 4096 } }, []),
  definition('get', 'get', 'read', 'Read the current editable animation content, exact native revision, source, layers, assets and audio. Re-read and merge after conflicts.', owner),
  { ...saveDefinition, parameters: { ...saveDefinition.parameters, oneOf: [obj({ ...guarded, content: creativeAnimationContentSchema }), obj({ ...guarded, edit: creativeAnimationFadeEditSchema })] } },
  definition('versions', 'versions', 'read', 'Read animation source versions. These versions are separate from recycling or recovering an animation.', owner),
  definition('restore', 'restore', 'write', 'Restore a source revision by adding a new current version, guarded against manual changes. This does not restore a recycled animation.', { ...guarded, sourceRevision: { type: 'integer', minimum: 1 } }),
  definition('compile', 'compile', 'read', 'Compile the exact current source; read compiler line/column/code diagnostics. Does not save or render an older source.', guarded),
  definition('preview', 'preview', 'read', 'Render a bounded frame preview at the exact revision. A preview is neither a saved PNG export nor a full motion or audio observation.', { ...guarded, frame: { type: 'integer', minimum: 0, maximum: 1799 } }),
  definition('render', 'render', 'write', 'Start a frozen PNG or MP4 render. Query the existing render identity until native terminal status and managed original are available. Never resubmit an unknown render.', { ...guarded, format: { enum: ['png', 'mp4'] }, frame: { type: 'integer', minimum: 0, maximum: 1799 } }, ['animationId', 'expectedRevision', 'format'], { cancellable: true }),
  definition('renders', 'renders', 'read', 'Read existing renders and exact source versions; completed originals, interrupted work and failures are distinct.', owner),
  definition('cancel', 'cancel', 'write', 'Request cancellation only of a render belonging to the authorized animation. A cancellation request does not assert that publication or remote work was undone.', { ...owner, renderId: id }, undefined, { cancellable: true }),
  definition('rename', 'rename', 'write', 'Rename the animation through native CAS and operation receipts, preserving its source and render history.', { ...guarded, title: { type: 'string', minLength: 1, maxLength: 180 } }),
  definition('duplicate', 'duplicate', 'write', 'Create a separate native animation from the saved version, remapping actual identities and retaining shared managed originals.', { ...guarded, title: { type: 'string', minLength: 1, maxLength: 180 } }, ['animationId', 'expectedRevision']),
  definition('trash', 'trash', 'write', 'Move the current animation to its native recycle bin. Native active-render/manual-lease/unknown-write guards are rechecked.', guarded, undefined, { cancellable: false, destructive: true }),
  definition('restore_trashed', 'restoreTrashed', 'write', 'Recover a recycled animation into its catalog. This does not restore an older source version.', guarded),
  definition('deletion_impact', 'deletionImpact', 'read', 'Read exact current deletion blockers, revision, fingerprint and retained renders/originals before any permanent removal.', owner),
  definition('set_projects', 'setProjects', 'write', 'Associate or dissociate this animation with the current authorized project. The model cannot grant another project access.', { ...guarded, projectIds: { type: 'array', items: id, maxItems: 1 } }),
  definition('purge', 'purge', 'write', 'Permanently remove only a recycled editable source after the owning conversation explicitly approves the exact native revision and deletion impact through Main. Automatic review policy does not bypass this confirmation. Frozen renders, adopted exports and shared originals remain.', { ...guarded, impactFingerprint: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' } }, undefined, { cancellable: false, destructive: true }),
]

export function validateAnimationNativeInput(tool: string, args: Readonly<Record<string, unknown>>): AnimationNativeDefinition {
  const definition = animationNativeDefinitions.find(item => item.name === tool)
  if (!definition) throw new KnownToolRejectionError('animation_action_unsupported', 'This animation action is not exposed.')
  validateNativeDomainSchema(definition.parameters, args)
  validateCreativeDomainToolInput(tool, args)
  if (tool === 'animation_render' && args.format === 'mp4' && args.frame !== undefined) throw new KnownToolRejectionError('animation_format_invalid', 'A still frame applies only to a PNG export.')
  return definition
}

export type AnimationNativeExecutionContext = Readonly<{
  animation: AnimationNativeApi; scope: CreativeToolScope
  authorize(refs: readonly CreativeObjectRef[], access: 'read' | 'write'): Promise<void>
  requirePurgeConfirmation?(request: Readonly<{ scope: CreativeToolScope; animationId: string; expectedRevision: number; impactFingerprint: string }>): Promise<void>
}>

/** Dispatch only. The owning shared entry supplies admission, persistent journal,
 * review policy and unknown gate. This adapter creates no business storage. */
export async function executeAnimationNative(tool: string, args: Readonly<Record<string, unknown>>, context: AnimationNativeExecutionContext): Promise<unknown> {
  const definition = validateAnimationNativeInput(tool, args), animationId = args.animationId as string | undefined
  await context.authorize(animationId ? [{ kind: 'animation', id: animationId }] : [], definition.access)
  if (definition.action === 'save' && Object.hasOwn(args, 'edit')) {
    if (!context.animation.saveFade) throw new KnownToolRejectionError('animation_action_unsupported', 'This native animation service does not support targeted fade edits.')
    return context.animation.saveFade({ animationId: animationId!, expectedRevision: args.expectedRevision as number, operationId: context.scope.operationId, edit: args.edit as Parameters<AnimationService['saveFade']>[0]['edit'] })
  }
  if (definition.action === 'listCatalog') return context.animation.listCatalog({ ...args, projectId: context.scope.projectId })
  if (definition.action === 'setProjects' && (args.projectIds as string[]).some(projectId => projectId !== context.scope.projectId)) throw new KnownToolRejectionError('animation_project_scope_invalid', 'Only the current authorized project can be associated.')
  if (definition.action === 'cancel') {
    if (!(await context.animation.renders(animationId!)).some(render => render.id === args.renderId)) throw new KnownToolRejectionError('animation_render_owner_invalid', 'The render does not belong to this animation.')
    return context.animation.cancel(args.renderId as string)
  }
  if (definition.action === 'purge') {
    if (!context.requirePurgeConfirmation) throw new KnownToolRejectionError('animation_confirmation_required', 'Use the native permanent-deletion confirmation for this exact animation and impact.')
    await context.requirePurgeConfirmation({ scope: context.scope, animationId: animationId!, expectedRevision: args.expectedRevision as number, impactFingerprint: args.impactFingerprint as string })
    // The confirmation callback can await a human. Recheck this exact native
    // target before the final native CAS/impact transaction.
    await context.authorize([{ kind: 'animation', id: animationId! }], 'write')
    return context.animation.purge({ ...args, operationId: context.scope.operationId, confirmation: 'PERMANENTLY_DELETE_ANIMATION' } as Parameters<AnimationApi['purge']>[0])
  }
  const fn = context.animation[definition.action] as (input: never) => Promise<unknown>
  if (['get', 'versions', 'renders', 'deletionImpact'].includes(definition.action)) return fn.call(context.animation, animationId as never)
  return fn.call(context.animation, { ...args, ...(definition.access === 'write' ? { operationId: context.scope.operationId } : {}) } as never)
}
