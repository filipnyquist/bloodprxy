# Blood upstream candidates

Improvements discovered while building `bloodprxy` that belong in Blood's own standard packages
(`std/` or `pkg/`). Nothing here has been applied to the Blood checkout; each entry is scoped so it
can become a focused PR against `anomalyco/blood`.

## Candidate 1 — `pkg/tls`: expose ClientHello SNI peek

**Where:** `pkg/tls` (`handshake/server_wire.blood` already contains `srv_read_server_name`).

**Problem:** A MITM proxy must choose which minted leaf certificate to load before completing a
TLS server handshake. `tls.ServerConfig` takes a fixed `identities` list and an optional `fallback`,
so a proxy that knows only `CONNECT host:port` can create a one-identity `TlsServer` for that host,
but cannot react to a ClientHello whose SNI differs (or to a `CONNECT` to an IP whose SNI names a
host). Today downstream code would have to duplicate ClientHello parsing, including record
framing, fragmentation, and extension bounds.

**Suggested API:** a pure, capability-free helper (name TBD) in `pkg/tls` that inspects buffered
TLS records and returns one of `NeedMore`, `Some(ServerName)` or `Refused`, e.g.
`tls.client_hello_sni(rx: [u8]) -> SniPeek` with `SniPeek` covering incomplete/malformed/absent.
It must reuse the existing strict `ServerName` and extension checks and impose the same size
bounds as the handshake.

**Tests:** reuse existing ClientHello fixtures in `pkg/tls/handshake_server_cursor_tests.blood`;
cover fragmented ClientHello, missing SNI, malformed extension lengths, non-ASCII names and
oversized records.

## Candidate 2 — `pkg/tls/io`: clean-close convenience

**Where:** `pkg/tls/io/stream.blood`.

**Problem:** `Stream.close` deliberately aborts and closes the descriptor without sending
`close_notify`. A downstream server or client that writes a response and then calls
`Stream.close` causes the peer to observe TLS truncation (`Flow.Failed { error: Truncated }`), which
is easy to miss because the method name reads like a normal close. We hit this in the Phase 0
loopback probe and had to call `Stream.shutdown_write` + `Shutdown.close` instead.

**Suggested API:** either add `Stream.finish(move s: Stream) needs { std.sys.Net }` that queues
`close_notify`, drains best-effort, and closes (matching the common one-shot case of
`shutdown_write` + `Shutdown.close`), or rename/document `close` as an abort at the API level
(`close_abort`). Keep `close_notify`/`shutdown_write` for callers that need the socket afterwards.

**Tests:** extend `pkg/tls/io/stream_tests.blood`: one side writes bytes then calls the new clean
close; the peer reads the bytes and reaches `Flow.Ended` (not `Failed`), without a close timeout.

## Candidate 3 — `pkg/http` WebSocket server state machine

**Where:** `pkg/http` (`websocket.blood` has codec + upgrade helpers; `client/ws_client.blood`
has a sans-I/O client).

**Problem:** `bloodprxy` must terminate WebSocket connections on the client side to capture and
intercept frames. Today it can reuse `ws_encode_frame`/`ws_decode_frame` and the upgrade response
helper, but there is no `WsServer` state machine mirroring `WsClient` (handshake validation,
fragmentation/reassembly, control-frame rules, close handshake, UTF-8 validation).

**Suggested API:** a `WsServer` alongside `WsClient` with `connect_into` equivalent taking a
validated HTTP upgrade request, `receive`, `send_text`/`send_binary`/`ping`/`pong`/`close`, and
shared `WsEvent`/`WsMessage`/`WsClose` types, reusing the existing codec. Add optional
`Sec-WebSocket-Extensions` refusal by default.

**Tests:** mirror `pkg/http/ws_client_tests.blood` in both roles, including fragmented messages,
interleaved pings, invalid UTF-8, masked client frames, and close-code validation.

## Candidate 4 — `pkg/http/h2`: CONNECT and RFC 8441 Extended CONNECT

**Where:** `pkg/http/h2` (`recv.blood` declines CONNECT with `501`; `fields.blood` refuses to
serialize CONNECT; `H2Socket` has no tunnel stream mode).

