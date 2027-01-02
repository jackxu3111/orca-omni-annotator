import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildCssSelector, sanitizeCssText, sanitizeHtmlMarkup } from '../shared/html-sanitize.ts'

test('HTML reconstructs passive markup without executable content or navigation', () => {
  const page = sanitizeHtmlMarkup(`<!doctype html><head><title>A &amp; B</title>
    <base href="//evil"><meta http-equiv="refresh" content="0;url=//evil">
    <script type="module">alert(1)</script></head>
    <body class="wrap" onload="bad()" style="color:red;background:url(//evil)">
    <iframe srcdoc="<script>bad()</script>">hidden</iframe>
    <img onerror=bad() srcset="evil 2x"><svg onload=bad()><path d="M0 0"/></svg>
    <a href="jav&#x61;script:bad()" ping="//evil">hello</a>
    <object data="evil">hidden</object><embed src="evil"><input formaction="evil">
    <a href="vbscript:bad()">world</a><script src="//evil"></script></body>`)
  assert.equal(page.title, 'A & B')
  assert.equal(page.bodyClass, 'wrap')
  assert.equal(page.bodyStyle, 'color:red;background:none')
  assert.equal(page.strippedScripts, 2)
  assert.equal(page.blockedExternalCount, 1)
  assert.doesNotMatch(page.bodyHtml, /evil|bad|hidden|script|iframe|object|embed|href|onerror|onload|ping|srcset|formaction/i)
  assert.match(page.bodyHtml, /<svg><path d="M0 0"\/><\/svg>/)
  assert.match(page.bodyHtml, /<a>hello<\/a>/)
})

test('CSS blocks imports, remote and relative resources, and legacy execution', () => {
  const result = sanitizeCssText(`@import url("https://example.org/site.css");
    a{background:url(https://example.org/a), url(//cdn/b),url('../c');filter:url(#blur)}
    b{background:url(data:image/png;base64,AA==);width:expression(alert(1));behavior:bad;-moz-binding:bad}`)
  assert.equal(result.blockedExternalCount, 4)
  assert.doesNotMatch(result.css, /import|https?|cdn|\.\.\/|expression|behavior|binding/i)
  assert.match(result.css, /data:image\/png;base64,AA==/)
  assert.match(result.css, /#blur/)
})

test('CSS rejects indirect fetches and malformed or obfuscated URL tokens', () => {
  for (const css of [String.raw`a{background:u\72l(https://evil)}`, 'a{background:image-set("evil" 1x)}',
    'a{background:u/**/rl(evil)}', 'a{background:url(evil', '@im/**/port "evil";']) {
    const result = sanitizeCssText(css)
    assert.doesNotMatch(result.css, /evil/)
    assert.ok(result.blockedExternalCount > 0)
  }
})

test('HTML fragments preserve safe links and embedded images with offline placeholders', () => {
  const page = sanitizeHtmlMarkup(`<head><link rel="stylesheet" href="site.css"><style>.ok{color:red}</style></head>
    <a href="https://example.org/?a=1&amp;b=2">url</a><a href="mailto:a@b.com">mail</a><a href="#hero">go</a>
    <a data-external-href="javascript:bad()">fake</a>
    <img src="photo.png" alt="photo"><img src="data:image/png;base64,AA==">
    <p style="background:url(&quot;https://evil&quot;)">text</p><style>p{background:url(/a)}</style>`)
  assert.equal(page.blockedExternalCount, 4)
  assert.deepEqual(page.styles, ['.ok{color:red}', 'p{background:none}'])
  assert.match(page.bodyHtml, /data-external-href="https:\/\/example.org\/\?a=1&amp;b=2"/)
  assert.match(page.bodyHtml, /data-external-href="mailto:a@b.com"/)
  assert.match(page.bodyHtml, /data-external-href="#hero"/)
  assert.match(page.bodyHtml, /data-omni-blocked-src="true"/)
  assert.match(page.bodyHtml, /src="data:image\/png;base64,AA=="/)
  assert.doesNotMatch(page.bodyHtml, / href=|javascript|photo.png|evil|<style|<link/)
})

test('selectors stop at an ID, escape punctuation, limit classes and disambiguate siblings', () => {
  assert.equal(buildCssSelector([
    { tag: 'BUTTON', classes: ['css-ad2231', 'deadbeef', 'cta', 'primary', 'large'], nthOfType: 2, siblingCount: 3 },
    { tag: 'section', id: 'hero' }, { tag: 'main' }
  ]), 'section#hero > button.cta.primary:nth-of-type(2)')
  assert.equal(buildCssSelector([{ tag: 'p', id: 'a:b' }]), 'p#a\\3a b')
  assert.equal(buildCssSelector(['em', 'p', 'div', 'aside', 'main'].map(tag => ({ tag }))), 'aside > div > p > em')
})
