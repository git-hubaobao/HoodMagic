import type { InterfaceLanguage } from '@hoodmagic/storage'

export { getProviderInstallationLabel, type ProviderInstallationLabelKind } from './providerInstallationLabels'

type LegacyMediaCatalogCopy = Readonly<{
  profile: string
  profileName: string
  selectDefinition: string
  selectProfile: string
  createProfile: string
  connection: string
  selectConnection: string
  selectSlot: string
  configureConnection: string
  configured: string
  notConfigured: string
  credentials: string
  saveCredentials: string
  credentialHint: string
  preset: string
  selectPreset: string
  createPresetModel: string
  customModel: string
  selectAdapter: string
  upstreamModel: string
  modelLabel: string
  createCustomModel: string
  testConnection: string
  connectionTestResult: string
  testSucceeded: string
  testFailed: string
  testUnavailable: string
  testConfirmationRequired: string
  noProfiles: string
  noConnections: string
  modelCount: Readonly<{ one: string; other: string }>
  noPresets: string
  buildStatus: string
  configurationStatus: string
  connectionTestSupport: string
  runtimeReadiness: string
  supported: string
  disabledByBuild: string
  complete: string
  incomplete: string
  invalid: string
  ready: string
  unavailable: string
  testUnsupported: string
  testProbe: string
  testConfirmation: string
  required: string
  optional: string
  missingFields: string
  unavailableReason: string
  status: string
  endpoint: string
  endpointConfigured: string
  endpointNotConfigured: string
  definitions: string
  sectionHint: string
  credentialConfigured: string
  credentialMissing: string
  secretPlaceholder: string
  endpointPlaceholder: string
}>

export type MediaCatalogCopy = LegacyMediaCatalogCopy & {
  moreModelFilters: string
  clearModelFilters: string
  goToProviderSettings: string
  noAddedModels: string
  noMatchingModels: string
  viewModelDetails: string
  providerNameHint: string
  modelIdHint: string
  cancelChanges: string
  connectionSettings: string
  requiredHint: string
  savedKeyHint: string
  enterRequired(label: string): string
  officialProviders: string
  thirdPartyProviders: string
  newConfiguration: string
  interfaceType: string
  unsavedConnection: string
  thirdPartyHint: string
  saveName: string
  providerEnabled: string
  customProvider: string
  searchProviders: string
  moreOptions: string
  showDraft: string
  hideDraft: string
  resetUrl: string
  addSelected: string
  selectFiltered: string
  alreadyAdded: string
  onlyAddable: string
  previewHint: string
  manualTemplate: string
  reviewedModel: string
  compatibleText: string
  compatibleTextUnverified: string
  compatibleTextVerified: string
  textExecutionProtocol: string
  textExecutionRecent: string
  textExecutionStates: Record<'unverified' | 'succeeded' | 'failed' | 'unknown' | 'cancelled', string>
  modelDisplayName: string
  canvasOnly: string
  audioKinds: Record<'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound', string>
  noDefault: string
  removeProviderWarning(count: number): string
  providers: string
  providerHint: string
  modelManagement: string
  modelHint: string
  providerConfigurations: string
  addProvider: string
  editProvider: string
  cancelEdit: string
  saveProvider: string
  providerGroup: string
  providerName: string
  providerUrl: string
  apiKey: string
  providerAutoName: string
  discoveredModelCount(count: number): string
  enableProvider: string
  disableProvider: string
  removeProvider: string
  testProvider: string
  syncModels: string
  modelsSynced: string
  noProviders: string
  modelFilters: string
  modelFiltersHint: string
  mediaType: string
  allMediaTypes: string
  allProviders: string
  supportStatus: string
  allStatuses: string
  searchModels: string
  modelList: string
  noModels: string
  enableModel: string
  disableModel: string
  removeModel: string
  modelRemoved: string
  restoreModel: string
  selectModels: string
  selectedModels(count: number): string
  enableSelectedModels: string
  disableSelectedModels: string
  deleteSelectedModels: string
  modelLifecycle: string
  modelSource: string
  modelSupport: string
  candidateActivationUnavailable: string
  addModel: string
  addModelHint: string
  modelId: string
  setDefaultModel: string
  defaultModel: string
  defaultModelKinds: Readonly<Record<'text' | 'image' | 'video' | 'audio' | 'music', string>>
  refresh: string
  loading: string
  loadFailed: string
  bridgeUnavailable: string
  saved: string
  operationFailed: string
  operationTimedOut: string
  openNetworkSettings: string
  retry: string
  selectOption: string
  keepExistingValue: string
  lastSynced: string
  notSynced: string
  mediaKinds: Record<'text' | 'image' | 'video' | 'audio', string>
  unclassifiedMediaKind: string
  credentialStates: Record<'missing' | 'configured' | 'unavailable', string>
  modelAvailability: Record<
    'available' | 'missing_configuration' | 'not_supported' | 'withdrawn' | 'disabled' | 'retired',
    string
  >
  syncStates: Record<'succeeded' | 'partial' | 'failed', string>
  modelLifecycles: Record<'candidate' | 'managed' | 'removed', string>
  modelSources: Record<'remote' | 'builtin' | 'hybrid' | 'manual', string>
  modelSupportStates: Record<'supported' | 'unsupported' | 'unclassified', string>
}

