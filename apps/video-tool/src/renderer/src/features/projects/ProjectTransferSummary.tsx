import type { PortableExternalDependency, PortableRuntimeBindingHint, ProjectExportOriginal, ProjectTransferProgress } from '../../../../shared/workbench/portableProject'
import { projectBytes, projectCopy, projectPhase } from './projectUi'

export function ProjectTransferSummary({ language, title, nodes, outputs, bytes, materials, files, originals, externalDependencies, runtimeBindingHints }: Readonly<{
  language: 'zh' | 'en'; title: string; nodes: number; outputs: number; bytes: number
  materials?: number; files?: number; originals?: readonly ProjectExportOriginal[] | undefined
  externalDependencies: readonly PortableExternalDependency[]; runtimeBindingHints: readonly PortableRuntimeBindingHint[]
}>) {
  const c = projectCopy(language)
  return <section className="project-transfer-summary">
    <h3>{title}</h3>
    <dl className="project-transfer-facts"><div><dt>{c.nodes}</dt><dd>{nodes}</dd></div>{materials !== undefined ? <div><dt>{c.materials}</dt><dd>{materials}</dd></div> : files !== undefined ? <div><dt>{c.files}</dt><dd>{files}</dd></div> : null}<div><dt>{c.outputs}</dt><dd>{outputs}</dd></div><div><dt>{c.originals}</dt><dd>{projectBytes(bytes, language)}</dd></div></dl>
    <p className="project-transfer-completeness" data-complete={externalDependencies.length === 0}>{externalDependencies.length ? c.partial : c.complete}</p>
    {!!originals?.length && <details className="project-transfer-dependencies">
      <summary>{language === 'zh' ? '原件依赖清单' : 'Original dependencies'} · {originals.length}</summary>
      <ul>{originals.map(original => <li key={original.contentId}>
        <strong>{original.label}</strong>
        <span>{original.adoptedPorts.map(port => port === 'silentVideo'
          ? language === 'zh' ? '已采用静音画面' : 'Adopted silent video'
          : language === 'zh' ? '已采用分离音频' : 'Adopted separated audio').join(' · ')}</span>
        <span className="project-transfer-digest">SHA-256 {original.sha256}</span>
        <span>{projectBytes(original.sizeBytes, language)}</span>
      </li>)}</ul>
    </details>}
    {externalDependencies.length ? <details className="project-transfer-dependencies"><summary>{c.missingDetails} · {externalDependencies.length}</summary><ul>{externalDependencies.map((dependency) => <li key={dependency.id}><strong>{dependency.label}</strong><span>{dependency.reason}</span></li>)}</ul></details> : null}
    {runtimeBindingHints.length ? <details className="project-transfer-dependencies"><summary>{c.bindings} · {runtimeBindingHints.length}</summary><p>{c.bindingNote}</p><ul>{runtimeBindingHints.map((hint) => <li key={hint.nodeId}><strong>{hint.modelLabel || hint.providerLabel || hint.mediaKind}</strong><span>{hint.requiredCapabilities.join(' · ')}</span></li>)}</ul></details> : null}
  </section>
}

export function ProjectTransferMeter({ progress, language, busy }: Readonly<{ progress: ProjectTransferProgress | undefined; language: 'zh' | 'en'; busy: boolean }>) {
  if (!busy && !progress) return null
  return <div className="project-transfer-progress" role="status" aria-live="polite">
    <span>{projectPhase(progress?.phase ?? 'preparing', language)}</span>
    <progress aria-label={projectPhase(progress?.phase ?? 'preparing', language)} {...(progress && progress.total > 0 ? { value: Math.min(progress.completed, progress.total), max: progress.total } : {})} />
    {progress ? <small>{progress.total > 0 ? `${progress.completed} / ${progress.total} · ` : ''}{projectBytes(progress.bytes, language)}</small> : null}
  </div>
}
