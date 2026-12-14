import type { AnnotationPromptInput, Geometry, Size } from './types'

const percent = (n: number, total: number) => Number((n * 100 / total).toFixed(2)) + '%'

export function coordinates(shape: Geometry, size: Size): string {
  const { x, y } = shape
  const px = percent(x, size.width), py = percent(y, size.height)
  if (shape.kind === 'pin') return `x=${x}, y=${y} (${px}, ${py})`
  const { w, h } = shape
  return `x=${x}, y=${y}, w=${w}, h=${h} (${px}–${percent(x + w, size.width)}, ${py}–${percent(y + h, size.height)})`
}

export function formatAnnotationPrompt(input: AnnotationPromptInput) {
  const lines = [
    '请先查看批注 PNG，按图中 #1、#2 等编号定位区域，再结合以下批注处理。坐标以原图左上角为原点。',
    '',
    ...(input.filePath ? ['- 原图路径：' + input.filePath] : []),
    `- 原图尺寸：${input.width} × ${input.height} px`,
    '- 批注 PNG：' + input.annotatedImagePath
  ]
  if (input.globalNote.trim()) lines.push('', '### 全局说明', '', input.globalNote.trim())
  lines.push('', '### 区域批注', '')
  if (!input.items.length) lines.push('无区域批注。')
  input.items.forEach((item, i) => {
    const n = i + 1
    lines.push(`${n}. [#${n} ${item.kind === 'box' ? 'Box' : 'Pin'}] ${coordinates(item, input)}`)
    const indent = ' '.repeat(String(n).length + 2)
    const comments = item.comments.length ? item.comments.map(c => c.text) : ['（未填写文字说明，请查看图示区域）']
    for (const comment of comments) lines.push(indent + '- ' + comment.replace(/\n/g, '\n' + indent + '  '))
  })
  return lines.join('\n')
}
