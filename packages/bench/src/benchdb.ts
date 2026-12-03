// Isolation: the benchmark never touches your app database. It uses its own
// database, "kyro_bench", on the same Postgres server.
//
// The api reads DATABASE_URL once, when its config loads, so we swap it here,
// before that happens. Import the api through './kyro' (which loads this file
// first) and the order is always right.

import './envload'; // loads .env and builds DATABASE_URL, before the code below runs

// `ingest` (and `list ingest`) use their own database, so reloading the corpus
// to time it never touches the data that `run` queries.
const positional = process.argv.slice(2).filter(a => !a.startsWith('--'));
const usesIngestDb =
  positional[0] === 'ingest' || (positional[0] === 'list' && positional[1] === 'ingest');

export const BENCH_DB = usesIngestDb ? 'kyro_bench_ingest' : 'kyro_bench';

const original = process.env.DATABASE_URL;
if (!original) throw new Error('DATABASE_URL is not set');

const benchUrl = new URL(original);
benchUrl.pathname = `/${BENCH_DB}`;

/** The normal app database. Only used to run CREATE DATABASE. */
export const ADMIN_URL = original;
/** The benchmark database. */
export const BENCH_URL = benchUrl.toString();

process.env.DATABASE_URL = BENCH_URL;