**Problem:** HTTP/2 forward-proxy semantics need stream-scoped CONNECT (RFC 9113 §8.5) and
WebSocket over HTTP/2 needs Extended CONNECT with `:protocol websocket` (RFC 8441). Ordinary
request/response H2 streams already work, so this is specifically for CONNECT streams and
h2-tunneled WebSockets. `bloodprxy` currently accepts these on the downstream connection by
rewriting HEADERS blocks through a stateless HPACK shim (`src/h2wire.blood`) before `H2Conn`
sees them; native support would remove the extra decode/re-encode pass and also let upstream
H2 clients open extended CONNECT streams directly.

**Suggested API:** allow the H2 server and client to open a CONNECT stream with a validated
`:authority` (and optional `:protocol`, `:scheme`, `:path`), expose the stream as a bidirectional
byte stream with `H2StreamEvent::Data`/`send_data` and correct END_STREAM/RST_STREAM
(`CONNECT_ERROR`) mapping, and advertise/require `SETTINGS_ENABLE_CONNECT_PROTOCOL` when extended
CONNECT is enabled.

**Tests:** add wire-level tests in `pkg/http/h2_stream_tests.blood` for classic CONNECT
(`:scheme`/`:path` rejected), extended CONNECT gating on the setting, data both directions, half
close, reset, and connection flow-control accounting for tunnel streams. Note that
`H2Conn.open_stream` on the client role also rejects CONNECT (`meta.connect` fails `Protocol`),
so a downstream client test of CONNECT MITM currently needs raw HEADERS/DATA frames.

## Candidate 5 — `pkg/http`: raw-socket H2 adapter / helper

**Where:** `pkg/http/h2` and `pkg/http/server/duplex.blood`.

**Problem:** `H2Conn` is sans-I/O and usable, but bridging an already-terminated TLS connection into an HTTP/2 proxy requires replicating how `H2Socket` owns/parses frames, flow-control credit, stream lifetimes, and header/body ordering. A small public helper that drives an `H2Conn` over an arbitrary `BufRead`/`Conn` (or exposes a blocking stream wrapper) would let proxy implementations support HTTP/2 without importing `h2/socket.blood` internals.

**Suggested API:** a `http.H2Conn`-backed transport adapter taking any reader/writer pair (bytes in, bytes out) plus a callback for completed stream requests; or publish the framing/loop portions used by `H2Socket` as reusable functions. Also expose whether `receive_stream` consumed bytes or flushed queued outbound DATA (e.g. a `receive_stream_progress` result) so a blocking adapter can return after a `WINDOW_UPDATE` drains its send window instead of waiting for the next higher-level stream event. `bloodprxy` currently detects cursor movement in its own `H2Session` wrapper. Tests: loopback HTTP/2 request/response and streaming SSE over the adapter.

## Candidate 6 — `std`/`pkg/tls`: `TlsEstablished` should expose negotiated ALPN without field moves

**Where:** `pkg/tls/io/stream.blood` (`Handshake` / `Stream`).

**Problem:** `Handshake.advance` returns `Drive.Open { stream }` and a separate `Stream.alpn()` accessor, while `TlsEstablished`-style wrappers in downstream code must either keep the `tls.io.Stream` wrapper or manually unpack fields. A tiny `Stream.alpn()`-preserving convenience constructor (or keeping `alpn` accessible while destructuring) would simplify custom connection wrappers; `Stream.from_session` currently requires manually threading the ALPN value. Low priority, but it removes boilerplate for every custom TLS transport consumer.

## Candidate 7 — `std.sys.Net`: readiness probe that includes peer EOF

**Where:** `std/sys/net.blood` (`Net.readable`), `std/os/net.blood` (`bytes_readable`).

**Problem:** `Net.readable` is implemented with `FIONREAD` and documented as the queued byte count,
so it returns `0` both for an idle socket and for a peer that sent FIN/RST with no unread payload.
Connection pools and multiplexed event loops that use it as a non-blocking readiness check cannot
notice a closed idle peer; `bloodprxy` had to add a zero-timeout `std.sys.Poll` probe
(`fd_readable` in `src/conn.blood`) to detect hangup/EOF before reading. Adding the poll fallback
also means opening a short-lived poller on each check.

**Suggested API:** a `std.sys.Net.ready(fd: std.os.Fd) -> u64` or `poll_ready(fd)` op whose contract
covers data, EOF/hangup, and error readiness (with a `Net.Live` default using existing poll
primitives), or a documented note plus a reusable helper for zero-timeout readiness checks. Keep
`readable` as the queued-byte query or rename it `queued_bytes` so callers pick the right one.

