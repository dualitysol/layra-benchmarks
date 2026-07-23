import { schema } from '@layra/proto';

export interface IEntityLookupRequest {
  entityId: string;
}

export interface IEntityLookupResponse {
  found: number;
  updates: number;
  firstSeenMs: number;
  lastSeenMs: number;
  metricATotal: number;
  metricAAvg: number;
  metricAMax: number;
  metricACount: number;
  metricASpread: number;
  metricABaseline: number;
  metricARate: number;
}

export interface IAggregateReadResponse {
  found: number;
  asOfMs: number;
  metricATotal: number;
  metricACount: number;
  metricAAvg: number;
  metricAMax: number;
  metricAEma: number;
  metricARate: number;
  metricBCount: number;
  metricBRate: number;
  metricCCount: number;
  metricCRate: number;
  metricDCount: number;
  metricDTotal: number;
  metricDRate: number;
}

export const EntityLookupRequestSchema = schema<IEntityLookupRequest>(
  import.meta.dirname!,
  '../proto/entity-lookup-request.proto',
  'EntityLookupRequest',
  { poolSize: 1024 },
);

export const EntityLookupResponseSchema = schema<IEntityLookupResponse>(
  import.meta.dirname!,
  '../proto/entity-lookup-response.proto',
  'EntityLookupResponse',
  { poolSize: 1024 },
);

export const AggregateReadResponseSchema = schema<IAggregateReadResponse>(
  import.meta.dirname!,
  '../proto/aggregate-read-response.proto',
  'AggregateReadResponse',
  { poolSize: 1024 },
);
