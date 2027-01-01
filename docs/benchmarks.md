# Benchmarks

This is a reproducible loopback performance snapshot for the benchmark harness in
[`bench/`](../bench). Numbers are from a single shared machine and are useful for relative
comparisons and regression hunting, not as a capacity guarantee.

![Throughput before and after the connection-pool fix](screenshots/benchmark-throughput.svg)

![Large-response throughput and worker sweep](screenshots/benchmark-payloads.svg)

## Environment and method

- Host: Linux `7.0.0-43-generic` x86_64, 28 logical CPUs, 61 GiB RAM.
- Data directory on `/tmp` (tmpfs).
- Blood 0.0.22, release build (`blood build ... --release`). The package now tracks Blood 0.0.25;
  these numbers were recorded on 0.0.22.
- Each result: 500 ms warmup then a 1500 ms measured closed-loop window; `bloodprxy` and the
  benchmark harness run on loopback; no ClickHouse export.
- The harness starts a local keep-alive HTTP/1.1 origin and the load workers in one process. Its
  CPU load is therefore included in the wall-clock capacity of the machine. Use the
  `--mode h1-origin` baseline to see the direct loopback origin+client ceiling.
- Between runs the proxy history is cleared (`DELETE /api/flows`), keeping the in-memory store and
  JSONL log from carrying previous runs' records.

Reproduce:

```sh
cd bench
blood build bloodprxy.bench.main -o /tmp/bloodprxy-bench --release

/tmp/bloodprxy proxy --data-dir /tmp/bp-bench-data \
  --proxy-addr 127.0.0.1:18080 --admin-addr 127.0.0.1:18081 \
  --workers 20 --h1-handlers 8 &
```

Then run the individual workloads from [`bench/README.md`](../bench/README.md).

## Headline results

### Before and after the connection-pool and lock fixes

The first benchmark pass exposed a serialization bottleneck in the per-request global HTTP/1.1
upstream pool path (the actor round-trip was hit for every request on persistent H1 connections
and for every H2 stream) and unnecessary repeated store locking/flow cloning. The fixes keep a
matching upstream H1 connection attached to each persistent H1 client connection, keep a
downstream-local H1 upstream pool per H2 connection, combine request-plan/flow-record lock passes,
and move owned JSONL recording out of the store critical section.

| Workload | Before RPS (p50) | After RPS (p50) | Change |
| --- | ---: | ---: | ---: |
| H1 persistent, concurrency 1 | 30,667 (31.9 µs) | 35,592 (27.0 µs) | +16% |
| H1 persistent, concurrency 8 | 91,627 (81.1 µs) | 185,284 (40.4 µs) | +102% |
| H1 persistent, concurrency 32 | 93,478 (350.5 µs) | 277,166 (102.9 µs) | +196% |
| H1 persistent, concurrency 64 | 103,191 (698.2 µs) | 298,373 (190.7 µs) | +189% |
| H2 h2c, `1 connection × 8 streams` | 30,879 (234.6 µs) | 37,592 (197.6 µs) | +22% |
| H2 h2c, `1 connection × 32 streams` | 20,510 (1436.2 µs) | 26,643 (1158.4 µs) | +30% |

### Final default-proxy matrix (`--workers 20 --h1-handlers 8`)

All runs are 64-byte responses unless noted.

| Workload | Requests | RPS | MiB/s | p50 | p90 | p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H1 persistent c1 | 53,388 | 35,592 | 2.17 | 27.0 µs | 31.7 µs | 47.8 µs |
| H1 persistent c8 | 277,926 | 185,284 | 11.31 | 40.4 µs | 58.5 µs | 67.5 µs |
| H1 persistent c32 | 415,749 | 277,166 | 16.92 | 102.9 µs | 185.8 µs | 293.4 µs |
| H1 persistent c64 | 447,559 | 298,373 | 18.21 | 190.7 µs | 361.2 µs | 582.3 µs |
| H1 new connection per request c1 | 11,519 | 5,760 | 0.35 | 150.5 µs | 222.0 µs | 587.4 µs |
| H1 new connection per request c32 | 54,357 | 27,179 | 1.66 | 698.7 µs | 2.58 ms | 4.12 ms |
| H2 h2c c1 × s1 | 38,856 | 25,904 | 1.58 | 37.8 µs | 40.6 µs | 55.3 µs |
| H2 h2c c1 × s8 | 56,388 | 37,592 | 2.29 | 197.6 µs | 264.0 µs | 326.5 µs |
| H2 h2c c1 × s32 | 39,964 | 26,643 | 1.63 | 1.16 ms | 1.27 ms | 2.12 ms |
| H2 h2c c4 × s8 | 199,581 | 133,054 | 8.12 | 223.7 µs | 297.6 µs | 395.8 µs |
| H2 h2c c8 × s8 | 271,905 | 181,270 | 11.06 | 272.0 µs | 626.2 µs | 901.4 µs |
| H2 h2c c4 × s32 | 137,012 | 91,341 | 5.58 | 1.23 ms | 1.81 ms | 3.23 ms |
| H3 QUIC c1 | 20,858 | 13,905 | 0.85 | 69.0 µs | 79.5 µs | 104.9 µs |

Direct origin baseline with the same harness (no proxy):

