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

  it('requires readable originals and one authorized Canvas submission for legacy media requests', () => {
    expect(guidance).toMatch(/Finished media: deliver readable originals/i)
    expect(guidance).toMatch(/native_goal_propose before side effects/i)
    expect(guidance).toMatch(/legacy image or video generation request[^.]*authorized project Canvas/i)
    expect(guidance).toMatch(/graph revision[^.]*reuse[^.]*canvas_create_nodes/i)
    expect(guidance).toMatch(/preflight and submit through canvas_generate only once/i)
    expect(guidance).toMatch(/accepted run[^.]*delivery_collect[^.]*same operation[^.]*missing originals/i)
    expect(guidance).not.toMatch(/chat_image_generate|chat_result_to_canvas/)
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
    expect(guidance).toMatch(/reuse or transfer[^.]*verify the exact source[^.]*read back the requested destination/i)
    expect(guidance).toMatch(/preserve the user's exact prompt and references/i)
    expect(guidance).toMatch(/resolve any ambiguous board or candidate before writing/i)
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
