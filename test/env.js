// Must be imported before any src module: config reads the environment at import time.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'nivida-test-'));
process.env.NIVIDA_DATA_DIR = dir;
process.env.NIVIDA_FILES_DIR = join(dir, 'files');
process.env.NIVIDA_QUIET = '1';
process.env.PUBLIC_URL = '';
export const TEST_DIR = dir;

// The older tests exercise the parts that are switched off by default (client list, contracts, invoices),
// so they run with the switches on. Tests of the default (switched-off) product import ./env-trial.js instead.
process.env.FEATURE_CLIENT_LIST ??= '1';
process.env.FEATURE_CONTRACTS ??= '1';
process.env.FEATURE_INVOICES ??= '1';
