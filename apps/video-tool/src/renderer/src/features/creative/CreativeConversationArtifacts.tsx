import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { Fragment, useState } from 'react'
import type { CreativeTarget } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeArtifactCard } from './CreativeArtifactCard'
import { CreativeArtifactLocator } from './CreativeArtifactLocator'

type ResultGroup = Readonly<{ target: CreativeTarget; nodes: readonly CreativeTarget[] }>
const parentOf = (target: CreativeTarget) => 'parentId' in target && typeof target.parentId === 'string' ? target.parentId : undefined
const identity = (target: CreativeTarget) => JSON.stringify([target.kind, target.id, target.revision, parentOf(target)])
const parentIdentity = (target: CreativeTarget) => JSON.stringify([target.kind, target.id, parentOf(target)])

/** Only Main-recorded parent IDs relate nodes to a workflow. Tasks stay as
 * separate references: their titles and ID spelling cannot prove an alias. */
export function creativeConversationArtifactLayout(targets: readonly CreativeTarget[], compactTasks = false): Readonly<{ results: readonly ResultGroup[]; tasks: readonly CreativeTarget[] }> {
  // Creating a Canvas records an unversioned parent before canvas_apply returns
  // its exact revision. Refine that presentation alias only when one captured
  // version exists for the same complete identity; durable receipts stay intact.
  const versions = new Map<string, Set<number>>()
  for (const target of targets) if (target.kind === 'workflow' && target.revision !== undefined) {
    const key = parentIdentity(target), known = versions.get(key) ?? new Set<number>()
    known.add(target.revision); versions.set(key, known)
  }
  const visibleTargets = targets.filter(target => target.kind !== 'workflow' || target.revision !== undefined || versions.get(parentIdentity(target))?.size !== 1)
  const workflows = visibleTargets.filter(target => target.kind === 'workflow')
  const children = new Map<CreativeTarget, CreativeTarget[]>(), nested = new Set<CreativeTarget>()
  for (const node of visibleTargets) {
    if (node.kind !== 'canvas_node') continue
    const matching = workflows.filter(workflow => workflow.id === parentOf(node) && (node.revision === undefined || workflow.revision === undefined || node.revision === workflow.revision))
    if (matching.length !== 1) continue
    const workflow = matching[0]!
    children.set(workflow, [...children.get(workflow) ?? [], node]); nested.add(node)
  }
  const chatImages = visibleTargets.filter(target => target.kind === 'image_task' && !!target.parentId)
  const chatIds = new Set(chatImages.map(target => target.parentId))
  const tasks = visibleTargets.filter(target => target.kind === 'task' && (workflows.length > 0 || compactTasks || chatIds.has(target.id)))
  const remaining = visibleTargets.filter(target => !nested.has(target) && !tasks.includes(target) && !chatImages.includes(target))
  return { results: [...chatImages, ...remaining].map(target => ({ target, nodes: children.get(target) ?? [] })), tasks }
}

type Props = Readonly<{ targets: readonly CreativeTarget[]; api: VideoToolApi; projectId: string; language: 'zh' | 'en'; onOpen: CreativeObjectOpener }>

function CompactObjects({ targets, label, ...props }: Omit<Props, 'targets'> & Readonly<{ targets: readonly CreativeTarget[]; label: string }>) {
  const [expanded, setExpanded] = useState(false)
  return <details className="creative-result-objects" data-testid="creative-result-objects" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{label} <span>({targets.length})</span></summary>
    {expanded ? <div>{targets.map((target, index) => <CreativeArtifactLocator key={`${identity(target)}:${index}`} target={target} {...props} />)}</div> : null}
  </details>
}

/** Final work stays prominent; its node-level navigation is available on demand.
 * Independent works, versions and media retain their complete result cards. */
export function CreativeConversationArtifacts({ targets, compactTasks, ...props }: Props & Readonly<{ compactTasks?: boolean }>) {
  const layout = creativeConversationArtifactLayout(targets, compactTasks), zh = props.language === 'zh'
  return <>
    {layout.results.map(({ target, nodes }, index) => <Fragment key={`${identity(target)}:${index}`}>
      <CreativeArtifactCard target={target} {...props} />
      {nodes.length ? <CompactObjects targets={nodes} label={zh ? '画板节点' : 'Canvas nodes'} {...props} /> : null}
    </Fragment>)}
    {layout.tasks.length ? <CompactObjects targets={layout.tasks} label={zh ? '工作区作品' : 'Workspace work'} {...props} /> : null}
  </>
}
