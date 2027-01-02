import { SpreadsheetAdapter } from '../adapters/spreadsheet'
import { mountEditorShell } from '../core/shell'

mountEditorShell({
  adapter: new SpreadsheetAdapter(),
  loadingLabel: '正在解析电子表格…',
  errorLabel: '无法读取电子表格，请检查 .xlsx / .csv / .tsv 格式'
})
