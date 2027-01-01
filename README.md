<p align="center">
  <img src="assets/logo.svg" width="88" height="88" alt="bloodprxy logo">
</p>

# bloodprxy

**Request-catching HTTP(S) / `CONNECT` intercepting proxy written in [Blood](https://github.com/anomalyco/blood).**<br>
ClickHouse export via [bloodhouse](https://github.com/filipnyquist/bloodhouse), built-in web UI/API/MCP, and a native desktop addon.

<p align="center">
  <img src="docs/screenshots/history.png" alt="bloodprxy traffic history and flow inspector" width="820">
</p>

## Benchmarks

![Loopback throughput before and after the connection-pool fix](docs/screenshots/benchmark-throughput.svg)

![Large-response payload throughput and H1 worker sweep](docs/screenshots/benchmark-payloads.svg)

Loopback release build on 28 logical CPUs: **298k RPS** HTTP/1.1 keep-alive at 64 clients (2.9× the pre-fix result), **181k RPS** h2c with 8 connections × 8 streams, **3.0 GiB/s** on a transparent 17 MiB HTTP/1.1 response, and **13.9k RPS** on single-reactor HTTP/3. The `bench/` package is a Blood-native closed-loop harness for HTTP/1.1 (keep-alive/new connection), HTTP/2 h2c, HTTP/3 QUIC, large bodies, and direct-origin baselines. Full methodology, tables, and caveats: [`docs/benchmarks.md`](docs/benchmarks.md) · harness options: [`bench/README.md`](bench/README.md).

## Quick start

Requires Blood 0.0.25+, Clang 16+, and the `pkg/http/h3` native QUIC stack (`libngtcp2` 1.25+, `libngtcp2_crypto_ossl`, OpenSSL 3.5+ headers/libraries). The proxy binary links these even without `--h3-addr`.

```sh
blood pkg lock
blood test
blood check
blood lint
blood build bloodprxy.main -o /tmp/bloodprxy
```

```sh
/tmp/bloodprxy proxy \
  --data-dir ~/.bloodproxy \
  --proxy-addr 127.0.0.1:8080 \
  --admin-addr 127.0.0.1:8081
# Optional flags:
# --upstream-ca FILE --clickhouse 'clickhouse://user:pass@host:9000/db'
# --upstream-proxy 'http://user:pass@host:3128'
# --proxy-auth 'user:pass,agent-name:pass' --admin-auth admin:secret
# --workers 20 --h1-handlers 8 --max-flows 50000 --upstream-h2c
# --h3-addr 127.0.0.1:8443 --h3-host localhost
```

The CA is created automatically in the data directory; use the UI or `/ca.pem` to trust it. `--workers` accepts 4–64 (default 20); `--h1-handlers` accepts 1–128 per proxy worker (default 8); `--max-flows` caps retained in-memory history (default 50,000; `0` = unlimited). Run `bloodprxy proxy --help` for every option.

```sh
# HTTP through the proxy
curl --proxy http://127.0.0.1:8080 http://example.test/

# HTTPS MITM (trust the exported CA)
curl --proxy http://127.0.0.1:8080 --cacert ~/.bloodproxy/ca.pem https://example.test/

# Native HTTP/2 (TLS ALPN h2, or cleartext h2c via Upgrade)
curl --http2 --proxy http://127.0.0.1:8080 --cacert ~/.bloodproxy/ca.pem https://example.test/
curl --http2 --proxy http://127.0.0.1:8080 http://example.test/

# Tag AI agents/tools: the Basic-auth username becomes the flow tag
curl --proxy http://claude-code:secret@127.0.0.1:8080 http://example.test/
curl --proxy http://codex:secret@127.0.0.1:8080 http://example.test/

# WebSocket: GET http://host/path HTTP/1.1 with Upgrade: websocket
# MCP over stdio:
BLOODPROXY_ADMIN_ADDR=127.0.0.1:8081 /tmp/bloodprxy mcp-stdio
```

`http://username:password@proxy` tags each flow with `username` (shown in the UI, filters, MCP results, HAR/JSONL, and ClickHouse). With `--proxy-auth` / `BLOODPROXY_AUTH` set, pass one `USER:PASS` or a comma-separated list (`"claude-code:secret, codex:other"`); only listed identities are accepted. With proxy auth off, any Basic credentials are accepted and still tag traffic. Passwords are never stored on flows.

Environment variables: `BLOODPROXY_DATA`, `BLOODPROXY_PROXY_ADDR`, `BLOODPROXY_ADMIN_ADDR`, `BLOODPROXY_CLICKHOUSE_URL`, `BLOODPROXY_UPSTREAM_CA`, `BLOODPROXY_AUTH`, `BLOODPROXY_ADMIN_AUTH`, `BLOODPROXY_UPSTREAM_PROXY`, `BLOODPROXY_H1_HANDLERS`, `BLOODPROXY_UPSTREAM_H2C`, `BLOODPROXY_H3_ADDR`, `BLOODPROXY_H3_HOST`, `BLOODPROXY_MAX_FLOWS`.

The optional desktop addon builds from `desktop/` and connects only to the admin API:

```sh
cd desktop
blood pkg lock
blood build bloodprxy.desktop.main -o /tmp/bloodprxy-desktop
/tmp/bloodprxy-desktop --admin-addr 127.0.0.1:8081 [--admin-auth USER:PASS]
```

## What it does

- **Transparent HTTP/1.1 + CONNECT:** absolute-form requests, streaming tunnels, persistent keep-alive clients, and raw header/body-framing pass-through that preserves ambiguous `Content-Length`/`Transfer-Encoding` framing, casing, and whitespace for smuggling tests.
- **HTTPS MITM:** P-256 CA and cached per-host leaves, TLS 1.3 upstream verification, ALPN `h2`/`http/1.1`, and wildcard/subdomain TLS passthrough patterns for pinned or non-TLS targets.
- **Native HTTP/2:** TLS ALPN `h2`, prior-knowledge `h2c`, client `Upgrade: h2c`, upstream HTTP/2 with fallback, opt-in `--upstream-h2c`, multiplexed concurrent streams, flow control, trailers, classic `CONNECT` inner-TLS MITM (inner H1/H2), and RFC 8441 WebSockets.
- **HTTP/3 QUIC:** opt-in UDP forward-proxy listener terminating QUIC/TLS with a CA leaf, forwarding to HTTP/1.1 origins with capture, rules, and interception.
- **Rules, interception, replay:** host/method/path/agent-tag-scoped header/status/body rules; pause and edit requests, responses, and WebSocket frames (including concurrent H2 streams); replay any flow with method/path/headers/body overrides.
- **Streaming and capture:** SSE (`kind=sse`), WebSocket frame relay/capture (`kind=ws`), chunked bodies, MCP-aware JSON-RPC detection, JSONL history, and HAR 1.2 export. Captures retain 256 KiB per direction; buffered bodies (rewrites/interception/HTTP/3) allow 100 MiB.
- **Agent & tool tagging:** Basic-auth usernames tag captured flows (`username:pass@proxy`), with sidebar agent filters, row badges, filter chips, paused intercept-item tags, MCP `tag` filtering, HAR/JSONL/ClickHouse export, and inherited tags on replay.
- **Interfaces and export:** dark Burp/Caido-inspired web console with HTTP History, Intercept, Repeater, Rules, Scope, MCP, and Settings; native desktop addon with agent filters and Request/Response/Replay tabs; admin REST/SSE API; stateless MCP `2026-07-28` at `POST /mcp` plus `mcp-stdio`; async batched ClickHouse export via bloodhouse; optional proxy/admin Basic auth and upstream proxy chaining; `ca init|show|mint`.

## Docs and layout

| Doc | Contents |
| --- | --- |
| [`docs/benchmarks.md`](docs/benchmarks.md) | Benchmark methodology, tables, memory observations, remaining bottlenecks |
| [`bench/README.md`](bench/README.md) | Load harness options and reproduction commands |
| [`desktop/README.md`](desktop/README.md) | Desktop addon build (Linux Vulkan/wgpu-native, macOS, headless tests) |
| [`docs/blood-upstream-candidates.md`](docs/blood-upstream-candidates.md) | Standard-package improvements found while building this proxy |
| [`docs/adr/0001-phase-0-foundations.md`](docs/adr/0001-phase-0-foundations.md) | Architecture decisions and foundational scope |

`src/` holds the proxy, CA, HTTP/2/3, UI/admin/MCP, exporter, and tests; `bench/` the benchmark harness; `desktop/` the native frontend; `assets/` the web UI sources embedded into `src/ui_assets.blood`; `docs/` screenshots, benchmarks, ADR, and upstream notes.

## Limits and safety

> **Warning:** Blood TLS and cryptography are early pre-alpha and unaudited. Do not use this proxy in production or as a security boundary.

- **TLS:** TLS 1.3 only (no TLS 1.2, client certs, resumption, or OCSP/CRL); use TLS passthrough patterns for TLS-1.2-only or pinned targets.
- **HTTP/2 / HTTP/3:** response body-rewrite rules and WebSocket/upgrade fallback paths use sequential HTTP/1.1 upstreams; HTTP/3 is a single-threaded reactor with HTTP/1.1 upstreams and no `CONNECT`/WebSocket/MASQUE yet. CONNECT is TLS-MITMed unless a passthrough pattern matches.
- **Storage:** recent history stays in memory up to `--max-flows` (default 50,000; oldest exported rows are evicted first when ClickHouse export is enabled, unexported rows are retained for retry; set `0` to disable the cap). Flows are also appended to `flows.jsonl` with a batched writer; startup restores the last 2,000 lines (or fewer when the cap is smaller). `flows.jsonl` itself is append-only until cleared.
- **Interception/UI:** WebSocket interception is per-frame, not reassembled messages; admin binds loopback by default; Basic auth is plain HTTP on loopback or behind a TLS reverse proxy; the desktop addon polls the admin API and needs the Blood UI native toolchain.
- **Secrets/FFI:** `<data-dir>/ca.key` is mode `0600` and never printed; `ca init` refuses to overwrite. No custom FFI symbols (`ffi: Ffi {}` permits `std.os.Libc` for the H2 CONNECT socketpair bridge); captured HTML is shown escaped.

<details>
<summary><strong>Web UI and desktop screenshots</strong></summary>

| | |
| --- | --- |
| ![Intercept](docs/screenshots/intercept.png) | ![MCP](docs/screenshots/mcp.png) |
| Intercept queue with edit/forward/drop | MCP overview and captured calls |
| ![Rules](docs/screenshots/rules.png) | ![Settings](docs/screenshots/settings.png) |
| Rewrite rules | Proxy, CA, agent tagging, and ClickHouse settings |

| | |
| --- | --- |
| ![Desktop history](docs/screenshots/desktop-history.png) | ![Desktop intercept](docs/screenshots/desktop-intercept.png) |
| Traffic history with agent tags and Request/Response/Replay tabs | Intercept queue with toggles and edit/forward/drop |
| ![Desktop rules](docs/screenshots/desktop-rules.png) | ![Desktop server](docs/screenshots/desktop-server.png) |
| Rewrite rules | Server status, scope, and TLS passthrough |

</details>

<details>
<summary><strong>MCP surface</strong></summary>

- **HTTP:** `POST http://127.0.0.1:8081/mcp` (stateless `2026-07-28`; `initialize` compatibility); `GET /mcp` SSE resource updates.
- **Stdio:** `bloodprxy mcp-stdio [--admin-addr IP:PORT] [--admin-auth USER:PASS]`.
- **Tools:** `proxy_status`, `flows_list`, `flows_get`, `flows_search`, `flows_clear`, `har_export`, `replay_send`, `ca_certificate`, `rules_list`, `rules_create`, `rules_update`, `rules_delete`, `intercept_list`, `intercept_resolve`, `intercept_toggle`, `scope_get`, `scope_set`, `mcp_calls_list`. `flows_list` and `flows_search` accept a `tag` filter for agent/tool traffic.
- **Resources:** `bloodprxy://flows`, `bloodprxy://flows/<id>`, `bloodprxy://ca/cert.pem`, `bloodprxy://rules`, `bloodprxy://intercept`, `bloodprxy://status`, `bloodprxy://scope`.
- **Prompts:** `security_review`, `mcp_triage`. Captured traffic is untrusted input: paginate with `limit` and fetch bodies per flow id.

</details>

<details>
<summary><strong>ClickHouse schema</strong></summary>

The exporter auto-creates:

```sql
CREATE TABLE IF NOT EXISTS bloodprxy_flows (
  id UInt64, started_ms UInt64, duration_ms UInt64,
  method String, scheme String, host String, port UInt16, path String, protocol String,
  tls UInt8, alpn String, status UInt16,
  req_headers String, req_body String, req_body_len UInt64, req_truncated UInt8,
  resp_headers String, resp_body String, resp_body_len UInt64, resp_truncated UInt8,
  error String, kind String, source String, parent_id UInt64,
  mcp UInt8, mcp_method String, mcp_tool String,
  req_content_type String, resp_content_type String, request_line String, matched_rule String,
  tag String
) ENGINE = MergeTree
PARTITION BY toDate(toDateTime(started_ms / 1000))
ORDER BY (host, started_ms, id)
TTL toDateTime(started_ms / 1000) + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1
```

The exporter adds `tag String` to older `bloodprxy_flows` tables with `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Inserts are batched up to 500 rows per round and retried from the local store on failure (at-least-once).

</details>
