import type { CreativeReadiness, CreativeSettings } from '../../../../shared/creative/contracts'
import { SelectMenu } from '../../components/SelectMenu'
import { CreativeRuntimeStatus } from './CreativeRuntimeStatus'
import { creativeRuntimeCanUpdate } from './creativeRuntimePresentation'

type Props = Readonly<{
  language: 'zh' | 'en'; runtime: CreativeReadiness['runtime'] | undefined; draft: CreativeSettings
  busy: boolean; cancelling: boolean; dirty: boolean; catalogState: 'loading' | 'ready' | 'failed'
  models: readonly { value: string; label: string }[]
  onUpdate: (patch: Partial<CreativeSettings>) => void; onSave: () => void; onDiscard: () => void
  onRuntime: (action: 'check_update' | 'repair') => void; onCancel: () => void; onTest: () => void
}>

/** Assistant settings own presentation; lifecycle and network decisions remain in Main. */
export function CreativeAssistantSettingsView(props: Props) {
  const { language, runtime, draft, busy, cancelling, dirty, catalogState, models } = props
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const preparing = runtime?.state === 'installing' || runtime?.state === 'checking'
  const canRepair = !!runtime && !preparing && runtime.state !== 'unsupported'
  return <>
    <CreativeRuntimeStatus runtime={runtime} language={language} />
    <div className="creative-settings-actions creative-runtime-actions">
      <button type="button" disabled={busy || preparing} onClick={() => props.onRuntime('check_update')}>{c('检查更新', 'Check updates')}</button>
      {runtime?.state === 'installing' ? <button type="button" disabled={cancelling} onClick={props.onCancel}>{cancelling ? c('正在取消…', 'Cancelling…') : c('取消安装', 'Cancel installation')}</button> : null}
      {canRepair ? <button type="button" disabled={busy} onClick={() => props.onRuntime('repair')}>{runtime.state === 'missing' ? c('安装助手环境', 'Install assistant environment') : creativeRuntimeCanUpdate(runtime) ? c('更新到兼容版本', 'Update compatible version') : c('修复助手环境', 'Repair assistant environment')}</button> : null}
    </div>
    <label>{c('默认文本模型', 'Default text model')}<SelectMenu ariaLabel={c('默认文本模型', 'Default text model')} searchLabel={c('搜索模型', 'Search models')} value={draft.modelId} disabled={catalogState !== 'ready'} displayValue={catalogState === 'loading' ? c('正在加载模型…', 'Loading models…') : catalogState === 'failed' ? c('模型暂不可用', 'Models unavailable') : draft.modelId && !models.some(model => model.value === draft.modelId) ? c('模型不可用', 'Unavailable model') : undefined} options={[{ value: '', label: c('选择支持工具调用的文本模型', 'Choose a text model with tool calling') }, ...models]} onChange={value => props.onUpdate({ modelId: value })} /></label>
    {catalogState==='ready'&&!models.length?<small className="creative-review-policy-help" role="status">{c('还没有可用的工具模型。到 API 设置选择供应商、填写 URL 和 Key，完成同步并启用支持工具调用的文本模型后，回这里选择并保存。','No tool-capable models yet. In API settings, choose a provider, enter its URL and key, then sync and enable a text model with tool calling. Return here to select and save it.')}</small>:null}
    <div className="creative-review-policy"><label>{c('执行审核', 'Execution review')}<SelectMenu ariaLabel={c('执行审核', 'Execution review')} value={draft.reviewPolicy ?? 'automatic'} disabled={busy} options={[{ value: 'automatic', label: c('自动执行已授权操作', 'Run authorized actions automatically') }, { value: 'manual', label: c('逐次审核修改操作', 'Review each action that changes work') }]} onChange={value => props.onUpdate({ reviewPolicy: value as NonNullable<CreativeSettings['reviewPolicy']> })} /></label></div>
    <details className="creative-advanced"><summary>{c('高级设置', 'Advanced settings')}</summary>
      <p className="creative-review-policy-help">{c('执行审核只决定已授权操作是否执行。目录、上传和扩展仍需对应授权；未知执行结果仍需核对，创作选择仍由你决定。切换策略不会批准已经等待审核的操作。', 'Execution review controls execution within existing permissions. Folder, upload and extension grants still apply. Unknown outcomes need reconciliation and creative decisions remain yours. Changing this setting does not approve actions already awaiting review.')}</p>
      <label>{c('同时处理的任务', 'Concurrent tasks')}<input type="number" min={1} max={8} value={draft.inferenceConcurrency} onChange={event => props.onUpdate({ inferenceConcurrency: Number(event.target.value) })} /></label>
      <label>{c('同时执行的媒体生成', 'Concurrent media generations')}<input type="number" min={1} max={8} value={draft.mediaConcurrency ?? 2} onChange={event => props.onUpdate({ mediaConcurrency: Number(event.target.value) })} /></label>
      <label>{c('每个项目生成预算（次）', 'Generation budget per project')}<input type="number" min={0} max={10000} value={draft.generationBudget} onChange={event => props.onUpdate({ generationBudget: Number(event.target.value) })} /></label>
      <label>{c('默认作品落点偏好', 'Preferred workspace for new work')}<SelectMenu value={draft.creationMode} onChange={value => props.onUpdate({ creationMode: value as CreativeSettings['creationMode'] })} options={[{ value: 'canvas', label: c('画板', 'Canvas') }, { value: 'chat', label: c('聊天', 'Chat') }, { value: 'mixed', label: c('自动选择', 'Automatic') }]} /></label>
    </details>
    <div className="creative-settings-actions"><button className="primary" type="button" disabled={busy || !dirty} onClick={props.onSave}>{c('保存', 'Save')}</button><button type="button" disabled={busy || !dirty} onClick={props.onDiscard}>{c('放弃修改', 'Discard')}</button></div>
    <div className="creative-settings-actions creative-model-test"><button type="button" disabled={busy || !draft.modelId || runtime?.state !== 'ready'} onClick={props.onTest}>{c('测试模型工具能力', 'Test model tools')}</button><small>{c('测试会发送真实请求，可能产生费用。', 'Testing sends real requests and may incur charges.')}</small></div>
  </>
}
