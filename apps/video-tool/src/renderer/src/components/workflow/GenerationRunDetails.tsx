import type { GenerationArtifact, GenerationRun, GenerationTextDiagnostic } from '@hoodmagic/generation-core'
import { parseAudioContainerDiagnosticCode } from '@hoodmagic/generation-core'
import type { JSX } from 'react'

import { formatNumber, getCopy } from '../../i18n'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'
import { textDiagnosticStageLabel } from '../generation/textDiagnosticStageLabel'

type GenerationRunDetailsProps = Readonly<{
  artifacts: readonly GenerationArtifact[]
  language: CanvasInspectorLanguage
  run: GenerationRun
}>

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined

const scalar = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined

const json = (value: unknown): string => {
  try {
    return JSON.stringify(value)
  } catch {
    return '-'
  }
}

const textProtocolLabels: Readonly<Record<GenerationTextDiagnostic['protocol'], string>> = {
  responses: 'Responses',
  chat_completions: 'Chat Completions',
  anthropic_messages: 'Anthropic Messages',
  gemini_generate_content: 'Gemini generateContent',
  dashscope_generation: 'DashScope Generation',
}

export const maskProviderIdentity = (value: string | undefined): string => {
  if (!value) return '-'
  const suffixLength = Math.min(4, value.length)
  return `••••${value.slice(-suffixLength)}`
}

export const GenerationRunDetails = ({ artifacts, language, run }: GenerationRunDetailsProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const primary =
    artifacts.find((artifact) => artifact.runId === run.id && artifact.isPrimary) ??
    artifacts.find((artifact) => artifact.runId === run.id)
  const metadata = primary?.metadata ?? {}
  const effectiveConfiguration = record(metadata.effectiveConfiguration) ?? run.configurationSnapshot
  const requestId = scalar(metadata.providerRequestId) ?? scalar(metadata.requestId) ?? run.error?.requestId
  const durationMs = run.completedAt ? Date.parse(run.completedAt) - Date.parse(run.acceptedAt) : undefined

  return (
    <dl className="workflow-inspector-diagnostics">
      <div>
        <dt>{copy.model}</dt>
        <dd>{scalar(effectiveConfiguration.model) ?? scalar(effectiveConfiguration.upstreamModel) ?? '-'}</dd>
      </div>
      <div>
        <dt>{copy.provider}</dt>
        <dd>{run.providerBinding?.provider ?? '-'}</dd>
      </div>
      <div>
        <dt>{copy.providerTask}</dt>
        <dd>{maskProviderIdentity(run.providerBinding?.providerTaskId)}</dd>
      </div>
      <div>
        <dt>{copy.elapsed}</dt>
        <dd>{Number.isFinite(durationMs) ? `${formatNumber(durationMs as number, language)} ms` : '-'}</dd>
      </div>
      <div>
        <dt>{copy.usage}</dt>
        <dd>{metadata.usage === undefined ? '-' : json(metadata.usage)}</dd>
      </div>
      <div>
        <dt>{copy.providerRequestId}</dt>
        <dd>{requestId ?? '-'}</dd>
      </div>
      {run.textAdoption ? <div><dt>{language === 'zh' ? '正文采用' : 'Body adoption'}</dt><dd>{{
        applied: language === 'zh' ? '已写入原节点' : 'Written to the original node',
        user_edited: language === 'zh' ? '保留用户正文修改' : 'User body edit preserved',
        superseded: language === 'zh' ? '已有较新的生成或采用操作' : 'Superseded by a newer generation or selection',
        target_deleted: language === 'zh' ? '原目标已不存在' : 'Original target no longer exists',
        storage_pending: language === 'zh' ? '等待本地保存恢复' : 'Local save recovery pending',
      }[run.textAdoption]}</dd></div> : null}
      {run.error?.contractPath ? (
        <div>
          <dt>{copy.providerResponseField}</dt>
          <dd>
            <code>{run.error.contractPath}</code>
          </dd>
        </div>
      ) : null}
      {run.error?.contractExpected ? (
        <div>
          <dt>{copy.providerResponseExpected}</dt>
          <dd>{run.error.contractExpected}</dd>
        </div>
      ) : null}
      {run.error?.audioDiagnostic ? <>
        <div><dt>{language === 'zh' ? '诊断编号' : 'Diagnostic ID'}</dt><dd>{run.error.audioDiagnostic.diagnosticId}</dd></div>
        <div><dt>{language === 'zh' ? '失败阶段' : 'Failure stage'}</dt><dd>{run.error.audioDiagnostic.stage ?? '-'}</dd></div>
        {parseAudioContainerDiagnosticCode(run.error.audioDiagnostic.containerCode) ? <div><dt>{language === 'zh' ? '音频文件错误码' : 'Audio file code'}</dt><dd>{parseAudioContainerDiagnosticCode(run.error.audioDiagnostic.containerCode)}</dd></div> : null}
        <div><dt>{language === 'zh' ? '原厂业务码' : 'Provider business code'}</dt><dd>{run.error.audioDiagnostic.providerBusinessCode ?? '-'}</dd></div>
        <div><dt>{language === 'zh' ? '请求关联' : 'Request reference'}</dt><dd>{run.error.audioDiagnostic.providerRequestId ?? '-'}</dd></div>
      </> : null}
      {run.error?.textDiagnostic ? <>
        <div><dt>{language === 'zh' ? '失败阶段' : 'Failure stage'}</dt><dd>{!['responses', 'chat_completions'].includes(run.error.textDiagnostic.protocol) && run.error.textDiagnostic.stage === 'first_event'
          ? language === 'zh' ? '等待响应正文首字节' : 'Waiting for first response body byte'
          : textDiagnosticStageLabel(run.error.textDiagnostic.stage, language)}</dd></div>
        <div><dt>{language === 'zh' ? '协议' : 'Protocol'}</dt><dd>{textProtocolLabels[run.error.textDiagnostic.protocol]}</dd></div>
        {run.error.textDiagnostic.httpStatus ? <div><dt>{language === 'zh' ? 'HTTP 状态' : 'HTTP status'}</dt><dd>{run.error.textDiagnostic.httpStatus}</dd></div> : null}
        {run.error.textDiagnostic.eventType ? <div><dt>{language === 'zh' ? '流事件' : 'Stream event'}</dt><dd>{run.error.textDiagnostic.eventType}</dd></div> : null}
        {run.error.providerCode ? <div><dt>{language === 'zh' ? '协议错误码' : 'Protocol error code'}</dt><dd>{run.error.providerCode}</dd></div> : null}
        {run.error.textDiagnostic.diagnosticId ? <div><dt>{language === 'zh' ? '诊断编号' : 'Diagnostic ID'}</dt><dd>{run.error.textDiagnostic.diagnosticId}</dd></div> : null}
      </> : null}
      <div>
        <dt>{copy.effectiveConfiguration}</dt>
        <dd>
          <code>{json(effectiveConfiguration)}</code>
        </dd>
      </div>
    </dl>
  )
}
