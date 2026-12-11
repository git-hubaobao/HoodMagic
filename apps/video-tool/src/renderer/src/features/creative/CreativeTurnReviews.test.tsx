import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeConversationMessages } from './CreativeConversationMessages'

it('keeps resolved recovery containers without counting them as pending requests', () => {
  const html = renderToStaticMarkup(<CreativeConversationMessages
    sessionId="A" projectId="P" language="en" api={{} as VideoToolApi}
    messages={[{ id: 'input', role: 'user', text: 'Update the native work', turnId: 'original-turn', createdAt: '' }]}
    events={[]} onCopy={() => {}} onSave={() => {}} onOpen={() => {}}
    turnReviews={[
      { id: 'resolved', turnId: 'original-turn', pending: false, content: <span>Retained original receipt recovery</span> },
      { id: 'pending', turnId: 'original-turn', pending: true, content: <button type="button">Review actual action</button> },
      { id: 'unloaded', turnId: 'unknown:historical-operation', pending: false, content: <span>Unloaded original identity</span> },
    ]}
  />)
  expect(html).toContain('View requests · 1')
  expect(html).not.toContain('View requests · 2')
  expect(html.match(/data-review-id=/gu)).toHaveLength(3)
  expect(html).toContain('Retained original receipt recovery')
  expect(html).toContain('data-turn-id="unknown:historical-operation"')
  expect(html.match(/Review actual action/gu)).toHaveLength(1)
})
