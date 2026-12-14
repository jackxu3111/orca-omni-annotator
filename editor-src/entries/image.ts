import { ImageAdapter } from '../adapters/image'
import { mountEditorShell } from '../core/shell'

const adapter = new ImageAdapter()
mountEditorShell({
  adapter,
  loadingLabel: '正在读取图片…',
  errorLabel: '无法读取图片，请检查文件格式',
  onEarlyBytes: (bytes, fileType) => adapter.preload(bytes, fileType)
})
