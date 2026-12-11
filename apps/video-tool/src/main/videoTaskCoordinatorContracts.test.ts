import { describe, expect, test } from 'vitest'

import { createSafeVideoTaskPollingDiagnostic } from './videoTaskCoordinatorContracts'

describe('createSafeVideoTaskPollingDiagnostic', () => {
  test('retains the task correlation ID while redacting provider error details', () => {
    expect(
      createSafeVideoTaskPollingDiagnostic('task-1', {
        authorization: 'Bearer provider-secret',
        responseUrl: 'https://provider.example/tasks/task-1?signature=provider-secret',
      }),
    ).toEqual(['task-1', { authorization: '[REDACTED]', responseUrl: '[REDACTED_URL]' }])
  })
})
