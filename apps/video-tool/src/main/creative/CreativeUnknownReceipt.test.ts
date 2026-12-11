import { expect, it } from 'vitest'
import { unknownSubmissionCommands } from './CreativeUnknownReceipt'

it('finds original unknown submissions in nested lists and ignores completed historical submissions', () => {
  expect(unknownSubmissionCommands([
    { run: { commandId: 'first-original', status: 'submission_unknown' } },
    { run: { commandId: 'completed', status: 'succeeded' } },
    { nested: [{ commandId: 'first-original', state: 'cancel_unknown' }, { commandId: 'second-original', state: 'interrupted' }] },
  ])).toEqual(['first-original', 'second-original'])
})
