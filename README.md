# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.


## CutLite AI MCP Server

CutLite includes a built-in **Model Context Protocol (MCP)** server so any AI CLI (Claude Code, Gemini CLI, Codex CLI, Cursor, Antigravity, etc.) can inspect and edit videos directly inside the live editor.

### How it works

1. **Editor + Bridge (`http://127.0.0.1:8766`)**: When you start CutLite (`npm run dev` or `start.bat`), Vite automatically starts the local CutLite MCP Bridge on port `8766`. The open browser tab connects to it via Server-Sent Events (SSE).
2. **MCP Server (`mcp/dist/server.js`)**: Any AI CLI spawns `node mcp/dist/server.js` over `stdio`. Each tool call is forwarded through the bridge to your live CutLite editor.

### Build the MCP server

```bash
npm run build:mcp
```

### Connect from any CLI

- **Claude Code**:
  ```bash
  claude mcp add cutlite -- node "c:/Users/arshg/OneDrive/Desktop/D_edits/D-edits - Copy/mcp/dist/server.js"
  ```
- **Gemini CLI / Codex / Cursor / Antigravity** (MCP JSON config):
  ```json
  {
    "mcpServers": {
      "cutlite": {
        "command": "node",
        "args": ["c:/Users/arshg/OneDrive/Desktop/D_edits/D-edits - Copy/mcp/dist/server.js"]
      }
    }
  }
  ```

### Available MCP Tools

- **Inspect & Projects**: `get_editor_state`, `list_projects`, `create_project`, `open_project`, `update_project_settings`
- **Media**: `import_media_from_path`, `remove_media`, `add_media_to_timeline`
- **Editing & Timeline**: `add_text_clip`, `add_caption_clips`, `update_clip`, `split_clip`, `ripple_delete_left`, `ripple_delete_right`, `delete_clips`, `apply_style_to_all_text`, `manage_track`
- **Playback & History**: `set_playhead`, `set_playback`, `select_clips`, `undo`, `redo`, `open_export_modal`
