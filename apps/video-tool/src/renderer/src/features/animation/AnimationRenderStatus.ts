import type { AnimationRenderState } from '../../../../shared/animation/contracts'
import { workflowRunStatusLabel } from '../../i18n'

/** Shared terminal/queue copy stays consistent with the rest of the workbench. */
export function animationRenderStatusLabel(state: AnimationRenderState, language: 'zh' | 'en'): string {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  switch (state) {
    case 'compiling': return t('编译中', 'Compiling')
    case 'rendering': return t('渲染中', 'Rendering')
    case 'encoding': return t('编码中', 'Encoding')
    case 'verifying': return t('校验中', 'Verifying')
    case 'publishing': return t('登记成果中', 'Publishing')
    default: return workflowRunStatusLabel(state, language)
  }
}
