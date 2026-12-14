import { MarkdownAdapter } from '../adapters/markdown'
import { mountEditorShell } from '../core/shell'

mountEditorShell({
  adapter: new MarkdownAdapter(),
  loadingLabel: '正在渲染 Markdown…',
  errorLabel: '无法加载 Markdown 文件'
})
