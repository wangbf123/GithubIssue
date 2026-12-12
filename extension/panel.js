import { demoIssue } from './demo.js';
import { createIssueLoader, issueContext } from './github.js';
import { render, showState, clearDrafts } from './view.js';

const byId = id => document.getElementById(id);
const extension = Boolean(globalThis.chrome?.tabs && globalThis.chrome?.storage?.session);
let demo = !extension;
let currentKey;
let request;
let generation = 0;
let panelWindow;
let load;

function updateMode() {
  byId('live-mode').setAttribute('aria-pressed', String(!demo));
  byId('demo-mode').setAttribute('aria-pressed', String(demo));
  byId('example-select').hidden = !demo;
  byId('refresh').hidden = demo || !currentKey;
}

function showDemo() {
  demo = true;
  generation++;
  request?.abort();
  updateMode();
  const { context, data } = demoIssue(byId('example-select').value);
  render(context, data);
}

async function syncTab(force = false) {
  if (!extension || demo) return;
  if (force) currentKey = undefined;
  const sequence = ++generation;
  let context;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId: panelWindow });
    context = issueContext(tab?.url);
  } catch {
    context = null;
  }
  if (sequence !== generation || demo) return;
  const key = context?.key ?? null;
  if (!force && key === currentKey) return;
  request?.abort();
  currentKey = key;
  updateMode();
  if (!context) {
    showState('打开一个 GitHub Issue', '切换到 GitHub 的 Issue 详情页，即可查看处理建议。', {
      action: '试用离线示例', onAction: showDemo,
    });
    return;
  }

  const controller = new AbortController();
  request = controller;
  showState('正在读取 Issue', `${context.owner}/${context.repo} #${context.number}`, { loading: true });
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    const data = await load(context, { signal, force });
    if (!controller.signal.aborted && !demo) render(context, data);
  } catch (error) {
    if (controller.signal.aborted || demo) return;
    const message = error.name === 'TimeoutError' ? '读取超时，请检查网络后重试。'
      : error instanceof TypeError ? '暂时无法连接 GitHub API。' : error.message;
    showState('无法读取当前 Issue', message, { action: '重试', onAction: () => syncTab(true) });
  }
}

byId('live-mode').addEventListener('click', () => {
  if (!demo) return;
  demo = false;
  updateMode();
  void syncTab(true);
});
byId('demo-mode').addEventListener('click', () => { if (!demo) showDemo(); });
byId('example-select').addEventListener('change', showDemo);
byId('refresh').addEventListener('click', () => syncTab(true));

function setSession(token) {
  request?.abort();
  load = createIssueLoader({ token });
  clearDrafts();
  byId('token-status').textContent = token ? '· 已设置' : '· 匿名模式';
  byId('clear-token').disabled = !token;
  if (!demo) {
    byId('workspace').replaceChildren();
    void syncTab(true);
  }
}

if (extension) {
  byId('settings-toggle').addEventListener('click', () => {
    const settings = byId('settings');
    settings.hidden = !settings.hidden;
    byId('settings-toggle').setAttribute('aria-expanded', String(!settings.hidden));
    if (settings.hidden) byId('token-input').value = '';
  });
  byId('token-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = byId('token-input');
    const value = input.value.trim();
    if (!value) return;
    await chrome.storage.session.set({ githubToken: value });
    input.value = '';
  });
  byId('clear-token').addEventListener('click', async () => {
    await chrome.storage.session.remove('githubToken');
    byId('token-input').value = '';
  });

  panelWindow = (await chrome.windows.getCurrent()).id;
  setSession((await chrome.storage.session.get('githubToken')).githubToken);
  chrome.tabs.onActivated.addListener(info => { if (info.windowId === panelWindow) void syncTab(); });
  chrome.tabs.onUpdated.addListener((_, change, tab) => {
    if ((change.url || change.status === 'complete') && tab.windowId === panelWindow && tab.active) void syncTab();
  });
  chrome.storage.session.onChanged.addListener(changes => {
    if (changes.githubToken) setSession(changes.githubToken.newValue);
  });
} else {
  byId('settings-toggle').hidden = true;
  byId('live-mode').hidden = true;
  showDemo();
}
