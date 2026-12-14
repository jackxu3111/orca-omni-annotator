export const styles = `
* { box-sizing:border-box }
[hidden] { display:none !important }
:root {
  --line:1px solid var(--orca-border);
  --round:clamp(4px,var(--orca-radius),9px);
  --dim:var(--orca-muted-foreground);
  --wash:color-mix(in srgb,var(--orca-primary) 8%,transparent);
  --mono:var(--orca-font-mono),monospace;
  --focus:color-mix(in srgb,var(--orca-ring) 68%,var(--orca-foreground));
}
html.dark { color-scheme:dark }
html.light { color-scheme:light }
body {
  margin:0; height:100vh; overflow:hidden; display:flex; flex-direction:column;
  font:12px/1.5 var(--orca-font-sans),system-ui,sans-serif; color:var(--orca-foreground);
  background:var(--orca-background); user-select:none;
}
button,textarea,input { font:inherit; color:inherit }
button {
  cursor:pointer; background:transparent; border:none; border-radius:var(--round); padding:0 6px;
  height:28px; display:inline-flex; gap:5px; align-items:center; justify-content:center; white-space:nowrap; flex:none;
}
button:enabled:hover,summary:hover { color:var(--orca-accent-foreground); background:var(--orca-accent) }
button:enabled:active { transform:translateY(1px) }
button:disabled { opacity:.35; cursor:default }
button[aria-pressed=true] { background:var(--orca-secondary); color:var(--orca-secondary-foreground); box-shadow:inset 0 0 0 1px var(--orca-border) }
button.danger:enabled:hover,.comment-tools button:last-child:hover { color:var(--orca-destructive-foreground); background:var(--orca-destructive) }
:focus-visible { outline:2px solid var(--orca-ring); outline-offset:-2px }
:where(.toolbar,.find-bar,.banner,aside,.popover,.manual) svg { width:16px; height:16px; flex:none; stroke:currentColor; stroke-width:1.8; stroke-linejoin:round; stroke-linecap:round; fill:none }
.toolbar,.group,header,.banner,.edit-buttons,.popover label,.message,.find-bar,.page-nav { display:flex; align-items:center }
/* The selection button sits above the scroll area inside .stage. The remaining
   floating surfaces are body children, above main and the toolbar in either dock. */
.toolbar,.find-bar,.banner { z-index:1 }
.omni-selection-pill { z-index:900 }
.popover { z-index:1000 }
.manual { z-index:1100 }
.toast { z-index:1200 }
.toolbar {
  flex:none; height:43px; gap:8px; padding:0 10px; border-bottom:var(--line);
  background:var(--orca-card); color:var(--orca-card-foreground); overflow:auto hidden; scrollbar-width:none;
}
.group { flex:none; gap:2px }
.group + .group { padding-left:8px; border-left:var(--line) }
.tools button[aria-pressed=true],.send,.edit-buttons button:last-child {
  background:var(--orca-primary); color:var(--orca-primary-foreground); box-shadow:none;
}
.send { margin-left:4px; padding:0 7px; font-size:11px; font-weight:650 }
.send span { display:grid; place-items:center; border-radius:8px; min-width:16px; padding-inline:3px; background:color-mix(in srgb,currentColor 16%,transparent) }
.send:enabled:hover,.edit-buttons button:last-child:hover { background:var(--orca-primary); color:var(--orca-primary-foreground); filter:brightness(1.12) }
.zoom button { font:11px var(--mono); font-variant-numeric:tabular-nums }
.zoom .percent { min-width:49px; border-radius:16px; height:24px; background:var(--orca-muted) }
.page-nav { gap:2px }
.page-nav input {
  width:42px; height:24px; text-align:center; border:1px solid var(--orca-input);
  border-radius:var(--round); background:var(--orca-background); font:11px var(--mono); padding:0 3px;
}
.page-nav span { font:11px var(--mono); color:var(--dim); padding-inline:3px }
.status { margin:0 6px; display:flex; flex:1; min-width:0; gap:9px; align-items:center; justify-content:center; overflow:hidden; white-space:nowrap }
.status span,.target-label,.coord,h4 { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.status small { font-size:11px; color:var(--dim); flex:none }
.actions { margin-left:auto }
.banner { flex:none; gap:8px; justify-content:center; flex-wrap:wrap; padding:6px; border-bottom:var(--line); background:var(--wash) }
.banner button { border:var(--line); background:var(--orca-card); color:var(--orca-card-foreground) }
.find-bar {
  flex:none; gap:6px; padding:5px 10px; border-bottom:var(--line);
  background:var(--orca-card); color:var(--orca-card-foreground);
}
.find-bar input {
  width:240px; max-width:45vw; height:26px; padding:0 8px;
  border:1px solid var(--orca-input); border-radius:var(--round); background:var(--orca-background);
}
.find-count { font:11px var(--mono); color:var(--dim); min-width:44px }
main { display:flex; flex:1; min-height:0; position:relative; isolation:isolate; z-index:0 }
main[data-dock=bottom] { flex-direction:column }
.stage {
  isolation:isolate; z-index:0;
  position:relative; flex:1; min-width:0; min-height:0; overflow:hidden; background-color:var(--orca-background);
  background-image:radial-gradient(color-mix(in srgb,var(--dim) 18%,transparent) .75px,transparent .9px);
  background-size:16px 16px;
}
.stage > canvas,.doc-scroll { position:relative; z-index:0 }
.stage > canvas { display:block; width:100%; height:100%; touch-action:none; outline:none }
/* While SendMenu is open, the stage receives the dismissing press before any
   canvas, badge or link can capture it. Toolbar and sidebar remain interactive. */
body:has(> .popover:not([hidden])) .stage::after { content:''; position:absolute; inset:0; z-index:1 }
body:has(> .popover:not([hidden])) .omni-selection-pill { display:none }
.doc-scroll {
  isolation:isolate;
  width:100%; height:100%; overflow:auto; padding:20px; outline:none;
  display:flex; flex-direction:column; align-items:center; gap:18px;
  scrollbar-width:thin;
}
/* Keep renderer z-indices page-local, including the DOCX fallback wrapper. */
.doc-page,.pptx-slide,.docx-builtin-wrap .docx-wrapper,.docx-builtin-wrap section.docx { isolation:isolate }
.doc-page {
  position:relative; flex:none; background:#fff; color:#111;
  box-shadow:0 1px 4px rgba(0,0,0,.18), 0 0 0 1px rgba(0,0,0,.08);
  border-radius:3px; overflow:hidden;
}
.doc-page.md-page {
  background:var(--orca-card); color:var(--orca-card-foreground);
  box-shadow:0 1px 4px color-mix(in srgb,var(--orca-foreground) 8%,transparent), 0 0 0 1px var(--orca-border);
  border-radius:var(--round);
}
.doc-page canvas.pdf-page-canvas { display:block; width:100%; height:100%; pointer-events:none }
.page-chip {
  position:absolute; top:6px; right:6px; z-index:20; padding:1px 6px;
  font:10px var(--mono); border-radius:4px; background:rgba(25,26,33,.72); color:#fff; pointer-events:none;
}
.omni-overlay-host,.omni-overlay-layer { position:absolute; inset:0; pointer-events:none }
.omni-overlay-host { z-index:50 }
.omni-text-highlights { position:absolute; inset:0; pointer-events:none }
.omni-text-rect {
  position:absolute; background:rgba(255,189,50,.28); border-bottom:1.5px solid #ffbd32;
  border-radius:2px; pointer-events:auto; cursor:pointer; transition:background .12s;
}
.omni-text-group.active .omni-text-rect,.omni-text-group.selected .omni-text-rect {
  background:rgba(84,225,255,.3); border-bottom-color:#54e1ff;
}
.omni-text-badge {
  position:absolute; right:-2px; top:-16px; height:16px; min-width:20px; padding:0 4px;
  font:600 10px/16px system-ui,sans-serif; border-radius:4px;
  background:#ffbd32; color:#191a21; box-shadow:0 1px 3px rgba(0,0,0,.35);
  pointer-events:auto; cursor:pointer; z-index:6;
}
.omni-text-group.active .omni-text-badge,.omni-text-group.selected .omni-text-badge { background:#54e1ff }
.omni-visual-canvas { position:absolute; inset:0; width:100%; height:100%; touch-action:none }
.omni-visual-hits { position:absolute; inset:0; pointer-events:none }
.omni-visual-badge-hit {
  position:absolute; padding:0; margin:0; height:auto; background:transparent;
  border:none; cursor:pointer; pointer-events:auto;
}
.omni-visual-badge-hit:hover { background:rgba(84,225,255,.15) }
.omni-selection-pill {
  position:fixed; height:30px; padding:0 11px; border-radius:999px;
  background:var(--orca-primary); color:var(--orca-primary-foreground);
  box-shadow:0 6px 20px rgba(0,0,0,.28); font-size:12px; font-weight:600;
  border:1px solid color-mix(in srgb,#fff 20%,transparent);
}
.omni-selection-pill:hover { filter:brightness(1.1) }

/* TextLayer for pdf.js */
.textLayer {
  position:absolute; inset:0; overflow:clip; opacity:1; line-height:1;
  text-align:initial; transform-origin:0 0; z-index:2; user-select:text;
  -webkit-text-size-adjust:none; text-size-adjust:none;
}
.textLayer :is(span,br) {
  color:transparent; position:absolute; white-space:pre; cursor:text; transform-origin:0 0;
}
.textLayer ::selection { background:rgba(84,225,255,.35) }

/* Markdown rendered article */
.md-article {
  width:820px; padding:36px 46px; user-select:text;
  font:14px/1.72 var(--orca-font-sans),system-ui,sans-serif;
  overflow-wrap:anywhere;
}
.md-article h1,.md-article h2,.md-article h3,.md-article h4 {
  margin:1.25em 0 .55em; line-height:1.3; font-weight:650; color:var(--orca-foreground); white-space:normal;
}
.md-article h1 { font-size:1.85em; border-bottom:var(--line); padding-bottom:.3em }
.md-article h2 { font-size:1.45em; border-bottom:var(--line); padding-bottom:.25em }
.md-article h3 { font-size:1.18em }
.md-article p,.md-article ul,.md-article ol,.md-article blockquote,.md-article table,.md-article pre {
  margin:.75em 0;
}
.md-article ul,.md-article ol { padding-left:1.7em }
.md-article blockquote {
  padding:.35em 1em; border-left:3px solid var(--orca-primary);
  background:var(--wash); color:var(--dim); border-radius:0 var(--round) var(--round) 0;
}
.md-article code {
  font:12.5px/1.5 var(--mono); padding:.14em .38em; border-radius:4px;
  background:var(--orca-muted);
}
.md-article pre {
  position:relative; padding:12px 14px; border-radius:var(--round);
  background:var(--orca-muted); border:var(--line); overflow:auto;
}
.md-article pre code { background:none; padding:0; font-size:12.5px; line-height:1.55 }
.md-article table { border-collapse:collapse; width:100%; font-size:13px }
.md-article th,.md-article td { border:var(--line); padding:6px 10px; text-align:left }
.md-article th { background:var(--orca-muted); font-weight:600 }
.md-article a { color:var(--orca-primary); text-decoration:underline; cursor:pointer }
.md-article hr { border:none; border-top:var(--line); margin:1.4em 0 }
.md-article img { max-width:100%; height:auto; border-radius:var(--round) }
.omni-find-hit { background:#fde68a; color:#111; border-radius:2px }
.omni-find-hit.current { background:#f97316; color:#fff }

/* DOCX builtin host */
.docx-builtin-wrap { user-select:text }
.docx-builtin-wrap .docx-wrapper { background:transparent !important; padding:0 !important; display:flex; flex-direction:column; gap:18px; align-items:center }
.docx-builtin-wrap section.docx { position:relative; box-shadow:0 1px 4px rgba(0,0,0,.18), 0 0 0 1px rgba(0,0,0,.08); margin:0 !important; color:#111 }

/* PPTX builtin slide card */
.pptx-slide {
  position:relative; background:#fff; color:#111; user-select:text;
  box-shadow:0 2px 8px rgba(0,0,0,.22), 0 0 0 1px rgba(0,0,0,.08);
  border-radius:4px; overflow:hidden;
}
.pptx-slide-content { position:relative; z-index:0; isolation:isolate }

.loading,.toast { position:absolute; left:50%; transform:translateX(-50%); text-align:center }
.loading { top:46%; color:var(--dim) }
.toast,.popover,.manual {
  background:var(--orca-popover); color:var(--orca-popover-foreground); border:var(--line);
  border-radius:var(--round); box-shadow:0 8px 30px color-mix(in srgb,var(--orca-foreground) 13%,transparent);
}
.toast { bottom:18px; padding:8px 14px; pointer-events:none; max-width:90vw; width:max-content; overflow-wrap:anywhere }
.resizer {
  position:relative; flex:none; width:1px; background:var(--orca-border); cursor:col-resize; z-index:2;
  touch-action:none; transition:background-color .12s;
}
.resizer::before { content:''; position:absolute; inset:0 -3px }
.resizer::after {
  content:''; position:absolute; inset:0 -1px; background:var(--focus); opacity:0;
  pointer-events:none; transition:opacity .12s;
}
.resizer:hover::after,.resizer.active::after { opacity:1 }
main[data-dock=bottom] > .resizer { width:auto; height:1px; cursor:row-resize }
main[data-dock=bottom] > .resizer::before { inset:-3px 0 }
main[data-dock=bottom] > .resizer::after { inset:-1px 0 }
body.resizing { cursor:col-resize }
body.resizing:has(main[data-dock=bottom]) { cursor:row-resize }
body.resizing main,body.resizing main * { pointer-events:none }
body.resizing .resizer { pointer-events:auto }
aside {
  z-index:1;
  width:min(var(--panel-w,clamp(286px,34%,330px)),calc(100% - 160px));
  display:flex; flex-direction:column; background:var(--orca-background); min-width:0; min-height:0; flex:none;
}
main[data-dock=bottom] > aside {
  width:100%; height:min(var(--panel-h,clamp(180px,42%,440px)),calc(100% - 140px));
}
.note { padding:13px; display:grid; gap:7px; border-bottom:var(--line); flex:none }
main[data-dock=bottom] .note { padding:8px 10px; display:flex; align-items:flex-start; gap:8px }
main[data-dock=bottom] .note strong { flex:none; line-height:31px }
main[data-dock=bottom] .note textarea { max-height:84px }
strong { font-weight:610 }
textarea {
  display:block; width:100%; height:auto; min-height:31px; max-height:132px; padding:6px 8px; resize:none;
  border:1px solid var(--orca-input); border-radius:var(--round); background:var(--orca-background);
  color:var(--orca-foreground); user-select:text; scrollbar-width:thin;
}
textarea::placeholder { color:var(--dim) }
textarea:focus { border-color:var(--focus); outline:1px solid var(--orca-ring); outline-offset:0 }
.list {
  display:flex; flex-direction:column; gap:9px; flex:1;
  overflow:auto; padding:10px; scrollbar-width:thin; overscroll-behavior:contain; min-height:0;
}
main[data-dock=bottom] .list {
  display:grid; grid-template-columns:repeat(auto-fill,minmax(min(272px,100%),1fr));
  align-items:start; align-content:start;
}
.list:empty { display:none }
.list:not(:empty) + .empty { display:none }
.empty { margin:auto 0; padding:20px 8px 50px; text-align:center; line-height:1.95; color:var(--dim); overflow:auto }
main[data-dock=bottom] .empty { padding:12px 10px 18px; line-height:1.7 }
.empty strong { display:block; margin:8px 0; color:var(--orca-foreground) }
.art { position:relative; width:55px; margin:auto; height:42px }
.art svg:first-child { width:46px; height:46px; stroke-dasharray:3 3; stroke-width:1; opacity:.6 }
.art svg:last-child { position:absolute; right:0; top:0; width:24px; height:24px; fill:var(--orca-background); color:var(--orca-foreground) }
article { min-width:0; background:var(--orca-card); color:var(--orca-card-foreground); border:var(--line); border-radius:var(--round); padding:9px; scroll-margin-block:8px }
article.hover { border-color:var(--focus) }
article.selected { border-color:var(--focus); box-shadow:inset 3px 0 var(--focus) }
article header { gap:6px; min-height:24px; margin-bottom:7px }
.badge,.kind,.sent,.orphan-badge { border-radius:5px; flex:none; font-size:10.5px; padding:1px 5px; white-space:nowrap }
.badge { color:var(--orca-primary-foreground); background:var(--orca-primary); font-size:11px }
.kind { background:var(--orca-secondary); color:var(--orca-secondary-foreground) }
.sent { background:var(--wash); color:var(--dim) }
.orphan-badge { background:color-mix(in srgb,var(--orca-destructive) 16%,transparent); color:var(--orca-destructive) }
.coord { flex:1; font:10px var(--mono); color:var(--dim) }
article button { height:23px; padding-inline:4px; color:var(--dim) }
article svg { width:14px; height:14px }
.preview { display:grid; place-items:center; height:80px; overflow:hidden; background:var(--orca-muted); border-radius:calc(var(--round) * .65) }
.preview canvas { max-width:100%; max-height:78px; object-fit:contain; width:100%; height:78px }
main[data-dock=bottom] .preview { height:68px }
main[data-dock=bottom] .preview canvas { max-height:66px; height:66px }
.quote-preview {
  padding:7px 9px; border-radius:calc(var(--round) * .7); background:var(--orca-muted);
  border-left:3px solid #ffbd32; display:grid; gap:4px;
}
.quote-preview blockquote {
  margin:0; font-size:11.5px; line-height:1.45; color:var(--orca-foreground);
  display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden;
  user-select:text; overflow-wrap:anywhere;
}
.quote-preview small,.extracted-snippet {
  font-size:10.5px; color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
.extracted-snippet { margin-top:5px; padding:3px 6px; background:var(--orca-muted); border-radius:4px }
.comment { position:relative; padding:8px 0; border-bottom:var(--line) }
.comment p { white-space:pre-wrap; overflow-wrap:anywhere; user-select:text; margin:0; padding-right:48px; line-height:1.6 }
.comment-tools { position:absolute; display:flex; top:6px; right:0; opacity:0 }
.comment:hover .comment-tools,.comment:focus-within .comment-tools { opacity:1 }
.edit-buttons { justify-content:end; gap:6px; margin-top:5px }
.edit-buttons button { padding-inline:8px }
.compose { margin-top:8px; position:relative }
.compose textarea { padding-right:30px }
.compose button { position:absolute; right:4px; bottom:4px }
.compose:has(textarea:placeholder-shown) button { opacity:.42 }
.popover {
  position:fixed; top:46px; right:8px; width:min(352px,calc(100vw - 16px)); max-height:calc(100vh - 54px);
  display:flex; flex-direction:column; overflow:hidden;
}
.popover header { padding:7px 9px 2px 13px; justify-content:space-between; font-size:13px }
.popover label { gap:6px; padding:3px 13px 10px; color:var(--dim); cursor:pointer }
.popover input { margin:0; accent-color:var(--orca-primary) }
.targets { overflow:auto; border-block:var(--line); padding:6px; scrollbar-width:thin }
.targets button { width:100%; justify-content:start; gap:8px; height:32px }
.targets button .agent-logo { width:13px; height:13px; flex:none }
.targets svg.brand { stroke:none; color:var(--dim) }
html.light .targets svg.brand { color:#696969 }
.targets svg.droid { background:#000; border-radius:20% }
.targets svg.kilo,.targets img.agent-logo { border-radius:2px }
.target-label { flex:1; text-align:left }
.targets small { display:block; padding:5px 8px; color:var(--dim); font-size:11px }
h4,summary { color:var(--dim); margin:0; padding:6px 8px; font-weight:550; font-size:11px }
summary { cursor:pointer; border-radius:var(--round) }
.dot { width:7px; height:7px; border-radius:50%; background:var(--dim); flex:none; opacity:.58 }
.dot[data-state=working] { opacity:1; background:var(--orca-primary); box-shadow:0 0 0 3px var(--wash) }
.dot[data-state=blocked],.dot[data-state=waiting] { opacity:1; background:var(--orca-destructive) }
.popover > button { margin:6px; height:32px; justify-content:start; gap:8px }
.message { padding:16px 8px; gap:8px; color:var(--dim); justify-content:center }
.spinner,.send.busy::before { content:''; width:14px; height:14px; border-radius:50%; border:2px solid currentColor; border-right-color:transparent; animation:spin .8s linear infinite }
.send.busy svg { display:none }
@keyframes spin { to { transform:rotate(360deg) } }
.manual { position:fixed; top:20%; left:10%; width:80%; height:60%; max-height:none }
@media(max-width:690px) {
  .status { display:none }
  .toolbar { gap:4px; padding:0 5px }
  .group { gap:0 }
  .group + .group { padding-left:4px }
  .toolbar button { padding-inline:4px }
}
@media(max-width:560px) {
  main[data-dock=right] > aside { width:min(var(--panel-w,clamp(190px,42%,286px)),calc(100% - 140px)) }
  main[data-dock=bottom] .note { padding:6px 10px }
  .toolbar svg { width:14px }
  .toolbar button { padding-inline:3px }
  .empty { padding:6px }
  .art { display:none }
}
@media(prefers-reduced-motion:reduce) { * { animation:none!important; scroll-behavior:auto!important } }
`
