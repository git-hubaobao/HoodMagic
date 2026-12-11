import type { AnimationDeletionImpact } from '../../../../shared/animation/contracts'

/** Exact retained identities come from Main's deletion impact. They are records,
 * not file paths or invented navigation targets. */
export function AnimationRetainedMedia({ impact, language }: Readonly<{ impact: AnimationDeletionImpact; language: 'zh' | 'en' }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  if (!impact.retainedRenders.length && !impact.retainedContentIds.length) return null
  return <details className="animation-retained-media">
    <summary>{c('保留的渲染记录', 'Retained render records')}: {impact.retainedRenders.length} · {c('原件', 'Originals')}: {impact.retainedContentIds.length}</summary>
    {impact.retainedRenders.length ? <ul>{impact.retainedRenders.map(render => <li key={render.id} data-retained-render-id={render.id}>
      <span>{c('渲染', 'Render')}: {render.id}</span>
      <small>{({ queued: c('已排队', 'Queued'), compiling: c('正在编译', 'Compiling'), rendering: c('正在渲染', 'Rendering'), encoding: c('正在编码', 'Encoding'), succeeded: c('已完成', 'Completed'), failed: c('失败', 'Failed'), cancelled: c('已取消', 'Cancelled'), interrupted: c('已中断', 'Interrupted') } as Record<string, string>)[render.state] ?? render.state}</small>
      {render.entryId ? <small>{c('素材记录', 'Asset record')}: {render.entryId}</small> : null}
      {render.contentId ? <small>{c('原件', 'Original')}: {render.contentId}</small> : null}
    </li>)}</ul> : null}
    {impact.retainedContentIds.length ? <ul aria-label={c('保留的原件', 'Retained originals')}>{impact.retainedContentIds.map(id => <li key={id} data-retained-content-id={id}>{id}</li>)}</ul> : null}
  </details>
}
