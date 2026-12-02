import fs from 'node:fs';
import { CONFIG_PATH } from './paths';

export interface BenchConfig {
  defaults: {
    iterations: number;
    warmup: number;
    limit: number;
    mode: string;
  };
  thresholds: {
    maxLatencyIncreasePct: number;
    maxQualityDropPct: number;
  };
}

const FALLBACK: BenchConfig = {
  defaults: {
    iterations: 10,
    warmup: 1,
    limit: 10,
    mode: 'hybrid',
  },
  thresholds: {
    maxLatencyIncreasePct: 10,
    maxQualityDropPct: 2,
  },
};

export function loadBenchConfig(): BenchConfig {
  if (!fs.existsSync(CONFIG_PATH)) {return FALLBACK;}

  const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<BenchConfig>;

  return {
    defaults: { ...FALLBACK.defaults, ...(parsed.defaults ?? {}) },
    thresholds: { ...FALLBACK.thresholds, ...(parsed.thresholds ?? {}) },
  };
}
