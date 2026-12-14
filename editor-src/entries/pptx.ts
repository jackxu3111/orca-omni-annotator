import { PptxAdapter } from '../adapters/pptx'
import { mountEditorShell } from '../core/shell'

mountEditorShell({
  adapter: new PptxAdapter(),
  loadingLabel: '正在解析演示文稿…',
  errorLabel: '无法打开此 .pptx 演示文稿，请确认文件未加密且未损坏'
})
