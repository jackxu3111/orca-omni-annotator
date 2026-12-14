import { renderAsync } from 'docx-preview'
import type { DocumentSource } from '../core/sync'
import { ArchiveRejectedError, validateAndExtractOoxmlZip } from './ooxml-zip'
import { OfficeAdapter } from './office'

function sanitize(wrap: HTMLElement) {
  wrap.querySelectorAll(
    'script,iframe,object,embed,form,input,button,textarea,select,link,meta,base,foreignObject,animate,set'
  ).forEach(node => node.remove())
  const unsafeCss = /@import|url\((?!\s*['"]?(?:data:|#))|\\[0-9a-f]{1,6}/i
  for (const node of Array.from(wrap.querySelectorAll('*'))) {
    if (node.localName === 'style' && unsafeCss.test(node.textContent || '')) {
      node.remove()
      continue
    }
    const link = node.localName === 'a'
    const href = link ? node.getAttribute('href')?.trim() : undefined
    for (const attr of Array.from(node.attributes)) {
      if (/^on|^src(set|doc)$|^ping$|^target$/i.test(attr.name) ||
          (/^(src|href)$/i.test(attr.localName) && (link || !/^data:|^#/.test(attr.value))) ||
          (attr.name === 'style' && unsafeCss.test(attr.value))) {
        node.removeAttributeNode(attr)
      }
    }
    if (!href || !/^(https?:|mailto:|#)/i.test(href)) continue
    node.setAttribute('role', 'link')
    node.setAttribute('tabindex', '0')
    node.setAttribute('title', href)
    if (node instanceof HTMLElement) node.style.cursor = 'pointer'
    const open = () => {
      if (href.startsWith('#')) {
        const id = href.slice(1)
        if (id) wrap.querySelector('#' + CSS.escape(id))?.scrollIntoView({ block: 'start' })
      } else {
        void orca.shell?.openExternal(href).catch(() => {})
      }
    }
    node.addEventListener('click', event => {
      event.preventDefault()
      if (window.getSelection()?.isCollapsed !== false) open()
    })
    node.addEventListener('keydown', event => {
      if ((event as KeyboardEvent).key === 'Enter') open()
    })
  }
}

export class DocxAdapter extends OfficeAdapter {
  readonly docKind = 'docx' as const
  readonly extensions = ['.docx']

  protected async renderBuiltin(source: DocumentSource, wrap: HTMLElement) {
    if (!validateAndExtractOoxmlZip(new Uint8Array(source.bytes))['word/document.xml']) {
      throw new ArchiveRejectedError('unsupported')
    }
    // Keep preview nodes detached until all active content and navigation have been sanitized.
    await renderAsync(source.bytes, wrap, undefined, {
      className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: true,
      renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true,
      renderAltChunks: false, useBase64URL: true
    })
    sanitize(wrap)
    await Promise.all(Array.from(wrap.querySelectorAll('img'), img => img.decode().catch(() => {})))
    const pages = Array.from(wrap.querySelectorAll<HTMLElement>('section.docx'))
    const fallback = wrap.querySelector<HTMLElement>('.docx-wrapper')
    return !pages.length && fallback ? [fallback] : pages
  }
}
