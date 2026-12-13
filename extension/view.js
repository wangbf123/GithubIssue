import { searchLink } from './github.js';
import { buildTriage, replyDraft } from './triage.js';

const workspace = document.getElementById('workspace');
const drafts = new Map();

export function clearDrafts() {
  drafts.clear();
}

function element(tag, classes = '', ...children) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  node.append(...children);
  return node;
}

function icon(name) {
  const node = element('i', 'icon icon-' + name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(text, classes, onClick) {
  const node = element('button', classes, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function link(text, url, classes = '') {
  const node = element('a', classes, text);
  node.href = url;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

function statePill(state) {
  return state === 'open' ? element('span', 'state open', '开放') : element('span', 'state closed', '已关闭');
}

function heading(image, title, ...extra) {
  return element('div', 'heading', icon(image), element('h2', '', title), ...extra);
}

export function showState(title, message, { loading, action, onAction } = {}) {
  const card = element('section', 'card empty', icon(loading ? 'refresh' : 'brand-github'),
    element('h2', '', title), element('p', 'hint', message));
  card.setAttribute('role', 'status');
  if (action) card.append(button(action, 'primary', onAction));
  workspace.replaceChildren(card);
  workspace.setAttribute('aria-busy', String(Boolean(loading)));
}

function renderIssue(context, issue, result) {
  const canonical = `${context.owner}/${context.repo} #${issue.number}`;
  const path = context.url ? link(canonical, context.url) : element('span', '', canonical);
  const meta = element('div', 'row meta',
    element('span', 'kind', result.kind),
    element('span', '', icon('message-circle'), `${issue.comments ?? 0} 条评论`),
    element('span', '', icon('thumb-up'), `${issue.reactions?.['+1'] ?? 0} 个赞同`));
  const card = element('section', 'issue',
    element('div', 'issue-path', path, statePill(issue.state)),
    element('h2', 'issue-title', issue.title), meta);
  const labels = issue.labels ?? [];
  if (labels.length) {
    card.append(element('div', 'row labels', ...labels.map(label => element('span', 'pill', label.name))));
  }
  if (result.summary && result.summary.excerpt !== issue.title) {
    const evidence = element('p', 'report-summary', element('strong', '', result.summary.label), result.summary.excerpt);
    if (result.summary.fromAuthor && context.url && result.summary.commentId) {
      evidence.append(link('查看作者补充', context.url + '#issuecomment-' + result.summary.commentId, 'source'));
    }
    card.append(evidence);
  }
  const action = element('div', 'action ' + result.action.key, icon('target-arrow'),
    element('div', '', element('h2', '', result.action.title), element('p', '', result.action.detail)));
  card.append(action);
  return card;
}

function renderRelated(context, data, result, draft) {
  const title = heading('git-compare', '相似 Issue');
  if (context.url) {
    const searches = data.queries.length ? data.queries : [{ name: '仓库', query: data.query }];
    for (const { name, query } of searches) {
      const search = link('搜' + name, searchLink(query), 'search');
      search.append(icon('external-link'));
      title.append(search);
    }
  }
  const card = element('section', 'card related', title);
  const messages = {
    failed: '暂时无法检索相似 Issue，可在 GitHub 手动搜索。',
    'no-keywords': '缺少可检索的标题词和错误码，请手动查找。',
    incomplete: '检索结果不完整，建议再手动核对。',
  };
  const note = messages[data.searchState] ?? (!result.related.length && '本次检索未发现匹配的 Issue。');
  if (note) card.append(element('p', 'hint', note));
  for (const candidate of result.related) {
    const ref = '#' + candidate.number;
    const text = ref + ' ' + candidate.title;
    const candidateUrl = `https://github.com/${context.owner}/${context.repo}/issues/${candidate.number}`;
    const name = context.url ? link(text, candidateUrl, 'candidate-title') : element('span', 'candidate-title', text);
    const row = element('article', 'candidate', element('div', 'candidate-heading', name, statePill(candidate.state)));
    const evidence = candidate.sharedCodes.length
      ? element('span', 'clue', '共同错误码 ', element('code', '', candidate.sharedCodes.join('、')))
      : element('span', 'clue', candidate.contextTerms.length
        ? '正文线索 · ' + candidate.contextTerms.join('、')
        : '共同词 · ' + candidate.matched.join('、'));
    const details = element('details', 'comparison');
    details.dataset.candidate = candidate.number;
    const wording = draft && !candidate.strong ? '查看证据并确认' : '对照';
    details.append(element('summary', '', evidence, element('span', 'expand', wording, icon('chevron-down'))));
    const [current, other] = candidate.excerpts;
    const compare = element('div', 'quotes',
      element('p', '', element('b', '', '当前'), current),
      element('p', '', element('b', '', ref), other));
    if (candidate.comparisonNote) compare.append(element('div', 'comparison-note', candidate.comparisonNote));
    if (draft) {
      const use = button('确认重复并生成回复', 'quiet use', () => draft.useDuplicate(candidate.number));
      use.append(icon('arrow-right'));
      compare.append(use);
    }
    details.append(compare);
    row.append(details);
    card.append(row);
  }
  return card;
}

function renderChecks(context, result, selected, draft, onConfirm) {
  const title = heading('list-check', '报告检查');
  if (result.checks.length) {
    const done = result.checks.length - result.gaps.length;
    title.append(element('span', 'count', `已识别 ${done}/${result.checks.length}`));
  }
  const card = element('section', 'card report', title, element('p', 'hint', result.classification));
  if (result.gaps.length && result.authorComments) {
    card.append(element('p', 'hint', `近期有 ${result.authorComments} 条作者回复，追问前请核对非模板内容。`));
  }
  for (const check of result.checks) {
    const row = element('div', 'field');
    row.dataset.fieldId = check.id;
    if (check.excerpt) {
      const name = element('span', 'field-name ok', icon('circle-check'), check.label);
      const excerpt = element('div', 'excerpt', check.excerpt);
      if (check.fromAuthor) {
        const source = context.url && check.commentId
          ? link('作者补充', context.url + '#issuecomment-' + check.commentId, 'source')
          : element('span', 'source', '作者补充');
        excerpt.prepend(source);
      } else if (check.inferred) {
        excerpt.prepend(element('span', 'source', '正文线索'));
      }
      row.append(name, excerpt);
    } else if (check.confirmed) {
      row.append(element('span', 'field-name ok', icon('circle-check'), check.label), element('span', 'excerpt', '已确认有信息'));
      if (draft) row.append(button('撤销确认', 'quiet confirm-field', () => onConfirm(check.id, false)));
    } else if (draft) {
      const control = element('input');
      control.type = 'checkbox';
      control.checked = selected.has(check.id);
      control.setAttribute('aria-label', check.label);
      const hint = element('span', 'missing', control.checked ? '已选追问' : '勾选追问');
      control.addEventListener('change', () => {
        if (control.checked) selected.add(check.id);
        else selected.delete(check.id);
        hint.textContent = control.checked ? '已选追问' : '勾选追问';
        draft.onFieldChange();
      });
      row.append(element('label', 'field-name', control, check.label), hint,
        button('已有信息', 'quiet confirm-field', () => onConfirm(check.id, true)));
    } else {
      row.append(element('span', 'field-name', icon('alert-circle'), check.label), element('span', 'missing', '未识别'));
    }
    card.append(row);
  }
  if (result.suggestions.length) {
    card.append(element('div', 'row suggestions', icon('tag'), '建议标签',
      ...result.suggestions.map(label => element('span', 'pill', label))));
  }
  return card;
}

function renderDraft(result, selected, confirmed, key, saved, onCandidate) {
  const template = element('select');
  template.id = 'reply-type';
  template.setAttribute('aria-label', '回复模板');
  const moreInfo = new Option('请作者补充信息', 'more-info');
  template.append(new Option('确认收到', 'review'));
  if (result.gaps.length) template.append(moreInfo);
  for (const item of result.related) template.append(new Option('相似候选 · #' + item.number, String(item.number)));

  const language = element('select');
  language.setAttribute('aria-label', '回复语言');
  language.append(new Option('中文', 'zh'), new Option('English', 'en'));
  language.value = saved?.language ?? result.language;
  const textarea = element('textarea');
  textarea.setAttribute('aria-label', '可编辑的回复草稿');
  const status = element('span', 'hint');
  status.setAttribute('role', 'status');
  let edited = saved?.edited ?? false;
  let activeTemplate;
  const replace = button('用模板替换', 'quiet', () => {
    edited = false;
    refresh();
  });
  const copy = button('复制草稿', 'primary', async () => {
    const text = textarea.value;
    try {
      await navigator.clipboard.writeText(text);
      if (text === textarea.value) status.textContent = '已复制。';
    } catch {
      textarea.select();
      status.textContent = '请使用复制快捷键。';
    }
  });
  copy.prepend(icon('copy'));

  function remember() {
    copy.disabled = !textarea.value.trim();
    drafts.delete(key);
    if (!edited && !selected.size && !confirmed.size && template.value === 'review' && language.value === result.language) return;
    drafts.set(key, {
      text: textarea.value, edited, template: template.value,
      language: language.value, fields: [...selected], confirmed: [...confirmed],
    });
    if (drafts.size > 20) drafts.delete(drafts.keys().next().value);
  }

  function refresh() {
    activeTemplate = template.value;
    const duplicate = result.related.find(item => String(item.number) === activeTemplate);
    const questions = result.gaps.filter(check => selected.has(check.id))
      .map(check => language.value === 'en' ? check.en : check.question);
    const generated = replyDraft(duplicate ? 'duplicate' : template.value, { questions, duplicate, language: language.value });
    if (!edited) textarea.value = generated;
    edited = textarea.value !== generated;
    status.textContent = edited ? '已保留手写内容' : '';
    replace.hidden = !edited;
    remember();
  }

  function updateSelection() {
    moreInfo.disabled = !selected.size;
    if (template.value === 'more-info' && !selected.size) template.value = 'review';
    if (selected.size) template.value = 'more-info';
  }

  updateSelection();
  if ([...template.options].some(option => option.value === saved?.template && !option.disabled)) {
    template.value = saved.template;
  }
  textarea.value = saved?.text ?? '';
  refresh();
  textarea.addEventListener('input', () => {
    edited = true;
    refresh();
  });
  template.addEventListener('change', () => {
    const candidate = result.related.find(item => String(item.number) === template.value);
    if (!candidate) {
      refresh();
      return;
    }
    template.value = activeTemplate;
    onCandidate(candidate.number);
  });
  language.addEventListener('change', refresh);
  const card = element('section', 'card reply', heading('message-plus', '回复草稿', language),
    template, textarea, element('div', 'row reply-actions', status, replace, copy));
  return {
    card,
    remember,
    onFieldChange() {
      updateSelection();
      refresh();
    },
    useDuplicate(number) {
      template.value = String(number);
      refresh();
      textarea.focus({ preventScroll: true });
      card.scrollIntoView({ block: 'nearest' });
    },
  };
}

export function render(context, data, focusedField) {
  const saved = drafts.get(context.key);
  const confirmed = new Set(saved?.confirmed);
  const result = buildTriage(data, { confirmed });
  const selected = new Set(result.gaps.filter(check => saved?.fields?.includes(check.id)).map(check => check.id));
  const draft = result.action.key === 'closed' ? null : renderDraft(result, selected, confirmed, context.key, saved, number => {
    const evidence = related.querySelector(`[data-candidate="${number}"]`);
    evidence.open = true;
    evidence.querySelector('summary').focus();
  });
  const cards = [renderIssue(context, data.issue, result)];
  if (data.warnings.length) {
    const warnings = element('section', 'card warning', ...data.warnings.map(message => element('p', '', message)));
    warnings.setAttribute('aria-label', '读取状态');
    cards.push(warnings);
  }
  const related = renderRelated(context, data, result, draft);
  const checks = renderChecks(context, result, selected, draft, (id, value) => {
    if (value) {
      confirmed.add(id);
      selected.delete(id);
    } else {
      confirmed.delete(id);
    }
    draft.remember();
    render(context, data, id);
  });
  if (result.action.key === 'compare') cards.push(related, checks);
  else cards.push(checks, related);
  if (draft) cards.push(draft.card);
  const previousScroll = focusedField ? window.scrollY : 0;
  workspace.replaceChildren(...cards);
  workspace.setAttribute('aria-busy', 'false');
  const focus = focusedField && workspace.querySelector('[data-field-id="' + focusedField + '"] .confirm-field');
  focus?.focus?.({ preventScroll: true });
  window.scrollTo(0, previousScroll);
}
