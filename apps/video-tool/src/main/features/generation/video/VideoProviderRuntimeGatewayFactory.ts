import { RuntimeProtectedVideoProviderGateway } from './RuntimeProtectedVideoProviderGateway'
import {
  ContractBackedVideoProviderGateway,
  type VideoProviderGatewayContract,
  type VideoProviderGatewayServiceRoute,
  type VideoTaskServicePort,
} from './VideoProviderGateway'
import type { VideoProviderRuntimeController } from './VideoProviderRuntimeController'

export type VideoProviderRuntimeGatewayFactoryOptions = Readonly<{
  createTaskService(route: VideoProviderGatewayServiceRoute): VideoTaskServicePort
  controller: VideoProviderRuntimeController
}>

/** Keeps the V2 provider gateway stack behind one composition dependency. */
export const createVideoProviderRuntimeGateway = (
  options: VideoProviderRuntimeGatewayFactoryOptions,
): RuntimeProtectedVideoProviderGateway =>
  new RuntimeProtectedVideoProviderGateway({
    delegate: new ContractBackedVideoProviderGateway({ createTaskService: options.createTaskService }),
    controller: options.controller,
  })

export type { VideoProviderGatewayContract, VideoProviderGatewayServiceRoute, VideoTaskServicePort }