**Tests:** loopback socket pair tests covering ready bytes, idle socket, graceful FIN, abrupt RST,
and already-closed descriptor.

## Candidate 8 — `compiler` + `pkg/ui`: external package build rejects `ui`'s `.deplibs` inline asm

**Where:** `compiler/emit/native` (external package `-fno-gnu-inline-asm`), `pkg/ui/linux/ui_linux.h`
(`UI_LINUX_DEP_LIB`).

**Problem:** External `.Blood`/`.Git` dependencies are compiled with `-fno-gnu-inline-asm` for FFI
confinement. `pkg/ui` uses GNU inline asm in `UI_LINUX_DEP_LIB` to emit ELF
`SHT_LLVM_DEPENDENT_LIBRARIES` records when optional desktop headers are present, so a normal
external project depending on `ui` fails with `error: GNU-style inline assembly is disabled` as
soon as the Linux dev headers are installed. Building `ui` as a workspace package (without the
external flag) works, and a headless build without headers avoids most uses; `bloodprxy`'s
desktop package had to wrap `BLOOD_CC` to strip the flag for local rendering.

**Suggested fix:** mark `pkg/ui`'s Linux C sources as allowed inline-asm units, or make
`UI_LINUX_DEP_LIB` conditional on a compiler-supplied macro so external units emit nothing, or
emit dependent-library records through a manifest/link mechanism that does not need inline asm.
Add a CI case building a tiny external package that depends on `ui` with the Linux dev headers
present.

**Tests:** compile a throwaway package with `Dep { name: "ui", source: .Blood, allow_ffi: true,
allow_callbacks: ["blood_ui_live_relayout_cb"] }` on Linux with Wayland/XCB headers and a wgpu
header on the include path; assert the link succeeds without stripping compiler flags.

## Candidate 9 — `pkg/ui`: `SharedDocument` has no public text read-back

**Where:** `pkg/ui/editor.blood` (`SharedDocument`).

**Problem:** `View.editor` edits a caller-owned `SharedDocument`, and `Scene.edit_document` updates
its private document, but the type exposes no public method to read the committed text back.
Downstream apps that want to attach a multiline editor to an API-backed form (for example editing
an intercepted HTTP header/body or a WebSocket payload in `bloodprxy.desktop`) cannot obtain the
edited string without reimplementing the document layer or forking the UI package.

**Suggested API:** `pub fn SharedDocument.text(s: SharedDocument) -> str` (and optionally
`rev` / `len`) returning the committed document text, plus a way to observe committed changes from
`View.editor` / `update` (revision in state or an edit message). Keep the no-copy read path for
callers that only inspect length/rev.

**Tests:** create a `SharedDocument`, mount a pane, apply an edit through
`Scene.edit_document`, assert `text()` returns the new string and that the returned revision
tracks the edit.


## Candidate 10 — `std.sys.Unix` is not `Shareable` across parallel worker closures

**Where:** `std/sys/unix.blood` (`std.sys.Unix` service) and `compiler/own` service wiring.

**Problem:** A library function that needs `std.sys.Unix` cannot be called from a
`std.tasks.parallel_for` / `par_map` closure (`std.sys.Unix` is not a shareable service), even
though `std.sys.Unix.pair()` is a useful local IPC/socketpair primitive for tunnel bridges and
tests. Inside `bloodprxy`, the HTTP/2 CONNECT MITM bridge spawns a child task from a proxy worker
that runs under `parallel_for`, so it had to call `std.os.unix_pair` through `std.os.Libc`
(inline `provide { std.os.Libc }`) and declare `ffi: Ffi {}` in `package.blood` solely to satisfy
the service check.

**Suggested API:** make `std.sys.Unix.Live` `Shareable` (it holds no mutable state; every op is
stateless over FDs) or expose a `std.sys.Net.socketpair`/`std.sys.Unix` op on the already
shareable `Net` service.

**Tests:** a test that calls a helper needing `std.sys.Unix` from `std.tasks.par_map` with
`PoolTasks`, creates a socketpair, and round-trips bytes; plus `blood check` on a package using
`std.sys.Unix.pair()` in parallel workers without an `ffi` declaration.