| Workload | RPS | p50 | p99 |
| --- | ---: | ---: | ---: |
| H1 origin c1 | 83,338 | 11.8 µs | 16.2 µs |
| H1 origin c8 | 417,526 | 13.6 µs | 32.8 µs |
| H1 origin c32 | 825,064 | 28.7 µs | 95.9 µs |

The proxy adds about 15 µs of single-connection request latency over the origin baseline. At
higher concurrency the host's 28 logical CPUs are shared by the proxy (about 13 CPU-seconds per
wall second in one c32 sample), the benchmark origin, and the load workers, so the direct-origin
ceiling is not an apples-to-apples proxy-only comparison.

### Worker and handler configuration sweep

H1 persistent, concurrency 32 and 64, 64-byte responses:

| `--workers` | Proxy workers | c32 RPS | c64 RPS |
| ---: | ---: | ---: | ---: |
| 4 | 1 | 186,629 | 179,430 |
| 8 | 3 | 275,931 | 276,329 |
| 20 | 15 | 283,686 | 298,362 |
| 64 | 59 | 272,499 | 199,141 |

At `--workers 20 --h1-handlers 8`, varying handler slots at concurrency 64 gave 150k RPS with
`--h1-handlers 1`, 312k with 8, and 227k with 32. The default `20 workers / 8 handlers` is near
the best point on this host; extra worker/handler threads increase shared-store contention more
than they add throughput for short keep-alive requests.

### Large responses and body rewriting

| Path | Origin body | RPS | Payload rate | p50 |
| --- | ---: | ---: | ---: | ---: |
| H1 transparent persistent, c1 | 1 MiB | 1,913 | 1,913 MiB/s | 520.7 µs |
| H1 transparent persistent, c1 | 17 MiB | 179 | 3,049 MiB/s | 5.68 ms |
| H2 transparent h2c, c1 × s1 | 1 MiB | 1,233 | 1,233 MiB/s | 807.7 µs |
| H3 transparent QUIC, c1 | 1 MiB | 387 | 387 MiB/s | 2.48 ms |
| H1 `replace_body` response rule, new conn/request | 17 MiB origin → 2 B client | 45.3 | ~760 MiB/s read+rewrite | 22.4 ms |

Transparent streaming paths relay bodies without a 16 MiB limitation; the 17 MiB case exercises
the raised 100 MiB buffered limit only when a response body-rewrite rule or H3 buffering requires
the complete body.

### Memory and history retention

- Idle proxy (`--workers 20`): ~18 MB RSS and ~149 threads.
- Before the history cap: after a 2 s c32 H1 run (558,662 measured requests, plus warmup;
  666,416 flows stored), ~591 MB RSS and a 503 MB `flows.jsonl` on tmpfs.
- With the default `--max-flows 50000` cap, a 1.5 s c32 run stored 402,875 measured requests in
  the JSONL log while retaining 50,102 flows in memory: ~106 MB RSS at 269k RPS (p99 298 µs),
  versus ~507 MB RSS at 274k RPS (p99 314 µs) with `--max-flows 0` on the same host. History is
  trimmed in proportional batches (half the cap, minimum 256 rows) so eviction adds about 2%
  throughput overhead instead of the ~25% seen with small frequent trims.
- Every flow is still appended to `flows.jsonl`; startup restores only the last 2,000 lines (or
  fewer when `--max-flows` is smaller). Remaining resource growth is the append-only log file and
  any ClickHouse export backlog while the exporter is unavailable.

## Findings and remaining work

1. **Global H1 pool actor was the dominant scaling bottleneck** for H1 keep-alive and H2 streams.
   Connection-local upstream caching (H1) and per-downstream local H1 pooling (H2) removed the
   per-request actor ping-pong. The global pool remains the fallback and cross-connection reuse
   mechanism.
2. **Store lock passes reduced:** H1 request planning, H2 request planning, and flow recording now
   perform one locked pass each instead of separate fast-path/rule/auth/scope/add calls. The
   remaining H1/H2 store read/record paths still serialize on the single `FlowStore` mutex.
3. **H2 multiplexing is useful but single-connection throughput is bounded by the one worker
   serving that connection.** Throughput scales with H2 connections (`c4 × s8` = 133k, `c8 × s8` =
   181k); more than ~8 streams per connection raises queueing latency without adding throughput.
4. **H3 is a single-threaded reactor** with whole-response buffering (up to 100 MiB), so 1 MiB
   responses cost ~2.5 ms and sequential throughput is ~14k RPS for small replies. Concurrent H3
   clients serialize behind the reactor.
5. **Flow history growth is now bounded by default.** The JSONL log is batched: concurrent
   finish calls enqueue into the flow store and one flush owner coalesces pending lines into a
   single open/write/close per batch while other workers continue handling traffic. The flow store
   trims history in batches of up to half the cap (minimum 256 rows) down to `--max-flows`
   (default 50,000) when ClickHouse export is disabled; when export is enabled it keeps
   unexported rows (`id > last_exported_id`) and evicts only rows already committed to ClickHouse,
   so down exporters do not lose rows. A post-batching sanity run on the same host sustained
   271–278k RPS at c32 and 288–296k RPS at c64 (within the run-to-run noise of the earlier
   277k/298k table) while removing one open/write/close per flow. Remaining growth is the
   append-only `flows.jsonl` file itself and any ClickHouse backlog while the exporter is
   unavailable.