const getLegacyMediaCatalogCopy = (language: InterfaceLanguage): LegacyMediaCatalogCopy =>
  language === 'zh'
    ? {
        profile: '账号配置',
        profileName: '账号名称',
        selectDefinition: '选择供应商类型',
        selectProfile: '选择账号配置',
        createProfile: '创建账号配置',
        connection: '服务连接',
        selectConnection: '选择服务连接',
        selectSlot: '选择服务',
        configureConnection: '保存服务连接',
        configured: '已配置',
        notConfigured: '尚未配置',
        credentials: '认证信息',
        saveCredentials: '保存认证信息',
        credentialHint: '已保存的认证信息不会显示或回填。',
        preset: '官方模型预设',
        selectPreset: '选择模型预设',
        createPresetModel: '添加模型',
        customModel: '受限自定义模型',
        selectAdapter: '选择适配器',
        upstreamModel: '上游模型标识',
        modelLabel: '显示名称',
        createCustomModel: '添加自定义模型',
        testConnection: '测试连接',
        connectionTestResult: '连接测试结果',
        testSucceeded: '测试成功',
        testFailed: '测试失败',
        testUnavailable: '测试不可用',
        testConfirmationRequired: '测试需要确认',
        noProfiles: '还没有账号配置，请先创建一个。',
        noConnections: '尚未配置服务连接。',
        modelCount: { one: '已配置 {count} 个模型。', other: '已配置 {count} 个模型。' },
        noPresets: '此服务没有可用的官方模型预设。',
        buildStatus: '构建支持',
        configurationStatus: '配置状态',
        connectionTestSupport: '连接测试',
        runtimeReadiness: '运行状态',
        supported: '已适配 · 权限未验证',
        disabledByBuild: '当前构建不可用',
        complete: '完整',
        incomplete: '未完成',
        invalid: '无效',
        ready: '可运行',
        unavailable: '不可运行',
        testUnsupported: '不支持',
        testProbe: '可用探测',
        testConfirmation: '需要确认',
        required: '必填',
        optional: '可选',
        missingFields: '缺少字段',
        unavailableReason: '原因',
        status: '状态',
        endpoint: '端点',
        endpointConfigured: '端点已配置；保存值不会显示。',
        endpointNotConfigured: '端点尚未配置。',
        definitions: '供应商类型',
        sectionHint: '所有可编辑字段都由当前构建的能力清单提供。',
        credentialConfigured: '已配置',
        credentialMissing: '未配置',
        secretPlaceholder: '输入新值（不会显示已保存值）',
        endpointPlaceholder: '输入新的配置值',
      }
    : {
        profile: 'Account profile',
        profileName: 'Profile name',
        selectDefinition: 'Select provider type',
        selectProfile: 'Select account profile',
        createProfile: 'Create profile',
        connection: 'Service connection',
        selectConnection: 'Select service connection',
        selectSlot: 'Select service',
        configureConnection: 'Save service connection',
        configured: 'Configured',
        notConfigured: 'Not configured',
        credentials: 'Credentials',
        saveCredentials: 'Save credentials',
        credentialHint: 'Saved credentials are never displayed or repopulated.',
        preset: 'Official model preset',
        selectPreset: 'Select model preset',
        createPresetModel: 'Add model',
        customModel: 'Restricted custom model',
        selectAdapter: 'Select adapter',
        upstreamModel: 'Upstream model identifier',
        modelLabel: 'Display name',
        createCustomModel: 'Add custom model',
        testConnection: 'Test connection',
        connectionTestResult: 'Connection test result',
        testSucceeded: 'Connection test succeeded',
        testFailed: 'Connection test failed',
        testUnavailable: 'Connection test unavailable',
        testConfirmationRequired: 'Connection test requires confirmation',
        noProfiles: 'No account profiles yet. Create one to begin.',
        noConnections: 'No service connections yet.',
        modelCount: { one: '{count} model configured.', other: '{count} models configured.' },
        noPresets: 'This service has no available official model presets.',
        buildStatus: 'Build support',
        configurationStatus: 'Configuration',
        connectionTestSupport: 'Connection test',
        runtimeReadiness: 'Runtime readiness',
        supported: 'Adapted · access not verified',
        disabledByBuild: 'Unavailable in this build',
        complete: 'Complete',
        incomplete: 'Incomplete',
        invalid: 'Invalid',
        ready: 'Ready',
        unavailable: 'Unavailable',
        testUnsupported: 'Unsupported',
        testProbe: 'Probe available',
        testConfirmation: 'Confirmation required',
        required: 'Required',
        optional: 'Optional',
        missingFields: 'Missing fields',
        unavailableReason: 'Reason',
        status: 'Status',
        endpoint: 'Endpoint',
        endpointConfigured: 'Endpoint configured; its saved value is not displayed.',
        endpointNotConfigured: 'Endpoint has not been configured.',
        definitions: 'Provider types',
        sectionHint: 'Every editable field is supplied by the current build capability manifest.',
        credentialConfigured: 'Configured',
        credentialMissing: 'Not configured',
        secretPlaceholder: 'Enter a new value (saved value is not displayed)',
        endpointPlaceholder: 'Enter a new configuration value',
      }

