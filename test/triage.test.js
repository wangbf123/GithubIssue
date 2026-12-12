import test from 'node:test';
import assert from 'node:assert/strict';
import { demoIssue } from '../extension/demo.js';
import { GitHubError, issueContext, issueQuery, loadIssue, searchTerms } from '../extension/github.js';
import { buildTriage, replyDraft } from '../extension/triage.js';

const context = issueContext('https://github.com/demo-labs/syncdesk/issues/42');

test('只识别 GitHub Issue 详情页，忽略锚点和查询参数', () => {
  assert.deepEqual(issueContext(`${context.url}?x=1#issuecomment-10`), context);
  for (const url of ['https://github.com.evil.test/a/b/issues/1', 'https://github.com/a/b/pull/1', 'https://github.com/a/b/issues/new', null]) {
    assert.equal(issueContext(url), null);
  }
});

test('搜索使用 GitHub 过滤条件并从标题清理无关词和语法', () => {
  assert.deepEqual(searchTerms('Crash when the Sync-Worker fails'), ['crash', 'sync', 'worker']);
  assert.equal(issueQuery(context, ['sync', 'is:pr', '']), 'repo:demo-labs/syncdesk is:issue in:title "sync" OR "ispr"');
});

test('候选排除当前 Issue、PR、重复结果与弱匹配', () => {
  const { data } = demoIssue('duplicate');
  data.candidates = [data.issue, { ...data.candidates[0], number: 61, pull_request: {} }, { number: 62, title: '导入记录崩溃', state: 'open' }, data.candidates[0], ...data.candidates];
  assert.deepEqual(buildTriage(data).related.map(item => item.number), [37, 19]);
  assert.match(replyDraft('duplicate', { duplicate: buildTriage(data).related[0] }), /#37/);
});

test('共同错误码优先于标题重合，返回可复核的匹配依据', () => {
  const { data } = demoIssue('duplicate');
  data.candidates = [data.candidates[1], { number: 64, title: '后台服务退出', body: '返回 SYNC_LOCKED。', state: 'closed' }, data.candidates[0]];
  const { related } = buildTriage(data);
  assert.deepEqual(related.map(item => item.number), [37, 64, 19]);
  assert.deepEqual(related[1].sharedCodes, ['SYNC_LOCKED']);
  assert.deepEqual(related[1].matched, []);
  assert.deepEqual(related[2].sharedCodes, []);
});

test('空模板、HTML 注释与伪造的代码块标题不会当作有效报告字段', () => {
  const { data } = demoIssue('missing');
  const issue = { ...data.issue, body: `${data.issue.body}\n<!-- 自动填入示例 -->\n\n## 版本与环境\n_N/A_\n\n## 日志\n\`\`\`\n### 预期结果\n这个标题属于日志\n\`\`\`` };
  const triage = buildTriage({ ...data, issue });
  assert.equal(triage.action.key, 'more-info');
  assert.deepEqual(triage.gaps.map(item => item.id), ['steps', 'expected', 'environment']);
  assert.deepEqual(triage.suggestions, ['bug', 'needs-info']);
  const draft = replyDraft('more-info', { questions: [triage.gaps[0].question] });
  assert.match(draft, /哪些操作/);
  assert.doesNotMatch(draft, /运行环境/);
});

test('分类冲突时不猜测类型，已关闭 Issue 不建议添加标签', () => {
  const { data } = demoIssue('feature');
  assert.equal(buildTriage(data).gaps.length, 0);
  assert.match(buildTriage(data).action.title, /范围/);
  assert.deepEqual(buildTriage(data).suggestions, ['enhancement']);
  const issue = { ...data.issue, state: 'closed', labels: [{ name: 'type: bug' }, { name: 'enhancement' }] };
  const triage = buildTriage({ ...data, issue });
  assert.equal(triage.kind, '待人工分类');
  assert.equal(triage.action.key, 'closed');
  assert.deepEqual(triage.suggestions, []);
});

test('读取最近一页评论，次级端点失败时保留当前 Issue 与仓库标签', async () => {
  const paths = [];
  const token = 'example-test-value';
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url);
    paths.push(`${parsed.pathname}${parsed.search}`);
    assert.equal(parsed.origin, 'https://api.github.com');
    assert.equal(options.method, undefined);
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.equal(options.credentials, 'omit');
    if (parsed.pathname.endsWith('/42')) return Response.json({ number: 42, title: 'Sync crash', comments: 21 });
    if (parsed.pathname.endsWith('/comments')) return Response.json([{ body: 'newest page' }]);
    if (parsed.pathname.endsWith('/labels')) return Response.json([{ name: 'bug' }]);
    return new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
  };
  const result = await loadIssue(context, { token, fetchImpl });
  assert.equal(result.issue.number, 42);
  assert.equal(result.comments.length, 1);
  assert.equal(result.labels.length, 1);
  assert.equal(result.searchState, 'failed');
  assert.match(result.warnings[0], /限流/);
  assert.ok(paths.some(path => path.endsWith('/comments?per_page=20&page=2')));
});

test('检索降级时避免跨仓库候选，区分不完整响应和未查到', async () => {
  const fetchImpl = async url => {
    if (url.endsWith('/42')) return Response.json({ number: 42, title: 'Sync crash', comments: 0 });
    if (url.includes('/labels?')) return Response.json([]);
    return Response.json({ incomplete_results: true, items: [
      { number: 6, repository_url: 'https://api.github.com/repos/demo-labs/syncdesk' },
      { number: 8, repository_url: 'https://api.github.com/repos/other/syncdesk' },
    ] });
  };
  const result = await loadIssue(context, { fetchImpl });
  assert.equal(result.searchState, 'incomplete');
  assert.deepEqual(result.candidates.map(issue => issue.number), [6]);
});

test('主 Issue 缺少访问权时提供可读的提示', async () => {
  await assert.rejects(loadIssue(context, { fetchImpl: async () => new Response('{}', { status: 404 }) }), error => {
    return error instanceof GitHubError && error.status === 404 && /私有仓库/.test(error.message);
  });
});
