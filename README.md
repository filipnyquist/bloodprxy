# bloodprxy

A request-catching HTTP(S) / `CONNECT` intercepting proxy written in [Blood](https://github.com/anomalyco/blood), with ClickHouse export via [bloodhouse](https://github.com/filipnyquist/bloodhouse), its own logging/web UI, and first-class MCP support.

> **Status: Phase 0 (foundations).** This checkout currently contains project scaffolding, the CLI/config skeleton, P-256 CA + per-host leaf issuance, and a TLS 1.3 loopback probe. Proxy listeners, MITM forwarding, storage, UI and MCP arrive in later phases — see [`docs/superpowers/plans/2026-12-24-phase-0.md`](docs/superpowers/plans/2026-12-24-phase-0.md).

> [!WARNING]
> **Blood TLS and cryptography are early pre-alpha and unaudited. Do not use in production.**
> The CA/MITM surfaces built here are experimental and their APIs will change.

## Build, test, run

Requires Blood 0.0.22+ and Clang 16+.

```sh
blood pkg lock
blood test
blood check
blood lint
blood build bloodprxy.main -o /tmp/bloodprxy
```

## Phase 0 CLI

```sh
# version + help
/tmp/bloodprxy version
/tmp/bloodprxy help

# create a local P-256 CA (default data dir: .bloodproxy, or $BLOODPROXY_DATA)
/tmp/bloodprxy ca init /tmp/bloodprxy-data/ca
/tmp/bloodprxy ca show /tmp/bloodprxy-data/ca
/tmp/bloodprxy ca mint localhost /tmp/bloodprxy-data/ca

# terminate TLS 1.3 with a freshly minted leaf for one connection and verify with curl
/tmp/bloodprxy tls-probe --data-dir /tmp/bloodprxy-data/ca --host localhost --port 18443 &
curl --noproxy '*' --cacert /tmp/bloodprxy-data/ca/ca.pem \
  --resolve localhost:18443:127.0.0.1 https://localhost:18443/
```

Environment overrides: `BLOODPROXY_DATA`, `BLOODPROXY_PROXY_ADDR`, `BLOODPROXY_ADMIN_ADDR`.

### CA on-disk layout

| File | Contents | Mode |
| --- | --- | --- |
| `ca.der` | CA certificate (DER) | owner-only (new-file default) |
| `ca.pem` | CA certificate (PEM), used by clients/curl | owner-only (new-file default) |
| `ca.key` | Raw 32-byte P-256 private scalar | `0600` |

`ca init` refuses to overwrite an existing CA. The private key is never printed or included in
`Show` output.

## Phase 0 decisions

- [`docs/adr/0001-phase-0-foundations.md`](docs/adr/0001-phase-0-foundations.md) — Phase 0 scope, dependencies, CA layout and TLS boundaries.
- [`docs/blood-upstream-candidates.md`](docs/blood-upstream-candidates.md) — improvements that belong in Blood's standard packages and can be proposed as PRs.
- `pkg/tls`, `pkg/tls.io` are used from Blood's own packages; `clickhouse` is pinned to bloodhouse `v0.7.0` as a Git dependency (Blood path dependencies must live inside the same checkout).

## Layout

```text
package.blood
src/config.blood        # data-only config, env overrides
src/ca.blood            # P-256 CA init/load + per-host leaf minting
src/tls_probe.blood     # one-shot TLS 1.3 HTTP probe
src/main.blood          # CLI entry point
src/*_tests.blood       # unit + loopback integration tests
docs/                   # ADR, plan, upstream candidates
```
