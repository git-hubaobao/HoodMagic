import { portablePortraitReferences } from './PortablePortraitReferences'
import { allocateStoryboardIdentities, remapPortableStoryboard } from '../storyboard/StoryboardPortable'
import type { StoryboardIdentityMap } from '../../../shared/workbench/portableStoryboard'
import { storyboardShotHandle, storyboardRowIdFromHandle } from '@hoodmagic/video-core'
import { createHash, randomUUID } from 'node:crypto'
import { immutableJsonSnapshot } from '@hoodmagic/generation-core'
import {
  createPrimaryWorkflow,
  encodeWorkflowAssetMention,
  encodeWorkflowMaterialMention,
  parseWorkflowMaterialMentions,
  parseWorkflowPromptMentions,
  remapCompatibilityNode,
  type VideoAnnotationDocumentRef,
  visitWorkflowNodeReferences,
  type WorkflowEmbeddedAsset,
  type WorkflowImageEditorSource,
  type WorkflowImageInvocationInput,
  type WorkflowImportedResultRef,
  type WorkflowNode,
  type WorkflowVideoGenerationNode,
  type WorkflowVideoOperationSourcePromptDraft,
} from '@hoodmagic/video-core'
import type { ImportedResultContent } from '../../../shared/workbench/importedResults'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type {
  PortableCanvasIntent,
  PortableProjectBundle,
  PortableProjectMaterial,
} from '../../../shared/workbench/portableProject'
import { rewritePortableHistorySnapshot } from './PortableTransferredHistory'

export type ProjectIdentityMap = Readonly<{
  workspaceItemId: string
  workflowId: string
  pluginDocuments?: Readonly<Record<string,string>>
  storyboards?: StoryboardIdentityMap
  nodes: Readonly<Record<string, string>>
  edges: Readonly<Record<string, string>>
  groups: Readonly<Record<string, string>>
  materials: Readonly<Record<string, string>>
  snapshots: Readonly<Record<string, string>>
  outputs: Readonly<Record<string, string>>
  documents: Readonly<Record<string, string>>
  annotations: Readonly<Record<string, string>>
  scenes: Readonly<Record<string, string>>
  dependencies: Readonly<Record<string, string>>
}>
export type ProjectReferenceOverrides = Readonly<{
  asset?(oldId: string, newId: string): WorkflowEmbeddedAsset
  annotation?(oldId: string, newId: string, previous: VideoAnnotationDocumentRef): VideoAnnotationDocumentRef
  annotationPrompt?(
    oldId: string,
    previous: import('@hoodmagic/video-core').VideoAnnotationPrompt,
  ): import('@hoodmagic/video-core').VideoAnnotationPrompt
}>
const lookup = (mapping: Readonly<Record<string, string>>, id: string, kind: string): string => {
  const value = Object.hasOwn(mapping, id) ? mapping[id] : undefined
  if (!value)
    throw new WorkbenchInputError('project_reference_missing', `The portable project references an undeclared ${kind}.`)
  return value
}
const allocate = (values: Iterable<string>, nextId: () => string): Readonly<Record<string, string>> =>
  Object.fromEntries([...new Set(values)].map((id) => [id, nextId()]))

