# Omni Annotator 0.1.0 verification

## Release candidate

- TypeScript passed with `npx --no-install tsc -p .` in the development checkout.
- `orca plugin inspect`, `validate`, `check` and `test` passed on a clean copy of the release files. All 16 tests passed. Development dependencies must stay outside the package because Orca rejects symlinks in `node_modules/.bin`.
- The icon is a 512 × 512 RGBA PNG (200,314 bytes). The cover and editor screenshot are 1280 × 800 PNGs.
- Chat and terminal delivery tests use mocks. This run did not send messages to a live agent.

## Historical verification before the Omni Annotator rename

The following notes and raw output describe an earlier build. Local checkout paths are shown relative to the project root.

All four requested commands exited 0. Validation reported no errors or warnings. The editor check reported no issues or warnings. All 14 tests passed. The Node 26 test runner emitted DEP0205 messages about its module loader, shown below. No consent was granted and the plugin was not loaded into Orca.

## Files

- Replaced or updated `README.md`, `orca-plugin.json`, `tsconfig.json`, `editor/main.ts`, `editor/sync.ts`.
- Removed the scaffold's text merge test `editor/sync.test.ts`. Read-only image document tests replace it.
- Added `package.json`, `package-lock.json`, `editor/canvas.ts`, `editor/export.ts`, `editor/hash.ts`, `editor/send-menu.ts`, `editor/sidebar.ts`, `editor/styles.ts`, `editor/ui.ts`, `shared/prompt.ts`, `shared/protocol.ts`, `shared/state.ts`, `shared/types.ts`, `tests/editor-doc.test.ts`, `tests/prompt.test.ts`, `tests/state.test.ts`, `tests/worker.test.ts`, `worker/discovery.ts`, `worker/exports.ts`, `worker/main.ts`, `VERIFICATION.md`.
- Local ignored `node_modules` contains dev tools only. The plugin has no runtime package dependencies or build step. Generated `.orca` types were left untouched.

## Additional verification and limits

- In a local Playwright session with a simulated frame host, I checked box and pin placement, automatic input focus, multiple comments, sending a pending draft, clearing after delivery, undo, external image replacement with doubled dimensions, PNG encoding, dragging, editing and preservation of a new draft during delayed send. The mock never delivered real messages. The test server was stopped and its temporary browser artifacts removed.
- The coordinator still needs to review consent, actual Orca theme rendering and desktop integration. Save As and clipboard depend on the isolated desktop frame's gesture permissions. A fallback selects the prompt for manual copying if neither clipboard path works.
- The document API exposes bytes without the source path. Resolution is local and bounded, the first byte-identical file wins, and duplicates share storage. An unresolved original is omitted from the prompt. A remote recipient may lack access to a local PNG. A Terminal selection types and submits multiline text, so choose a terminal running an agent.
- Rotation recognizes timestamped plugin names, skips the resolved original even under another path to the same inode, and uses exclusive writes. Use a dedicated export folder. The host can truncate workspace and terminal listings.
- Animations are captured as a still frame. Unsubmitted comment drafts are included when sending or copying. Press Enter before closing to persist each new comment.

## `npx tsc -p .`

Exit code 0

No stdout or stderr.

## `orca plugin validate . --json`

Exit code 0

```text
{
  "ok": true,
  "result": {
    "path": ".",
    "file": "./orca-plugin.json",
    "kind": "plugin",
    "valid": true,
    "errors": [],
    "plugin": {
      "pluginKey": "local.image-annotator",
      "name": "Image Annotator",
      "version": "0.1.0",
      "needsApproval": true,
      "grants": {
        "execution": "trusted-worker",
        "executionDescription": "Runs its own code in a separate Node.js process on the Orca host, with your user account’s access to that machine.",
        "capabilities": [
          {
            "kind": "workspace:read",
            "description": "Read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, and get notified when they change"
          },
          {
            "kind": "agent:read",
            "description": "Get notified when agent status changes"
          },
          {
            "kind": "terminal:send",
            "description": "Open terminals, close the ones it opened or that are in your focused workspace, and type and run commands in your terminals, local and SSH"
          },
          {
            "kind": "storage:own",
            "description": "Store data in the plugin's own storage folder"
          },
          {
            "kind": "settings:own",
            "description": "Read and change the plugin's own settings"
          },
          {
            "kind": "notifications:show",
            "description": "Show desktop notifications labeled with the plugin name"
          }
        ],
        "contributions": [
          {
            "kind": "customEditors",
            "name": "Annotate",
            "detail": ".png, .jpg, .jpeg, .webp, .gif, .bmp, .avif"
          }
        ]
      }
    }
  }
}
```

