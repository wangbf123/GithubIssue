const API = 'https://api.github.com';
const STOP_WORDS = new Set('bug report feature request error problem issue the a an with in on when after before is not for to of and or from does cannot can fails failure broken using gets this unable then 希望 支持 问题 建议'.split(' '));
const ISSUE_PATH = /^\/([\w.-]+)\/([\w.-]+)\/issues\/([1-9]\d*)\/?$/;

export function issueContext(url) {
  try {
    const github = new URL(url);
    if (github.origin !== 'https://github.com') return null;
    const match = github.pathname.match(ISSUE_PATH);
    if (!match) return null;
    const [, owner, repo, issue] = match;
    return { owner, repo, number: Number(issue), key: `${owner}/${repo}#${issue}`.toLowerCase(), url: `${github.origin}/${owner}/${repo}/issues/${issue}` };
  } catch {
    return null;
  }
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

export function searchTerms(value) {
  const words = [...segmenter.segment(value.replace(/([^\s])[_-](?=[^\s])/g, '$1 '))]
    .filter(({ isWordLike, segment }) => isWordLike && segment.length > 1 && !/^\d+$/.test(segment))
    .map(({ segment }) => segment.toLowerCase());
  return [...new Set(words)].filter(word => !STOP_WORDS.has(word));
}

export function issueQuery(context, terms) {
  const keywords = terms.slice(0, 5).flatMap(term => {
    const sanitized = term.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 30);
    return sanitized ? [`"${sanitized}"`] : [];
  });
  return [`repo:${context.owner}/${context.repo}`, 'is:issue', 'in:title', ...keywords.flatMap((term, i) => i ? ['OR', term] : [term])].join(' ');
}

export function searchLink(query) {
  return `https://github.com/search?${new URLSearchParams({ q: query, type: 'issues' })}`;
}

export class GitHubError extends Error {
  constructor(response) {
    const status = response.status;
    const rateLimited = status === 429 || response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after');
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    const retryAfter = Number(response.headers.get('retry-after'));
    const retryAt = retryAfter > 0 ? Date.now() + retryAfter * 1000 : reset * 1000;
    const time = retryAt > Date.now() ? `，可在 ${new Date(retryAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 后重试` : '';
    const message = rateLimited ? `GitHub API 已限流${time}。可使用会话令牌或离线示例。`
      : status === 401 ? 'GitHub 拒绝了会话令牌，请检查它是否已过期。'
        : status === 404 ? 'GitHub 找不到此 Issue。若为私有仓库，请使用具有读取权限的会话令牌。'
          : status === 403 ? 'GitHub 拒绝访问，请检查仓库和令牌权限。'
            : `GitHub API 返回 HTTP ${status}，请稍后重试。`;
    super(message);
    this.status = status;
  }
}

export async function loadIssue(context, { signal, token, fetchImpl = fetch } = {}) {
  const base = `/repos/${encodeURIComponent(context.owner)}/${encodeURIComponent(context.repo)}`;
  const issuePath = `${base}/issues/${context.number}`;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;

  async function get(path) {
    const response = await fetchImpl(`${API}${path}`, { headers, signal, credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new GitHubError(response);
    return response.json();
  }

  const issue = await get(issuePath);
  if (issue.pull_request) throw new Error('当前链接指向 Pull Request，请打开 Issue 详情页。');
  const query = issueQuery(context, searchTerms(issue.title));
  const hasKeywords = query.includes('"');
  const page = Math.ceil(issue.comments / 20);
  const labelsPath = `${base}/labels?per_page=100`;
  const [comments, labels, search] = await Promise.allSettled([
    page ? get(`${issuePath}/comments?per_page=20&page=${page}`) : [],
    get(labelsPath),
    hasKeywords ? get(`/search/issues?${new URLSearchParams({ q: query, per_page: '25' })}`) : { items: [], noKeywords: true },
  ]);

  return {
    issue,
    comments: comments.value ?? [],
    labels: labels.value ?? [],
    candidates: (search.value?.items ?? []).filter(candidate => candidate.repository_url?.toLowerCase() === `${API}${base}`.toLowerCase()),
    query,
    searchState: search.status === 'rejected' ? 'failed' : search.value.noKeywords ? 'no-keywords' : search.value.incomplete_results ? 'incomplete' : 'ok',
    warnings: [
      [comments, '评论读取失败'],
      [labels, '仓库标签读取失败'],
      [search, '相关 Issue 检索失败'],
    ].flatMap(([result, message]) => result.status === 'rejected' ? [`${message}。${result.reason?.status ? result.reason.message : ''}`] : []),
  };
}
