import { expect, it } from 'vitest'
import { textDiagnosticStageLabel } from './textDiagnosticStageLabel'
import { storyboardStateLabel } from '../../features/storyboard/storyboardUi'

it('labels historical uncertainty without claiming an active provider query', () => {
  expect(storyboardStateLabel('submission_unknown', 'zh')).toBe('提交结果未确认')
  expect(textDiagnosticStageLabel('persist', 'zh')).toBe('保存结果')
  expect(textDiagnosticStageLabel('stream_idle', 'en')).toBe('Stream idle')
})