## `orca plugin check . --json`

Exit code 0

```text
{
  "ok": true,
  "result": {
    "path": ".",
    "file": "./orca-plugin.json",
    "kind": "plugin",
    "valid": true,
    "errors": [],
    "plugin": {
      "pluginKey": "local.image-annotator",
      "name": "Image Annotator",
      "version": "0.1.0",
      "needsApproval": true,
      "grants": {
        "execution": "trusted-worker",
        "executionDescription": "Runs its own code in a separate Node.js process on the Orca host, with your user account’s access to that machine.",
        "capabilities": [
          {
            "kind": "workspace:read",
            "description": "Read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, and get notified when they change"
          },
          {
            "kind": "agent:read",
            "description": "Get notified when agent status changes"
          },
          {
            "kind": "terminal:send",
            "description": "Open terminals, close the ones it opened or that are in your focused workspace, and type and run commands in your terminals, local and SSH"
          },
          {
            "kind": "storage:own",
            "description": "Store data in the plugin's own storage folder"
          },
          {
            "kind": "settings:own",
            "description": "Read and change the plugin's own settings"
          },
          {
            "kind": "notifications:show",
            "description": "Show desktop notifications labeled with the plugin name"
          }
        ],
        "contributions": [
          {
            "kind": "customEditors",
            "name": "Annotate",
            "detail": ".png, .jpg, .jpeg, .webp, .gif, .bmp, .avif"
          }
        ]
      }
    },
    "panels": [],
    "editors": [
      {
        "editor": "image-annotator",
        "entry": "editor/main.ts",
        "files": [
          "editor/canvas.ts",
          "editor/export.ts",
          "editor/hash.ts",
          "editor/main.ts",
          "editor/send-menu.ts",
          "editor/sidebar.ts",
          "editor/styles.ts",
          "editor/sync.ts",
          "editor/ui.ts",
          "shared/prompt.ts",
          "shared/state.ts"
        ],
        "issues": [],
        "warnings": []
      }
    ]
  }
}
```

## `orca plugin test . --json`

Exit code 0

```text
(node:62839) [DEP0205] DeprecationWarning: `module.register()` is deprecated. Use `module.registerHooks()` instead.
(Use `node --trace-deprecation ...` to show where the warning was created)
✔ bytes are read only even on a writable tab, replay and identical writes are ignored (10.17925ms)
✔ fallback SHA-256 padding, MIME signatures and suffix fallback (1.8845ms)
(node:62840) [DEP0205] DeprecationWarning: `module.register()` is deprecated. Use `module.registerHooks()` instead.
(Use `node --trace-deprecation ...` to show where the warning was created)
✔ prompt starts with visual mapping and includes paths, note, both coordinate systems and every comment (4.142875ms)
✔ no original path or blank global note and renumbered pin after deletion (0.0935ms)
(node:62841) [DEP0205] DeprecationWarning: `module.register()` is deprecated. Use `module.registerHooks()` instead.
(Use `node --trace-deprecation ...` to show where the warning was created)
✔ box threshold and stable ordered ids through delete, undo, redo and clear (3.008166ms)
✔ move and resize clamp to image bounds and commit once per gesture (0.185125ms)
✔ multi-comment thread mutations preserve ids and timestamps and reset sent status (0.199208ms)
✔ external image remap preserves thread and scales each axis independently including tiny images (0.142958ms)
✔ PNG output sizing and base64 chunks fit the bridge and reconstruct every byte (16.120584ms)
(node:62842) [DEP0205] DeprecationWarning: `module.register()` is deprecated. Use `module.registerHooks()` instead.
(Use `node --trace-deprecation ...` to show where the warning was created)
✔ path lookup skips ignored folders, unrelated bytes, extensions and remote hosts (10.672ms)
✔ exports join ordered chunks, avoid collisions and rotate only generated PNGs (12.8075ms)
✔ discovers chat and terminal agents with current workspace first, CLI failures are recoverable (2.343333ms)
✔ send uses one CLI argument per value, optional steering, terminal Enter and best-effort notifications (0.9085ms)
✔ storage retains a bounded hash index and removes expired reviews (8.610792ms)
ℹ tests 14
ℹ suites 0
ℹ pass 14
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 249.525416
{
  "ok": true,
  "result": {
    "runner": "node",
    "code": 0,
    "node": "system",
    "files": [
      "tests/editor-doc.test.ts",
      "tests/prompt.test.ts",
      "tests/state.test.ts",
      "tests/worker.test.ts"
    ]
  }
}
```
