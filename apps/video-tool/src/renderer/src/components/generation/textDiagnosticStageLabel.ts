import type { GenerationTextDiagnostic } from '@hoodmagic/generation-core'

export function textDiagnosticStageLabel(stage: GenerationTextDiagnostic['stage'], language: 'zh' | 'en'): string {
  const labels = {
    request_headers: ['等待响应头', 'Waiting for response headers'],
    first_event: ['等待首个有效事件', 'Waiting for the first effective event'],
    stream_idle: ['流内空闲', 'Stream idle'],
    total: ['请求总时限', 'Total request deadline'],
    preparation: ['准备输入素材', 'Preparing input material'],
    persist: ['保存结果', 'Saving the result'],
    protocol: ['处理供应商响应', 'Processing the provider response'],
    http_response: ['服务 HTTP 响应', 'Provider HTTP response'],
    stream_parse: ['解析响应流', 'Parsing the response stream'],
    stream_terminal: ['验证流终态', 'Validating the stream terminal state'],
  } as const
  return labels[stage][language === 'zh' ? 0 : 1]
}
