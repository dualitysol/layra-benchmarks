// Lightweight perf_hooks-based instrumentation — event-loop delay, GC
// pauses, and memory, printed to stdout (which CI captures in the job
// log). clinic.js Doctor only emits HTML reports, not console/JSON, so
// this covers the same ground (tick-rate stability, GC pause behavior)
// in a format that reads directly in a CI log.
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';

const eld = monitorEventLoopDelay({ resolution: 10 });
eld.enable();

let gcCount = 0;
let gcTotalMs = 0;
let gcMaxMs = 0;

new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    gcCount++;
    gcTotalMs += entry.duration;
    if (entry.duration > gcMaxMs) gcMaxMs = entry.duration;
  }
}).observe({ entryTypes: ['gc'] });

function fmt(n: number): string {
  return n.toFixed(3);
}

export function printPerfSnapshot(label: string): void {
  const mem = process.memoryUsage();
  console.log(
    `[perf:${label}] ` +
    `eld_ms(min=${fmt(eld.min / 1e6)} p50=${fmt(eld.percentile(50) / 1e6)} ` +
    `p99=${fmt(eld.percentile(99) / 1e6)} max=${fmt(eld.max / 1e6)} stddev=${fmt(eld.stddev / 1e6)}) ` +
    `gc(count=${gcCount} totalMs=${gcTotalMs.toFixed(1)} maxMs=${gcMaxMs.toFixed(2)}) ` +
    `mem_mb(rss=${(mem.rss / 1048576).toFixed(1)} heapUsed=${(mem.heapUsed / 1048576).toFixed(1)})`,
  );
}

/** Print a snapshot every intervalMs — call once at boot. Doesn't keep the process alive by itself. */
export function startPeriodicPerfReport(intervalMs = 5000): void {
  setInterval(() => printPerfSnapshot('periodic'), intervalMs).unref();
}
