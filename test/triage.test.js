import test from 'node:test';
import assert from 'node:assert/strict';
import { demoIssue } from '../extension/demo.js';
import { createIssueLoader, GitHubError, issueContext, issueQuery, loadIssue, searchTerms } from '../extension/github.js';
import { searchQueries } from '../extension/related.js';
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

test('21 条评论跨页取最近 20 条，次级端点失败时保留当前 Issue 与仓库标签', async () => {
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
    if (parsed.pathname.endsWith('/comments')) {
      if (parsed.searchParams.get('page') === '2') return Response.json([{ id: 21 }]);
      return Response.json(Array.from({ length: 20 }, (_, i) => ({ id: i + 1 })));
    }
    if (parsed.pathname.endsWith('/labels')) return Response.json([{ name: 'bug' }]);
    return new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
  };
  const result = await loadIssue(context, { token, fetchImpl });
  assert.equal(result.issue.number, 42);
  assert.deepEqual(result.comments.map(item => item.id), Array.from({ length: 20 }, (_, i) => i + 2));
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

test('只用作者有效补充填补缺项，保留来源并跳过引用、折叠评论和其他人', () => {
  const { data } = demoIssue('missing');
  const user = { id: 3, login: 'reporter' };
  const comments = [
    { id: 12, user, body: '环境：Windows 10\n> 预期结果：占位\n实际结果：覆盖原帖' },
    { id: 13, user: { id: 6 }, body: '预期结果：没有崩溃' },
    { id: 14, user, body: '**OS:** Windows 11' },
    { id: 15, user, body: '复现步骤：导出', minimized: true },
  ];
  const result = buildTriage({ ...data, issue: { ...data.issue, user }, comments });
  assert.deepEqual(result.gaps.map(field => field.id), ['steps', 'expected']);
  const environment = result.checks.find(check => check.id === 'environment');
  assert.equal(environment.excerpt, 'Windows 11');
  assert.equal(environment.commentId, 14);
  assert.match(result.checks.find(check => check.id === 'actual').excerpt, /CSV/);
});

test('优先使用 GitHub 类型，跳过否定标签与已有同义标签', () => {
  const { data } = demoIssue('feature');
  const issue = { ...data.issue, type: { name: 'Bug' }, labels: [{ name: 'type: bug' }, { name: 'more-info-needed' }] };
  assert.equal(buildTriage({ ...data, issue }).kind, '缺陷报告');
  assert.deepEqual(buildTriage({ ...data, issue }).suggestions, []);
  const neutral = { ...data.issue, title: 'Settings', labels: [{ name: 'not-a-bug' }] };
  assert.equal(buildTriage({ ...data, issue: neutral }).kind, '待人工分类');
});

test('识别英文表单和行内字段，按缺项生成英文追问', () => {
  const { data } = demoIssue('missing');
  const issue = { ...data.issue, title: 'Export CSV', body: '### Steps to reproduce\nExport\n**Expected behavior:** A file\n### Actual behavior\nProcess exits' };
  const result = buildTriage({ ...data, issue });
  assert.equal(result.kind, '缺陷报告');
  assert.equal(result.language, 'en');
  assert.deepEqual(result.gaps.map(check => check.id), ['environment']);
  const draft = replyDraft('more-info', { language: result.language, questions: result.gaps.map(check => check.en) });
  assert.match(draft, /version/);
  assert.doesNotMatch(draft, /\p{Script=Han}/u);
});

test('相似度较低的候选保留为参考，优先提示缺项', () => {
  const { data } = demoIssue('missing');
  const issue = { ...data.issue, title: 'CSV export crashes on Windows' };
  const candidates = [{ number: 9, title: 'CSV export dropdown on Linux is too wide' }];
  const result = buildTriage({ ...data, issue, candidates });
  assert.equal(result.related.length, 1);
  assert.equal(result.action.key, 'more-info');
});

test('通用系统错误结合组件名称检索，跨组件同码只作参考', () => {
  const { data } = demoIssue('missing');
  const issue = { ...data.issue, title: 'Connect fails: ENOENT /run/vscode-ipc.sock' };
  const unrelated = { number: 101, title: 'Archive export failed', body: 'ENOENT during export' };
  const same = { number: 102, title: 'Socket unavailable', body: 'ENOENT /run/vscode-ipc.sock' };
  assert.equal(searchQueries(context, issue)[1].query, 'repo:demo-labs/syncdesk is:issue in:title,body "ENOENT" "vscode-ipc.sock"');
  assert.equal(buildTriage({ ...data, issue, candidates: [unrelated] }).action.key, 'more-info');
  const result = buildTriage({ ...data, issue, candidates: [unrelated, same] });
  assert.equal(result.related[0].number, 102);
  assert.equal(result.action.key, 'compare');
  assert.deepEqual(searchTerms('shellIntegration.ps1'), ['shell', 'integration', 'ps1']);
});

test('标题为空泛的报告仍可通过正文错误码查找相似项', () => {
  const queries = searchQueries(context, { title: 'Bug report', body: 'ERR_FILE_CORRUPT' });
  assert.deepEqual(queries, [{
    name: '错误码', query: 'repo:demo-labs/syncdesk is:issue in:title,body "ERR_FILE_CORRUPT"',
  }]);
});

test('用错误码补搜标题不同的候选，单路失败时保留另一条检索结果', async () => {
  const queries = [];
  const fetchImpl = async url => {
    if (url.endsWith('/42')) return Response.json({ number: 42, title: 'Sync fails', body: 'SYNC_LOCKED\n<!-- EACCES -->' });
    if (url.includes('/labels?')) return Response.json([]);
    const query = new URL(url).searchParams.get('q');
    queries.push(query);
    if (!query.includes('in:title,body')) return new Response('{}', { status: 503 });
    return Response.json({ items: [{
      number: 81, title: 'Background crash', body: 'SYNC_LOCKED',
      repository_url: 'https://api.github.com/repos/demo-labs/syncdesk',
    }] });
  };
  const result = await loadIssue(context, { fetchImpl });
  assert.ok(queries.includes('repo:demo-labs/syncdesk is:issue in:title,body "SYNC_LOCKED"'));
  assert.equal(result.searchState, 'incomplete');
  assert.equal(buildTriage(result).related[0].number, 81);
  assert.equal(buildTriage(result).action.key, 'compare');
});

test('同一侧栏复用最近报告和仓库标签，刷新绕过缓存，失败结果可重试', async () => {
  const calls = [];
  let labelError = true;
  const loader = createIssueLoader({ fetchImpl: async url => {
    calls.push(url);
    if (url.includes('/labels?')) {
      if (labelError) return new Response('{}', { status: 500 });
      return Response.json([]);
    }
    if (url.includes('/search/')) return Response.json({ items: [] });
    return Response.json({ number: 42, title: 'Sync problem', comments: 0 });
  } });
  await loader(context);
  labelError = false;
  await loader(context);
  await loader(context);
  assert.equal(calls.length, 6);
  await loader(issueContext('https://github.com/demo-labs/syncdesk/issues/43'));
  assert.equal(calls.length, 8);
  await loader(context, { force: true });
  assert.equal(calls.length, 11);
});
