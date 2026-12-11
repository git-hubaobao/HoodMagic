import type { LocaleShape } from '../localeSchema'

export const zhAssetLibraryCopy = {
  library: {
    local: { label: '本地素材', title: '本地素材', description: '', action: '上传' },
    public_url: {
      label: '云端素材',
      title: '云端素材',
      description: '将本地素材转成 URL',
      action: '上传',
    },
    virtual_human: {
      label: '虚拟人像资产库',
      title: '虚拟人像资产库',
      description: '',
      action: '上传',
    },
    ungrouped: '未分组',
    loadIssueSources: {
      'local-directory': '本地目录',
      'public-directory': '已登记的远端目录',
      'portrait-list': '火山人像服务',
      'portrait-groups': '火山人像分组',
    },
    loadIssue: '{source}：{message}',
    checkAgain: '重新检查',
    chooseFile: '选择文件',
    useAsReference: '用作参考图',
    chatRequired: '请先打开一个聊天任务',
    referenceAdded: '本地图片已添加为图生图参考素材。',
    imported: '本地素材已导入。',
    project: '工作区：default',
  },
} as const

export const enAssetLibraryCopy = {
  library: {
    local: { label: 'Local assets', title: 'Local assets', description: '', action: 'Upload' },
    public_url: {
      label: 'Cloud assets',
      title: 'Cloud assets',
      description: 'Convert local media to a URL',
      action: 'Upload',
    },
    virtual_human: {
      label: 'Virtual human asset library',
      title: 'Virtual human asset library',
      description: '',
      action: 'Upload',
    },
    ungrouped: 'Ungrouped',
    loadIssueSources: {
      'local-directory': 'Local directory',
      'public-directory': 'Registered remote directory',
      'portrait-list': 'Portrait service',
      'portrait-groups': 'Portrait groups',
    },
    loadIssue: '{source}: {message}',
    checkAgain: 'Check again',
    chooseFile: 'Choose files',
    useAsReference: 'Use as reference',
    chatRequired: 'Open a chat task first',
    referenceAdded: 'Local image added as an image-generation reference.',
    imported: 'Local assets imported.',
    project: 'Workspace: default',
  },
} satisfies LocaleShape<typeof zhAssetLibraryCopy>
