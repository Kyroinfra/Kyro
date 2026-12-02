import type { BenchResult } from './result';

export interface Thresholds {
  maxLatencyIncreasePct: number;
  maxQualityDropPct: number;
}

export interface CompareRow {
  metric: string;
  baseline: number;
  current: number;
  /** (current - baseline) / baseline * 100. Negative is worse for quality. */
  pct: number | null;
  delta: number;
  /** True for the metrics the thresholds actually gate on. */
  gated: boolean;
  regressed: boolean;
}

export interface CompareOutcome {
  ok: boolean;
  incompatible: string[];
  warnings: string[];
  rows: CompareRow[];
}

function embeddingModel(result: BenchResult): string {
  const embedding = (result.config as { embedding?: { model?: string } }).embedding;
  return embedding?.model ?? 'unknown';
}

function pctChange(baseline: number, current: number): number | null {
  if (baseline === 0) {return null;}
  return ((current - baseline) / baseline) * 100;
}

function row(
  metric: string,
  baseline: number | null | undefined,
  current: number | null | undefined,
  gated: boolean,
  regressed: boolean,
): CompareRow | null {
  if (baseline === null || baseline === undefined) {return null;}
  if (current === null || current === undefined) {return null;}
  return {
    metric,
    baseline,
    current,
    pct: pctChange(baseline, current),
    delta: current - baseline,
    gated,
    regressed,
  };
}

export function compatibilityIssues(baseline: BenchResult, current: BenchResult): string[] {
  const issues: string[] = [];

  const checks: Array<[string, unknown, unknown]> = [
    ['schema_version', baseline.schema_version, current.schema_version],
    ['result kind', baseline.kind, current.kind],
    ['mode', baseline.mode, current.mode],
    ['embedding model', embeddingModel(baseline), embeddingModel(current)],
    ['config hash', baseline.config_hash, current.config_hash],
    ['golden hash', baseline.golden.hash, current.golden.hash],
    ['corpus hash', baseline.corpus.hash, current.corpus.hash],
    ['rerank applied', baseline.rerank_applied, current.rerank_applied],
    ['result limit', baseline.run.limit, current.run.limit],
    ['query count', baseline.run.queries, current.run.queries],
  ];

  for (const [name, before, after] of checks) {
    if (before !== after) {
      issues.push(`${name}: baseline=${String(before)} current=${String(after)}`);
    }
  }

  return issues;
}

export function environmentWarnings(baseline: BenchResult, current: BenchResult): string[] {
  const warnings: string[] = [];
  const keys: Array<[string, unknown, unknown]> = [
    ['node version', baseline.node_version, current.node_version],
    ['cpu', (baseline.environment as { cpu_model?: string }).cpu_model,
      (current.environment as { cpu_model?: string }).cpu_model],
    ['os', (baseline.environment as { os_release?: string }).os_release,
      (current.environment as { os_release?: string }).os_release],
    ['warmup', baseline.run.warmup, current.run.warmup],
    ['iterations', baseline.run.iterations, current.run.iterations],
  ];

  for (const [name, before, after] of keys) {
    if (before !== after) {
      warnings.push(`${name} differs (baseline=${String(before)} current=${String(after)})`);
    }
  }

  return warnings;
}

export function compareResults(
  baseline: BenchResult,
  current: BenchResult,
  options: { thresholds: Thresholds; force: boolean },
): CompareOutcome {
  const incompatible = compatibilityIssues(baseline, current);
  const warnings = environmentWarnings(baseline, current);

  if (incompatible.length > 0 && !options.force) {
    return {
      ok: false,
      incompatible,
      warnings,
      rows: [],
    };
  }

  const rows: CompareRow[] = [];
  const latency = current.metrics.performance?.latency_ms;
  const baseLatency = baseline.metrics.performance?.latency_ms;

  if (latency && baseLatency) {
    for (const stage of ['embed', 'retrieve', 'rerank', 'total'] as const) {
      const before = baseLatency[stage];
      const after = latency[stage];
      if (!before || !after) {continue;}

      for (const stat of ['median', 'p95'] as const) {
        const gated = stage === 'total';
        const pct = pctChange(before[stat], after[stat]);
        const regressed = gated && pct !== null && pct > options.thresholds.maxLatencyIncreasePct;
        const entry = row(`latency.${stage}.${stat}`, before[stat], after[stat], gated, regressed);
        if (entry) {rows.push(entry);}
      }
    }
  }

  const quality = current.metrics.quality?.overall;
  const baseQuality = baseline.metrics.quality?.overall;

  if (quality && baseQuality) {
    for (const metric of ['recall@1', 'recall@5', 'recall@10', 'mrr'] as const) {
      const before = baseQuality[metric];
      const after = quality[metric];
      const pct = pctChange(before, after);
      const regressed = pct !== null && pct < -options.thresholds.maxQualityDropPct;
      const entry = row(`quality.${metric}`, before, after, true, regressed);
      if (entry) {rows.push(entry);}
    }
  }

  const byCategory = current.metrics.quality?.by_category;
  const baseByCategory = baseline.metrics.quality?.by_category;

  if (byCategory && baseByCategory) {
    for (const category of Object.keys(byCategory).sort()) {
      const before = baseByCategory[category];
      const after = byCategory[category];
      if (!before || !after) {continue;}

      const entry = row(
        `quality.${category}.recall@5`,
        before['recall@5'],
        after['recall@5'],
        false,
        false,
      );
      if (entry) {rows.push(entry);}
    }
  }

  return {
    ok: !rows.some(entry => entry.gated && entry.regressed),
    incompatible,
    warnings,
    rows,
  };
}
