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
svg { width:16px; height:16px; flex:none; stroke:currentColor; stroke-width:1.8; stroke-linejoin:round; stroke-linecap:round; fill:none }
.toolbar,.group,header,.banner,.edit-buttons,.popover label,.message { display:flex; align-items:center }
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
.status { margin:0 6px; display:flex; flex:1; min-width:0; gap:9px; align-items:center; justify-content:center; overflow:hidden; white-space:nowrap }
.status span,.target-label,.coord,h4 { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.status small { font-size:11px; color:var(--dim); flex:none }
.actions { margin-left:auto }
.banner { flex:none; gap:8px; justify-content:center; flex-wrap:wrap; padding:6px; border-bottom:var(--line); background:var(--wash) }
.banner button { border:var(--line); background:var(--orca-card); color:var(--orca-card-foreground) }
main { display:flex; flex:1; min-height:0; position:relative }
.stage {
  position:relative; flex:1; min-width:0; overflow:hidden; background-color:var(--orca-background);
  background-image:radial-gradient(color-mix(in srgb,var(--dim) 18%,transparent) .75px,transparent .9px);
  background-size:16px 16px;
}
.stage canvas { display:block; width:100%; height:100%; touch-action:none; outline:none }
.loading,.toast { position:absolute; left:50%; transform:translateX(-50%); text-align:center }
.loading { top:46%; color:var(--dim) }
.toast,.popover,.manual {
  background:var(--orca-popover); color:var(--orca-popover-foreground); border:var(--line);
  border-radius:var(--round); box-shadow:0 8px 30px color-mix(in srgb,var(--orca-foreground) 13%,transparent);
}
.toast { bottom:18px; padding:8px 14px; pointer-events:none; max-width:90vw; width:max-content; overflow-wrap:anywhere; z-index:4 }
aside { width:clamp(286px,34%,330px); display:flex; flex-direction:column; border-left:var(--line); background:var(--orca-background); min-height:0 }
.note { padding:13px; display:grid; gap:7px; border-bottom:var(--line) }
strong { font-weight:610 }
textarea {
  display:block; width:100%; height:auto; min-height:31px; max-height:132px; padding:6px 8px; resize:none;
  border:1px solid var(--orca-input); border-radius:var(--round); background:var(--orca-background);
  color:var(--orca-foreground); user-select:text; scrollbar-width:thin;
}
textarea::placeholder { color:var(--dim) }
textarea:focus { border-color:var(--focus); outline:1px solid var(--orca-ring); outline-offset:0 }
.list { overflow:auto; padding:10px; scrollbar-width:thin; overscroll-behavior:contain; min-height:0 }
.list:empty { display:none }
.list:not(:empty) + .empty { display:none }
.empty { margin:auto 0; padding:20px 8px 50px; text-align:center; line-height:1.95; color:var(--dim); overflow:auto }
.empty strong { display:block; margin:8px 0; color:var(--orca-foreground) }
.art { position:relative; width:55px; margin:auto; height:42px }
.art svg:first-child { width:46px; height:46px; stroke-dasharray:3 3; stroke-width:1; opacity:.6 }
.art svg:last-child { position:absolute; right:0; top:0; width:24px; height:24px; fill:var(--orca-background); color:var(--orca-foreground) }
article { background:var(--orca-card); color:var(--orca-card-foreground); border:var(--line); border-radius:var(--round); padding:9px; scroll-margin-block:8px }
article + article { margin-top:9px }
article.hover { border-color:var(--focus) }
article.selected { border-color:var(--focus); box-shadow:inset 3px 0 var(--focus) }
article header { gap:6px; min-height:24px; margin-bottom:7px }
.badge,.kind,.sent { border-radius:5px; flex:none; font-size:10.5px; padding:1px 5px; white-space:nowrap }
.badge { color:var(--orca-primary-foreground); background:var(--orca-primary); font-size:11px }
.kind { background:var(--orca-secondary); color:var(--orca-secondary-foreground) }
.sent { background:var(--wash); color:var(--dim) }
.coord { flex:1; font:10px var(--mono); color:var(--dim) }
article button { height:23px; padding-inline:4px; color:var(--dim) }
article svg { width:14px; height:14px }
.preview { display:grid; place-items:center; height:80px; overflow:hidden; background:var(--orca-muted); border-radius:calc(var(--round) * .65) }
.preview canvas { max-width:100%; max-height:78px; object-fit:contain; width:100%; height:78px }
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
  display:flex; flex-direction:column; overflow:hidden; z-index:3;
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
.manual { position:fixed; top:20%; left:10%; width:80%; height:60%; max-height:none; z-index:3 }
@media(max-width:690px) {
  .status { display:none }
  .toolbar { gap:4px; padding:0 5px }
  .group { gap:0 }
  .group + .group { padding-left:4px }
  .toolbar button { padding-inline:4px }
}
@media(max-width:560px) {
  main { flex-direction:column }
  aside { width:100%; height:45%; border-left:none; border-top:var(--line) }
  .note { padding:6px 10px; display:flex; align-items:center }
  .note strong { flex:none }
  .toolbar svg { width:14px }
  .toolbar button { padding-inline:3px }
  .empty { padding:6px }
  .art { display:none }
}
@media(prefers-reduced-motion:reduce) { * { animation:none!important; scroll-behavior:auto!important } }
`
