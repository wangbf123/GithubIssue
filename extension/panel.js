import { demoIssue } from './demo.js';
import { issueContext, loadIssue, searchLink } from './github.js';
import { buildTriage, replyDraft } from './triage.js';

const byId = id => document.getElementById(id);
const workspace = byId('workspace');
const extension = Boolean(globalThis.chrome?.tabs && globalThis.chrome?.storage?.session);
const drafts = new Map();
let demo = !extension;
let currentKey;
let request;
let generation = 0;
let panelWindow;

function element(tag, classes = '', ...children) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  node.append(...children);
  return node;
}

function button(text, classes, onClick) {
  const node = element('button', classes, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function link(text, url, classes) {
  const node = element('a', classes, text);
  node.href = url;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

function statePill(state) {
  return element('span', `pill ${state === 'open' ? 'open' : ''}`, state === 'open' ? '开放' : '已关闭');
}

function showState(title, message, actions = [], loading = false) {
  const card = element('section', 'card empty', element('h2', '', title), element('p', 'card-description', message));
  card.setAttribute('role', 'status');
  if (actions.length) card.append(element('div', 'row', ...actions));
  workspace.replaceChildren(card);
  workspace.setAttribute('aria-busy', String(loading));
}

function renderIssue(context, issue) {
  const canonical = `${context.owner}/${context.repo} #${issue.number}`;
  const repo = demo ? element('span', '', canonical) : link(canonical, context.url);
  const meta = element('div', 'row meta', statePill(issue.state), `${issue.comments ?? 0} 条评论 · ${issue.reactions?.['+1'] ?? 0} 个赞同`);
  const card = element('section', 'card issue-card', element('p', 'issue-path', repo), element('h2', 'issue-title', issue.title), meta);
  if (issue.labels?.length) card.append(element('div', 'row', ...issue.labels.map(label => element('span', 'pill', label.name))));
  return card;
}

function renderRelated(context, data, related) {
  const heading = element('div', 'card-heading', element('h2', '', '相似 Issue'));
  if (!demo) heading.append(link('在 GitHub 搜索 ↗', searchLink(data.query)));
  const card = element('section', 'card', heading);
  const message = data.searchState === 'failed' ? 'GitHub 搜索暂不可用，可打开 GitHub 手动检索。'
    : data.searchState === 'no-keywords' ? '标题缺少可检索词，可打开 GitHub 手动补充关键词。'
      : data.searchState === 'incomplete' ? 'GitHub 返回了部分结果，建议再手动核对。'
        : related.length ? '优先展示共同错误码和标题词更多的候选。'
          : '本次检索未找到标题匹配项。可在 GitHub 补查错误码或复现条件。';
  card.append(element('p', 'card-description', message));
  if (related.length) {
    const items = related.map(candidate => {
      const title = `#${candidate.number} ${candidate.title}`;
      const candidateUrl = `https://github.com/${context.owner}/${context.repo}/issues/${candidate.number}`;
      const heading = demo ? element('span', 'candidate-title', title) : link(title, candidateUrl, 'candidate-title');
      const card = element('li', 'candidate', element('div', 'candidate-heading', heading, statePill(candidate.state)));
      if (candidate.sharedCodes.length) card.append(element('p', 'snippet', '共同错误码 · ', element('code', '', candidate.sharedCodes.join('、'))));
      if (candidate.matched.length) card.append(element('p', 'snippet', `共同关键词 · ${candidate.matched.join('、')}`));
      return card;
    });
    card.append(element('ul', 'items', ...items));
  }
  return card;
}

function renderChecks(result, selected, onChange) {
  const heading = element('div', 'card-heading', element('h2', '', '报告检查'), element('span', 'pill', result.kind));
  const card = element('section', 'card', heading, element('p', 'card-description', result.classification));
  if (result.authorComments) card.append(element('p', 'card-description', `采样的评论中有 ${result.authorComments} 条作者留言，发送追问前请查看。`));
  const items = result.checks.map(check => {
    const label = element('label', '', check.label);
    if (!check.excerpt && result.action.key !== 'closed') {
      const control = element('input');
      control.type = 'checkbox';
      control.checked = selected.has(check.id);
      control.addEventListener('change', () => {
        if (control.checked) selected.set(check.id, check.question);
        else selected.delete(check.id);
        onChange();
      });
      label.prepend(control);
    }
    const state = element('span', `check-state${check.excerpt ? '' : ' missing'}`, check.excerpt ? '已识别' : '正文未识别');
    const detail = check.excerpt ?? check.question;
    return element('li', 'check', label, element('p', 'snippet', state, detail));
  });
  if (items.length) card.append(element('ul', 'items', ...items));
  if (result.suggestions.length) {
    card.append(element('div', 'row label-row', element('span', 'meta', '可考虑添加'), ...result.suggestions.map(label => element('span', 'pill', label))));
  }
  return card;
}

function renderDraft(result, selected, key, saved) {
  const select = element('select');
  select.id = 'reply-type';
  const option = (value, label) => new Option(label, value);
  select.append(option('review', '确认收到'));
  const moreInfo = option('more-info', '请作者补充信息');
  if (result.gaps.length) select.append(moreInfo);
  for (const candidate of result.related) select.append(option(String(candidate.number), `已核实重复 · #${candidate.number}`));
  const copyStatus = element('span', 'meta');
  copyStatus.setAttribute('role', 'status');
  const textarea = element('textarea');
  textarea.setAttribute('aria-label', '可编辑的回复草稿');
  textarea.value = saved?.text ?? replyDraft('review');
  function remember() {
    drafts.delete(key);
    drafts.set(key, { text: textarea.value, template: select.value, fields: [...selected.keys()] });
    if (drafts.size > 20) drafts.delete(drafts.keys().next().value);
  }
  textarea.addEventListener('input', remember);
  select.addEventListener('change', remember);

  const generate = button('生成草稿', 'quiet small', () => {
    const duplicate = result.related.find(item => String(item.number) === select.value);
    textarea.value = replyDraft(duplicate ? 'duplicate' : select.value, { questions: [...selected.values()], duplicate });
    remember();
    copyStatus.textContent = '草稿已生成，可继续编辑。';
  });
  const copy = button('复制草稿', 'primary small', async () => {
    if (!textarea.value.trim()) return;
    try {
      await navigator.clipboard.writeText(textarea.value);
      copyStatus.textContent = '已复制。';
    } catch {
      textarea.select();
      copyStatus.textContent = '请使用浏览器的复制快捷键。';
    }
  });
  function updateSelection() {
    moreInfo.disabled = selected.size === 0;
    if (selected.size && select.value === 'review') select.value = 'more-info';
    if (moreInfo.disabled && select.value === 'more-info') select.value = 'review';
  }
  updateSelection();
  if ([...select.options].some(item => item.value === saved?.template && !item.disabled)) select.value = saved.template;
  const selectLabel = element('label', 'meta', '回复模板');
  selectLabel.htmlFor = select.id;
  const card = element('section', 'card', element('h2', '', '回复草稿'), element('p', 'card-description', '选择模板后生成，可编辑并复制到 GitHub。'),
    element('div', 'reply-form', element('div', 'row', selectLabel, select, generate), textarea, element('div', 'row', copy, copyStatus)));
  return { card, onFieldChange() { updateSelection(); remember(); } };
}

function render(context, data) {
  const result = buildTriage(data);
  const action = element('section', 'card action-card', element('p', 'kicker', '建议下一步'), element('h2', '', result.action.title), element('p', 'card-description', result.action.detail));
  const key = demo ? `demo:${data.issue.number}` : context.key;
  const saved = drafts.get(key);
  const selected = new Map(result.gaps.filter(check => saved?.fields.includes(check.id)).map(check => [check.id, check.question]));
  const draft = result.action.key === 'closed' ? null : renderDraft(result, selected, key, saved);
  const cards = [renderIssue(context, data.issue), action, renderRelated(context, data, result.related), renderChecks(result, selected, () => draft?.onFieldChange())];
  if (draft) cards.push(draft.card);
  if (data.warnings.length) {
    const warnings = element('section', 'card warning', ...data.warnings.map(message => element('p', '', message)));
    warnings.setAttribute('aria-label', '读取状态');
    cards.splice(2, 0, warnings);
  }
  workspace.replaceChildren(...cards);
  workspace.setAttribute('aria-busy', 'false');
}

async function syncTab(force = false) {
  if (!extension || demo) return;
  const sequence = ++generation;
  let context;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId: panelWindow });
    if (sequence !== generation || demo) return;
    context = issueContext(tab?.url);
  } catch {
    if (sequence !== generation || demo) return;
  }
  const key = context?.key ?? null;
  if (!force && key === currentKey) return;
  request?.abort();
  currentKey = key;
  byId('refresh').hidden = !context;
  if (!context) {
    showState('打开一个 GitHub Issue', '切换到 github.com 的 Issue 详情页，分诊建议会出现在这里。', [button('试用离线示例', 'primary', showDemo)]);
    return;
  }

  const controller = new AbortController();
  request = controller;
  showState('正在读取 Issue', `${context.owner}/${context.repo} #${context.number}`, [], true);
  try {
    const { githubToken } = await chrome.storage.session.get('githubToken');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    const data = await loadIssue(context, { token: githubToken, signal });
    if (request === controller && !controller.signal.aborted && !demo) render(context, data);
  } catch (error) {
    if (request !== controller || controller.signal.aborted || demo) return;
    const message = error.name === 'TimeoutError' ? '读取超时，请检查网络后重试。'
      : error instanceof TypeError ? '暂时无法连接 GitHub API。' : error.message;
    showState('无法读取当前 Issue', message, [button('重试', 'primary', () => syncTab(true)), button('打开离线示例', 'quiet', showDemo)]);
  }
}

