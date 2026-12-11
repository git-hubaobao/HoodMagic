/**
 * Evidence for execution of the selected text protocol only. The current
 * store records state/time without input modalities: a succeeded text run
 * does not verify image, video, audio or video-audio understanding.
 */
export type TextModelExecutionPublicDto = Readonly<{
  verificationScope?: 'text-protocol-execution'
  protocol: 'chat-completions' | 'responses' | 'anthropic-messages' | 'gemini-generate-content' | 'dashscope-generation'
  tokenParameter: 'max_tokens' | 'max_completion_tokens' | 'max_output_tokens'
  verification: 'unverified' | 'succeeded' | 'failed' | 'unknown' | 'cancelled'
  lastExecution?: Readonly<{
    state: 'succeeded' | 'failed' | 'unknown' | 'cancelled'
    completedAt: string
  }>
}>
