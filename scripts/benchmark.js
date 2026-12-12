import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildTriage } from '../extension/triage.js';
import { collectCandidates, searchQueries } from '../extension/related.js';

const dataset = JSON.parse(await readFile(new URL('../docs/evaluation/uv-cases.json', import.meta.url), 'utf8'));
const [owner, repo] = dataset.repository.split('/');
const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;

function baselineFile(path) {
  return execFileSync('git', ['show', dataset.baseline + ':' + path], { encoding: 'utf8' });
}

function moduleUrl(source) {
  return 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
}

// Load the shipped rules from Git so the comparison cannot drift with copied code.
const baselineRelated = moduleUrl(baselineFile('extension/related.js'));
const baselineSource = baselineFile('extension/triage.js').replace('./related.js', baselineRelated);
const baseline = await import(moduleUrl(baselineSource));
const { searchQueries: baselineQueries } = await import(baselineRelated);
let searchAvailableAt = 0;

async function get(path) {
  const search = path.startsWith('/search/');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (search && searchAvailableAt > Date.now()) await sleep(searchAvailableAt - Date.now());
    const response = await fetch('https://api.github.com' + path, { headers, signal: AbortSignal.timeout(15_000) });
    const retry = Number(response.headers.get('retry-after'));
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
    const blocked = response.headers.get('x-ratelimit-remaining') === '0' || retry > 0;
    const wait = retry > 0 ? retry * 1000 : reset + 1000;
    if (search && blocked && wait > 0 && wait <= 65_000) searchAvailableAt = Date.now() + wait;
    if (response.ok) return response.json();
    if (!search || !blocked || searchAvailableAt <= Date.now() || attempt === 1) {
      throw new Error('GitHub API ' + response.status + ' at ' + path.split('?')[0]);
    }
  }
}

async function uvCase(issueNumber) {
  const issue = await get('/repos/' + dataset.repository + '/issues/' + issueNumber);
  const before = issue.created_at;
  const snapshot = new Map();
  const started = performance.now();
  async function candidates(queries) {
    const results = [];
    for (const { query } of queries) {
      if (!snapshot.has(query)) {
        const params = new URLSearchParams({ q: query + ' created:<' + before, per_page: '25' });
        const result = await get('/search/issues?' + params);
        if (result.incomplete_results) throw new Error('GitHub returned incomplete search results');
        snapshot.set(query, { items: result.items.filter(item => item.created_at < before && item.number !== issue.number) });
      }
      results.push(snapshot.get(query));
    }
    return collectCandidates(results, queries, 'https://api.github.com/repos/' + dataset.repository);
  }
  const baselineCandidates = await candidates(baselineQueries({ owner, repo }, issue));
  const currentCandidates = await candidates(searchQueries({ owner, repo }, issue));
  // Hide the post-triage state, labels and comments. GitHub still serves the current body.
  const input = { issue: { ...issue, state: 'open', labels: [], type: null }, labels: [], comments: [] };
  return {
    retrievalMs: Math.round(performance.now() - started),
    baseline: resultFor(baseline.buildTriage({ ...input, candidates: baselineCandidates }), baselineCandidates),
    current: resultFor(buildTriage({ ...input, candidates: currentCandidates }), currentCandidates),
  };
}

function resultFor(result, candidates) {
  return {
    retrieved: candidates.map(item => item.number),
    top: result.related.map(item => item.number),
    priorityCandidate: result.action.key === 'compare',
  };
}

function summarize(cases, variant) {
  const duplicates = cases.filter(item => item.duplicateOf !== null);
  const controls = cases.filter(item => item.duplicateOf === null);
  return {
    retrieved: duplicates.filter(item => item[variant].retrieved.includes(item.duplicateOf)).length,
    firstHit: duplicates.filter(item => item[variant].top[0] === item.duplicateOf).length,
    topThreeHit: duplicates.filter(item => item[variant].top.includes(item.duplicateOf)).length,
    duplicateCount: duplicates.length,
    prioritizedControls: controls.filter(item => item[variant].priorityCandidate).length,
    controlCount: controls.length,
  };
}

const cases = [];
const failed = [];
for (const sample of dataset.cases) {
  try {
    cases.push({ ...sample, ...await uvCase(sample.issue) });
  } catch (error) {
    failed.push({ issue: sample.issue, error: error.message });
  }
}

const realIssue = await get('/repos/microsoft/vscode/issues/157275');
const realInput = { issue: realIssue, candidates: [], labels: [], comments: [] };
const output = {
  repository: dataset.repository,
  source: dataset.source,
  baselineCommit: dataset.baseline,
  completed: cases.length,
  failed,
  baseline: summarize(cases, 'baseline'),
  current: summarize(cases, 'current'),
  reportCheck: {
    issue: realIssue.html_url,
    baselineMissing: baseline.buildTriage(realInput).gaps.map(field => field.id),
    currentMissing: buildTriage(realInput).gaps.map(field => field.id),
  },
  cases,
};
const json = JSON.stringify(output, null, 2) + '\n';
const outputPath = process.argv[2];
if (outputPath) {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, json, 'utf8');
  const { cases: _, ...summary } = output;
  console.log(JSON.stringify(summary, null, 2));
} else console.log(json);
if (failed.length) process.exitCode = 1;