function updateMode() {
  byId('live-mode').setAttribute('aria-pressed', String(!demo));
  byId('demo-mode').setAttribute('aria-pressed', String(demo));
  byId('examples').hidden = !demo;
  byId('refresh').hidden = demo || !currentKey;
}

function showDemo() {
  demo = true;
  request?.abort();
  updateMode();
  const { context, data } = demoIssue(byId('example-select').value);
  render(context, data);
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

async function updateTokenStatus() {
  const { githubToken } = await chrome.storage.session.get('githubToken');
  byId('token-status').textContent = githubToken ? '· 已设置' : '· 匿名模式';
}

if (extension) {
  byId('settings-toggle').addEventListener('click', () => {
    const settings = byId('settings');
    settings.hidden = !settings.hidden;
    byId('settings-toggle').setAttribute('aria-expanded', String(!settings.hidden));
    if (!settings.hidden) void updateTokenStatus();
  });
  byId('token-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = byId('token-input');
    const value = input.value.trim();
    if (!value) return;
    await chrome.storage.session.set({ githubToken: value });
    input.value = '';
    await updateTokenStatus();
    void syncTab(true);
  });
  byId('clear-token').addEventListener('click', async () => {
    await chrome.storage.session.remove('githubToken');
    byId('token-input').value = '';
    await updateTokenStatus();
    void syncTab(true);
  });
  // Read only the tab belonging to this sidebar's browser window.
  panelWindow = (await chrome.windows.getCurrent()).id;
  chrome.tabs.onActivated.addListener(info => { if (info.windowId === panelWindow) void syncTab(); });
  chrome.tabs.onUpdated.addListener((_, change, tab) => {
    if ((change.url || change.status === 'complete') && tab.windowId === panelWindow && tab.active) void syncTab();
  });
  void syncTab();
} else {
  byId('settings-toggle').hidden = true;
  byId('live-mode').hidden = true;
  showDemo();
}