function storyboardSnapshotNodeIds(bundle: PortableProjectBundle): string[] {
 const found=new Set<string>()
 const visit=(value:unknown):void=>{if(Array.isArray(value)){value.forEach(visit);return}if(value&&typeof value==='object')for(const [key,item] of Object.entries(value)){if(['nodeId','sourceNodeId','targetNodeId','ownerNodeId'].includes(key)&&typeof item==='string')found.add(item);else visit(item)}}
 for(const book of bundle.storyboards?.books??[])for(const snapshot of book.snapshots)visit(snapshot.snapshot)
 return [...found]
}
/** Every mutable instance identity is allocated before any reference is rewritten. */
export function allocateProjectIdentities(
  bundle: PortableProjectBundle,
  nextId: () => string = randomUUID,
): ProjectIdentityMap {
  const workspaceItemId = nextId()
  const allEdges = [...bundle.canvas.edges, ...(bundle.canvas.archivedEdges ?? [])]
  const referenced = new Map<string, Set<string>>()
  const retain = (kind: string, id: string) => {
    const values = referenced.get(kind) ?? new Set<string>()
    values.add(id)
    referenced.set(kind, values)
  }
  for (const node of bundle.canvas.nodes) visitWorkflowNodeReferences(node, (ref) => retain(ref.kind, ref.id))
  const refs = (kind: string) => [...(referenced.get(kind) ?? [])]
  // Invalid/disconnected fixed slots remain readable intent. Allocate their
  // identities too, without recreating missing nodes or candidate connections.
  const origins = bundle.canvas.nodes.flatMap((node) =>
    'materialOrigin' in node && node.materialOrigin ? [node.materialOrigin] : [],
  )
  const frames = [...bundle.canvas.nodes, ...origins.map((origin) => origin.node)].flatMap((node) =>
    node.type === 'video_generation'
      ? [node.data, ...Object.values(node.data.videoOperationDrafts ?? {})].flatMap(
          (data) => data.frameInputs?.slots ?? [],
        )
      : [],
  )
  return {
    workspaceItemId,
    ...(bundle.storyboards ? { storyboards: allocateStoryboardIdentities(bundle.storyboards, nextId) } : {}),
    workflowId: createPrimaryWorkflow(workspaceItemId).id,
    nodes: allocate(
      [
        ...refs('node'),
        ...storyboardSnapshotNodeIds(bundle),
        ...bundle.manifest.runtimeBindingHints.map((hint) => hint.nodeId),
        ...bundle.manifest.externalDependencies.flatMap((item) => item.references.map((ref) => ref.nodeId)),
        ...bundle.canvas.nodes.map((node) => node.id),
        ...allEdges.flatMap((edge) => [
          edge.sourceNodeId,
          edge.targetNodeId,
          ...(edge.binding ? [edge.binding.sourceNodeId] : []),
        ]),
        ...bundle.results.map((snapshot) => snapshot.sourceNodeId),
        ...frames.map((slot) => slot.sourceNodeId),
        ...origins.flatMap((origin) => origin.incomingEdges.map((edge) => edge.sourceNodeId)),
        ...bundle.canvas.nodes.flatMap((node) =>
          node.type === 'image_generation' && node.data.imageEditorSource
            ? [node.data.imageEditorSource.sourceNodeId]
            : [],
        ),
      ],
      nextId,
    ),
    edges: allocate(
      [
        ...refs('edge'),
        ...allEdges.map((edge) => edge.id),
        ...frames.map((slot) => slot.edgeId),
        ...origins.flatMap((origin) => origin.incomingEdges.map((edge) => edge.id)),
      ],
      nextId,
    ),
    groups: allocate(
      [
        ...bundle.canvas.groups.map((group) => group.id),
        ...bundle.canvas.nodes.flatMap((node) => (node.groupId ? [node.groupId] : [])),
      ],
      nextId,
    ),
    materials: allocate(
      [
        ...refs('asset'),
        ...bundle.materials.map((material) => material.id),
        ...allEdges.flatMap((edge) => (edge.binding?.mode === 'asset' ? [edge.binding.assetId] : [])),
      ],
      nextId,
    ),
    snapshots: allocate(
      [
        ...refs('snapshot'),
        ...bundle.results.map((snapshot) => snapshot.id),
        ...allEdges.flatMap((edge) => (edge.binding?.mode === 'imported' ? [edge.binding.snapshotId] : [])),
      ],
      nextId,
    ),
    outputs: allocate(
      [
        ...refs('output'),
        ...bundle.results.flatMap((snapshot) => snapshot.outputs.map((output) => output.id)),
        ...allEdges.flatMap((edge) => (edge.binding?.mode === 'imported' ? [edge.binding.outputId] : [])),
      ],
      nextId,
    ),
    documents: allocate(
      [
        ...refs('asset'),
        ...bundle.inputs.filter((input) => input.kind === 'video_document').map((input) => input.inputId),
      ],
      nextId,
    ),
    annotations: allocate(
      [
        ...refs('annotation'),
        ...bundle.inputs.filter((input) => input.kind === 'video_annotation').map((input) => input.inputId),
      ],
      nextId,
    ),
    scenes: allocate(
      bundle.inputs.filter((input) => input.kind === 'scene').map((input) => input.inputId),
      nextId,
    ),
    dependencies: { ...allocate(bundle.manifest.externalDependencies.map((dependency) => dependency.id), nextId), ...Object.fromEntries((bundle.storyboards?.contents ?? []).flatMap(c => c.kind === 'missing' ? [[c.dependencyId,c.dependencyId]] : [])) },
  }
}

