// Which commit are we benchmarking?

import { execFileSync } from 'node:child_process';

export interface GitInfo {
  sha: string;
  title: string;
  /** true = uncommitted changes exist, so the numbers don't exactly match that commit. */
  dirty: boolean | null;
}

export function gitInfo(): GitInfo {
  const dir = process.env.BENCH_REPO_DIR || process.cwd();
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'safe.directory=*', '-C', dir, ...a], { encoding: 'utf8' }).trim();
  try {
    return {
      sha: git('rev-parse', 'HEAD'),
      title: git('log', '-1', '--format=%s'),
      dirty: git('status', '--porcelain') !== '',
    };
  } catch {
    console.warn('warning: could not read git info');
    return { sha: 'unknown', title: '', dirty: null };
  }
}
