# bloodprxy benchmark harness

`bloodprxy-bench` is a Blood-native closed-loop load generator for a running `bloodprxy`
server. It starts its own local HTTP/1.1 keep-alive origin, drives HTTP/1.1, h2c HTTP/2, or
HTTP/3 (QUIC) traffic through the proxy, and reports throughput, latency percentiles, and byte
rates.

The harness shares one process between its blocking origin handlers and load workers; it is a
convenient reproducible loopback benchmark, not a multi-host load appliance. Results, methodology,
and bottleneck notes live in [`../docs/benchmarks.md`](../docs/benchmarks.md).

## Build

The benchmark package uses the same toolchain and native HTTP/3 prerequisites as the root package
(Blood 0.0.25+, Clang, `libngtcp2` 1.25+, OpenSSL 3.5+):

```sh
cd bench
blood pkg lock
blood test
blood check
blood lint
blood build bloodprxy.bench.main -o /tmp/bloodprxy-bench --release
```

When HTTP/3 libraries are in a non-system prefix, point `BLOOD_CC` at a compiler wrapper that adds
the matching include/library paths and run the binary with `LD_LIBRARY_PATH` set, as for the root
package.

## Run

Start a proxy with the desired worker/handler configuration, then run one or more workloads:

```sh
/tmp/bloodprxy proxy \
  --data-dir /tmp/bp-bench-data \
  --proxy-addr 127.0.0.1:18080 \
  --admin-addr 127.0.0.1:18081 \
  --workers 20 --h1-handlers 8

# HTTP/1.1 persistent connections through the proxy
/tmp/bloodprxy-bench --mode h1 --proxy 127.0.0.1:18080 \
  --concurrency 32 --duration-ms 3000 --warmup-ms 500 --response-bytes 64

# HTTP/1.1 new connection per request
/tmp/bloodprxy-bench --mode h1-new --proxy 127.0.0.1:18080 \
  --concurrency 8 --duration-ms 3000 --warmup-ms 500

# Cleartext HTTP/2 (h2c prior knowledge), multiplexed streams
/tmp/bloodprxy-bench --mode h2 --proxy 127.0.0.1:18080 \
  --concurrency 4 --streams 8 --duration-ms 3000 --warmup-ms 500

# Direct origin baseline (no proxy)
/tmp/bloodprxy-bench --mode h1-origin --concurrency 8 \
  --duration-ms 3000 --warmup-ms 500

# HTTP/3 (proxy started with --h3-addr 127.0.0.1:18443 --h3-host localhost)
/tmp/bloodprxy-bench --mode h3 --h3-addr 127.0.0.1:18443 --h3-host localhost \
  --ca-pem /tmp/bp-bench-data/ca.pem --concurrency 1 --duration-ms 3000 --warmup-ms 500
```

Clear accumulated history between runs so long sweeps do not skew results (`curl -X DELETE
http://127.0.0.1:18081/api/flows`).

## Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--mode h1\|h1-new\|h1-origin\|h2\|h3` | `h1` | Workload. `h1-origin` bypasses the proxy. |
| `--proxy HOST:PORT` | `127.0.0.1:18080` | Proxy listener for `h1`, `h1-new`, and `h2`. |
| `--h3-addr HOST:PORT` | `127.0.0.1:8443` | UDP listener for `h3`. |
| `--h3-host NAME` | `localhost` | Certificate server name for `h3`. |
| `--ca-pem PATH` | empty | Proxy CA PEM used to verify HTTP/3 TLS (required for `h3`). |
| `--concurrency N` | `1` | Parallel connections/workers, 1..64. |
| `--streams N` | `1` | HTTP/2 streams per connection, 1..64. |
| `--duration-ms N` | `3000` | Measured window after warmup. |
| `--warmup-ms N` | `500` | Warmup before samples are recorded. |
| `--response-bytes N` | `64` | Origin response body size. |
| `--path PATH` | `/bench` | Request path. |
| `--origin-workers N` | auto | Origin handler slots, 0..512. Auto is `concurrency` for H1/H3 and `concurrency * streams` for H2; worker groups beyond 64 create additional blocks of blocking origin handlers. |

Output is one `RESULT` line with mode, concurrency, streams, requests, errors, requests/second
(`rps`), response bytes/second (`mibps`), `p50_us`/`p90_us`/`p99_us`/`max_us`, and the first error
message. Latency is measured around one complete request from send to response body completion.

## Harness scope and caveats

- At most 64 concurrent load worker closures per process are spawned by `std.tasks`; higher
  `--concurrency` values are rejected.
- HTTP/3 mode drives one synchronous `http.h3.Client` per worker; the proxy's H3 listener is a
  single-threaded QUIC reactor, so extra workers increase queueing rather than throughput.
- The local origin and the load workers run in the same benchmark process. On a saturated machine
  their combined CPU use is part of the measured wall time; compare with the matching
  `--mode h1-origin` baseline and watch per-process CPU if you need proxy-only capacity.
- Response captures in proxy flows are capped at 256 KiB `CAPTURE_CAP` by the proxy; body sizes in
  this harness exercise forwarding/buffering limits, not full-body retention in the UI store.
- The harness is intentionally plain HTTP for H1/H2 and verifies TLS on H3; HTTPS MITM performance
  can be measured separately with a real TLS client against a TLS origin.