/** Only validated reference fields and explicit mention tokens are mapped; user text is never globally replaced. */
export function remapPortableProject(
  bundle: PortableProjectBundle,
  ids: ProjectIdentityMap,
  overrides: ProjectReferenceOverrides = {},
): PortableProjectBundle {
  const sb = ids.storyboards
  const sbId = (kind: keyof StoryboardIdentityMap, id: string): string => lookup(sb?.[kind] ?? {}, id, 'storyboard ' + kind)
  const reference = (value: WorkflowImportedResultRef): WorkflowImportedResultRef => ({
    snapshotId: lookup(ids.snapshots, value.snapshotId, 'snapshot'),
    outputId: lookup(ids.outputs, value.outputId, 'output'),
  })
  const materialById = new Map(bundle.materials.map((material) => [material.id, material]))
  const embedded = (value: WorkflowEmbeddedAsset): WorkflowEmbeddedAsset => {
    const id = lookup(ids.materials, value.assetId, 'material'),
      material = materialById.get(value.assetId)!
    return (
      overrides.asset?.(value.assetId, id) ?? {
        assetId: id,
        assetUrl: portableAssetUrl(id),
        name: value.name,
        status: !material || material.content.kind === 'missing' ? 'Unknown' : 'Active',
        namespace: 'public',
      }
    )
  }
  const recipeReferences = (assets: readonly import('@hoodmagic/video-core').WorkflowRecipeReferenceAsset[]) =>
    assets.map((asset) => ({
      ...embedded(asset),
      mediaType: asset.mediaType,
      ...(asset.role === undefined ? {} : { role: asset.role }),
      ...(asset.order === undefined ? {} : { order: asset.order }),
    }))
  const recipe = (value: import('@hoodmagic/video-core').WorkflowTransferRecipeState) =>
    rewriteSnapshot(
      immutableJsonSnapshot(value),
    ) as unknown as import('@hoodmagic/video-core').WorkflowTransferRecipeState
  const rewriteSnapshot = (value: import('@hoodmagic/generation-core').JsonObject, owner?: string) =>
    rewritePortableHistorySnapshot(
      value,
      bundle,
      (id) => lookup(ids.materials, id, 'historical input'),
      (previous, annotationPrompt) => ({
        annotationDocument: overrides.annotation?.(
          previous.id,
          lookup(ids.annotations, previous.id, 'annotation document'),
          previous,
        ) ?? { ...previous, id: lookup(ids.annotations, previous.id, 'annotation document') },
        ...(annotationPrompt
          ? { annotationPrompt: overrides.annotationPrompt?.(previous.id, annotationPrompt) ?? annotationPrompt }
          : {}),
      }),
      {
        nodeId: owner,
        map: ref => ({
          ownerNodeId: lookup(ids.nodes, ref.ownerNodeId, 'storyboard owner'),
          snapshotId: sbId('snapshots', ref.snapshotId),
          rowId: sbId('rows', ref.rowId),
          bookId: sbId('books', ref.bookId),
        }),
      },
    )
  const mentions = new Map<string, string>()
  for (const edge of [
    ...bundle.canvas.edges,
    ...(bundle.canvas.archivedEdges ?? []),
    ...bundle.canvas.nodes.flatMap((node) =>
      'materialOrigin' in node && node.materialOrigin ? node.materialOrigin.incomingEdges : [],
    ),
  ])
    mentions.set(`edge:${edge.id}`, `edge:${lookup(ids.edges, edge.id, 'edge')}`)
  for (const node of [
    ...bundle.canvas.nodes,
    ...bundle.canvas.nodes.flatMap((node) =>
      'materialOrigin' in node && node.materialOrigin ? [node.materialOrigin.node] : [],
    ),
  ]) {
    const next = lookup(ids.nodes, node.id, 'node')
    mentions.set(`direct:${node.id}`, `direct:${next}`)
    if ('sourceAsset' in node.data && node.data.sourceAsset)
      mentions.set(
        `direct:${node.id}:asset:${node.data.sourceAsset.assetId}`,
        `direct:${next}:asset:${lookup(ids.materials, node.data.sourceAsset.assetId, 'material')}`,
      )
  }
  const prompt = (text: string): string => {
    const materialText = parseWorkflowMaterialMentions(text)
      .map((segment) =>
        segment.type === 'text'
          ? segment.text
          : segment.bindingId.startsWith('annotation-')
            ? segment.marker
            : encodeWorkflowMaterialMention(
                lookup(Object.fromEntries(mentions), segment.bindingId, 'material mention'),
              ),
      )
      .join('')
    return parseWorkflowPromptMentions(materialText)
      .map((segment) =>
        segment.type === 'text'
          ? segment.text
          : encodeWorkflowAssetMention(lookup(ids.materials, segment.assetId, 'asset mention')),
      )
      .join('')
  }
  const imageSource = (source: WorkflowImageInvocationInput): WorkflowImageInvocationInput => {
    if (source.kind === 'asset') return { ...source, assetId: lookup(ids.materials, source.assetId, 'image original') }
    if (source.kind === 'managed_input') {
      return { ...source }
    }
    throw new WorkbenchInputError(
      'nonportable_image_source',
      'A portable image input must refer to an included original, not a local generation-run identity.',
    )
  }
  const imageEditorSource = (source: WorkflowImageEditorSource): WorkflowImageEditorSource => {
    if (source.runId !== undefined || source.artifactId !== undefined)
      throw new WorkbenchInputError(
        'nonportable_image_provenance',
        'Image editor provenance must refer to an included original, not a local generation run.',
      )
    return {
      sourceNodeId: lookup(ids.nodes, source.sourceNodeId, 'image editor source node'),
      ...(source.edgeId ? { edgeId: lookup(ids.edges, source.edgeId, 'image editor source edge') } : {}),
      ...(source.assetId ? { assetId: lookup(ids.materials, source.assetId, 'image editor original') } : {}),
    }
  }
  const sourcePromptDraft = (
    draft: WorkflowVideoOperationSourcePromptDraft,
  ): WorkflowVideoOperationSourcePromptDraft => {
    const primary = draft.primarySource
    if (primary && primary.kind !== 'asset')
      throw new WorkbenchInputError(
        'nonportable_video_source',
        'A portable video operation must refer to an included original asset.',
      )
    return {
      ...draft,
      ...(draft.prompt === undefined ? {} : { prompt: prompt(draft.prompt) }),
      ...(primary
        ? {
            primarySource: {
              kind: 'asset' as const,
              assetId: lookup(ids.materials, primary.assetId, 'video operation original'),
            },
          }
        : {}),
      ...(draft.annotationPrompt && draft.annotationDocument
        ? {
            annotationPrompt:
              overrides.annotationPrompt?.(draft.annotationDocument.id, draft.annotationPrompt) ??
              draft.annotationPrompt,
          }
        : {}),
      ...(draft.annotationDocument
        ? {
            annotationDocument: overrides.annotation?.(
              draft.annotationDocument.id,
              lookup(ids.annotations, draft.annotationDocument.id, 'annotation document'),
              draft.annotationDocument,
            ) ?? {
              ...draft.annotationDocument,
              id: lookup(ids.annotations, draft.annotationDocument.id, 'annotation document'),
            },
          }
        : {}),
    }
  }
  const videoData = (data: WorkflowVideoGenerationNode['data'], depth = 0): WorkflowVideoGenerationNode['data'] => {
    if (depth > 1)
      throw new WorkbenchInputError('project_draft_depth', 'Video mode drafts may not contain nested mode drafts.')
    const primary = data.primarySource
    if (primary && primary.kind !== 'asset')
      throw new WorkbenchInputError(
        'nonportable_video_source',
        'A portable video operation must refer to an included original asset.',
      )
    return {
      ...data,
      ...(data.storyboardInput ? { storyboardInput: { ...data.storyboardInput, ...(data.storyboardInput.source ? { source: { bookId: sbId('books', data.storyboardInput.source.bookId), rowId: sbId('rows', data.storyboardInput.source.rowId) } } : {}), ...(data.storyboardInput.retainedSnapshotId ? { retainedSnapshotId: sbId('snapshots',data.storyboardInput.retainedSnapshotId) } : {}), ...(data.storyboardInput.localDraft ? { localDraft: videoData(data.storyboardInput.localDraft, depth + 1) } : {}) } } : {}),
      ...(data.annotationPrompt && data.annotationDocument
        ? {
            annotationPrompt:
              overrides.annotationPrompt?.(data.annotationDocument.id, data.annotationPrompt) ?? data.annotationPrompt,
          }
        : {}),
      ...(data.prompt === undefined ? {} : { prompt: prompt(data.prompt) }),
      ...(data.sourceAsset ? { sourceAsset: embedded(data.sourceAsset) } : {}),
      ...(primary
        ? {
            primarySource: {
              kind: 'asset' as const,
              assetId: lookup(ids.materials, primary.assetId, 'video operation original'),
            },
          }
        : {}),
      ...(data.primarySourceNodeId
        ? { primarySourceNodeId: lookup(ids.nodes, data.primarySourceNodeId, 'video source node') }
        : {}),
      ...(data.operationReferenceAssets
        ? { operationReferenceAssets: recipeReferences(data.operationReferenceAssets) }
        : {}),
      ...(data.frameInputs
        ? {
            frameInputs: {
              ...data.frameInputs,
              slots: data.frameInputs.slots.map((slot) => {
                if (slot.source.kind === 'generation_artifact')
                  throw new WorkbenchInputError(
                    'nonportable_frame_source',
                    'Portable frame inputs cannot reference local runs.',
                  )
                return {
                  ...slot,
                  edgeId: lookup(ids.edges, slot.edgeId, 'frame edge'),
                  sourceNodeId: lookup(ids.nodes, slot.sourceNodeId, 'frame source node'),
                  source:
                    slot.source.kind === 'asset'
                      ? { kind: 'asset' as const, assetId: lookup(ids.materials, slot.source.assetId, 'frame asset') }
                      : { kind: 'imported' as const, ...reference(slot.source) },
                }
              }),
            },
          }
        : {}),
      ...(data.transferRecipe ? { transferRecipe: recipe(data.transferRecipe) } : {}),
      ...(data.attachments
        ? {
            attachments: data.attachments.map((attachment) =>
              attachment.kind === 'document_asset'
                ? { ...attachment, assetId: lookup(ids.documents, attachment.assetId, 'document attachment') }
                : { ...attachment },
            ),
          }
        : {}),
      ...(data.annotationDocument
        ? {
            annotationDocument: overrides.annotation?.(
              data.annotationDocument.id,
              lookup(ids.annotations, data.annotationDocument.id, 'annotation document'),
              data.annotationDocument,
            ) ?? {
              ...data.annotationDocument,
              id: lookup(ids.annotations, data.annotationDocument.id, 'annotation document'),
            },
          }
        : {}),
      ...(data.videoOperationDrafts
        ? {
            videoOperationDrafts: Object.fromEntries(
              Object.entries(data.videoOperationDrafts).map(([mode, draft]) => [mode, videoData(draft, depth + 1)]),
            ),
          }
        : {}),
      ...(data.videoOperationSourceDrafts
        ? {
            videoOperationSourceDrafts: Object.fromEntries(
              Object.entries(data.videoOperationSourceDrafts).map(([_key, draft]) => {
                const mapped = sourcePromptDraft(draft)
                return [JSON.stringify([mapped.generationMode, mapped.primarySource]), mapped]
              }),
            ),
          }
        : {}),
    }
  }
  const mapNode = (node: WorkflowNode): WorkflowNode => {
    const { groupId: _groupId, ...base } = node
    const common = {
      ...base,
      id: lookup(ids.nodes, node.id, 'node'),
      ...(node.groupId ? { groupId: lookup(ids.groups, node.groupId, 'group') } : {}),
      ...('importedSelection' in node && node.importedSelection
        ? { importedSelection: { ...reference(node.importedSelection), mode: node.importedSelection.mode } }
        : {}),
    }
    switch (node.type) {
      case 'local_media_recipe':
        return { ...common, type: node.type, data: structuredClone(node.data) }
      case 'edit_sequence': {
        const sequence = node.data.sequence
        const localId = (kind: string, id: string) => `edit-${createHash('sha256').update(JSON.stringify([common.id, kind, id])).digest('hex')}`
        return { ...common, type: node.type, data: { name: node.data.name, sequence: {
          id: localId('sequence', sequence.id), revision: sequence.revision,
          tracks: sequence.tracks.map(track => ({ ...track, id: localId('track', track.id),
            ...(track.cues ? { cues: track.cues.map(cue => ({ ...cue, id: localId('cue', cue.id) })) } : {}),
            clips: track.clips.map(clip => ({ ...clip, id: localId('clip', clip.id), source: { ...clip.source,
              nodeId: lookup(ids.nodes, clip.source.nodeId, 'sequence source node'),
              assetId: clip.source.archive ? clip.source.assetId : lookup(ids.materials, clip.source.assetId, 'sequence source asset'),
            } })),
          })),
        } } }
      }
      case 'photocraft_source':
      case 'animation_source':
      case 'director_stage':
      case 'director_scene':
        return { ...common, type:node.type, data:{...node.data,documentId:lookup(ids.pluginDocuments ?? {},node.data.documentId,'plugin document')} }
      case 'storyboard_source':
        return { ...common, type: 'storyboard_source', data: { ...node.data, bookId: sbId('books',node.data.bookId), rowScope: node.data.rowScope.kind === 'selected' ? { kind: 'selected', rowIds: node.data.rowScope.rowIds.map(id=>sbId('rows',id)) } : {kind:'all'} } }
      case 'compatibility':
        return remapCompatibilityNode(
          { ...node, id: common.id, ...(common.groupId ? { groupId: common.groupId } : {}) },
          {
            nodes: ids.nodes,
            edges: ids.edges,
            groups: ids.groups,
            materials: ids.materials,
            snapshots: ids.snapshots,
            outputs: ids.outputs,
            inputs: { ...ids.documents, ...ids.annotations, ...ids.scenes },
          },
        )
      case 'imported_result':
        return { ...common, type: 'imported_result', data: { ...node.data, reference: reference(node.data.reference) } }
      case 'image_asset':
      case 'video_asset':
      case 'audio_asset':
        return {
          ...common,
          ...(node.materialOrigin
            ? {
                materialOrigin: {
                  node: mapNode(node.materialOrigin.node),
                  incomingEdges: node.materialOrigin.incomingEdges.map(mapEdge),
                },
              }
            : {}),
          type: node.type,
          data: {
            ...embedded(node.data),
            name: node.data.name,
            ...(node.data.placeholder ? { placeholder: true } : {}),
          },
        } as WorkflowNode
      case 'prompt':
        return { ...common, type: 'prompt', data: { ...node.data, text: prompt(node.data.text) } }
      case 'text_generation': {
        return {
          ...common,
          type: 'text_generation',
          data: {
            ...node.data,
            prompt: prompt(node.data.prompt),
            ...(node.data.generationPrompt === undefined
              ? {}
              : { generationPrompt: prompt(node.data.generationPrompt) }),
          },
        }
      }
      case 'image_generation':
        return {
          ...common,
          type: 'image_generation',
          data: {
            ...node.data,
            ...(node.data.prompt === undefined ? {} : { prompt: prompt(node.data.prompt) }),
            ...(node.data.sourceAsset ? { sourceAsset: embedded(node.data.sourceAsset) } : {}),
            ...(node.data.imageReferenceAssets
              ? { imageReferenceAssets: recipeReferences(node.data.imageReferenceAssets) }
              : {}),
            ...(node.data.transferRecipe ? { transferRecipe: recipe(node.data.transferRecipe) } : {}),
            ...(node.data.invocationInputs ? { invocationInputs: node.data.invocationInputs.map(imageSource) } : {}),
            ...(node.data.imageEditorSource
              ? { imageEditorSource: imageEditorSource(node.data.imageEditorSource) }
              : {}),
          },
        } as WorkflowNode
      case 'video_generation':
        return { ...common, type: 'video_generation', data: portablePortraitReferences(videoData(node.data)) } as WorkflowNode
      case 'audio_generation':
        return {
          ...common,
          type: 'audio_generation',
          data: {
            ...node.data,
            prompt: prompt(node.data.prompt),
            ...(node.data.sourceAsset ? { sourceAsset: embedded(node.data.sourceAsset) } : {}),
            ...(node.data.audioReferenceAssets
              ? { audioReferenceAssets: recipeReferences(node.data.audioReferenceAssets) }
              : {}),
            ...(node.data.transferRecipe ? { transferRecipe: recipe(node.data.transferRecipe) } : {}),
            ...(node.data.audioContent
              ? {
                  audioContent: {
                    ...node.data.audioContent,
                    ...(node.data.audioContent.modePrompts
                      ? {
                          modePrompts: Object.fromEntries(
                            Object.entries(node.data.audioContent.modePrompts).map(([mode, value]) => [
                              mode,
                              prompt(value),
                            ]),
                          ),
                        }
                      : {}),
                  },
                }
              : {}),
          },
        }
      default:
        throw new WorkbenchInputError(
          'nonportable_result_node',
          'The project contains a local-runtime result node instead of an imported snapshot.',
        )
    }
  }
  const mapEdge = (
    edge: import('@hoodmagic/video-core').WorkflowEdge,
  ): import('@hoodmagic/video-core').WorkflowEdge => ({
    ...edge,
    id: lookup(ids.edges, edge.id, 'edge'),
    ...(storyboardRowIdFromHandle(edge.sourceHandle) ? { sourceHandle: storyboardShotHandle(sbId('rows', storyboardRowIdFromHandle(edge.sourceHandle)!)) } : {}),
    sourceNodeId: lookup(ids.nodes, edge.sourceNodeId, 'source'),
    targetNodeId: lookup(ids.nodes, edge.targetNodeId, 'target'),
    ...(edge.binding
      ? {
          binding:
            edge.binding.mode === 'asset'
              ? {
                  ...edge.binding,
                  sourceNodeId: lookup(ids.nodes, edge.sourceNodeId, 'source'),
                  assetId: lookup(ids.materials, edge.binding.assetId, 'asset'),
                }
              : edge.binding.mode === 'imported'
                ? {
                    ...edge.binding,
                    ...reference(edge.binding),
                    sourceNodeId: lookup(ids.nodes, edge.sourceNodeId, 'source'),
                  }
                : edge.binding.mode === 'storyboard_row' ? { ...edge.binding, sourceNodeId: lookup(ids.nodes, edge.sourceNodeId, 'source'), bookId: sbId('books',edge.binding.bookId), rowId: sbId('rows',edge.binding.rowId) } : { ...edge.binding, sourceNodeId: lookup(ids.nodes, edge.sourceNodeId, 'source') },
        }
      : {}),
  })
  const nodes = bundle.canvas.nodes.map(mapNode)
  const canvas: PortableCanvasIntent = {
    ...bundle.canvas,
    nodes,
    ...(bundle.canvas.archivedEdges ? { archivedEdges: bundle.canvas.archivedEdges.map(mapEdge) } : {}),
    groups: bundle.canvas.groups.map((group) => ({ ...group, id: lookup(ids.groups, group.id, 'group') })),
    edges: bundle.canvas.edges.map((edge) => ({
      ...edge,
      id: lookup(ids.edges, edge.id, 'edge'),
      ...(storyboardRowIdFromHandle(edge.sourceHandle) ? { sourceHandle: storyboardShotHandle(sbId('rows', storyboardRowIdFromHandle(edge.sourceHandle)!)) } : {}),
      sourceNodeId: lookup(ids.nodes, edge.sourceNodeId, 'edge source'),
      targetNodeId: lookup(ids.nodes, edge.targetNodeId, 'edge target'),
      ...(edge.binding
        ? {
            binding:
              edge.binding.mode === 'imported'
                ? {
                    ...edge.binding,
                    sourceNodeId: lookup(ids.nodes, edge.binding.sourceNodeId, 'binding source'),
                    ...reference(edge.binding),
                  }
                : edge.binding.mode === 'asset'
                  ? {
                      ...edge.binding,
                      sourceNodeId: lookup(ids.nodes, edge.binding.sourceNodeId, 'binding source'),
                      assetId: lookup(ids.materials, edge.binding.assetId, 'bound asset'),
                    }
                  : edge.binding.mode === 'storyboard_row' ? { ...edge.binding, sourceNodeId: lookup(ids.nodes,edge.binding.sourceNodeId,'source'), bookId: sbId('books',edge.binding.bookId), rowId: sbId('rows',edge.binding.rowId) }
                  : edge.binding.mode === 'follow_active'
                    ? { ...edge.binding, sourceNodeId: lookup(ids.nodes, edge.binding.sourceNodeId, 'binding source') }
                    : (() => {
                        throw new WorkbenchInputError(
                          'nonportable_execution_binding',
                          'Portable graphs may not refer to local generation runs.',
                        )
                      })(),
          }
        : {}),
    })),
  }
  const content = (value: ImportedResultContent): ImportedResultContent =>
    value.kind === 'missing'
      ? { ...value, dependencyId: lookup(ids.dependencies, value.dependencyId, 'external dependency') }
      : { ...value, ...(value.assetId ? { assetId: lookup(ids.materials, value.assetId, 'result original') } : {}) }
  return {
    ...bundle,
    canvas,
    ...(bundle.storyboards && sb ? { storyboards: remapPortableStoryboard(bundle.storyboards, sb, {nodes:ids.nodes,workflowId:ids.workflowId,scenes:ids.scenes}) } : {}),
    manifest: {
      ...bundle.manifest,
      ...(bundle.manifest.blueprint
        ? {
            blueprint: {
              ...bundle.manifest.blueprint,
              requiredSlots: bundle.manifest.blueprint.requiredSlots.map((slot) => ({
                ...slot,
                nodeId: lookup(ids.nodes, slot.nodeId, 'template input slot'),
              })),
            },
          }
        : {}),
      runtimeBindingHints: bundle.manifest.runtimeBindingHints.map((hint) => ({
        ...hint,
        nodeId: lookup(ids.nodes, hint.nodeId, 'runtime binding owner'),
      })),
      externalDependencies: bundle.manifest.externalDependencies.map((dependency) => ({
        ...dependency,
        id: lookup(ids.dependencies, dependency.id, 'external dependency'),
        references: dependency.references.map((ref) => ({
          ...ref,
          nodeId: lookup(ids.nodes, ref.nodeId, 'dependency owner'),
        })),
      })),
    },
    results: bundle.results.map((snapshot) => ({
      ...snapshot,
      id: lookup(ids.snapshots, snapshot.id, 'snapshot'),
      workflowId: ids.workflowId,
      workspaceItemId: ids.workspaceItemId,
      sourceNodeId: lookup(ids.nodes, snapshot.sourceNodeId, 'historical source node'),
      ...(snapshot.directorExportId
        ? { directorExportId: lookup(ids.scenes, snapshot.directorExportId, 'director source') }
        : {}),
      ...(snapshot.selectedOutputId
        ? { selectedOutputId: lookup(ids.outputs, snapshot.selectedOutputId, 'selected historical output') }
        : {}),
      outputs: snapshot.outputs.map((output) => ({
        ...output,
        id: lookup(ids.outputs, output.id, 'historical output'),
        content: content(output.content),
      })),
    })),
    materials: bundle.materials.map(
      (material): PortableProjectMaterial => ({
        ...material,
        id: lookup(ids.materials, material.id, 'material'),
        content: content(material.content),
        ...(material.fromResult ? { fromResult: reference(material.fromResult) } : {}),
        ...(material.directorExportId
          ? { directorExportId: lookup(ids.scenes, material.directorExportId, 'director source') }
          : {}),
      }),
    ),
    inputs: bundle.inputs.map((input) => ({
      ...input,
      inputId:
        input.kind === 'video_document'
          ? lookup(ids.documents, input.inputId, 'document')
          : input.kind === 'video_annotation'
            ? lookup(ids.annotations, input.inputId, 'annotation')
            : input.kind === 'scene'
              ? lookup(ids.scenes, input.inputId, 'scene')
              : input.inputId,
      content: content(input.content),
      descriptor: {
        ...input.descriptor,
        ...(typeof input.descriptor.sourceAssetId === 'string'
          ? { sourceAssetId: lookup(ids.materials, input.descriptor.sourceAssetId, 'attachment source') }
          : {}),
      },
    })),
    ...(bundle.transferredHistories
      ? {
          transferredHistories: bundle.transferredHistories.map((history) => ({
            nodeId: lookup(ids.nodes, history.nodeId, 'transferred history node'),
            ...(history.archivedAttempts
              ? {
                  archivedAttempts: history.archivedAttempts.map((attempt) => ({
                    ...attempt,
                    inputSnapshot: rewriteSnapshot(attempt.inputSnapshot, history.nodeId),
                    configurationSnapshot: rewriteSnapshot(attempt.configurationSnapshot, history.nodeId),
                  })),
                }
              : {}),
            ...(history.selection
              ? { selection: { ...reference(history.selection), policy: history.selection.policy } }
              : {}),
            versions: history.versions.map((version) => ({
              ...version,
              snapshotId: lookup(ids.snapshots, version.snapshotId, 'transferred version'),
              ...(version.associatedOutputs ? { associatedOutputs: version.associatedOutputs.map(item => ({ ...reference(item), parentOutputId: lookup(ids.outputs, item.parentOutputId, 'associated parent output'), role: item.role })) } : {}),
              inputSnapshot: rewriteSnapshot(version.inputSnapshot, history.nodeId),
              configurationSnapshot: rewriteSnapshot(version.configurationSnapshot, history.nodeId),
              outputMetadata: Object.fromEntries(
                Object.entries(version.outputMetadata).map(([id, metadata]) => [
                  lookup(ids.outputs, id, 'transferred output'),
                  metadata,
                ]),
              ),
            })),
          })),
        }
      : {}),
  }
}

