import { findRelated } from './related.js';

const TYPES = {
  bug: {
    name: '缺陷报告',
    label: /^(?:(?:type|kind|t)[\s:/_-]+)?(?:bug|defect|regression|缺陷|错误)$/i,
    title: /\b(?:crash\w*|fail\w*|regression|broken|bug|hangs?|freezes?)\b|崩溃|报错|闪退|异常|回归|卡死|失败/i,
    review: ['先按报告复现', '核对触发条件和受影响版本，再判断影响范围和优先级。'],
  },
  feature: {
    name: '功能请求',
    label: /^(?:(?:type|kind|t)[\s:/_-]+)?(?:enhancement|feature(?:[ -]request)?|功能|改进)$/i,
    title: /\b(?:feature request|enhancement|support for|add support|please add|would like)\b|功能请求|建议支持|希望增加|希望支持/i,
    review: ['评估需求是否在仓库范围内', '对照使用场景和期望能力，评估现有功能能否满足需求。'],
  },
  question: {
    name: '使用咨询',
    label: /^(?:(?:type|kind|t)[\s:/_-]+)?(?:question|support|咨询|问答)$/i,
    title: /\b(?:how (?:do|can|to)|is it possible)\b|怎么|如何|能否/i,
    review: ['确认支持渠道', '核对文档与项目约定，给出已有解答或合适的求助入口。'],
  },
  unknown: {
    name: '待人工分类',
    review: ['进入人工分诊', '核对正文与讨论，判断需要复现、评估需求或转到支持渠道。'],
  },
};

const FIELDS = {
  bug: [
    { id: 'steps', label: '复现步骤', match: /reproduc|\brepro\b|^steps\b|复现|重现/i,
      question: '从什么状态开始，做哪些操作可以触发问题？', en: 'What steps reproduce the problem, starting from a clean state?' },
    { id: 'expected', label: '预期结果', match: /\bexpect(?:ed|ation)?\b|预期|期望/i,
      question: '你预期看到什么结果？', en: 'What did you expect to happen?' },
    { id: 'actual', label: '实际结果', match: /\b(?:actual|observed)\b|current behavio[u]?r|what happened|^behavio[u]?r|实际|现象/i,
      question: '实际发生了什么？如有报错，请贴出相关原文。', en: 'What happened instead? Please include the exact error message, if any.' },
    { id: 'environment', label: '版本与环境', match: /environment|\bversions?\b|operating system|^os$|platform|版本|系统|环境/i,
      question: '你使用的项目版本和运行环境是什么？', en: 'Which project version and operating environment are you using?' },
  ],
  feature: [
    { id: 'problem', label: '使用场景', match: /problem|use case|motivation|context|why|场景|背景|动机|痛点/i,
      question: '能描述遇到的问题以及一个具体使用场景吗？', en: 'What problem would this solve in your workflow?' },
    { id: 'outcome', label: '期望能力', match: /solution|proposal|feature description|describe the feature|outcome|\bexpected\b|期望|预期|方案|功能描述/i,
      question: '希望项目提供什么能力，怎样算满足需求？', en: 'What would a successful outcome look like?' },
  ],
};

const INFO_LABEL = /^(?:(?:status|s)[\s:/_-]+)?(?:needs[\s_-]*(?:more[\s_-]*)?info|info[\s_-]*required|more[\s_-]*info[\s_-]*needed|waiting[\s_-]*for[\s_-]*feedback|待补充|待反馈)$/i;
const REPRO_LABEL = /^(?:status[\s:/_-]+)?needs[\s_-]*repro$/i;
const PLACEHOLDER = /^(?:no response|n\/?a|none|null|unknown|todo|tbd|[-–—]+|未提供|待补充|无|未知|不适用|请填写(?:此处)?)[.!。]?$/i;
const COMBINED_RESULTS = /expected.+(?:actual|observed)|(?:actual|observed).+expected|预期.+实际|实际.+预期/i;
const EXPECTED_PROSE = /\b(?:should|was supposed to)\b|应当|应该|本应/i;
const OBSERVED_PROSE = /\binstead\b|\b(?:i|we) (?:get|see|got|saw) (?:this|the|an?) (?:error|crash)\b|^实际(?:上|是|发生)|却(?:崩溃|报错|退出|卡住|闪退)/i;
const LOG_ERROR = /^(?:Error(?:\s+in\s+request)?|[A-Za-z.]+(?:Error|Exception)):\s+\S/i;
const EXAMPLE_HEADING = /\b(?:sample|example|workaround|proposed|expected)\b|示例|预期|绕过/i;

