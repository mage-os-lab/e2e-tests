// Writes tests.txt: one line per test, as Playwright collects them.
//
// The file is committed, and CI fails when it no longer matches the specs.
// So a change that adds, drops, renames or re-tags a test has to show that in
// tests.txt too, where a reviewer sees it -- a refactor that quietly loses a
// test cannot pass as "no behaviour change".
//
// Line numbers are left out on purpose: moving code inside a spec is not a
// change to what the suite covers, and should not touch this file.
//
//   npm run inventory           rewrite tests.txt
//   npm run inventory -- --check  fail if tests.txt is out of date
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const listed = spawnSync('npx', ['playwright', 'test', '--list', '--reporter=json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  // --list only collects; no store is contacted, but the config wants a URL.
  env: { ...process.env, PLAYWRIGHT_BASE_URL: process.env.PLAYWRIGHT_BASE_URL || 'https://example.test/' },
});
if (listed.status !== 0) {
  process.stderr.write(listed.stderr || listed.stdout);
  process.exit(listed.status ?? 1);
}

const report = JSON.parse(listed.stdout);
if (report.errors?.length) {
  for (const e of report.errors) console.error(e.message ?? e);
  process.exit(1);
}

const lines = [];
const walk = (suite, titles) => {
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests) {
      lines.push(`${t.projectName} › ${spec.file} › ${[...titles, spec.title].join(' › ')}`);
    }
  }
  for (const child of suite.suites ?? []) {
    const isFile = child.title === child.file;
    walk(child, isFile ? titles : [...titles, child.title]);
  }
};
for (const suite of report.suites) walk(suite, []);

const inventory = lines.sort().join('\n') + '\n';

if (process.argv.includes('--check')) {
  let committed = '';
  try { committed = readFileSync('tests.txt', 'utf8'); } catch {}
  if (committed !== inventory) {
    const have = new Set(committed.split('\n').filter(Boolean));
    const want = new Set(lines);
    for (const l of lines) if (!have.has(l)) console.error(`+ ${l}`);
    for (const l of have) if (!want.has(l)) console.error(`- ${l}`);
    console.error('\ntests.txt does not match the specs. Run `npm run inventory` and commit the result.');
    process.exit(1);
  }
  console.log(`tests.txt matches: ${lines.length} tests.`);
} else {
  writeFileSync('tests.txt', inventory);
  console.log(`Wrote tests.txt: ${lines.length} tests.`);
}