export const portableAssetUrl = (assetId: string): string => `hoodmagic-project://asset/${encodeURIComponent(assetId)}`

export function validatePortableReferenceClosure(bundle: PortableProjectBundle): void {
  const ids = allocateProjectIdentities(
    bundle,
    (() => {
      let sequence = 0
      return () => `validation-${++sequence}`
    })(),
  )
  const checkEmbedded = (asset: WorkflowEmbeddedAsset): void => {
    if (
      asset.assetUrl !== portableAssetUrl(asset.assetId) ||
      asset.publicUrl !== undefined ||
      asset.previewUrl !== undefined
    )
      throw new WorkbenchInputError(
        'nonportable_asset_locator',
        'Portable assets contain only project-local references, not paths or transport URLs.',
      )
  }
  const checkData = (node: WorkflowNode): void => {
    if (node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset') {
      checkEmbedded(node.data)
      if (node.materialOrigin) checkData(node.materialOrigin.node)
    }
    if ('sourceAsset' in node.data && node.data.sourceAsset) checkEmbedded(node.data.sourceAsset)
    if (node.type === 'image_generation') for (const asset of node.data.imageReferenceAssets ?? []) checkEmbedded(asset)
    if (node.type === 'audio_generation') for (const asset of node.data.audioReferenceAssets ?? []) checkEmbedded(asset)
    if (node.type === 'video_generation') {
      const checkVideo = (data: WorkflowVideoGenerationNode['data']) => {
        if (data.sourceAsset) checkEmbedded(data.sourceAsset)
        for (const asset of data.operationReferenceAssets ?? []) checkEmbedded(asset)
        for (const key of [
          'modelConfigId',
          'provider',
          'model',
          'selectedRunId',
          'selection',
          'requiredCapability',
        ] as const)
          if (data[key] !== undefined && data[key] !== '')
            throw new WorkbenchInputError(
              'nonportable_runtime_binding',
              'Video mode drafts must not retain live runtime identities.',
            )
      }
      checkVideo(node.data)
      for (const draft of Object.values(node.data.videoOperationDrafts ?? {})) checkVideo(draft)
    }
  }
  bundle.canvas.nodes.forEach(checkData)
  // Exercise the exact same typed reference walk used during import. Content IDs
  // deliberately remain stable; every mutable logical identity receives a new ID.
  // This is a dry validation walk. Actual publication receives its document
  // map only after Main verifies the enclosing project and the plugin archives.
  const pluginDocuments = Object.fromEntries(bundle.canvas.nodes.flatMap(n => n.type==='director_stage' || n.type==='director_scene' || n.type==='animation_source' || n.type==='photocraft_source' ? [[n.data.documentId,n.data.documentId]] : []))
  remapPortableProject(bundle, { ...ids, pluginDocuments })
}
