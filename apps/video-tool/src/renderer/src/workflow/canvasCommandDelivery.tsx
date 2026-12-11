import { createContext, useContext, type Provider } from 'react'

import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { CanvasCommand } from './canvasCommandModel'

export type CanvasCommandDelivery = Readonly<{
  deliveryId: string
  targetCanvasItemId: string
  command: Extract<CanvasCommand, { type: 'insert_image_artifact' }>
}>

export type CanvasCommandDeliveryResult = Readonly<{
  deliveryId: string
  status: 'applied' | 'rejected'
  code?: 'artifact_missing' | 'target_missing' | 'load_failed' | 'save_conflict' | 'save_failed'
}>

export type CanvasCommandDeliveryContextValue = Readonly<{
  imageArtifacts: readonly ImageArtifactPublicDto[]
  pendingDelivery?: CanvasCommandDelivery
  acknowledgeDelivery: (result: CanvasCommandDeliveryResult) => void
}>

const CanvasCommandDeliveryContext = createContext<CanvasCommandDeliveryContextValue>({
  imageArtifacts: [],
  acknowledgeDelivery: () => undefined,
})

export const CanvasCommandDeliveryProvider: Provider<CanvasCommandDeliveryContextValue> =
  CanvasCommandDeliveryContext.Provider

export const useCanvasCommandDelivery = (): CanvasCommandDeliveryContextValue =>
  useContext(CanvasCommandDeliveryContext)
