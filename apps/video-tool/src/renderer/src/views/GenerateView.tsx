import type { JSX } from 'react'

import { GenerateViewLayout } from './generation/GenerateViewLayout'
import { type GenerateViewProps, useGenerateViewController } from './generation/useGenerateViewController'

export * from './generation/useGenerateViewController'

export function GenerateView(props: GenerateViewProps): JSX.Element {
  const controller = useGenerateViewController(props)

  return <GenerateViewLayout controller={controller} />
}
