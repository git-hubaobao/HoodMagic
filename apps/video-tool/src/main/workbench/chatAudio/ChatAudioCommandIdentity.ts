import { createHash } from 'node:crypto'

const commandHash = (commandId: string) => createHash('sha256').update(commandId).digest('hex')

/** Stable Main-only identities shared by compilation and atomic publication. */
export const chatAudioSubmissionId = (commandId: string) => `chat-audio-submit:${commandHash(commandId)}`
export const chatAudioMessageId = (commandId: string) => `message-${commandHash(commandId).slice(0, 40)}`
