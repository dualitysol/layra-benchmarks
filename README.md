# Layra Benchmarks

Real, reproducible throughput/capacity comparisons between Layra (the
private `@layra/{server,http,uws,proto,rbac}` stack) and NestJS, run in
CI on both GitHub-hosted and self-hosted runners. Private repo — the
harness uses the real private packages directly, not a public stand-in.

## Layout

```
harness/          Minimal Layra demo (entity-lookup / aggregate-read
                   use-cases, RBAC-guarded + unguarded, HTTP + WS)
nestjs-server/     NestJS comparison servers (Fastify HTTP, three WS
                   variants: @fastify/websocket, uWestJS)
bench/             Load-test scripts (autocannon for HTTP, custom
                   WS scripts — autocannon has no WS support)
.github/workflows/ CI: one workflow per tier (see below)
```

## The two CI tiers, and why they differ

| | GitHub-hosted (`benchmark-hosted.yml`) | Self-hosted (`benchmark-selfhosted.yml`) |
|---|---|---|
| Runner | `ubuntu-latest` (2 cores / 7GB RAM) | this machine |
| HTTP | Layra (`@layra/http`) vs NestJS+Fastify | same |
| WS throughput | Layra (`@layra/uws`) vs NestJS+Fastify+ws | same, **+ NestJS+Fastify+uWestJS** (3-way) |
| WS connection-scale (200k+, one core) | — | yes |

GitHub-hosted runners don't have the RAM/fd headroom for a 200k-connection
client alongside 8 sharded server instances, so that test — and the
uWestJS 3-way comparison, to keep the two tiers' scope distinct — is
self-hosted-only. Self-hosted CI is currently a **draft** (`if: false`
guard in the workflow): the self-hosted runner registered under this
GitHub account is scoped to a different org than this repo, so it can't
pick up jobs here yet. Everything in it has been run and verified
locally on this machine — remove the guard once a runner is registered
to this repo/org.

Both tiers need a repository secret **`LAYRAJS_CI_TOKEN`** — a GitHub
PAT with read access to the private `layrajs/*` package repos
(`proto`, `rbac`, `server`, `http`, `uws`). The harness's `package.json`
depends on them via `git+ssh` URLs; the workflow rewrites those to
authenticated `https` for the duration of the job.

## What's actually measured

Both `entity-lookup` (unguarded) and `aggregate-read` (RBAC/JWT-guarded)
read from a plain in-memory `Map` — no database, no computation on the
request path. This isolates framework dispatch + serialization + auth
cost, deliberately narrow.

**HTTP** uses `@layra/http` (`node:http`), not `@layra/uws` — pitting
uWS's C++ socket core against NestJS+Fastify's plain HTTP stack would
measure "custom socket layer vs Node's http module," not "framework
dispatch overhead." `@layra/uws` is the fair comparison point on the
**WS** side instead, against its actual counterparts.

**WS** runs two different metrics, deliberately not conflated:
- **Churn** — fresh connection per operation. Dominated by TCP
  handshake + WS upgrade cost, not dispatch — both stacks land in the
  same few-thousand-ops/sec range regardless of framework.
- **Sustained** — one connection, many repeated round trips (every
  repeat re-runs the real guard). This is the fair analogue to HTTP's
  req/s over reused keep-alive connections, and the one that actually
  isolates dispatch/auth cost.

## Results (this machine, one session — see Scope notes)

### HTTP — Layra (`@layra/http`) vs NestJS + Fastify

| | req/s | vs. Layra |
|---|---:|---:|
| Layra — unguarded | 63,873 | 1.0x |
| Layra — guarded | 53,516 | 1.0x |
| NestJS+Fastify — unguarded | 38,533 | 1.7x slower |
| NestJS+Fastify — guarded | 16,931 | 3.2x slower |

### WS (sustained) — Layra (`@layra/uws`) vs NestJS + Fastify + ws

| | round-trips/s | vs. Layra |
|---|---:|---:|
| Layra — unguarded | 133,152 | 1.0x |
| Layra — guarded | 124,161 | 1.0x |
| NestJS+Fastify+ws — unguarded | 69,217 | 1.9x slower |
| NestJS+Fastify+ws — guarded | 22,020 | 5.6x slower |

### WS (sustained) 3-way — adds NestJS + Fastify + uWestJS (self-hosted tier)

| | round-trips/s |
|---|---:|
| Layra (`@layra/uws`) — unguarded | 140,201 |
| Layra (`@layra/uws`) — guarded | 132,357 |
| NestJS+Fastify+ws — unguarded | 70,354 |
| NestJS+Fastify+ws — guarded | 22,122 |
| NestJS+Fastify+**uWestJS** — unguarded | 129,968 |
| NestJS+Fastify+**uWestJS** — guarded | 34,561 |

