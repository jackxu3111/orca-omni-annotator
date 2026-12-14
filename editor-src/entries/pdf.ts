import { PdfAdapter } from '../adapters/pdf'
import { mountEditorShell } from '../core/shell'

mountEditorShell({
  adapter: new PdfAdapter(),
  loadingLabel: '正在解析 PDF 文档…',
  errorLabel: '无法打开此 PDF 文件，请确认未加密且格式正确'
})
