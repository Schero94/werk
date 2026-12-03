// Large TypeScript fixture for testing Source Control diff viewer performance and layout stability.

export interface MetricSample {
  id: string;
  timestamp: number;
  service: string;
  region: 'us-east-1' | 'us-west-2' | 'eu-central-1' | 'ap-southeast-1';
  latencyMs: number;
  statusCode: number;
  bytesIn: number;
  bytesOut: number;
  tags: Record<string, string>;
  errorMessage?: string;
}

export interface AggregatedWindow {
  windowStart: number;
  windowEnd: number;
  service: string;
  count: number;
  errorCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  totalBytesIn: number;
  totalBytesOut: number;
}

export interface AlertRule {
  id: string;
  name: string;
  description: string;
  service: string;
  metric: 'p95Ms' | 'p99Ms' | 'errorRate' | 'throughput';
  threshold: number;
  windowSeconds: number;
  severity: 'info' | 'warning' | 'critical';
  enabled: boolean;
}

export interface AlertEvent {
  ruleId: string;
  triggeredAt: number;
  observedValue: number;
  threshold: number;
  severity: AlertRule['severity'];
  summary: string;
}

export function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const clamped = Math.max(0, Math.min(100, p));
  const index = Math.ceil((clamped / 100) * sortedValues.length) - 1;

  return (
    sortedValues[Math.max(0, Math.min(sortedValues.length - 1, index))] ?? 0
  );
}

export function aggregateSamples(
  samples: MetricSample[],
  windowSizeMs: number,
): AggregatedWindow[] {
  const buckets = new Map<string, MetricSample[]>();

  for (const sample of samples) {
    const windowStart =
      Math.floor(sample.timestamp / windowSizeMs) * windowSizeMs;
    const key = `${sample.service}:${windowStart}`;
    const existing = buckets.get(key);

    if (existing) {
      existing.push(sample);
    } else {
      buckets.set(key, [sample]);
    }
  }

  const results: AggregatedWindow[] = [];

  for (const [key, group] of buckets.entries()) {
    const [service, startStr] = key.split(':');
    const windowStart = Number(startStr);
    const latencies = group.map(item => item.latencyMs).sort((a, b) => a - b);
    let errorCount = 0;
    let totalBytesIn = 0;
    let totalBytesOut = 0;
    let maxMs = 0;

    for (const item of group) {
      if (item.statusCode >= 500 || item.errorMessage) {
        errorCount += 1;
      }

      totalBytesIn += item.bytesIn;
      totalBytesOut += item.bytesOut;

      if (item.latencyMs > maxMs) {
        maxMs = item.latencyMs;
      }
    }

    results.push({
      windowStart,
      windowEnd: windowStart + windowSizeMs,
      service: service ?? 'unknown',
      count: group.length,
      errorCount,
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      p99Ms: percentile(latencies, 99),
      maxMs,
      totalBytesIn,
      totalBytesOut,
    });
  }

  return results.sort((a, b) =>
    a.windowStart !== b.windowStart
      ? a.windowStart - b.windowStart
      : a.service.localeCompare(b.service),
  );
}

export function evaluateAlertRules(
  windows: AggregatedWindow[],
  rules: AlertRule[],
): AlertEvent[] {
  const events: AlertEvent[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;

    for (const win of windows) {
      if (win.service !== rule.service) continue;

      let observed = 0;

      if (rule.metric === 'p95Ms') {
        observed = win.p95Ms;
      } else if (rule.metric === 'p99Ms') {
        observed = win.p99Ms;
      } else if (rule.metric === 'errorRate') {
        observed = win.count === 0 ? 0 : win.errorCount / win.count;
      } else {
        observed =
          win.count / Math.max(1, (win.windowEnd - win.windowStart) / 1000);
      }

      if (observed >= rule.threshold) {
        events.push({
          ruleId: rule.id,
          triggeredAt: win.windowEnd,
          observedValue: Number(observed.toFixed(4)),
          threshold: rule.threshold,
          severity: rule.severity,
          summary: `[${rule.severity.toUpperCase()}] ${rule.name} on ${win.service}: observed ${observed.toFixed(2)} >= ${rule.threshold} (window ${new Date(win.windowStart).toISOString()})`,
        });
      }
    }
  }

  return events;
}

export const DEFAULT_ALERT_RULES: AlertRule[] = [
  {
    id: 'rule-api-p95-latency',
    name: 'API Gateway High P95 Latency',
    description:
      'Fires when 95th percentile response time exceeds 450ms over a 60-second tumbling window.',
    service: 'api-gateway',
    metric: 'p95Ms',
    threshold: 450,
    windowSeconds: 60,
    severity: 'warning',
    enabled: true,
  },
  {
    id: 'rule-api-p99-latency',
    name: 'API Gateway Critical P99 Latency',
    description:
      'Fires when 99th percentile response time exceeds 1200ms over a 60-second tumbling window.',
    service: 'api-gateway',
    metric: 'p99Ms',
    threshold: 1200,
    windowSeconds: 60,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'rule-api-error-rate',
    name: 'API Gateway Elevated 5xx Rate',
    description:
      'Fires when more than 2% of requests return a 5xx response or record an unhandled error.',
    service: 'api-gateway',
    metric: 'errorRate',
    threshold: 0.02,
    windowSeconds: 60,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'rule-worker-p95-latency',
    name: 'Job Worker Slow Execution',
    description:
      'Fires when background job worker p95 duration crosses 3000ms for sustained periods.',
    service: 'job-worker',
    metric: 'p95Ms',
    threshold: 3000,
    windowSeconds: 60,
    severity: 'warning',
    enabled: true,
  },
  {
    id: 'rule-worker-error-rate',
    name: 'Job Worker Failure Spike',
    description:
      'Fires when background job worker failure ratio exceeds 5% in a single aggregation window.',
    service: 'job-worker',
    metric: 'errorRate',
    threshold: 0.05,
    windowSeconds: 60,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'rule-auth-p99-latency',
    name: 'Auth Service Token Verification Delay',
    description:
      'Fires when token verification p99 latency exceeds 250ms, which can cascade to downstream APIs.',
    service: 'auth-service',
    metric: 'p99Ms',
    threshold: 250,
    windowSeconds: 60,
    severity: 'warning',
    enabled: true,
  },
  {
    id: 'rule-billing-error-rate',
    name: 'Billing Processor Error Threshold',
    description:
      'Fires immediately when billing processor error rate reaches 1% or higher.',
    service: 'billing-service',
    metric: 'errorRate',
    threshold: 0.01,
    windowSeconds: 60,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'rule-search-throughput',
    name: 'Search Indexer Throughput Surge',
    description:
      'Informational alert when search indexing throughput exceeds 200 operations per second.',
    service: 'search-indexer',
    metric: 'throughput',
    threshold: 200,
    windowSeconds: 60,
    severity: 'info',
    enabled: true,
  },
];