**This is the most interesting number in the whole suite.** When NestJS
uses the *same* transport as Layra (uWebSockets.js, via uWestJS) instead
of the `ws` library, the unguarded numbers converge closely — 140k vs
130k, ~8% apart — confirming that most of Layra's unguarded-path
advantage over `@fastify/websocket` is the **transport** (uWS vs `ws`),
not framework magic. The guarded numbers stay far apart regardless of
transport (132k vs 34.5k) — that gap is the RBAC bitmask vs
`jsonwebtoken` cost, and transport choice doesn't touch it.

### WS connection-scale: 200,000 concurrent, one core

```
200,000 / 200,000 held, 0 failures
```

Sharded across 8 `@layra/uws` instances (25k connections/port — one
client machine's ephemeral-port pool, ~28k ports, is a *client-side*
ceiling per destination port, not a server one; sharding the
destination port gives each shard its own independent pool).
`bench/bench-ws-scale.mjs`, self-hosted only. Override target/port count
via workflow inputs (`connection_target`, `connection_ports`) for 500k+
if the runner has the RAM/fds.

## Metrics beyond RPS: event-loop delay, GC, memory

clinic.js Doctor only emits HTML reports (`collect()` → file →
`visualize()` → HTML) — no console/JSON output mode, so it doesn't fit
a CI log. `harness/src/perf-monitor.ts` (duplicated in
`nestjs-server/src/perf-monitor.ts`) covers the same ground with
`perf_hooks` directly, printed to each server's own stdout every 5s:

```
[perf:periodic] eld_ms(min=9.06 p50=10.13 p99=11.21 max=11.51 stddev=0.17) gc(count=6 totalMs=8.0 maxMs=2.44) mem_mb(rss=109.7 heapUsed=21.1)
```

CI tails each server's log after its benchmark phase, so these show up
right in the job output next to the RPS numbers — no artifact download
needed to see them.

## Known issue: uWestJS 1.0.1 bugs (found and worked around)

Two real bugs in `uwestjs@1.0.1`, found by direct testing before
committing to it, not assumed:

1. **Decorator param-binding is swapped.** A `@SubscribeMessage()`
   handler using `@MessageBody()`/`@ConnectedSocket()` receives the
   socket wrapper where the message payload should be, and vice versa
   — reproduced directly (sent `{ch:'x'}`, the handler received a
   `UwsSocketImpl` instance instead). **Workaround:** use the adapter's
   raw `setWebSocketHandler()` API instead of decorators — confirmed
   bug-free, and it's what `ws-stream-uwestjs.ts` uses.
2. **The adapter's WS listen socket never binds unless the Nest module
   has at least one `@WebSocketGateway()`-decorated provider** — even
   when routing entirely through the raw handler API and never calling
   `registerGateway()`. Without one, `adapter.create()` is silently
   never invoked and the port never opens. **Workaround:**
   `uwestjs-gateway-stub.ts` — an empty `@WebSocketGateway()` class,
   present only so Nest's module scanner triggers adapter init.
3. **No upgrade-time header/query capture** — confirmed by reading
   `uws.adapter.js` directly, no `getUrl`/`getQuery` handling exists.
   Auth token travels in the message body instead of a Bearer header
   for this target only (same one-verify cost, different wire
   placement) — see `ws-stream-uwestjs.ts` for exactly how.

## Reproduce it yourself

```bash
cd harness && npm install
npm run start:http   # @layra/http, :4000
npm run start:ws     # @layra/uws state-push, :4001

cd ../nestjs-server && npm install
npm run start          # Fastify + @fastify/websocket, :4100
npm run start:uwestjs  # Fastify + uWestJS, :4200 (HTTP) / :8099 (WS)

cd ../bench && npm install
node bench-http.mjs
node bench-ws.mjs               # 2-way
node bench-ws-selfhosted.mjs    # 3-way, needs the uwestjs server running too
node bench-ws-scale.mjs         # connection-scale — needs 8 harness WS
                                 # instances (WS_PORT=4001..4008)
```

The harness needs the private `layrajs/*` packages — `npm install`
there requires either SSH access to those repos or the same
`insteadOf` git rewrite the CI workflows use.

## Scope and honesty notes

- Numbers are from one machine (12th-gen Intel i7-12700H laptop CPU),
  one session — indicative, not a universal constant.
- Both endpoints read pre-computed in-memory data — this measures
  dispatch/serialization/auth overhead, not database throughput or
  business logic.
- Churn and sustained WS numbers measure genuinely different things;
  see "What's actually measured" above before comparing either one to
  the HTTP numbers directly.