export const getMediaCatalogCopy = (language: InterfaceLanguage): MediaCatalogCopy =>
  language === 'zh'
    ? {
        ...getLegacyMediaCatalogCopy(language),
        providers: '供应商',
        moreModelFilters: '更多筛选',
        clearModelFilters: '清除筛选',
        goToProviderSettings: '前往供应商配置',
        noAddedModels: '尚未添加模型',
        noMatchingModels: '没有符合筛选条件的模型',
        viewModelDetails: '查看模型详情',
        providerNameHint: '为此服务设置一个便于识别的名称。',
        modelIdHint: '填写此服务提供的完整模型 ID。',
        cancelChanges: '取消更改',
        connectionSettings: '连接设置',
        requiredHint: '填写必填项后即可保存连接。',
        savedKeyHint: '已配置，留空保持不变。眼睛仅显示本次输入。',
        enterRequired: (label) => `请填写${label}。`,
        officialProviders: '官方供应商',
        thirdPartyProviders: '第三方 / 自定义',
        newConfiguration: '新增配置',
        interfaceType: '接口类型',
        unsavedConnection: '请先保存连接修改，再拉取或添加模型。',
        thirdPartyHint:
          '按所选协议连接第三方服务；统一视频支持已适配的 Seedance、H3 和 Wan。目录可见与生成权限分别验证。',
        saveName: '保存名称',
        providerEnabled: '已启用',
        customProvider: 'OpenAI / 自定义兼容服务',
        searchProviders: '搜索供应商或已添加模型',
        moreOptions: '更多选项',
        showDraft: '显示本次输入',
        hideDraft: '隐藏本次输入',
        resetUrl: '恢复官方地址',
        addSelected: '添加所选模型',
        selectFiltered: '选择当前筛选结果',
        alreadyAdded: '已添加',
        onlyAddable: '只看可添加项',
        previewHint: '拉取仅获取目录，不会自动添加；取消不会修改已有模型。',
        manualTemplate: '模型协议',
        reviewedModel: '自动匹配已适配模型',
        compatibleText: '按文本模型添加（基础兼容，未验证）',
        compatibleTextUnverified: '文本兼容 · 未验证',
        compatibleTextVerified: '文本兼容 · 文本协议执行已验证',
        textExecutionProtocol: '有效文本协议',
        textExecutionRecent: '当前配置最近执行',
        textExecutionStates: {
          unverified: '未验证',
          succeeded: '文本协议执行成功',
          failed: '执行失败',
          unknown: '结果未知',
          cancelled: '已取消',
        },
        modelDisplayName: '显示名称（可选）',
        canvasOnly: '用于画布',
        noDefault: '暂无可用模型',
        removeProviderWarning: (count) => `将删除此供应商及其 ${count} 个模型，并清除相关默认选择。`,
        providerHint: '管理供应商配置、凭据状态和模型同步。',
        modelManagement: '模型管理',
        modelHint: '每类自动选择第一个可用模型，手动指定的模型优先。',
        providerConfigurations: '供应商配置',
        addProvider: '添加供应商',
        editProvider: '编辑供应商',
        cancelEdit: '取消',
        saveProvider: '保存供应商',
        providerGroup: '厂商分组',
        providerName: '配置名称',
        providerUrl: 'API 地址',
        apiKey: 'API 密钥',
        providerAutoName: '连接名称由 HoodMagic 自动生成。',
        discoveredModelCount: (count) => `已添加 ${count} 个模型`,
        enableProvider: '启用供应商',
        disableProvider: '停用供应商',
        removeProvider: '移除供应商',
        testProvider: '测试',
        syncModels: '拉取模型',
        modelsSynced: '模型已同步',
        noProviders: '还没有供应商配置。',
        modelFilters: '筛选模型',
        modelFiltersHint: '只有状态为“可用”的已启用模型可以设置为默认模型。',
        mediaType: '媒体类型',
        allMediaTypes: '全部媒体类型',
        allProviders: '全部供应商',
        supportStatus: '支持状态',
        allStatuses: '全部状态',
        searchModels: '搜索模型',
        modelList: '模型列表',
        noModels: '没有匹配的模型。',
        enableModel: '启用模型',
        disableModel: '停用模型',
        removeModel: '删除模型',
        modelRemoved: '模型已删除',
        restoreModel: '恢复模型',
        selectModels: '选择模型',
        selectedModels: (count) => `已选择 ${count} 个模型`,
        enableSelectedModels: '批量启用',
        disableSelectedModels: '批量停用',
        deleteSelectedModels: '批量删除',
        modelLifecycle: '目录状态',
        modelSource: '目录来源',
        modelSupport: '支持状态',
        candidateActivationUnavailable: '尚未适配；兼容文本服务可明确选择基础文本协议。',
        addModel: '添加模型',
        addModelHint:
          '填写完整模型 ID。已适配模型自动匹配；未知兼容文本模型需明确选择基础文本协议。新添加模型默认启用，生成能力仍以已实现协议为准。',
        modelId: '上游模型 ID',
        setDefaultModel: '设为默认模型',
        defaultModel: '默认模型',
        defaultModelKinds: { text: '文本', image: '图片', video: '视频', audio: '音频', music: '音乐' },
        refresh: '刷新',
        loading: '正在加载供应商配置…',
        loadFailed: '供应商配置加载失败，请重试。',
        bridgeUnavailable: '供应商设置桥接版本不匹配，请完整重启应用后重试。',
        saved: '已保存',
        operationFailed: '操作失败，请检查输入后重试。',
        operationTimedOut: '操作等待超时，请刷新确认配置状态后重试。',
        openNetworkSettings: '打开网络设置',
        retry: '重试',
        selectOption: '请选择',
        keepExistingValue: '留空以保留已配置值',
        lastSynced: '最近同步',
        notSynced: '尚未同步',
        mediaKinds: { text: '文本', image: '图片', video: '视频', audio: '音频' },
        audioKinds: { speech: '语音生成', sound: '语音生成（旧版）', music: '音乐生成', video_to_sound: '视频转音效', text_to_sound: '文本转音效' },
        unclassifiedMediaKind: '未分类',
        credentialStates: { missing: '未配置', configured: '已配置', unavailable: '不可用' },
        modelAvailability: {
          available: '可用',
          missing_configuration: '缺少配置',
          not_supported: '当前版本未适配',
          withdrawn: '供应商已下架',
          disabled: '已停用',
          retired: '历史协议已退役',
        },
        syncStates: { succeeded: '同步完成', partial: '部分完成', failed: '同步失败' },
        modelLifecycles: { candidate: '候选', managed: '已管理', removed: '已移除' },
        modelSources: { remote: '远程目录', builtin: '内置目录', hybrid: '混合目录', manual: '手动添加' },
        modelSupportStates: { supported: '已适配 · 权限未验证', unsupported: '未适配', unclassified: '未分类' },
      }
    : {
        ...getLegacyMediaCatalogCopy(language),
        providers: 'Providers',
        moreModelFilters: 'More filters',
        clearModelFilters: 'Clear filters',
        goToProviderSettings: 'Go to providers',
        noAddedModels: 'No models added',
        noMatchingModels: 'No matching models',
        viewModelDetails: 'View model details',
        providerNameHint: 'Choose a recognizable name for this service.',
        modelIdHint: 'Enter the full model ID provided by this service.',
        cancelChanges: 'Discard changes',
        connectionSettings: 'Connection settings',
        requiredHint: 'Complete the required fields to save this connection.',
        savedKeyHint: 'Configured. Leave blank to keep it; reveal shows only your new input.',
        enterRequired: (label) => `Enter ${label}.`,
        officialProviders: 'Official providers',
        thirdPartyProviders: 'Third-party / Custom',
        newConfiguration: 'New configuration',
        interfaceType: 'Interface type',
        unsavedConnection: 'Save connection changes before fetching or adding models.',
        thirdPartyHint:
          'Connect using the selected protocol. Unified video supports integrated Seedance, H3 and Wan models. Catalog visibility and generation access are verified separately.',
        saveName: 'Save name',
        providerEnabled: 'Enabled',
        customProvider: 'OpenAI / Custom compatible service',
        searchProviders: 'Search providers or added models',
        moreOptions: 'More options',
        showDraft: 'Show current input',
        hideDraft: 'Hide current input',
        resetUrl: 'Restore official URL',
        addSelected: 'Add selected models',
        selectFiltered: 'Select filtered results',
        alreadyAdded: 'Added',
        onlyAddable: 'Only addable models',
        previewHint: 'Fetching only previews the catalog. Cancel keeps your models unchanged.',
        manualTemplate: 'Model protocol',
        reviewedModel: 'Match a reviewed model automatically',
        compatibleText: 'Add as a text model (basic compatibility, unverified)',
        compatibleTextUnverified: 'Text compatible · unverified',
        compatibleTextVerified: 'Text compatible · text protocol execution verified',
        textExecutionProtocol: 'Effective text protocol',
        textExecutionRecent: 'Latest execution for current settings',
        textExecutionStates: {
          unverified: 'Unverified',
          succeeded: 'Text protocol execution succeeded',
          failed: 'Execution failed',
          unknown: 'Result unknown',
          cancelled: 'Cancelled',
        },
        modelDisplayName: 'Display name (optional)',
        canvasOnly: 'Canvas only',
        noDefault: 'No available model',
        removeProviderWarning: (count) =>
          `Remove this provider and its ${count} models, including their default selections.`,
        providerHint: 'Manage provider configurations, credential status, and model synchronization.',
        modelManagement: 'Model management',
        modelHint: 'Each type uses the first available model unless you choose one.',
        providerConfigurations: 'Provider configurations',
        addProvider: 'Add provider',
        editProvider: 'Edit provider',
        cancelEdit: 'Cancel',
        saveProvider: 'Save provider',
        providerGroup: 'Vendor group',
        providerName: 'Configuration name',
        providerUrl: 'API URL',
        apiKey: 'API key',
        providerAutoName: 'HoodMagic assigns the connection name automatically.',
        discoveredModelCount: (count) => `${count} added models`,
        enableProvider: 'Enable provider',
        disableProvider: 'Disable provider',
        removeProvider: 'Remove provider',
        testProvider: 'Test',
        syncModels: 'Fetch models',
        modelsSynced: 'Models synced',
        noProviders: 'No provider configurations yet.',
        modelFilters: 'Filter models',
        modelFiltersHint: 'Only enabled models with Available status can become defaults.',
        mediaType: 'Media type',
        allMediaTypes: 'All media types',
        allProviders: 'All providers',
        supportStatus: 'Support status',
        allStatuses: 'All statuses',
        searchModels: 'Search models',
        modelList: 'Models',
        noModels: 'No matching models.',
        enableModel: 'Enable model',
        disableModel: 'Disable model',
        removeModel: 'Delete model',
        modelRemoved: 'Model deleted',
        restoreModel: 'Restore model',
        selectModels: 'Select models',
        selectedModels: (count) => `${count} models selected`,
        enableSelectedModels: 'Enable selected',
        disableSelectedModels: 'Disable selected',
        deleteSelectedModels: 'Delete selected',
        modelLifecycle: 'Catalog state',
        modelSource: 'Catalog source',
        modelSupport: 'Support state',
        candidateActivationUnavailable:
          'Not adapted. A compatible text service may explicitly use the basic text protocol.',
        addModel: 'Add model',
        addModelHint:
          'Only upstream model IDs reviewed by Main and connected to a runtime can be added. New models stay disabled.',
        modelId: 'Upstream model ID',
        setDefaultModel: 'Set as default model',
        defaultModel: 'Default model',
        defaultModelKinds: { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio', music: 'Music' },
        refresh: 'Refresh',
        loading: 'Loading provider configuration…',
        loadFailed: 'Provider configuration could not be loaded. Try again.',
        bridgeUnavailable:
          'The provider settings bridge version does not match. Restart the application completely and try again.',
        saved: 'Saved',
        operationFailed: 'The operation failed. Check the input and try again.',
        operationTimedOut: 'The operation timed out. Refresh to check the configuration before retrying.',
        openNetworkSettings: 'Open network settings',
        retry: 'Retry',
        selectOption: 'Select an option',
        keepExistingValue: 'Leave blank to keep the configured value',
        lastSynced: 'Last synced',
        notSynced: 'Not synced yet',
        mediaKinds: { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio' },
        audioKinds: { speech: 'Speech generation', sound: 'Legacy speech', music: 'Music generation', video_to_sound: 'Video to sound', text_to_sound: 'Text to sound' },
        unclassifiedMediaKind: 'Unclassified',
        credentialStates: { missing: 'Not configured', configured: 'Configured', unavailable: 'Unavailable' },
        modelAvailability: {
          available: 'Available',
          missing_configuration: 'Missing configuration',
          not_supported: 'Not adapted in this version',
          withdrawn: 'Withdrawn by provider',
          disabled: 'Disabled',
          retired: 'Retired historical protocol',
        },
        syncStates: { succeeded: 'Sync complete', partial: 'Sync partially complete', failed: 'Sync failed' },
        modelLifecycles: { candidate: 'Candidate', managed: 'Managed', removed: 'Removed' },
        modelSources: {
          remote: 'Remote catalog',
          builtin: 'Built-in catalog',
          hybrid: 'Hybrid catalog',
          manual: 'Manual',
        },
        modelSupportStates: {
          supported: 'Adapted · access not verified',
          unsupported: 'Not adapted',
          unclassified: 'Unclassified',
        },
      }
