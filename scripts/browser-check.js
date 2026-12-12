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
  // Load the extension document as a background tab so Chromium can expose the
  // foreground tab's actual URL and send real activation/navigation events.
  await panel.goto('chrome-extension://' + id + '/panel.html');
  await panel.getByText('打开一个 GitHub Issue').waitFor();
  const behavior = await worker.evaluate(() => chrome.sidePanel.getPanelBehavior());
  assert.ok(behavior.openPanelOnActionClick);

  const draft = panel.getByRole('textbox', { name: '可编辑的回复草稿' });
  const sample = panel.getByLabel('演示场景');
  await panel.getByRole('button', { name: '离线示例', exact: true }).click();
  await panel.locator('.comparison summary').first().click();
  await panel.getByText('已核实重复，引用 #37').click();
  assert.match(await draft.inputValue(), /#37/);
  await panel.getByText('复制草稿').click();
  await panel.getByText('已复制。', { exact: true }).waitFor();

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
  await panel.getByText('核实后可引用 #71').waitFor();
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
  await browser.route(repo + '/issues/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Issue</title>' }));
  await browser.route('https://api.github.com/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    calls.push({ path: url.pathname, method: request.method() });
    const issue = url.pathname.match(/issues\/(\d+)$/)?.[1];
    if (issue) return route.fulfill({ json: {
      number: Number(issue), title: 'Sync crash ' + issue, state: issue === '44' ? 'closed' : 'open',
      user: { login: 'author' }, labels: [], comments: 1, body: '### Actual behavior\nProcess exits',
    } });
    if (url.pathname.endsWith('/comments')) {
      return route.fulfill({ json: [{ id: 74, user: { login: 'author' }, body: 'Environment: Linux' }] });
    }
    if (url.pathname.endsWith('/labels')) return route.fulfill({ json: [{ name: 'bug' }] });
    return route.fulfill({ json: { items: [{
      number: 31, title: 'Sync crash <img src=x>', state: 'open', repository_url: 'https://api.github.com/repos/demo-labs/syncdesk',
    }] } });
  });

  const issueTab = await browser.newPage();
  const visit = async number => {
    await issueTab.goto(repo + '/issues/' + number);
    await panel.getByRole('heading', { name: 'Sync crash ' + number }).waitFor();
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

  await visit(42);
  await worker.evaluate(() => chrome.storage.session.set({ githubToken: 'mock-read-only' }));
  await panel.waitForFunction(() => document.querySelector('textarea')?.value.startsWith('Thanks'));
  await worker.evaluate(() => chrome.storage.session.remove('githubToken'));
  await panel.waitForFunction(() => document.getElementById('token-status').textContent.includes('匿名模式'));
  assert.deepEqual(errors, []);
  console.log('通过 · 令牌变化后清除旧会话的草稿');
} finally {
  await browser.close();
}
