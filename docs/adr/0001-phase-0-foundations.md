# ADR 0001: Phase 0 foundations

Status: accepted (2026-12-24)

## Context

`bloodprxy` is a request-catching HTTP(S)/`CONNECT` proxy in Blood, intended to grow into a
Burp-style interception proxy with ClickHouse export via `bloodhouse`, its own logging/web UI, and
first-class MCP support. Before building the proxy data plane we need a working foundation: repo
layout, dependency wiring, config/CLI, certificate authority + leaf minting, and a real TLS 1.3
loopback validation with `curl`.

## Decisions

1. **Standalone repo, namespace `bloodprxy`.** The project lives in its own Blood package rather
   than inside the Blood checkout. Reusable protocol work stays on public Blood package APIs;
   improvements that belong in Blood are tracked in `docs/blood-upstream-candidates.md` for
   separate PRs.

2. **Dependencies.** Direct deps are `tls` and `tls.io` from Blood (`.Blood`) plus `clickhouse`
   (bloodhouse) as a Git dependency pinned to `v0.7.0`. Blood `.Path` dependencies must be
   workspace members inside the same checkout, so sibling `../bloodhouse` cannot be referenced by
   path from this repo; the Git tag matches the sibling library's release. `clickhouse` is wired
   now but not used until the export phase.

3. **CA layout and parameters.** `ca init` creates a self-signed P-256 CA
   (`tls.cert_ca_p256`) under `<data_dir>`:
   - `ca.der` — DER certificate
   - `ca.pem` — PEM certificate for clients/curl
   - `ca.key` — raw 32-byte P-256 scalar, mode `0600`
   It refuses to overwrite any existing CA file. Default validity is 365 days for the CA and 30
   days for leaves, with a 5-minute backdate skew. Keys and serials come from
   `std.sys.Random.Live`, rejecting out-of-range scalars and all-zero serials. Private key bytes
   are never rendered by `Show`, CLI output, or errors.

4. **Leaf issuance.** `CaAuthority.mint_leaf` mints a fresh P-256 leaf for one DNS name or IP
   literal using `tls.cert_leaf_p256`, returning DER/PEM and a PKCS#8 PEM key. `LeafCert.identity`
   builds a `tls.ServerIdentity`. The Phase 0 probe builds a per-connection `tls.ServerConfig`
   with `fallback = Some(0)` so clients that omit SNI (for example IP literals) still get the
   minted leaf.

5. **TLS scope and warning.** Only TLS 1.3 is supported (`pkg/tls`); there is no TLS 1.2, client
   certificate auth, resumption, or OCSP/CRL. Blood TLS is pre-alpha and unaudited, so every
   surface carries the warning. A native TLS backend or TLS 1.2 work is deferred to Phase 4.

6. **Phase 0 probe.** `tls-probe` binds `127.0.0.1` (port 0 or chosen), accepts one TCP
   connection, runs a TLS 1.3 server handshake with a minted leaf, reads one HTTP/1.1 request over
   ALPN `http/1.1`, writes a fixed response, and closes with a clean `close_notify`. This is a
   validation harness, not the proxy listener; it proved `curl --cacert ca.pem` verifies the
   chain and completes TLS 1.3.

7. **Defaults stay local.** Config defaults bind proxy/admin addresses to `127.0.0.1` and default
   the data directory to `.bloodproxy`; `BLOODPROXY_*` env vars override them. The web UI and
   MCP server are not started in Phase 0.

## Consequences

- Phase 1 can build the proxy core on tested CA/leaf primitives and TLS server handshake code.
- Until `pkg/tls` gains a ClientHello SNI peek helper (upstream candidate 1), the proxy must either
  create a per-connection `TlsServer` for the `CONNECT` authority or parse SNI itself.
- `tls.io.Stream.close` aborts without `close_notify`; callers needing a clean TLS close use
  `shutdown_write` + `Shutdown.close` (upstream candidate 2).
- `clickhouse` v0.7.0 remains unused until the storage/exporter phase; its caps are already
  declared in the manifest.