export class RollingMetricsBuffer {
  private readonly maxAgeMs: number;
  private readonly samples: MetricSample[] = [];

  constructor(maxAgeMs = 15 * 60 * 1000) {
    this.maxAgeMs = maxAgeMs;
  }

  push(sample: MetricSample): void {
    this.samples.push(sample);
    this.evictExpired(sample.timestamp);
  }

  pushBatch(batch: MetricSample[]): void {
    let newest = 0;

    for (const item of batch) {
      this.samples.push(item);

      if (item.timestamp > newest) {
        newest = item.timestamp;
      }
    }

    if (newest > 0) {
      this.evictExpired(newest);
    }
  }

  evictExpired(nowMs: number): number {
    const cutoff = nowMs - this.maxAgeMs;
    let keepIndex = 0;

    for (let i = 0; i < this.samples.length; i += 1) {
      const sample = this.samples[i];

      if (sample && sample.timestamp >= cutoff) {
        this.samples[keepIndex] = sample;
        keepIndex += 1;
      }
    }

    const removed = this.samples.length - keepIndex;
    this.samples.length = keepIndex;

    return removed;
  }

  snapshot(service?: string): MetricSample[] {
    if (!service) return [...this.samples];

    return this.samples.filter(item => item.service === service);
  }

  summarize(windowSizeMs = 60_000): AggregatedWindow[] {
    return aggregateSamples(this.samples, windowSizeMs);
  }

  evaluate(
    rules: AlertRule[] = DEFAULT_ALERT_RULES,
    windowSizeMs = 60_000,
  ): AlertEvent[] {
    const windows = this.summarize(windowSizeMs);

    return evaluateAlertRules(windows, rules);
  }

  get size(): number {
    return this.samples.length;
  }

  clear(): void {
    this.samples.length = 0;
  }
}

export function generateSyntheticSamples(
  count: number,
  startTimeMs: number,
  stepMs = 250,
): MetricSample[] {
  const services = [
    'api-gateway',
    'auth-service',
    'billing-service',
    'job-worker',
    'search-indexer',
  ] as const;

  const regions: MetricSample['region'][] = [
    'us-east-1',
    'us-west-2',
    'eu-central-1',
    'ap-southeast-1',
  ];

  const output: MetricSample[] = [];

  for (let i = 0; i < count; i += 1) {
    const service = services[i % services.length] ?? 'api-gateway';
    const region = regions[i % regions.length] ?? 'us-east-1';
    const baseLatency =
      service === 'job-worker'
        ? 620
        : service === 'search-indexer'
          ? 180
          : service === 'billing-service'
            ? 240
            : 85;

    const spike = i % 37 === 0 ? baseLatency * 4.5 : (i % 13) * 11;
    const failed = i % 53 === 0;

    output.push({
      id: `sample-${String(i).padStart(6, '0')}`,
      timestamp: startTimeMs + i * stepMs,
      service,
      region,
      latencyMs: Math.round(baseLatency + spike),
      statusCode: failed ? 503 : 200,
      bytesIn: 512 + (i % 25) * 128,
      bytesOut: 2048 + (i % 40) * 256,
      tags: {
        env: 'production',
        version: `2.${i % 5}.${i % 12}`,
        cluster: `${region}-primary`,
      },
      errorMessage: failed
        ? 'Upstream connection reset before response headers'
        : undefined,
    });
  }

  return output;
}

export function formatWindowReport(windows: AggregatedWindow[]): string {
  const lines: string[] = [
    'Window Start             | Service         | Count | Errors | P50ms | P95ms | P99ms | Maxms',
    '-------------------------+-----------------+-------+--------+-------+-------+-------+------',
  ];

  for (const win of windows) {
    const start = new Date(win.windowStart).toISOString();
    const service = win.service.padEnd(15, ' ');
    const count = String(win.count).padStart(5, ' ');
    const errors = String(win.errorCount).padStart(6, ' ');
    const p50 = String(win.p50Ms).padStart(5, ' ');
    const p95 = String(win.p95Ms).padStart(5, ' ');
    const p99 = String(win.p99Ms).padStart(5, ' ');
    const max = String(win.maxMs).padStart(5, ' ');
    lines.push(
      `${start} | ${service} | ${count} | ${errors} | ${p50} | ${p95} | ${p99} | ${max}`,
    );
  }

  return lines.join('\n');
}
