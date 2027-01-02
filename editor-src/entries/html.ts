import { HtmlAdapter } from '../adapters/html'
import { mountEditorShell } from '../core/shell'

mountEditorShell({
  adapter: new HtmlAdapter(),
  loadingLabel: '正在安全预览 HTML 页面…',
  errorLabel: '无法解析 HTML 文件'
})
