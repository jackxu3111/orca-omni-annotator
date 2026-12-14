import { DocxAdapter } from '../adapters/docx'
import { mountEditorShell } from '../core/shell'

mountEditorShell({
  adapter: new DocxAdapter(),
  loadingLabel: '正在渲染 Word 文档…',
  errorLabel: '无法打开此 .docx 文档，请确认文件未加密且未损坏'
})
