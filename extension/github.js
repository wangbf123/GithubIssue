import { issueQuery, searchQueries } from './related.js';

export { issueQuery, searchTerms } from './related.js';

const API = 'https://api.github.com';
const ISSUE_PATH = /^\/([\w.-]+)\/([\w.-]+)\/issues\/([1-9]\d*)\/?$/;

export function searchLink(query) {
  return 'https://github.com/search?' + new URLSearchParams({ q: query, type: 'issues' });
}

export function issueContext(url) {
  try {
    const github = new URL(url);
    if (github.origin !== 'https://github.com') return null;
    const match = github.pathname.match(ISSUE_PATH);
    if (!match) return null;
    const [, owner, repo, issue] = match;
    return {
      owner, repo, number: Number(issue),
      key: `${owner}/${repo}#${issue}`.toLowerCase(),
      url: `${github.origin}/${owner}/${repo}/issues/${issue}`,
    };
  } catch {
    return null;
  }
}

function errorMessage(response) {
  const { status, headers } = response;
  if (status === 429 || headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')) {
    const reset = Number(headers.get('x-ratelimit-reset'));
    const retryAfter = Number(headers.get('retry-after'));
    const retryAt = retryAfter > 0 ? Date.now() + retryAfter * 1000 : reset * 1000;
    const time = retryAt > Date.now() ? new Date(retryAt).toLocaleTimeString('zh-CN') : '';
    return `GitHub API 已限流，请${time ? '在 ' + time + ' 后' : '稍后'}重试。`;
  }
  if (status === 401) return 'GitHub 拒绝了会话令牌，请检查它是否已过期。';
  if (status === 404) return 'GitHub 找不到此资源。若为私有仓库，请使用具有读取权限的会话令牌。';
  if (status === 403) return 'GitHub 拒绝访问，请检查仓库和令牌权限。';
  return `GitHub API 返回 HTTP ${status}，请稍后重试。`;
}

export class GitHubError extends Error {
  constructor(response) {
    super(errorMessage(response));
    this.status = response.status;
  }
}

// The per-issue endpoint returns comments oldest first. An incomplete final page
// needs the previous page as well to keep a full window of recent replies.
function commentPages(count) {
  if (!count) return [];
  const last = Math.ceil(count / 20);
  return last > 1 && count % 20 ? [last - 1, last] : [last];
}

export async function loadIssue(context, { signal, token, fetchImpl = fetch, labels: cachedLabels } = {}) {
  const base = `/repos/${encodeURIComponent(context.owner)}/${encodeURIComponent(context.repo)}`;
  const issuePath = `${base}/issues/${context.number}`;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;

  async function get(path) {
    const response = await fetchImpl(API + path, { headers, signal, credentials: 'omit', redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw new GitHubError(response);
    return response.json();
  }

  const issue = await get(issuePath);
  if (issue.pull_request) throw new Error('当前链接指向 Pull Request，请打开 Issue 详情页。');
  const queries = searchQueries(context, issue);
  const pages = commentPages(issue.comments);
  const warnings = new Set();

  async function optional(name, path) {
    try {
      return await get(path);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      warnings.add(name + '读取失败。' + (error instanceof GitHubError ? error.message : '请稍后刷新。'));
      return null;
    }
  }

  const [comments, labels, searches] = await Promise.all([
    Promise.all(pages.map(page => optional('评论', `${issuePath}/comments?per_page=20&page=${page}`))),
    cachedLabels ?? optional('仓库标签', `${base}/labels?per_page=100`),
    Promise.all(queries.map(({ name, query }) => {
      const params = new URLSearchParams({ q: query, per_page: '25' });
      return optional(name + '检索结果', '/search/issues?' + params);
    })),
  ]);
  const repoUrl = (API + base).toLowerCase();
  const candidates = searches.flatMap(result => result?.items ?? [])
    .filter(candidate => candidate.repository_url?.toLowerCase() === repoUrl);
  let searchState = 'ok';
  if (!queries.length) searchState = 'no-keywords';
  else if (searches.every(result => !result)) searchState = 'failed';
  else if (searches.some(result => !result || result.incomplete_results)) searchState = 'incomplete';

  return {
    issue,
    comments: comments.flatMap(page => page ?? []).slice(-20),
    labels: labels ?? [],
    candidates,
    queries,
    query: queries[0]?.query ?? issueQuery(context, []),
    searchState,
    warnings: [...warnings],
  };
}

// Each sidebar owns its cache. Replacing the loader on sign-in changes also
// isolates any late responses from the previous session.
export function createIssueLoader({ token, fetchImpl = fetch } = {}) {
  const reports = new Map();
  const repositories = new Map();
  function remember(cache, key, value, ttl) {
    cache.delete(key);
    cache.set(key, { value, expires: Date.now() + ttl });
    if (cache.size > 8) cache.delete(cache.keys().next().value);
  }

  return async (context, { signal, force = false } = {}) => {
    const repo = context.key.split('#')[0];
    const report = reports.get(context.key);
    const labels = repositories.get(repo);
    if (!force && report?.expires > Date.now()) return report.value;
    reports.delete(context.key);
    if (force) repositories.delete(repo);
    const cachedLabels = !force && labels?.expires > Date.now() ? labels.value : undefined;
    const data = await loadIssue(context, { signal, token, fetchImpl, labels: cachedLabels });
    if (!signal?.aborted && !data.warnings.length && data.searchState !== 'incomplete') {
      remember(reports, context.key, data, 60_000);
      if (!cachedLabels) remember(repositories, repo, data.labels, 300_000);
    }
    return data;
  };
}
