export type FlagValue = string | boolean;
export type Flags = Record<string, FlagValue>;

export interface ParsedArgs {
  flags: Flags;
  positional: string[];
}

/**
 * Deliberately tiny: `--name value`, `--name=value`, and bare `--flag`.
 * A token following `--name` is treated as its value unless it starts with `--`.
 */
export function parseFlags(argv: string[]): ParsedArgs {
  const flags: Flags = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }

    const body = arg.slice(2);
    const eq = body.indexOf('=');
    if (eq !== -1) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }

    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[body] = next;
      i++;
    } else {
      flags[body] = true;
    }
  }

  return { flags, positional };
}

export function flagString(flags: Flags, name: string, fallback?: string): string | undefined {
  const value = flags[name];
  return typeof value === 'string' ? value : fallback;
}

export function flagNumber(flags: Flags, name: string, fallback: number): number {
  const value = flags[name];
  if (typeof value !== 'string') {return fallback;}
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`--${name} must be a number, got "${value}"`);
  }
  return parsed;
}

export function flagBool(flags: Flags, name: string): boolean {
  return flags[name] === true || flags[name] === 'true';
}
