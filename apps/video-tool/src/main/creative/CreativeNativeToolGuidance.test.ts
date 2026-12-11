import { describe, expect, it } from 'vitest'
import { CREATIVE_NATIVE_TOOL_GUIDANCE } from './CreativeNativeToolGuidance'

// This checks the instructions actually shared by the primary and worker
// prompts. It does not test a model's interpretation of those instructions.
describe('native tool guidance for result delivery', () => {
  const guidance = CREATIVE_NATIVE_TOOL_GUIDANCE

  it('starts with the requested deliverable rather than with discovery', () => {
    const discovery = guidance.indexOf('native_modules')
    expect(discovery).toBeGreaterThan(0)
    const first = guidance.slice(0, discovery)
    expect(first).toMatch(/frozen (?:user )?request/i)
    expect(first).toMatch(/(?:text|prompt)[^.]*no (?:native|generation)/i)
    expect(first).toMatch(/(?:editable|workflow)[^.]*without (?:running|generat|submitt)/i)
    expect(first).toMatch(/(?:host|count)[^.]*constraints?/i)
  })

  it('makes native Chat image delivery a goal with originals, not a draft or a submission', () => {
    expect(guidance).toMatch(/native_goal_propose[\s\S]*image_task[\s\S]*task_terminal[\s\S]*originals[^\n]*count/)
    expect(guidance).toMatch(/(?:reuse|use)[^.]*exact[^.]*Chat[^.]*\bcreate\b[^.]*\bonly\b/i)
    expect(guidance).toMatch(/chat_image_generate[^.]*\bonce\b/i)
    expect(guidance).toMatch(/delivery_collect[^.]*sourceOperationId/)
    expect(guidance).toMatch(/accepted[^.]*not (?:a )?(?:complete|deliver)/i)
    expect(guidance).toMatch(/(?:style|composition)[^.]*yourself/i)
  })

  it('reuses the current tool selection and discovers again when its context changes', () => {
    expect(guidance).toMatch(/selectedToolNames[^.]*reuse|reuse[^.]*selectedToolNames/i)
    expect(guidance).toMatch(/(?:refresh|discover)[^.]*permissions?[^.]*bindings?/i)
    expect(guidance).not.toMatch(/First discover native_modules|select another bounded set before each later phase/i)
  })

  it('separates missing required inputs and original reuse from optional creative choices', () => {
    expect(guidance).toMatch(/ignore[^.]*unrelated[^.]*attachments?/i)
    expect(guidance).toMatch(/required reference original[^.]*ask only for/i)
    expect(guidance).toMatch(/chat_result_to_canvas[^.]*\badopted\b/)
    expect(guidance).toMatch(/(?:candidate order|ordered candidate)[^.]*\bexact\b[^.]*Canvas/i)
    expect(guidance).toMatch(/(?:ambiguous|ambiguity)[^.]*clarify[^.]*\b(?:before|without)\b/i)
    expect(guidance).toMatch(/\b(?:never|do not)\b[^.]*regenerate/i)
  })

  it('stays in the original action on review or recovery and does not loop on failures', () => {
    expect(guidance).toMatch(/waiting_user[^.]*original action/i)
    expect(guidance).toMatch(/not_executed[^.]*correct[^.]*\bonce\b/i)
    expect(guidance).toMatch(/(?:still|remains)[^.]*report[^.]*specific reason/i)
    expect(guidance).toMatch(/unknown submission[^.]*never resubmit/i)
    expect(guidance).toMatch(/(?:user stops|user stop|after a stop)[^.]*\b(?:never|do not)\b[^.]*restart/i)
  })
})
