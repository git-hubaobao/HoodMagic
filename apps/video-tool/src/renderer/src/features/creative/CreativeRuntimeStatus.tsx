import type { CreativeReadiness } from '../../../../shared/creative/contracts'
import { creativeRuntimeCanUpdate, creativeRuntimePhaseLabel, creativeRuntimeStateLabel } from './creativeRuntimePresentation'

export function CreativeRuntimeStatus({ runtime, language }: Readonly<{ runtime: CreativeReadiness['runtime'] | undefined; language: 'zh' | 'en' }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  if (runtime?.source === 'bundled' && runtime.state === 'ready') return (
    <div className="creative-settings-status creative-runtime-status" role="status" data-runtime-state="ready">
      <strong>{c('内置创作助手已就绪', 'Built-in assistant ready')}</strong>
      <small>{c('助手随 HoodMagic 更新。模型连接和工具调用能力可单独测试。', 'The assistant updates with HoodMagic. Test the model connection and tool calling separately.')}</small>
    </div>
  )
  const phase = creativeRuntimePhaseLabel(runtime?.phase, language)
  return <div className="creative-settings-status creative-runtime-status" role="status" data-runtime-state={runtime?.state ?? 'checking'}>
    <strong>{creativeRuntimeStateLabel(runtime?.state, language)}</strong>
    {phase && runtime?.state !== 'ready' ? <small>{phase}</small> : null}
    {runtime ? <dl className="creative-runtime-versions">
      <div><dt>{c('当前版本', 'Current version')}</dt><dd>{runtime.installedVersion ?? (runtime.state === 'missing' ? c('未安装', 'Not installed') : c('尚未确认', 'Not confirmed'))}</dd></div>
      <div><dt>{c('兼容版本', 'Compatible version')}</dt><dd>{runtime.compatibleVersion ?? runtime.version}</dd></div>
      <div><dt>{c('来源', 'Source')}</dt><dd>{runtime.source === 'bundled' ? c('App 内置', 'Bundled with App') : runtime.source === 'download' ? c('官方固定版本下载', 'Official pinned download') : c('尚未确认', 'Not confirmed')}</dd></div>
    </dl> : null}
    {creativeRuntimeCanUpdate(runtime) ? <p>{c('可更新到 App 支持的兼容版本。', 'An App-compatible version is available.')}</p> : null}
    {runtime?.error ? <p className="creative-runtime-error">{language === 'zh' ? runtime.error.messageZh : runtime.error.messageEn}</p> : null}
  </div>
}
