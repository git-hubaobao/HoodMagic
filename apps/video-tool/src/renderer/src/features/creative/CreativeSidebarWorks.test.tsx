import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CreativeRecord } from '../../../../shared/creative/contracts'
import { CreativeSidebarWorks, creativeSidebarWorkLinks } from './CreativeSidebarWorks'

const link = (kind: string, objectId: string, projectId = 'project'): CreativeRecord => ({ id: `${kind}-${objectId}`, kind: 'link', projectId, revision: 1, createdAt: '', updatedAt: '', value: { objectKind: kind, objectId, title: `Native ${objectId}` } })
describe('project sidebar native work projection', () => {
  it('keeps one navigable native work while excluding Canvas internals, runs and foreign projects', () => {
    const links = [link('workflow', 'canvas'), link('canvas_node', 'image'), link('generation_run', 'run'), link('image_task', 'image-task'), link('task', 'canvas'), link('animation', 'film'), link('animation', 'film'), link('storyboard_book', 'book'), link('storyboard', 'book'), link('director_scene', 'scene'), link('library_entry', 'original'), link('template', 'template'), link('animation', 'foreign', 'other')]
    const result = creativeSidebarWorkLinks(links, 'project')
    expect(result.map(value => value.value.objectId)).toEqual(['film', 'book', 'scene', 'original', 'template'])
    for (const language of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(<CreativeSidebarWorks links={result} projectId="project" language={language} onOpen={() => {}} />)
      expect(html.match(/data-object-id=/g)).toHaveLength(5)
      expect(html).toContain('Native film')
      expect(html).toContain(language === 'zh' ? 'aria-description="动画" title="Native film · 动画"' : 'aria-description="Animation" title="Native film · Animation"')
      expect(html).toContain('data-native-work-kind="animation"')
      expect(html).not.toContain('<small>')
      expect(html).not.toContain('aria-description="canvas_node"')
      expect(html).not.toContain('aria-description="library_entry"')
      expect(html).not.toContain('Linked work')
    }
  })
})
