# Omni Annotator v0.2.0

Universal file annotation for [Orca](https://onorca.dev) (`jackxu3111.omni-annotator`). Review documents with text highlights, visual boxes and pins, threaded comments, and one-click delivery to Orca Chat or Terminal agents.

![Omni Annotator](media/screenshot-annotate.png)

## Supported File Formats

| File type | Extensions | Annotate editor |
| --- | --- | --- |
| Images | `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`, `.avif` | **Default** |
| PDF | `.pdf` | **Default** |
| Word | `.docx` | **Default** — built-in zero-dependency viewer, with optional high-fidelity LibreOffice rendering |
| PowerPoint | `.pptx` | **Default** — built-in slide renderer, with optional high-fidelity LibreOffice rendering |
| Markdown | `.md`, `.markdown`, `.mdx` | **Optional** — Orca's native Markdown editor remains the default; switch to Annotate for dual-mode review with source line mapping |

## Dual-Mode Annotation

Annotate combines text selection highlights (`T`) with visual boxes (`R`) and pins (`P`) in a shared review, and lets you select, move, or resize markers (`V`). Hold `Option` / `Alt` to nest a marker inside an existing box.

Text-only reviews send **zero screenshots**, saving export work, tokens, and latency. If a review contains visual boxes or pins, Annotate exports only the annotated pages or slides, with exact coordinates and extracted text included in the review prompt.

Search documents with `⌘F`, navigate pages, and switch between **Built-in** and **LibreOffice High-Fidelity** rendering with one click for Word and PowerPoint documents.

Annotations and comments are sent as a structured review to active Orca Chat sessions or Terminal agents, with an export-and-copy option.

## Installation

### Orca Community Plugins (Recommended)

1. Open **Orca → Settings → Plugins → Add marketplace** and add `https://github.com/stablyai/orca-community-plugins.git` (ref `main`) if not already configured.
2. Search for **Omni Annotator** (`jackxu3111.omni-annotator`) and install it.

### Direct from Git

```sh
orca plugin install https://github.com/jackxu3111/orca-omni-annotator.git
```

Open a supported file in Orca and choose **Annotate**. For Markdown, Annotate is an optional editor; Orca's native Markdown editor remains the default.

## Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Text selection highlight | `T` |
| Box tool | `R` |
| Pin tool | `P` |
| Select, move, or resize | `V` |
| Nest a marker inside an existing box | `Option` / `Alt` + drag or click |
| Find in document | `⌘F` |
| Undo / Redo | `⌘Z` / `⇧⌘Z` |
| Fit / actual size / zoom in / zoom out | `⌘0` / `⌘1` / `⌘+` / `⌘−` |
| Send review | `⌘⇧Enter` |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `afterSendBehavior` | `clear` | Clear sent annotations or keep and mark them as sent (`clear` / `keep`) |
| `exportDir` | `/tmp/orca-omni-annotator` | Directory for exported annotated images and oversized review prompts |
| `maxExportFiles` | `50` | Maximum rotated exported PNGs to keep (`5`–`500`) |
| `defaultSteerNow` | `false` | Steer busy Orca Chat sessions immediately (`--now`) |
| `officeRenderEngine` | `auto` | Office rendering preference: `auto`, `builtin`, or `libreoffice` |
| `libreofficePath` | `""` | Optional path to the LibreOffice executable |

## Data, Privacy & Permissions

- **100% read-only:** The plugin never mutates original files; reviews are stored separately and Git stays clean.
- **Review persistence:** Schema v2 reviews are keyed by document SHA-256, with backward compatibility for v0.1.0 image annotations. Recent reviews use an LRU capped at 100.
- **On-demand exports:** Text-only reviews export no screenshots. Reviews with visual boxes or pins export only annotated pages or slides, including their paths, exact coordinates, extracted text, and comments.
- **Office document safety:** Built-in `.docx` and `.pptx` ZIP readers limit archives to 50 MiB, 2,000 entries, 256 MiB total inflated data, and 32 MiB per XML part.
- **Permissions:** The plugin retains the same six minimal capabilities: `workspace:read`, `agent:read`, `terminal:send`, `storage:own`, `settings:own`, and `notifications:show`. Sending to an agent happens only when you explicitly request it.

## Development & Verification

Build the self-contained editor bundles with the dependencies in `build/`, then remove both dependency directories before Orca validation (Orca rejects symlinks inside the plugin directory):

```sh
cd build
npm ci
node build.mjs
cd ..
rm -rf node_modules/ build/node_modules/
orca plugin inspect . --json
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
```

---

## 中文说明

**Omni Annotator v0.2.0** 是 Orca 的通用文件批注插件，支持图片、PDF、Word、PowerPoint 与 Markdown。可在同一份评审中使用文本高亮和视觉框选/标点，并通过评论线程将结构化反馈发送给 Orca Chat 或 Terminal 智能体。

### 支持的文件

| 类型 | 扩展名 | Annotate 编辑器 |
| --- | --- | --- |
| 图片 | `.png`、`.jpg`、`.jpeg`、`.webp`、`.gif`、`.bmp`、`.avif` | 默认 |
| PDF | `.pdf` | 默认 |
| Word | `.docx` | 默认；内置零依赖查看器，可选高保真 LibreOffice 渲染 |
| PowerPoint | `.pptx` | 默认；内置幻灯片渲染器，可选高保真 LibreOffice 渲染 |
| Markdown | `.md`、`.markdown`、`.mdx` | 可选；默认保留 Orca 原生 Markdown 编辑器，可随时切换到 Annotate 并映射源代码行号 |

### 双模式批注

- `T` 选择文本并高亮；`R` 绘制框；`P` 添加标点；`V` 选择、移动或调整标记大小。按住 `Option / Alt` 可在已有框内嵌套标记。
- `⌘F` 搜索文档并导航页面；Word 和 PowerPoint 可一键切换 **Built-in** 与 **LibreOffice High-Fidelity** 渲染模式。
- 纯文本评审不会导出截图；包含框或标点的评审只导出被标注的页面/幻灯片，并在提示中附带精确坐标与提取文本。
- `⌘Z / ⇧⌘Z` 撤销/重做，`⌘0 / ⌘1 / ⌘+ / ⌘−` 调整视图，`⌘⇧Enter` 发送评审。

### 数据与隐私

插件 **100% 只读**，不会修改原始文件，Git 保持干净。Schema v2 按文档 SHA-256 保存评审，并兼容 v0.1.0 图片批注；最近评审最多保留 100 份。`.docx` / `.pptx` 内置 ZIP 读取器限制压缩包不超过 50 MiB、条目不超过 2,000、解压总量不超过 256 MiB，单个 XML 部件不超过 32 MiB。六项最小权限保持不变：`workspace:read`、`agent:read`、`terminal:send`、`storage:own`、`settings:own`、`notifications:show`。

### 安装

在 Orca「设置 → 插件 → 添加市场」中添加社区市场 `https://github.com/stablyai/orca-community-plugins.git` 后搜索 **Omni Annotator** 安装，或运行：

```sh
orca plugin install https://github.com/jackxu3111/orca-omni-annotator.git
```

### 开发与验证

在 `build/` 中执行 `npm ci` 和 `node build.mjs` 构建编辑器；之后删除根目录和 `build/` 下的 `node_modules/`，再运行 `orca plugin validate . --json`、`orca plugin check . --json` 与 `orca plugin test . --json`。

## License

[MIT](LICENSE)
