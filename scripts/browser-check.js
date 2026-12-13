import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const extension = resolve('extension');
const browser = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 360, height: 760 },
  args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
});

try {
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker', { timeout: 30_000 });
  browser.setDefaultTimeout(8000);
  const id = new URL(worker.url()).host;
  const panel = browser.pages()[0];
  const errors = [];
  panel.on('pageerror', error => errors.push(error.message));
  panel.on('console', message => {
    if (message.type() !== 'error') return;
    // Chromium logs the two intentionally mocked 500 responses even when handled.
    const expected = /^https:\/\/api\.github\.com\/repos\/demo-labs\/syncdesk\/issues\/(53|55)$/.test(message.location().url)
      && message.text().includes('status of 500');
    if (!expected) errors.push(message.text());
  });
  await panel.addInitScript(() => {
    const race = window.race = { ignoreAbort: new Set(), completed: new Set() };
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      const issue = new URL(url).pathname.match(/\/issues\/(\d+)$/)?.[1];
      if (!race.ignoreAbort.delete(Number(issue))) return fetch(url, options);
      // Let the real intercepted response finish even when the panel cancels it.
      const response = await fetch(url, { ...options, signal: undefined });
      if (response.ok) {
        const body = await response.json();
        response.json = async () => body;
      }
      // Mark completion after the response's promise handlers have run.
      setTimeout(() => race.completed.add(Number(issue)), 0);
      return response;
    };
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async options => {
      if (race.holdNextQuery) {
        race.holdNextQuery = false;
        await new Promise(resolve => { race.releaseQuery = resolve; });
      }
      return query(options);
    };
  });
  // Load the extension document as a background tab so Chromium can expose the
  // foreground tab's actual URL and send real activation/navigation events.
  await panel.goto('chrome-extension://' + id + '/panel.html');
  await panel.getByText('打开一个 GitHub Issue').waitFor();
  const behavior = await worker.evaluate(() => chrome.sidePanel.getPanelBehavior());
  assert.ok(behavior.openPanelOnActionClick);

  const draft = panel.getByRole('textbox', { name: '可编辑的回复草稿' });
  const sample = panel.getByLabel('演示场景');
  await panel.getByRole('button', { name: '离线示例', exact: true }).click();
  const template = panel.getByLabel('回复模板');
  const evidence = panel.locator('[data-candidate="37"]');
  const beforeConfirm = await draft.inputValue();
  await panel.getByText('#37 是相似候选，', { exact: false }).waitFor();
  assert.doesNotMatch(beforeConfirm, /#37/);
  assert.equal(await template.locator('option[value="37"]').textContent(), '相似候选 · #37');
  assert.doesNotMatch(await panel.locator('#workspace').textContent(), /已核实重复/);
  await template.selectOption('37');
  assert.equal(await evidence.getAttribute('open'), '');
  assert.equal(await template.inputValue(), 'review');
  assert.equal(await draft.inputValue(), beforeConfirm);
  await evidence.getByRole('button', { name: '确认重复并生成回复' }).click();
  assert.match(await draft.inputValue(), /与 #37 描述的情况一致/);
  await panel.getByText('复制草稿').click();
  await panel.getByText('已复制。', { exact: true }).waitFor();
  await draft.fill((await draft.inputValue()) + '\n补充复现环境。');
  assert.match(await draft.inputValue(), /#37[\s\S]+补充复现环境。/);
  console.log('通过 · 相似候选须经人工确认才生成可编辑的重复回复');

  await sample.selectOption('missing');
  await panel.getByRole('checkbox', { name: '复现步骤' }).check();
  assert.match(await draft.inputValue(), /哪些操作/);
  assert.doesNotMatch(await draft.inputValue(), /运行环境/);
  const steps = panel.locator('[data-field-id="steps"]');
  await steps.getByRole('button', { name: '已有信息' }).click();
  await steps.getByText('已确认有信息').waitFor();
  assert.doesNotMatch(await draft.inputValue(), /哪些操作/);
  await sample.selectOption('feature');
  await sample.selectOption('missing');
  await steps.getByRole('button', { name: '撤销确认' }).click();
  await panel.getByRole('checkbox', { name: '复现步骤' }).check();
  await draft.fill('保留手写的补充说明');
  await panel.getByLabel('回复语言').selectOption('en');
  assert.equal(await draft.inputValue(), '保留手写的补充说明');
  await panel.getByText('用模板替换').click();
  assert.match(await draft.inputValue(), /steps reproduce/);

  await sample.selectOption('feature');
  await panel.getByText('已识别 2/2').waitFor();
  await sample.selectOption('different');
  await panel.locator('.comparison summary').click();
  await panel.getByText(/标题操作不同/).waitFor();
  await panel.getByText('查看证据并确认').waitFor();
  await panel.getByRole('button', { name: '确认重复并生成回复' }).waitFor();
  assert.doesNotMatch(await draft.inputValue(), /#71/);
  await panel.getByText('核对后补齐信息').waitFor();
  await sample.selectOption('followup');
  await panel.getByText('作者补充', { exact: true }).waitFor();
  await panel.getByRole('checkbox').check();
  assert.match(await draft.inputValue(), /steps reproduce/);
  await panel.emulateMedia({ colorScheme: 'dark' });
  await panel.setViewportSize({ width: 320, height: 660 });
  assert.ok(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('通过 · 五个离线场景、字段确认、差异展示、语言切换、复制与手写保护');

  const repo = 'https://github.com/demo-labs/syncdesk';
  const calls = [];
  const heldIssues = new Map();
  const issuePath = number => '/repos/demo-labs/syncdesk/issues/' + number;
  async function holdIssue(number, status = 200) {
    const release = Promise.withResolvers();
    heldIssues.set(number, { release: release.promise, status });
    await panel.evaluate(issue => window.race.ignoreAbort.add(issue), number);
    return {
      async finish() {
        release.resolve();
        await panel.waitForFunction(issue => window.race.completed.has(issue), number);
      },
    };
  }

  await browser.route(repo + '/issues/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Issue</title>' }));
  await browser.route('https://api.github.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const authorization = request.headers().authorization;
    calls.push({ path: url.pathname, method: request.method(), authorization });
    const issue = Number(url.pathname.match(/issues\/(\d+)$/)?.[1]);
    if (issue) {
      const held = heldIssues.get(issue);
      if (held) {
        heldIssues.delete(issue);
        await held.release;
        if (held.status !== 200) return route.fulfill({ status: held.status, json: {} });
      }
      return route.fulfill({ json: {
        number: issue, title: 'Sync crash ' + issue + (authorization ? ' (signed in)' : ''),
        state: issue === 44 ? 'closed' : 'open', user: { login: 'author' }, labels: [],
        comments: 1, body: '### Actual behavior\nProcess exits',
      } });
    }
    if (url.pathname.endsWith('/comments')) {
      return route.fulfill({ json: [{ id: 74, user: { login: 'author' }, body: 'Environment: Linux' }] });
    }
    if (url.pathname.endsWith('/labels')) return route.fulfill({ json: [{ name: 'bug' }] });
    return route.fulfill({ json: { items: [{
      number: 31, title: 'Sync crash <img src=x>', state: 'open', repository_url: 'https://api.github.com/repos/demo-labs/syncdesk',
    }] } });
  });

  const issueTab = await browser.newPage();
  const headingFor = number => panel.getByRole('heading', { name: 'Sync crash ' + number, exact: true });
  const visit = async number => {
    await issueTab.goto(repo + '/issues/' + number);
    await headingFor(number).waitFor();
  };
  await issueTab.goto(repo + '/issues/42');
  await issueTab.bringToFront();
  await panel.locator('#live-mode').evaluate(button => button.click());
  await panel.getByRole('heading', { name: 'Sync crash 42' }).waitFor();
  assert.equal(await panel.locator('img').count(), 0);
  assert.equal(await panel.getByRole('link', { name: /#31/ }).getAttribute('href'), repo + '/issues/31');
  assert.equal(await panel.getByRole('link', { name: '作者补充' }).getAttribute('href'), repo + '/issues/42#issuecomment-74');
  await draft.fill('Only for #42');
  await visit(43);
  assert.doesNotMatch(await draft.inputValue(), /Only for #42/);
  const beforeReturn = calls.length;
  await visit(42);
  assert.equal(await draft.inputValue(), 'Only for #42');
  assert.equal(calls.length, beforeReturn);
  const refresh = panel.waitForResponse(response => response.url().endsWith('/syncdesk/issues/42'));
  await panel.locator('#refresh').evaluate(button => button.click());
  await refresh;
  await panel.waitForFunction(() => document.querySelector('textarea')?.value === 'Only for #42');
  await visit(44);
  assert.equal(await draft.count(), 0);
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.equal(calls.filter(call => call.path.endsWith('/labels')).length, 2);
  console.log('通过 · Issue 导航、来源链接、只读请求、缓存、手动刷新和关闭状态');

  const workspace = panel.locator('#workspace');
  const errorState = panel.getByRole('heading', { name: '无法读取当前 Issue' });
  for (const { from, to, status } of [{ from: 51, to: 52, status: 200 }, { from: 53, to: 54, status: 500 }]) {
    const late = await holdIssue(from, status);
    const started = panel.waitForRequest(request => new URL(request.url()).pathname === issuePath(from));
    await issueTab.goto(repo + '/issues/' + from);
    await started;
    assert.equal(await workspace.getAttribute('aria-busy'), 'true');
    await visit(to);
    await draft.fill('Still editing #' + to);
    await late.finish();
    assert.ok(await headingFor(to).isVisible());
    assert.equal(await headingFor(from).count(), 0);
    assert.equal(await errorState.count(), 0);
    assert.equal(await workspace.getAttribute('aria-busy'), 'false');
    assert.equal(await draft.inputValue(), 'Still editing #' + to);
  }
  console.log('通过 · 旧请求成功或返回 HTTP 错误时均保留新 Issue 及其草稿');

  const otherTab = await browser.newPage();
  await otherTab.goto(repo + '/issues/56');
  await headingFor(56).waitFor();
  await issueTab.bringToFront();
  await headingFor(54).waitFor();
  const beforeLookup = await holdIssue(55, 500);
  const started = panel.waitForRequest(request => new URL(request.url()).pathname === issuePath(55));
  await issueTab.goto(repo + '/issues/55');
  await started;
  await panel.evaluate(() => { window.race.holdNextQuery = true; });
  await otherTab.bringToFront();
  await panel.waitForFunction(() => Boolean(window.race.releaseQuery));
  await beforeLookup.finish();
  assert.equal(await errorState.count(), 0);
  assert.equal(await workspace.getAttribute('aria-busy'), 'true');
  await panel.evaluate(() => window.race.releaseQuery());
  await headingFor(56).waitFor();
  assert.equal(await workspace.getAttribute('aria-busy'), 'false');
  await issueTab.bringToFront();
  console.log('通过 · 等待活动标签页查询期间，旧请求无法提交错误或结束加载');

  await visit(42);
  assert.equal(await draft.inputValue(), 'Only for #42');
  const oldSession = await holdIssue(42);
  const oldRequest = panel.waitForRequest(request => new URL(request.url()).pathname === issuePath(42));
  await panel.locator('#refresh').evaluate(button => button.click());
  await oldRequest;
  await worker.evaluate(() => chrome.storage.session.set({ githubToken: 'mock-read-only' }));
  const signedIn = panel.getByRole('heading', { name: 'Sync crash 42 (signed in)', exact: true });
  await signedIn.waitFor();
  assert.match(await draft.inputValue(), /^Thanks/);
  assert.equal(calls.findLast(call => call.path === issuePath(42)).authorization, 'Bearer mock-read-only');
  await oldSession.finish();
  assert.ok(await signedIn.isVisible());
  assert.equal(await errorState.count(), 0);
  await worker.evaluate(() => chrome.storage.session.remove('githubToken'));
  await panel.waitForFunction(() => document.getElementById('token-status').textContent.includes('匿名模式'));
  await headingFor(42).waitFor();
  assert.equal(calls.findLast(call => call.path === issuePath(42)).authorization, undefined);
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.deepEqual(errors, []);
  console.log('通过 · 令牌变化后清除旧会话的草稿和缓存，并忽略旧会话的响应');
} finally {
  await browser.close();
}
