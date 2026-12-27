<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="bloodprxy logo">
</p>

# bloodprxy

A request-catching HTTP(S) / `CONNECT` intercepting proxy written in [Blood](https://github.com/anomalyco/blood), with ClickHouse export via [bloodhouse](https://github.com/filipnyquist/bloodhouse), a built-in web UI, structured logging, and first-class MCP support.

![Traffic history](docs/screenshots/history.png)

## What works

- **Forward proxy:** HTTP/1.1 absolute-form requests and `CONNECT` tunnels, with bidirectional streaming relay and persistent HTTP/1.1 client connections (keep-alive on the transparent fast path), served through a bounded per-worker connection handler pool so idle persistent clients do not pin an accept worker.
- **Transparent HTTP/1.1 pass-through:** when no request rules or request interception are active, the original request header block is forwarded byte-for-byte after the request-line origin-form rewrite — preserving duplicate/conflicting `Content-Length`, `Transfer-Encoding`, header casing, whitespace, and raw body framing (including chunked wire bytes). When no response rules or response interception are active, the raw upstream response head (status line, duplicate headers, casing, whitespace, `Connection` headers) and raw response body framing are forwarded unchanged too. A lenient head parser accepts ambiguous CL/TE framing and arbitrary method tokens that Blood's strict parser rejects, so request-smuggling payloads reach the origin unmodified.
- **HTTPS MITM:** P-256 CA and per-host leaf certificates minted on demand (`cert_ca_p256` / `cert_leaf_p256`) and cached in memory for 24 hours, TLS 1.3 termination and upstream verification, ALPN `http/2` and `http/1.1`. TLS passthrough host patterns (exact host, subdomain suffix, or leading `*.` wildcard) skip decryption for pinned clients.
- **Native HTTP/2:** ALPN `h2` termination, cleartext `h2c` prior-knowledge clients, and HTTP/1.1 `Upgrade: h2c` upgrades (the upgrade request becomes stream 1; request bodies up to 100 MiB become stream 1 DATA), multiplexed request streams, streaming request/response bodies, flow-control windows and `WINDOW_UPDATE` pumping, trailers, and upstream `h2` negotiation (with automatic `http/1.1` fallback). With `--upstream-h2c`, plain HTTP upstreams are also negotiated through HTTP/1.1 `Upgrade: h2c`. On the fast path (no response body-rewrite rules), streams execute concurrently with request and response header/status/block rules applied in-stream, and request or response-header interception pauses individual streams without stopping the connection: upstream HTTP/2 connections are multiplexed for the active streams of a downstream connection, then returned to a global idle pool shared across client connections when the downstream connection closes; upstream HTTP/1.1 responses also stream concurrently. Classic HTTP/2 `CONNECT` streams terminate inner TLS with a minted leaf certificate (unless a TLS passthrough pattern matches) and capture the inner HTTP/1.1 or HTTP/2 requests; RFC 8441 extended `CONNECT` WebSocket streams are accepted; WebSocket origins are reached either over HTTP/1.1 `Upgrade` or natively with HTTP/2 extended `CONNECT` when the origin negotiates `h2`. Rules, interception, capture, MCP detection, replay-compatible flow records, logging, and ClickHouse export apply to HTTP/2 flows (`protocol=h2`, `alpn=h2`).
- **Streaming protocols:** SSE pass-through with capture (`kind=sse`), WebSocket upgrade relay with frame-level capture (`kind=ws`), chunked request and response bodies, large responses relayed incrementally with bounded capture.
- **Rules:** block (`451`/custom status), add/override headers (`set_header`), remove headers (`remove_header`), change response status (`set_status`), replace a body (`replace_body`), substring body rewrite (`find_replace_body`), with host/method/path matching. Rules can be edited or enabled/disabled in place (`PUT /api/rules/<id>`, MCP `rules_update`, and the desktop/web UI editors and toggles). Request-phase rules keep the HTTP/1.1 client keep-alive path and concurrent HTTP/2 scheduling; response header/status/block rules and request/response-header interception stay on the HTTP/2 fast path, while response body rewrites use the sequential full-featured path. Rules, scope, TLS passthrough patterns, and intercept toggles persist in `<data-dir>/state.json` across restarts.
- **Interactive interception:** pause requests, responses, and client/server WebSocket frames, edit headers/body/frame payloads, forward, drop, or edit-then-forward from the UI, REST API, or MCP. WebSocket frame interception and capture work for both HTTP/1.1 and HTTP/2 WebSocket tunnels. For chunked/close-delimited/SSE responses without body-rewrite rules, response interception pauses a `response-headers` phase and streams the body afterwards (typing a body replaces the whole response). On HTTP/2, multiple streams can pause for request or response-header interception at once; resolving one stream does not block the others.
- **Replay / Repeater:** resend any captured flow with overridden method, path, body, or headers (web UI Repeater, `/api/replay`, and MCP `replay_send`); replays are recorded as linked flows (`source=replay`, `parent_id`).
- **MCP-aware capture:** JSON-RPC bodies and MCP headers (`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`, `Mcp-Session-Id`, ...) are detected and exposed as MCP tool calls; flows get `mcp`, `mcp_method`, and `mcp_tool`.
- **ClickHouse export:** async batched exporter using the bloodhouse native protocol client and connection pool; auto-creates the `bloodprxy_flows` table, with export status/rows shown in the UI and `/api/status`.
- **Own logging & history:** every captured flow is appended as JSON to `<data-dir>/flows.jsonl` and restored into the UI on startup (last 2,000 flows); history can be cleared from the UI/API, and captured traffic can be exported as HAR 1.2 (`/api/export/har`). Operational state and errors are visible through the status API/UI and stderr.
- **Web UI:** traffic history with filtering/search and a request/response inspector, Intercept queue, Repeater, Rules, Scope, MCP overview, and Settings/CA download. Live updates use SSE (`/events`).
- **Native desktop addon:** standalone `bloodprxy-desktop` binary built with Blood `pkg/ui` (GPU-rendered native window, no embedded browser). It connects to a running proxy's admin listener over HTTP for live traffic history and flow inspection, replay overrides, interception toggles with forward/drop, rewrite-rule management, and server/scope settings.
- **MCP server:** stateless MCP `2026-07-28` Streamable HTTP `POST /mcp` (plus `initialize` compatibility for older clients) with tools, resources, resource templates, subscriptions, prompts, and `GET /mcp` SSE resource-update notifications; `bloodprxy mcp-stdio` bridges newline-delimited stdio JSON-RPC to the running proxy, including admin Basic auth via `--admin-auth`/`BLOODPROXY_ADMIN_AUTH`.
- **Access control:** optional HTTP Basic auth on the proxy listener (`--proxy-auth USER:PASS` / `BLOODPROXY_AUTH`, HTTP/2 requests, CONNECT, and h2c) and on the admin UI/REST/SSE/MCP (`--admin-auth USER:PASS` / `BLOODPROXY_ADMIN_AUTH`).
- **Upstream proxy chaining:** `--upstream-proxy [http://][USER:PASS@]HOST:PORT` / `BLOODPROXY_UPSTREAM_PROXY` tunnels all upstream traffic (HTTP, HTTPS MITM, HTTP/2, WebSocket, replays, and raw CONNECT targets) through an upstream HTTP proxy using CONNECT, with optional Basic proxy authentication (credentials redacted from logs/status).
- **CA management CLI:** `ca init`, `ca show`, `ca mint`.

## Build, test, run

Requires Blood 0.0.22+, Clang 16+, and the `pkg/http/h3` native QUIC stack: `libngtcp2` (tested with 1.25.0), `libngtcp2_crypto_ossl`, and OpenSSL 3.5+ headers/libraries. The proxy binary links these even when `--h3-addr` is not enabled.

```sh
blood pkg lock
blood test
blood check
blood lint
blood build bloodprxy.main -o /tmp/bloodprxy
```

Start the proxy (the CA is created automatically in the data directory if missing):

```sh
/tmp/bloodprxy proxy \
  --data-dir ~/.bloodproxy \
  --proxy-addr 127.0.0.1:8080 \
  --admin-addr 127.0.0.1:8081 \
  --upstream-ca /path/to/extra-roots.pem        # optional, replaces system roots
  # --clickhouse 'clickhouse://user:pass@127.0.0.1:9000/default'
  # --upstream-proxy 'http://user:pass@127.0.0.1:3128'
  # --proxy-auth user:pass --admin-auth admin:secret
  # --h1-handlers 16                              # HTTP/1.1 handler slots per worker (default 8)
  # --upstream-h2c                                # try HTTP/1.1 Upgrade: h2c to plain HTTP origins
  # --h3-addr 127.0.0.1:8443                      # HTTP/3 QUIC forward-proxy listener (UDP)
  # --h3-host localhost                           # server name for the HTTP/3 leaf certificate
```

`--workers N` accepts 4–64 (default 20): workers are split between the admin listener (up to 5, or 4 when ClickHouse export is enabled), one ClickHouse exporter when configured, and at least one proxy worker. `--h1-handlers N` accepts 1–128 (default 8) HTTP/1.1 connection handler slots per proxy worker. `--upstream-h2c` opts into origin-side HTTP/2 cleartext upgrade: bodyless plain-HTTP requests on the HTTP/2 fast path or HTTP/1.1 transparent path are sent with `Upgrade: h2c` and `HTTP2-Settings`; a `101 Switching Protocols` response promotes the upstream connection to HTTP/2 stream 1 (later streams multiplex over the pooled connection and are shared between the H1 and H2 paths), while non-101 responses fall back to HTTP/1.1 transparently. `--h3-addr IP:PORT` starts an opt-in HTTP/3 QUIC forward-proxy listener (UDP) whose leaf certificate is minted from the proxy CA for `--h3-host NAME` (default `localhost`); HTTP/3 clients trust `<data-dir>/ca.pem` and send requests with target `:scheme`/`:authority`/`:path`. Captured flows use `protocol=h3` and `alpn=h3`; rules, request/response interception, HAR, MCP metadata, logging, and ClickHouse export apply. Requests are forwarded upstream over HTTP/1.1 (TLS for `https`), bodies up to 100 MiB are buffered, and the single UDP reactor serves one request synchronously at a time.

Then use it with any client:

```sh
# HTTP
curl --proxy http://127.0.0.1:8080 http://example.test/

# HTTPS (trust and download the generated CA from the UI or /ca.pem)
curl --proxy http://127.0.0.1:8080 --cacert ~/.bloodproxy/ca.pem https://example.test/

# HTTPS over native HTTP/2 (ALPN h2 downstream and upstream when offered)
curl --http2 --proxy http://127.0.0.1:8080 --cacert ~/.bloodproxy/ca.pem https://example.test/

# Cleartext h2c prior-knowledge client: connect straight to the proxy port with HTTP/2,
# using :authority / :path to address the target origin (e.g. Node http2.connect('http://127.0.0.1:8080'))
# or let curl negotiate HTTP/1.1 Upgrade: h2c through the proxy:
curl --http2 -x http://127.0.0.1:8080 http://example.test/

# WebSocket over an HTTP proxy
# GET http://host/path HTTP/1.1 + Upgrade: websocket (relayed and captured)

# MCP over stdio (bridges to the running proxy's Streamable HTTP endpoint)
export BLOODPROXY_ADMIN_ADDR=127.0.0.1:8081
bloodprxy mcp-stdio

# Native desktop addon (built separately from desktop/)
/tmp/bloodprxy-desktop --admin-addr 127.0.0.1:8081
```

Environment variables: `BLOODPROXY_DATA`, `BLOODPROXY_PROXY_ADDR`, `BLOODPROXY_ADMIN_ADDR`, `BLOODPROXY_CLICKHOUSE_URL`, `BLOODPROXY_UPSTREAM_CA`, `BLOODPROXY_AUTH`, `BLOODPROXY_ADMIN_AUTH`, `BLOODPROXY_UPSTREAM_PROXY`, `BLOODPROXY_H1_HANDLERS`, `BLOODPROXY_UPSTREAM_H2C` (`1`/`true`/`yes`/`on`). Run `bloodprxy proxy --help` or `bloodprxy mcp-stdio --help` for the full option list; the desktop addon reads `BLOODPROXY_ADMIN_ADDR` and `BLOODPROXY_ADMIN_AUTH`.

### Benchmarks

`bench/` contains a Blood-native closed-loop load harness for a running proxy (HTTP/1.1 keep-alive and new-connection workloads, h2c HTTP/2 multiplexing, HTTP/3 QUIC, large responses, and direct-origin baselines):

```sh
cd bench
blood test
blood build bloodprxy.bench.main -o /tmp/bloodprxy-bench --release
/tmp/bloodprxy-bench --mode h1 --proxy 127.0.0.1:8080 --concurrency 32 --duration-ms 3000
```

See [`bench/README.md`](bench/README.md) for options and [`docs/benchmarks.md`](docs/benchmarks.md) for the latest results, bottleneck findings, and memory observations.

### MCP

- Streamable HTTP: `POST http://127.0.0.1:8081/mcp`
- Stdio bridge: `bloodprxy mcp-stdio [--admin-addr IP:PORT]`
- Protocol: stateless MCP `2026-07-28` with per-request metadata and initialization fallback.
- Tools: `proxy_status`, `flows_list`, `flows_get`, `flows_search`, `flows_clear`, `har_export`, `replay_send`, `ca_certificate`, `rules_list`, `rules_create`, `rules_update`, `rules_delete`, `intercept_list`, `intercept_resolve`, `intercept_toggle`, `scope_get`, `scope_set`, `mcp_calls_list`.
- Resources: `bloodprxy://flows`, `bloodprxy://flows/<id>` (template), `bloodprxy://ca/cert.pem`, `bloodprxy://rules`, `bloodprxy://intercept`, `bloodprxy://status`, `bloodprxy://scope`.
- Prompts: `security_review`, `mcp_triage`.

Captured traffic is untrusted input: paginate with `limit`, fetch bodies for specific ids, and avoid feeding unbounded flow dumps into an agent.

### ClickHouse

Pass `--clickhouse` or set `BLOODPROXY_CLICKHOUSE_URL`. The exporter auto-creates:

```sql
CREATE TABLE IF NOT EXISTS bloodprxy_flows (
  id UInt64, started_ms UInt64, duration_ms UInt64,
  method String, scheme String, host String, port UInt16, path String, protocol String,
  tls UInt8, alpn String, status UInt16,
  req_headers String, req_body String, req_body_len UInt64, req_truncated UInt8,
  resp_headers String, resp_body String, resp_body_len UInt64, resp_truncated UInt8,
  error String, kind String, source String, parent_id UInt64,
  mcp UInt8, mcp_method String, mcp_tool String,
  req_content_type String, resp_content_type String, request_line String, matched_rule String
) ENGINE = MergeTree
PARTITION BY toDate(toDateTime(started_ms / 1000))
ORDER BY (host, started_ms, id)
TTL toDateTime(started_ms / 1000) + INTERVAL 30 DAY
SETTINGS ttl_only_drop_parts = 1
```

Bodies are captured up to 256 KiB per direction; `req_truncated`/`resp_truncated` mark truncated captures. Inserts are batched (up to 500 rows per round) and retried from the local store on failure (at-least-once).

## Web UI

| | |
| --- | --- |
| ![Intercept](docs/screenshots/intercept.png) | ![MCP](docs/screenshots/mcp.png) |
| Intercept queue with edit/forward/drop | MCP server overview and captured MCP calls |
| ![Rules](docs/screenshots/rules.png) | ![Settings](docs/screenshots/settings.png) |
| Rewrite rules | Proxy/CA/ClickHouse settings |

The admin server binds `127.0.0.1` by default and serves the UI, REST endpoints, SSE live updates, `/ca.pem`, and `/mcp`. Set `--admin-auth USER:PASS` (or `BLOODPROXY_ADMIN_AUTH`) to require HTTP Basic auth on admin endpoints; SSE clients can alternatively pass `?token=<base64(user:pass)>`. Keep it on loopback when unauthenticated or put a TLS reverse proxy in front.

## Desktop addon

`desktop/` is a standalone Blood package for a native desktop frontend that attaches to a running proxy in server mode. It keeps the proxy process unchanged and talks only to the admin HTTP API (`/api/status`, `/api/flows`, `/api/rules`, `/api/intercept`, `/api/scope`, `/api/replay`); use it on the same machine or point it at a remote admin listener.

```sh
cd desktop
blood pkg lock        # fetch pinned ui / ui.app packages on first build
blood build bloodprxy.desktop.main -o /tmp/bloodprxy-desktop
/tmp/bloodprxy-desktop --admin-addr 127.0.0.1:8081 [--admin-auth USER:PASS]
```

On Linux the Blood UI toolkit needs Clang 19+, a Vulkan driver, `wgpu-native` v29, and development packages for Wayland, XCB, xkbcommon, FreeType, HarfBuzz, and Fontconfig (see `pkg/ui/README.md` in the Blood checkout for the `BLOOD_CC` setup when `wgpu-native` is not in the system search path). macOS uses Xcode Command Line Tools 16.3+; Windows is experimental. A build without the renderer still compiles and runs headless tests, but the window returns exit code `2`.

| | |
| --- | --- |
| ![Desktop history](docs/screenshots/desktop-history.png) | ![Desktop intercept](docs/screenshots/desktop-intercept.png) |
| Traffic history and flow inspector with replay overrides | Intercept queue with toggles and forward/drop actions |
| ![Desktop rules](docs/screenshots/desktop-rules.png) | ![Desktop server](docs/screenshots/desktop-server.png) |
| Rewrite rules and creation form | Server status, capture scope, and TLS passthrough |

The desktop process runs the admin poller in a background task and the UI in the main thread, so network stalls do not freeze the window. Admin authentication uses the same Basic credentials as the web UI. The link is plain HTTP; keep it on loopback or wrap it in a TLS tunnel, and enable `--admin-auth` if the admin port is reachable by others.

## Known limits / roadmap

- **HTTP/2 scope:** HTTP/2 is accepted over TLS (`h2`, ALPN), as cleartext prior knowledge (`h2c`), and via HTTP/1.1 `Upgrade: h2c` requests on the proxy listener (the upgrade request is injected as stream 1; `Content-Length` and chunked request bodies up to 100 MiB become stream 1 DATA frames, while larger `Content-Length` upgrade requests fall back to an HTTP/1.1 response), and plain HTTP upstreams use HTTP/1.1 unless `--upstream-h2c` is enabled, in which case bodyless requests on the HTTP/2 fast path or HTTP/1.1 transparent path attempt HTTP/1.1 `Upgrade: h2c`; a `101` response switches the upstream connection to HTTP/2 stream 1 (reused and multiplexed through the global HTTP/2 pool) and any other response is relayed as HTTP/1.1. The HTTP/1.1 transparent path converts the upgraded response back to HTTP/1.1, buffers up to 100 MiB, and closes that client connection after the response (like other fallback paths). Paths that take the sequential fallback (HTTP/1.1 responses with rules/interception, WebSocket upgrades, or HTTP/2 response body-rewrite rules) still use HTTP/1.1 upstreams. When an upstream proxy is configured, all targets are reached with CONNECT through it (including plain HTTP), so the upstream proxy must permit CONNECT to the target ports. Classic HTTP/2 `CONNECT` terminates inner TLS over the CONNECT stream and serves inner HTTP/1.1 or HTTP/2 requests (captured as normal flows) unless a TLS passthrough pattern matches, in which case it stays a raw TCP tunnel (`kind=connect`). Non-TLS raw TCP targets need a TLS passthrough pattern because classic CONNECT is TLS-MITMed by default, matching HTTP/1.1 CONNECT. RFC 8441 extended `CONNECT` (`:protocol websocket`) works to both HTTP/1.1 WebSocket origins and HTTP/2 extended-CONNECT origins (`kind=ws`, frames captured). Other extended CONNECT protocols tunnel raw bytes to `:authority`. On the concurrent fast path (no response body-rewrite rules configured), regular streams are scheduled concurrently; request rules (block, header edits, request body rewrite), response block/status/header rules, and request/response-header interception are applied in-stream. Upstream HTTP/2 connections are multiplexed per active downstream connection and returned to a **global idle pool shared across client connections and HTTP/2 workers** when the downstream connection closes; idle connections are reused across downstream sessions (the pool is capped at 128 idle connections), concurrently busy connections are supplemented with new upstream connections, stale idle connections are detected with a readiness poll (including peer FIN/EOF) and dropped, and all idle connections are closed at shutdown. Persistent HTTP/1.1 clients keep a matching upstream connection attached locally (and each HTTP/2 downstream connection keeps its own local H1 upstream pool), so the steady-state fast path avoids a global pool round-trip per request. Idle upstream HTTP/1.1 connections still fall back to a **global pool shared by the HTTP/1.1 proxy workers and the HTTP/2 fast path** (capped at 128 idle connections): idle keep-alive connections are reused across client connections and streams, extra connections are opened for concurrent work, stale pooled connections are detected with the same readiness probe and retried once on the HTTP/1.1 path, and all idle connections are closed at shutdown. Enabling response body-rewrite rules switches to the sequential full-featured path; request and response-header interception stay concurrent on the fast path, with paused H2 response bodies buffered up to 100 MiB while the stream waits for resolution. CONNECT/WebSocket tunnels still run synchronously, holding the downstream connection while open. HTTP/1.1 upstream streams run concurrently and use the global HTTP/1.1 pool on the request-rule/transparent fast path; requests with response rules, interception, or upgrade/tunnel fall back to the sequential one-shot path (closing the client connection). HTTP/1.1 clients to HTTPS origins still use `http/1.1` upstream. `bloodprxy` works around `http.H2Conn` lacking CONNECT/`:protocol` with a frame-level shim (`src/h2wire.blood`); see the upstream candidate notes.
- **HTTP/1.1 connection capacity:** each proxy worker runs up to `--h1-handlers` HTTP/1.1 connection handler slots (default 8, max 128); persistent clients and tunnels beyond that queue in the listener backlog until a slot frees. Raise `--h1-handlers` for many concurrent long-lived HTTP/1.1 clients or tunnels. HTTP/2 connections multiplex many streams per slot.
- **HTTP/3 / QUIC:** the opt-in UDP HTTP/3 forward-proxy listener terminates QUIC/TLS with a CA-minted leaf and applies capture, rules, and interactive request/response interception. It is a single-threaded QUIC server reactor and blocks while forwarding or waiting in the intercept queue; request bodies are capped at 100 MiB and responses are buffered up to 100 MiB before being returned over HTTP/3. Upstream forwarding uses HTTP/1.1 (TLS for `https`), not HTTP/3; HTTP/3 `CONNECT`/WebSocket tunnels, server push, and MASQUE/CONNECT-UDP proxying are future work. Standard HTTP/1.1 `CONNECT` proxies still operate over TCP, so clients must explicitly connect to `--h3-addr` for HTTP/3 interception.
- **TLS:** Blood TLS is **TLS 1.3 only**, early pre-alpha and unaudited — no TLS 1.2, client-certificate auth, resumption, or OCSP/CRL. Use TLS passthrough for TLS-1.2-only, pinned, or non-TLS raw-CONNECT targets. Classic HTTP/2 `CONNECT` uses the same MITM bridge as HTTP/1.1 CONNECT; inner HTTP/2 and HTTP/1.1 requests are captured, intercepted, and exported normally.
- **Response interception:** body-rewriting rules (`replace_body`, `find_replace_body`) buffer the response up to 100 MiB so they can rewrite the complete body. Fixed-length, chunked, close-delimited, and SSE replies without body-rewrite rules pause only the headers (`response-headers`) and then stream their body incrementally; typing a replacement body during header intercept sends it as a complete replacement response. Request interception buffers the full request body; rules/interception also switch request forwarding from raw transparent pass-through to normalized rebuilding.
- **WebSocket interception:** per-frame edit/drop/forward is available for both directions (toggle client/server WS frames in the Intercept tab). Frames are intercepted individually rather than reassembling fragmented messages. Text edits are UTF-8; binary edits use the `edit_b64` resolve action with a base64 payload (the web UI exposes a base64 editor for WS frames and `intercept_list` includes `body_b64`). Capture logs still show lossy frame previews.
- **MCP:** `POST /mcp` answers JSON for clients that accept `application/json` and an SSE `event: message` frame when the client only accepts `text/event-stream`. `GET /mcp` opens a stateless SSE stream that emits `notifications/resources/updated` for URIs registered with `resources/subscribe`/`resources/unsubscribe`; any captured-state change notifies every subscribed URI rather than tracking per-resource changes. `subscriptions/listen` and `server/discover` are minimal.
- **Desktop addon:** the native frontend covers live history/detail, replay overrides (method/path/headers/body), intercept toggles with inline header/body editing (plus WebSocket text/base64 payload editing, reset, and edit-aware forward/drop), rule create/edit (all fields)/enable-disable/delete, and scope/status editing. Intercept fields are single-line text inputs that represent line breaks with `\n`. Desktop `rules` and `scope` refresh through the admin API. It polls the admin API (status checks every 400 ms, UI sampling every 200 ms) rather than holding an SSE connection, and requires a local Blood UI native toolchain for a visible window. An external Blood package build of `pkg/ui` currently needs the `-fno-gnu-inline-asm` workaround documented in the upstream candidates notes.
- **Storage:** local flow store is in memory plus `flows.jsonl`; session history is retained in memory until cleared/restarted (high-throughput runs grow RSS; see `docs/benchmarks.md`), startup restores at most the last 2,000 valid flow lines, and clearing history truncates `flows.jsonl`. Rules, scope, TLS passthrough, and intercept toggles persist in `state.json`; listen addresses, CA settings, auth credentials, ClickHouse, and upstream-proxy settings come from CLI flags/environment on each start. Minted leaf certificates are cached in memory for 24 hours (restart after replacing CA files).
- **Transparency:** raw request/response head and body-framing pass-through applies to HTTP/1.1 requests without active rules/interception for the relevant direction; edited/rules-intercepted responses and H2/h2c conversions necessarily serialize headers. HTTP/1.1 clients can keep their proxy connection alive across multiple requests on the transparent fast path, and pooled upstream HTTP/1.1 connections are reused globally across client connections and HTTP/2 fast-path streams (including for connection-reuse smuggling chains). Requests with response-phase rules, interception, `Upgrade`, or other fallback paths close the client connection after one response. Lenient request parsing still requires CRLFCRLF head termination, and a TE-chunked request body must be decodable by Blood's chunked decoder to be forwarded.

## Safety

> **Warning:** Blood TLS and cryptography are early pre-alpha and unaudited. Do not use this proxy in production or as a security boundary.

- The CA private key is stored in `<data-dir>/ca.key` with mode `0600` and is never printed.
- `bloodprxy` declares no custom FFI symbols (`ffi: Ffi {}` only permits `std.os.Libc`; the HTTP/2 CONNECT MITM bridge uses a `std.os.unix_pair` socketpair between the H2 stream relay and the inner TLS server).
- `ca init` refuses to overwrite an existing CA; `proxy` auto-creates one only when the CA is missing.
- Admin UI/MCP default to loopback only; optional HTTP Basic auth protects the proxy and admin listeners, but plain HTTP endpoints expose Basic credentials to anyone who can sniff the loopback/network path. Upstream proxy and ClickHouse credentials are redacted from status/startup output. Captured HTML is shown as escaped text (never rendered unsandboxed in the UI).

## Layout

```text
package.blood
assets/                     # UI sources + logo.svg (embedded into src/ui_assets.blood)
src/config.blood            # data-only config, env overrides
src/ca.blood                # P-256 CA init/load + per-host leaf minting
src/conn.blood              # blocking plain/TLS connection, TLS 1.3 handshakes, buffered reads
src/httputil.blood          # HTTP/1.1 parsing and rewriting helpers
src/body.blood              # request/response body reading, streaming relay, tunnel + WS frame capture
src/alpn_tests.blood        # TLS ALPN h2 / http/1.1 loopback tests
src/live_tests.blood        # live loopback proxy/origin tests (H1, H2, WS, rules, intercept, concurrent H2 intercept, auth, stale pool)
src/h3_tests.blood          # HTTP/3 QUIC loopback proxy tests (capture, rules, interception)
src/flow.blood              # flow model, shared store, rules, intercept queue, MCP metadata, HAR export
src/auth.blood              # optional Basic auth for proxy and admin listeners
src/wsintercept.blood       # WebSocket frame buffering and per-frame interception
src/proxy.blood             # forward proxy, CONNECT MITM, replay, rules/intercept integration
src/h1pool.blood            # global HTTP/1.1 upstream keep-alive pool and actor protocol
src/h2proxy.blood           # native HTTP/2 downstream sessions, multiplexing, upstream H2 client, CONNECT/WS tunnels
src/h3proxy.blood           # HTTP/3 QUIC forward-proxy listener, capture, rules, interception
src/h2gpool.blood           # global idle pool of upstream HTTP/2 connections
src/h2wire.blood            # HPACK/HEADERS shim for HTTP/2 CONNECT and extended CONNECT
src/admin.blood             # built-in web UI/API/SSE/MCP HTTP server
src/mcp.blood               # MCP dispatch, tools/resources/prompts, stdio bridge
src/export.blood            # bloodhouse ClickHouse exporter
src/main.blood              # CLI
bench/                      # Blood-native HTTP/1.1 + HTTP/2 + HTTP/3 benchmark harness
desktop/                    # standalone native desktop addon package (Blood pkg/ui)
desktop/src/client.blood    # admin HTTP client and base64/url helpers
desktop/src/worker.blood    # background admin poller and action executor
desktop/src/bridge.blood    # shared worker/UI command and snapshot bridge
desktop/src/model.blood     # admin API JSON models and request payloads
desktop/src/state.blood     # desktop reducer/state
desktop/src/draw.blood      # native GPU UI layout (History, Intercept, Rules, Server)
docs/                       # ADR, plan, benchmark results, upstream PR candidates, screenshots
```

Recurring Blood-package improvements found while building this live in [`docs/blood-upstream-candidates.md`](docs/blood-upstream-candidates.md).