function classify(issue, labels) {
  const nativeType = issue.type?.name ?? issue.type;
  const definitions = Object.entries(TYPES).filter(([, definition]) => definition.label);
  const typed = definitions.find(([, definition]) => definition.label.test(nativeType));
  if (typed) return [typed[0], '依据 GitHub Issue 类型 · ' + nativeType];

  const labeled = definitions.filter(([, definition]) => labels.some(name => definition.label.test(name)));
  if (labeled.length === 1) return [labeled[0][0], '依据 Issue 已有标签'];
  if (labeled.length > 1) return ['unknown', '已有标签指向不同类型，请核对原帖'];
  const titles = definitions.filter(([, definition]) => definition.title.test(issue.title));
  if (titles.length === 1) return [titles[0][0], '依据标题关键词，需结合正文确认'];
  if (!titles.length && !nativeType) {
    const report = readFields(issue.body, FIELDS.bug);
    if (report.has('steps') && (report.has('actual') || report.has('expected'))) {
      return ['bug', '依据正文中的复现步骤和结果字段'];
    }
  }
  return ['unknown', '当前线索不足或存在冲突，请核对原帖'];
}

function fieldId(name, fields) {
  const matches = fields.filter(field => field.match.test(name.trim()));
  return matches.length === 1 ? matches[0].id : null;
}