## Candidate 11 — `pkg/http/h2`: `H2Conn` cannot adopt an HTTP/1.1 `Upgrade: h2c` stream 1

**Where:** `pkg/http/h2/send.blood` (`H2Conn.open_stream`) and `pkg/http/h2/recv.blood`.

**Problem:** An h2c client or server must treat the HTTP/1.1 request sent before `101 Switching
Protocols` as HTTP/2 stream 1, already half-closed on the request side. `H2Conn` has no API to
seed a connection with stream 1: `open_stream` always emits HEADERS (and as a client increments
`last_request`), while a server needs an incoming request stream before it can send response
HEADERS. `bloodprxy` works around this by calling `H2Conn.open_stream` to register stream 1 and
then truncating the emitted HEADERS bytes (`H2Session.open_client_h2c_upgrade`); that only works
because the current HPACK encoder is stateless, and it cannot represent an adopted server stream
without a synthetic inbound HEADERS frame.

**Suggested API:** `H2Conn.adopt_client_stream(c, id, meta, outgoing)` / a
`H2Conn.adopt_server_request(id, fields)` helper that registers stream 1 with the proper meta and
half-closed state without emitting or consuming a HEADERS frame, plus a clean way to obtain the
client SETTINGS payload for the `HTTP2-Settings` header.

**Tests:** loopback h2c upgrade where request/response bytes on stream 1 are exchanged without
HTTP/2 HEADERS for the upgraded request, followed by a second stream 3 request on the upgraded
connection.


## Candidate 12 — `pkg/quic`: documented `libngtcp2 >= 1.16` does not build `quic_shim.c`

**Where:** `pkg/quic/package.blood` / `pkg/quic/README.md` (minimum version) and `pkg/quic/quic_shim.c`.

**Problem:** `pkg/quic/README.md` states `libngtcp2 >= 1.16` (tested on 1.25.0), but Ubuntu
26.04's `libngtcp2-dev` 1.16.0 headers do not declare the APIs used unconditionally by
`quic_shim.c` (`ngtcp2_conn_in_draining_period2`, `ngtcp2_conn_get_streams_bidi_left2`,
`ngtcp2_conn_get_streams_uni_left2`, and others), so building an external consumer fails with
undeclared-function errors until ngtcp2 1.25.0 is installed from source. Downstream packages
following the documented manifest hit this before compiling any HTTP/3 code.

**Suggested fix:** bump the documented/tested minimum version in `pkg/quic` (and its docs) to
the first release that exports the `*2` APIs, or guard the newer calls behind version checks /
fallbacks for older libngtcp2. Add a CI job that builds `pkg/quic/` against the distro's packaged
`libngtcp2-dev` version.

**Tests:** build `quic_shim.c` against the oldest supported distro libngtcp2 headers in CI, and
an endpoint loopback test to confirm the fallback paths behave the same.

## Candidate 13 — `std.tasks.for_n_unordered` caps blocking worker concurrency at 64

**Where:** `std/tasks.blood` (`PAR_MAX_RUNS = 64`, `for_n_unordered`, `parallel_for`).

**Problem:** `for_n_unordered(n, max_concurrency, f)` clamps the number of workers to 64. For
side-effecting blocking work where each `f(i)` loops for the lifetime of a connection (proxy
handler slots, tunnel workers) or runs a full-duration benchmark worker, indices beyond 64 are
never started until an earlier worker returns. That silently caps `--h1-handlers 128` to 64
effective slots per proxy worker and makes a benchmark with 128 concurrent origin connections hang
unless callers manually split workers into nested groups of 64. The same ceiling applies to
`parallel_for` and `for_n_bounded` when closures are long-lived rather than short per-index tasks.

**Suggested API:** expose the 64-run ceiling in the docs/signature (for example a
`for_n_unordered_with_limit` or an error when `max_concurrency > PAR_MAX_RUNS`), or let the
scheduler create blocking OS workers beyond 64 for blocking/`from` closures. At minimum document
that long-lived blocking `f(i)` callers must partition `n` into groups of at most 64.

**Tests:** run 80 blocking workers that each wait on a barrier/channel and assert all 80 enter
concurrently (or assert the documented grouped workaround), and a `bloodprxy`-style accept loop
test with `--h1-handlers 128`.
