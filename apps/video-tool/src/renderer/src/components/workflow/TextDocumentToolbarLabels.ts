export type TextDocumentToolbarLabels = Readonly<{
  bold: string
  copy: string
  exportMarkdown: string
  exportText: string
  fullscreen: string
  heading1: string
  heading2: string
  heading3: string
  italic: string
  link: string
  orderedList: string
  paragraph: string
  quote: string
  save: string
  toolbar: string
  unorderedList: string
}>

export const labelsFor = (language: 'en' | 'zh'): TextDocumentToolbarLabels =>
  language === 'zh'
    ? {
        bold: '粗体',
        copy: '复制',
        exportMarkdown: '导出 Markdown',
        exportText: '导出 TXT',
        fullscreen: '全屏编辑',
        heading1: '标题 1',
        heading2: '标题 2',
        heading3: '标题 3',
        italic: '斜体',
        link: '链接',
        orderedList: '有序列表',
        paragraph: '段落',
        quote: '引用',
        save: '保存到文案素材库',
        toolbar: '文本排版工具',
        unorderedList: '无序列表',
      }
    : {
        bold: 'Bold',
        copy: 'Copy',
        exportMarkdown: 'Export Markdown',
        exportText: 'Export TXT',
        fullscreen: 'Fullscreen edit',
        heading1: 'Heading 1',
        heading2: 'Heading 2',
        heading3: 'Heading 3',
        italic: 'Italic',
        link: 'Link',
        orderedList: 'Ordered list',
        paragraph: 'Paragraph',
        quote: 'Quote',
        save: 'Save to text library',
        toolbar: 'Text formatting',
        unorderedList: 'Unordered list',
      }
