## Project Type

WeChat Mini Program (微信小程序) - **private use only**. Do not publish to WeChat; cloud environment is free only for unpublished apps.

## Structure

- `main-index.html` — Main entry point, rendered via web-view. Contains the toolbox UI (draggable card list).
- `project.config.json` — WeChat project config (`appid: wx8dd1aa386f419c31`).
- `project.private.config.json` — Local dev settings (library version 3.16.1).
- `request.md` — Product requirements (Chinese).

## Tools in This Collection

1. **OpenCode** — AI agent dev workbench. CS architecture; desktop runs as server, phone connects via Tailscale. Mini Program embeds a web-view client connecting to `http://<host>:4096`.
2. **小账 (Finance)** — Personal asset & transaction tracker.
3. **馒头预订 (Bread order)** — Daily staple food reservation system. Web version exists; needs conversion to Mini Program pages.

## Key Constraints

- **Never publish** to WeChat app store.
- UI language is Chinese (zh-CN).
- OpenCode connection uses Tailscale network (port 4096).
- 馒头预订 requirements are detailed in `request.md` — smart parsing of group orders, dynamic dashboard, customer checklist, financial stats.