function readFields(body, fields) {
  const sections = new Map();
  const hasActual = fields.some(field => field.id === 'actual');
  let current;
  let fence;
  let combined = false;
  let canInfer = true;
  let actualExcerpt;
  for (const raw of (body ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^>|^[-*]\s*\[[ xX]\]/.test(line)) continue;
    const marker = line.match(/^(?:```+|~~~+)/)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = null;
      continue;
    }

    let value = line;
    if (!fence) {
      const heading = /^#{1,6}\s+/.test(line) || /^\*\*[^*]+\*\*[:：]?$/.test(line);
      const plain = line.replace(/^#{1,6}\s+|^[-*]\s+/, '').replace(/\*\*/g, '').trim();
      const inline = /^([^：:]{2,65})[:：]\s*(.*)$/.exec(plain);
      const id = inline && fieldId(inline[1], fields);
      if (id) {
        current = id;
        value = inline[2];
      } else if (heading) {
        current = fieldId(plain.replace(/[:：]$/, ''), fields);
        combined = hasActual && COMBINED_RESULTS.test(inline?.[1] ?? plain);
        canInfer = combined || !EXAMPLE_HEADING.test(plain);
        value = combined ? (inline?.[2] ?? '') : '';
      }
    }
    value = value.replace(/^[*_]+|[*_]+$/g, '').trim();
    if (!value || PLACEHOLDER.test(value)) continue;
    if (current && !sections.has(current)) sections.set(current, { excerpt: value.slice(0, 160) });
    if (combined && !fence && !current) {
      for (const sentence of value.split(/(?<=[.!?。！？])\s+|(?<=[。！？])/u)) {
        const field = OBSERVED_PROSE.test(sentence) ? 'actual' : EXPECTED_PROSE.test(sentence) ? 'expected' : null;
        if (field && !sections.has(field)) sections.set(field, { excerpt: sentence.slice(0, 160), inferred: true });
      }
    }
    if (hasActual && canInfer && (!current || current === 'actual') && !actualExcerpt) {
      if (LOG_ERROR.test(value) || (!fence && OBSERVED_PROSE.test(value))) actualExcerpt = value.slice(0, 160);
    }
  }
  if (!sections.has('actual') && actualExcerpt) sections.set('actual', { excerpt: actualExcerpt, inferred: true });
  return sections;
}

function reportChecks(issue, replies, fields, confirmed) {
  if (!fields) return [];
  const original = readFields(issue.body, fields);
  const additions = new Map();
  for (const comment of replies) {
    for (const [id, evidence] of readFields(comment.body, fields)) {
      additions.set(id, { ...evidence, commentId: comment.id, fromAuthor: true });
    }
  }
  return fields.map(({ id, label, question, en }) => {
    const evidence = original.get(id) ?? additions.get(id);
    return { id, label, question, en, confirmed: !evidence && confirmed.has(id), ...evidence };
  });
}

function labelSuggestions(definition, gaps, current, labels) {
  function suggest(pattern) {
    if (!pattern || current.some(name => pattern.test(name))) return;
    return labels.find(label => pattern.test(label.name))?.name;
  }
  const suggestions = [suggest(definition.label)];
  if (gaps.length && !current.some(name => INFO_LABEL.test(name) || REPRO_LABEL.test(name))) {
    const needSteps = gaps.some(field => field.id === 'steps');
    suggestions.push(suggest(INFO_LABEL) ?? (needSteps && suggest(REPRO_LABEL)));
  }
  return suggestions.filter(Boolean);
}

function nextAction(issue, related, gaps, definition) {
  if (issue.state === 'closed') {
    return { key: 'closed', title: '核对结案记录', detail: '此 Issue 已关闭，可先核对关闭原因和后续讨论。' };
  }
  const best = related[0];
  if (best?.strong) {
    const clue = best.sharedCodes.length ? '出现相同的 ' + best.sharedCodes[0] : '标题高度相似';
    return { key: 'compare', title: '先核对相似 Issue', detail: '与 #' + best.number + ' ' + clue + '。请比对触发条件和实际结果。' };
  }
  if (gaps.length) {
    return {
      key: 'more-info', title: '核对后补齐信息',
      detail: '尚未识别' + gaps.map(field => field.label).join('、') + '。勾选要追问的项目即可生成回复。',
    };
  }
  const [title, detail] = definition.review;
  return { key: 'review', title, detail };
}

export function buildTriage({ issue, labels, candidates, comments }, { confirmed = new Set() } = {}) {
  const current = (issue.labels ?? []).map(item => item.name);
  const [type, classification] = classify(issue, current);
  const definition = TYPES[type];
  const replies = comments.filter(comment => {
    if (comment.minimized || !issue.user || !comment.user) return false;
    if (issue.user.id && comment.user.id) return issue.user.id === comment.user.id;
    return issue.user.login && issue.user.login === comment.user.login;
  });
  const checks = reportChecks(issue, replies, FIELDS[type], confirmed);
  const gaps = checks.filter(check => !check.excerpt && !check.confirmed);
  const summary = checks.find(check => ['actual', 'problem'].includes(check.id) && check.excerpt);
  const suggestions = issue.state === 'closed' ? [] : labelSuggestions(definition, gaps, current, labels);
  const related = findRelated(issue, candidates);
  const action = nextAction(issue, related, gaps, definition);
  const chinese = /\p{Script=Han}/u.test(issue.title) || (issue.body ?? '').match(/\p{Script=Han}/gu)?.length >= 8;
  const language = chinese ? 'zh' : 'en';
  return { kind: definition.name, classification, checks, gaps, summary, suggestions, related, action, language, authorComments: replies.length };
}

export function replyDraft(type, { questions = [], duplicate, language = 'zh' } = {}) {
  const english = language === 'en';
  if (type === 'duplicate' && duplicate) {
    const ref = '#' + duplicate.number;
    return english
      ? 'Thanks for the report! This matches ' + ref + '. Please add any new details to that thread so we can track the issue in one place.'
      : '感谢报告！这个问题与 ' + ref + ' 描述的情况一致。欢迎将新的复现信息补充到原帖，方便集中跟进。';
  }
  if (type === 'more-info' && questions.length) {
    const intro = english ? 'Thanks for the report! Could you help clarify a few details?' : '感谢报告！为方便进一步核对，能补充以下信息吗？';
    return intro + '\n\n' + questions.map(question => '- ' + question).join('\n');
  }
  return english
    ? 'Thanks for sharing this. We’ll review the details and check related discussions.'
    : '感谢反馈！我们会核对你提供的信息和相关讨论。';
}
