// Same in-memory data shape as the private harness (entity-lookup /
// aggregate-read) — a Map lookup, not a DB query, isolating framework
// dispatch/serialization overhead for a fair comparison.

export const entityStore = new Map<string, {
  updates: number; firstSeenMs: number; lastSeenMs: number;
  aTotal: number; aAvg: number; aMax: number; aCount: number;
  aSpread: number; aBaseline: number; aRate: number;
}>();

entityStore.set('entity-000000', {
  updates: 170, firstSeenMs: 1700000000000, lastSeenMs: 1700003600000,
  aTotal: 12345, aAvg: 725, aMax: 5000, aCount: 17,
  aSpread: 312.4, aBaseline: 812.1, aRate: 0.4,
});

export const tenantAggregates = new Map<string, {
  aTotal: number; aCount: number; aAvg: number; aMax: number; aEma: number; aRate: number;
  bCount: number; bRate: number;
  cCount: number; cRate: number;
  dCount: number; dTotal: number; dRate: number;
}>();

tenantAggregates.set('t1', {
  aTotal: 9876543, aCount: 128479, aAvg: 76.9, aMax: 50000, aEma: 812.1, aRate: 4.2,
  bCount: 3421, bRate: 1.1,
  cCount: 987654, cRate: 42.3,
  dCount: 5321, dTotal: 654321, dRate: 2.1,
});
