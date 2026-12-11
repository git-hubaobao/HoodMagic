import { type ImageTaskEvent, sanitizeImageParameterEvidence } from '@hoodmagic/image-core'
import type { LogRecordInput } from './StructuredLogRecord'

/** Only reviewed parameter facts enter the existing diagnostic bundle logs. */
export const imageParameterDiagnosticRecords = (event: ImageTaskEvent): readonly LogRecordInput[] => {
  if (!['succeeded', 'failed', 'submission_unknown'].includes(event.type)) return []
  const evidence = sanitizeImageParameterEvidence(event.task.parameterEvidence)
  if (!evidence) return []
  const common = {
    level: event.type === 'succeeded' ? ('info' as const) : ('warn' as const),
    component: 'image-parameters',
    correlationId: event.task.id,
  }
  return [
    {
      ...common,
      event: 'image_parameter_chain',
      fields: {
        surface: event.task.request.origin.kind,
        status: event.task.status,
        stage: evidence.stage,
        intent: evidence.intent,
        frozen: evidence.frozen,
        sent: evidence.sent,
        transport: evidence.transport,
        response: evidence.response,
      },
    },
    ...evidence.outputs.map((output) => ({ ...common, event: 'image_parameter_output', fields: { ...output } })),
  ]
}
