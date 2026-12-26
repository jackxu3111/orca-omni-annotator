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
:where(.toolbar,.toolbar-popup,.find-bar,.banner,aside,.popover,.manual) svg { width:16px; height:16px; flex:none; stroke:currentColor; stroke-width:1.8; stroke-linejoin:round; stroke-linecap:round; fill:none }
.toolbar,.group,header,.banner,.edit-buttons,.message,.find-bar,.page-nav:popover-open { display:flex; align-items:center }
/* The selection button sits above the scroll area inside .stage. The remaining
   floating surfaces are body children, above main and the toolbar in either dock. */
.toolbar,.find-bar,.banner { z-index:1 }
.omni-selection-pill { z-index:900 }
.popover { z-index:1000 }
.menu-tooltip { z-index:1050 }
.manual { z-index:1100 }
.toast { z-index:1200 }
.toolbar {
  flex:none; height:43px; gap:8px; padding:0 10px; border-bottom:var(--line);
  background:var(--orca-card); color:var(--orca-card-foreground); overflow:auto hidden; scrollbar-width:none;
}
.group { flex:none; gap:2px }
.group + .group { padding-left:8px; border-left:var(--line) }
.toolbar .tools {
  padding:3px; gap:2px; border-radius:10px; background:var(--orca-muted);
}
.toolbar .tools button { width:29px; height:27px; padding:0; border-radius:7px; color:var(--dim) }
.toolbar .tools svg { width:17px; height:17px; stroke-width:1.9 }
.toolbar .tools button:hover { color:var(--orca-foreground); background:var(--orca-background) }
.toolbar .tools button[aria-pressed=true],.send,.edit-buttons button:last-child {
  background:var(--orca-primary); color:var(--orca-primary-foreground); box-shadow:none;
}
.send {
  margin-left:4px; height:28px; padding:0 10px; gap:6px; border-radius:999px;
  font-size:12px; font-weight:550;
}
.send-short { display:none }
.send svg:first-child { width:14px; height:14px }
.send .send-chevron { width:13px; height:13px; opacity:.78; margin-left:-1px }
.panel-count {
  font:600 11px/1 var(--mono); font-variant-numeric:tabular-nums;
  min-width:14px; padding:2px 4px; border-radius:999px;
  background:color-mix(in srgb,var(--orca-foreground) 10%,transparent);
}
.send:enabled:hover,.edit-buttons button:last-child:hover { background:var(--orca-primary); color:var(--orca-primary-foreground); filter:brightness(1.12) }
.zoom button { font:11px var(--mono); font-variant-numeric:tabular-nums }
.zoom .percent { min-width:49px; border-radius:16px; height:24px; background:var(--orca-muted) }
.toolbar-popup {
  position:fixed; inset:auto; margin:0; padding:5px; border:var(--line); border-radius:10px;
  background:var(--orca-card); color:var(--orca-card-foreground); box-shadow:0 6px 20px #0002;
}
.extra-actions:popover-open { display:grid; gap:2px }
.extra-actions button { justify-content:flex-start; padding:0 10px; gap:8px }
.page-counter { gap:2px; font:11px var(--mono); font-variant-numeric:tabular-nums }
.toolbar .page-counter svg { width:12px; height:12px; color:var(--dim) }
.page-nav { gap:2px }
.page-nav input {
  width:42px; height:24px; text-align:center; border:1px solid var(--orca-input);
  border-radius:var(--round); background:var(--orca-background); font:11px var(--mono); padding:0 3px;
}
.page-nav span { font:11px var(--mono); color:var(--dim); padding-inline:3px }
.status { margin:0 6px; display:flex; flex:1; min-width:0; gap:9px; align-items:center; justify-content:center; overflow:hidden; white-space:nowrap }
.status span,.coord { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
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
  --menu-line:1px solid color-mix(in srgb,var(--orca-popover-foreground) 9%,transparent);
  --menu-hover:color-mix(in srgb,var(--orca-popover-foreground) 8%,transparent);
  position:fixed; top:46px; right:8px; width:min(226px,calc(100vw - 16px)); max-height:calc(100vh - 54px);
  display:flex; flex-direction:column; overflow:hidden; border:var(--menu-line); border-radius:12px;
  box-shadow:0 10px 26px light-dark(#00000012,#0006),0 1px 3px light-dark(#00000010,#0004);
}
.popover :focus-visible { outline-color:var(--focus) }
.popover button:enabled:active { transform:none }
.menu-header,.menu-section-head {
  display:flex; align-items:center; font-size:11px; line-height:16px; font-weight:550; color:var(--dim);
}
.menu-header {
  flex:none; justify-content:space-between; padding:5px 10px 5px 16px; border-bottom:var(--menu-line);
}
.popover-body {
  flex:auto; min-height:0; overflow:hidden auto; overscroll-behavior:contain; scroll-padding-block:6px;
  scrollbar-width:thin; scrollbar-color:color-mix(in srgb,var(--orca-popover-foreground) 24%,transparent) transparent;
}
.menu-section { padding:6px; display:flex; flex-direction:column }
.menu-section + .menu-section { border-top:var(--menu-line) }
.menu-section-head { padding:5px 10px 3px }
.menu-refresh { width:24px; height:24px; padding:0; color:var(--dim); border-radius:6px }
.menu-refresh svg { width:13px; height:13px }
.target-row {
  width:100%; min-width:0; height:auto; min-height:42px; padding:5px 8px; border-radius:7px;
  justify-content:flex-start; gap:7px; text-align:left;
}
.target-status { width:16px; height:16px; display:grid; place-items:center; flex:none; color:var(--dim) }
.target-status[data-state=done] { color:#16a34a }
html.dark .target-status[data-state=done] { color:#4ade80 }
.target-status svg { width:15px; height:15px }
.status-spin {
  width:13px; height:13px; border-radius:50%;
  border:1.8px solid var(--orca-primary); border-right-color:transparent; animation:spin .8s linear infinite;
}
.status-warn {
  width:8px; height:8px; border-radius:50%; background:var(--orca-destructive);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--orca-destructive) 16%,transparent);
}
.status-idle { width:7px; height:7px; border-radius:50%; background:var(--dim); opacity:.48 }
.popover .agent-logo { width:16px; height:16px; flex:none; object-fit:contain }
.popover .agent-logo:is(.claude,.codex,.copilot) { transform:scale(.94) }
.popover .agent-logo.codex { color:var(--dim) }
.popover svg.brand { stroke:none; color:var(--orca-popover-foreground) }
.popover svg.droid { background:#000; border-radius:20% }
.popover svg.kilo,.popover img.agent-logo { border-radius:3px }
.target-info { flex:1; min-width:0; display:flex; flex-direction:column; gap:1px }
.target-title {
  font-size:12.5px; font-weight:550; line-height:1.3;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--orca-popover-foreground);
}
.target-meta { font-size:11px; line-height:1.3; color:var(--dim); overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.steer-row {
  display:flex; align-items:center; gap:6px; padding:4px 8px; font-size:11.5px;
  color:var(--dim); cursor:pointer; border-radius:6px;
}
.steer-row:hover { color:var(--orca-popover-foreground) }
.steer-row input { margin:0; accent-color:var(--orca-primary) }
.other-workspaces { min-width:0 }
.other-workspaces summary { color:var(--dim); padding:6px 10px; font-size:11.5px; font-weight:500; cursor:pointer; border-radius:6px }
.other-workspaces h4 {
  color:var(--dim); margin:4px 0 2px; padding:2px 10px; font-weight:550; font-size:10.5px;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.menu-empty { padding:6px 8px; font-size:11.5px; color:var(--dim) }
.menu-hint { padding:3px 10px; font-size:11px; color:var(--dim); line-height:1.4; overflow-wrap:anywhere }
.launcher-item { position:relative; display:flex; align-items:center; border-radius:7px }
.launcher-item:hover,.launcher-item:has(:focus-visible) { background:var(--menu-hover) }
.launcher-main {
  flex:1; min-width:0; height:36px; padding:0 36px 0 8px; border-radius:inherit;
  justify-content:flex-start; gap:7px; font-size:13px; line-height:18px; font-weight:500;
}
.launcher-main:enabled:hover { background:transparent; color:inherit }
.launcher-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.launcher-tag { flex:none; margin-left:-3px }
.launcher-alt {
  position:absolute; right:6px; width:28px; height:28px; padding:0; border-radius:6px;
  color:var(--dim); opacity:0; pointer-events:none;
}
.launcher-alt svg { width:15px; height:15px; stroke-width:1.8 }
.launcher-item:hover .launcher-alt,.launcher-item:focus-within .launcher-alt { opacity:1; pointer-events:auto }
.launcher-alt:enabled:hover,.launcher-alt:focus-visible {
  background:color-mix(in srgb,var(--orca-popover-foreground) 12%,transparent); color:var(--orca-popover-foreground);
}
.menu-subdivider { border-top:var(--menu-line); margin:6px -6px }
.menu-footer { flex:none; border-top:var(--menu-line); padding:6px; display:flex; flex-direction:column }
.menu-action {
  width:100%; height:26px; padding:0 10px; border-radius:6px;
  justify-content:flex-start; gap:8px; font-size:13px; font-weight:400;
}
.menu-action svg { width:14px; height:14px; color:var(--dim) }
.menu-action.danger-text svg { color:inherit }
.menu-action.danger-text { color:var(--orca-destructive) }
.menu-action.danger-text:enabled:hover {
  background:color-mix(in srgb,var(--orca-destructive) 10%,transparent); color:var(--orca-destructive);
}
.menu-tooltip {
  position:fixed; pointer-events:none; width:max-content; max-width:calc(100vw - 16px);
  padding:2px 6px; border-radius:6px; font-size:11px; font-weight:450; line-height:16px;
  overflow-wrap:anywhere; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;
  background:color-mix(in srgb,var(--orca-popover-foreground) 11%,var(--orca-popover));
  color:color-mix(in srgb,var(--orca-popover-foreground) 80%,var(--orca-popover));
  border:1px solid color-mix(in srgb,var(--orca-popover-foreground) 17%,transparent);
  box-shadow:0 2px 8px light-dark(#0003,#0007),0 1px 2px light-dark(#0001,#0004);
}
.message { padding:16px 8px; gap:8px; color:var(--dim); justify-content:center }
.spinner,.send.busy::before { content:''; width:14px; height:14px; border-radius:50%; border:2px solid currentColor; border-right-color:transparent; animation:spin .8s linear infinite }
.send:has(.export-progress:not([hidden])) :is(.send-label,.send-short),.send.busy svg { display:none }
@keyframes spin { to { transform:rotate(360deg) } }
.manual { position:fixed; top:20%; left:10%; width:80%; height:60%; max-height:none }
@media(max-width:690px) {
  .status { display:none }
  .toolbar { gap:4px; padding:0 5px }
  .group { gap:0 }
  .toolbar .tools { gap:0 }
  .toolbar .tools button { width:24px }
  .group + .group { padding-left:4px }
  .toolbar button { padding-inline:4px }
  .toolbar button.send { padding-inline:9px; gap:4px }
  .send-label { display:none }
  .send-short { display:inline }
}
@media(max-width:560px) {
  main[data-dock=right] > aside { width:min(var(--panel-w,clamp(190px,42%,286px)),calc(100% - 140px)) }
  main[data-dock=bottom] .note { padding:6px 10px }
  .toolbar svg { width:14px }
  .toolbar button { padding-inline:3px }
  .toolbar button.send { padding-inline:8px }
  .empty { padding:6px }
  .art { display:none }
}
@media(prefers-reduced-motion:reduce) { * { animation:none!important; scroll-behavior:auto!important } }
`
