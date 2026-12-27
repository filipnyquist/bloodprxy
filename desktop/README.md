# bloodprxy desktop addon

Standalone native desktop frontend for a running `bloodprxy proxy` admin listener. It is a
separate Blood package built on `pkg/ui` (GPU-rendered windows, no embedded browser) and talks to
the proxy only over the existing admin HTTP API.

## Build and run

```sh
cd desktop
blood pkg lock
blood build bloodprxy.desktop.main -o /tmp/bloodprxy-desktop
/tmp/bloodprxy-desktop --admin-addr 127.0.0.1:8081
```

Options and environment:

- `--admin-addr HOST:PORT` / `BLOODPROXY_ADMIN_ADDR` (default `127.0.0.1:8081`)
- `--admin-auth USER:PASS` / `BLOODPROXY_ADMIN_AUTH`
- `--help`

The proxy runs as usual in server mode (`bloodprxy proxy ...`); the addon does not embed or
replace the server. Use `--admin-auth` when the admin listener is reachable from other machines,
and keep the admin link on loopback or behind a TLS tunnel because it is plain HTTP.

Linux needs Clang 19+, a Vulkan driver, `wgpu-native` v29, and the Wayland/XCB/xkbcommon/FreeType/
HarfBuzz/Fontconfig development packages; see `pkg/ui/README.md` in Blood for the `BLOOD_CC`
wrapper when `wgpu-native` is outside the system search paths. macOS needs Xcode Command Line
Tools 16.3+; Windows is experimental.

## What it does

- **History:** filtered flow list with agent/tool tag column and tag filter, clickable agents list
  in the sidebar, selected-flow inspector with separate Request / Response / Replay tabs, replay
  with method/path/headers/body overrides, and clear history.
- **Intercept:** enable/disable interception and request/response/WebSocket pause flags; inspect
  pending items, edit headers/body inline (use `\n` for newlines), edit WebSocket payloads as text
  or base64, reset drafts, and forward (applying edits when changed) or drop them.
- **Rules:** list, edit all fields (including agent-tag matches), enable/disable, delete, and create block/status/header/body rewrite rules.
- **Server:** live status metrics, admin/CA/log paths, ClickHouse state, agent tag counts, capture
  scope, and TLS passthrough patterns.

The background worker polls `/api/status` and refreshes flows/rules/intercept/scope on version
changes; UI actions are queued through a shared mutex bridge so network I/O never blocks the
native render loop.

## Tests

```sh
blood test
blood check
blood lint
```
