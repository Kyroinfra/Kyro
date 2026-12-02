import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from './paths';

export interface GitInfo {
  sha: string;
  dirty: boolean | null;
}

/**
 * Reads the HOST worktree (mounted at BENCH_REPO_DIR in the bench container),
 * not the image copy — the image is clean by construction and would always
 * report dirty:false.
 */
export function gitInfo(): GitInfo {
  const dir = process.env.BENCH_REPO_DIR || REPO_ROOT;
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };

  try {
    const sha = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      env,
    }).trim();

    const status = execFileSync(
      'git',
      ['-C', dir, '--no-optional-locks', 'status', '--porcelain'],
      { encoding: 'utf8', env },
    );

    return { sha, dirty: status.trim().length > 0 };
  } catch {
    return { sha: 'unknown', dirty: null };
  }
}
