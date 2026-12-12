import { searchTerms } from './github.js';

const TYPES = {
  bug: { name: '缺陷报告', label: /(?:^|[\s:/_-])(?:bug|defect|regression|缺陷|错误)(?:$|[\s:/_-])/i, title: /\b(?:crash\w*|fail\w*|regression|broken|bug|hangs?|freezes?)\b|崩溃|报错|闪退|异常|回归|卡死|失败/i },
  feature: { name: '功能请求', label: /(?:^|[\s:/_-])(?:enhancement|feature|功能|改进)(?:$|[\s:/_-])/i, title: /\b(?:feature request|enhancement|support for|add support|please add|would like)\b|功能请求|建议支持|希望增加|希望支持/i },
  question: { name: '使用咨询', label: /(?:^|[\s:/_-])(?:question|support|咨询|问答)(?:$|[\s:/_-])/i, title: /\b(?:how (?:do|can|to)|is it possible)\b|怎么|如何|能否/i },
};

const FIELDS = {
  bug: [
    ['steps', '复现步骤', /reproduc|\brepro\b|^steps\b|复现|重现/i, '从什么状态开始，做哪些操作可以触发问题？'],
    ['expected', '预期结果', /expect|预期|期望/i, '你预期看到什么结果？'],
    ['actual', '实际结果', /actual|observed|current behavior|what happened|^behavio[u]?r|实际|现象/i, '实际发生了什么？如有报错，请贴出相关原文。'],
    ['environment', '版本与环境', /environment|versions?|operating system|^os$|platform|版本|系统|环境/i, '你使用的项目版本和运行环境是什么？'],
  ],
  feature: [
    ['problem', '使用场景', /problem|use case|motivation|context|why|场景|背景|动机|痛点/i, '能描述遇到的问题以及一个具体使用场景吗？'],
    ['outcome', '期望能力', /solution|proposal|feature description|describe the feature|outcome|expected|期望|预期|方案|功能描述/i, '希望项目提供什么能力，怎样算满足需求？'],
  ],
};

const INFO_LABEL = /(?:^|[\s:/_-])(?:needs[\s_-]*(?:more[\s_-]*)?info|info[\s_-]*required|more[\s_-]*info[\s_-]*needed|waiting[\s_-]*for[\s_-]*feedback|needs[\s_-]*repro|待补充|待反馈)(?:$|[\s:/_-])/i;
const PLACEHOLDER = /^(?:_?no response_?|n\/?a|none|null|unknown|todo|tbd|[-–—]+|未提供|待补充|无|未知|不适用|请填写(?:此处)?)[.!。]?$/i;
const ERROR_CODE = /\b(?:ERR(?:OR)?_[A-Z0-9_]{3,32}|[A-Z]{2,16}_(?:FAILED|TIMEOUT|LOCKED|DENIED|NOT_FOUND|UNAVAILABLE|INVALID|ERROR|MISMATCH)|E(?:ACCES|ADDRINUSE|AGAIN|CONNREFUSED|CONNRESET|EXIST|INVAL|IO|NOENT|NOSPC|PERM|PIPE|TIMEDOUT)|0x[\dA-Fa-f]{8})\b/g;

function errorCodes(item) {
  const content = `${item.title}\n${item.body ?? ''}`;
  return [...new Set(content.match(ERROR_CODE) ?? [])];
}

function readFields(body, fields) {
  const sections = new Map();
  let current = [];
  let fenced = false;
  for (const line of body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    const heading = !fenced && (/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
      ?? /^\s*\*\*(.+?)\*\*\s*[:：]?\s*$/.exec(line));
    if (heading) {
      current = fields.filter(([, , match]) => match.test(heading[1])).filter((field, _, matches) => {
        return field[0] !== 'actual' || !matches.some(([id]) => id === 'expected');
      }).map(([id]) => id);
      if (/expected.+actual|actual.+expected|预期.+实际|实际.+预期/i.test(heading[1])) current = [];
      continue;
    }
    const inline = !fenced && /^\s*(?:[-*]\s*)?([^：:\n]{2,45})[:：]\s*(\S.*)$/.exec(line);
    const inlineFields = inline ? fields.filter(([, , match]) => match.test(inline[1].replace(/\*/g, ''))) : [];
    const ids = inlineFields.length === 1 ? [inlineFields[0][0]] : current;
    const value = (inlineFields.length === 1 ? inline[2] : line).trim().replace(/^[*_]+|[*_]+$/g, '').trim();
    if (value && !PLACEHOLDER.test(value) && !/^[-*]\s*\[[ xX]\]/.test(value)) {
      for (const id of ids) if (!sections.has(id)) sections.set(id, value.slice(0, 160));
    }
  }
  return sections;
}

export function buildTriage(data) {
  const { issue, labels, candidates, comments } = data;
  const currentLabels = new Set((issue.labels ?? []).map(item => item.name.toLowerCase()));
  const evidenceTypes = Object.entries(TYPES).filter(([, value]) => [...currentLabels].some(label => value.label.test(label)));
  const titleTypes = Object.entries(TYPES).filter(([, value]) => value.title.test(issue.title));
  const inferred = evidenceTypes.length ? evidenceTypes : titleTypes;
  const [type, definition] = inferred.length === 1 ? inferred[0] : ['unknown', { name: '待人工分类' }];
  const classification = inferred.length !== 1 ? '当前线索不足或存在冲突，建议先读正文。'
    : evidenceTypes.length ? '依据 Issue 已有标签。' : '依据标题关键词，需结合正文确认。';
  const fields = FIELDS[type] ?? [];
  const body = issue.body ?? '';
  const excerpts = readFields(body, fields);
  const checks = fields.map(([id, label, , question]) => ({ id, label, question, excerpt: excerpts.get(id) }));
  const gaps = checks.filter(check => !check.excerpt);
  const matchingLabels = [definition.label, gaps.length ? INFO_LABEL : null].filter(Boolean);
  const suggestions = issue.state === 'closed' ? [] : matchingLabels.flatMap(pattern => {
    const match = labels.find(label => pattern.test(label.name) && !currentLabels.has(label.name.toLowerCase()));
    return match ? [match.name] : [];
  }).filter((label, i, all) => all.indexOf(label) === i);

  const terms = searchTerms(issue.title).slice(0, 5);
  const minimumOverlap = Math.min(terms.length, 2);
  const reportedCodes = errorCodes(issue);
  const seen = new Set([issue.number]);
  const related = candidates.flatMap(candidate => {
    if (candidate.pull_request || seen.has(candidate.number)) return [];
    const titleTerms = searchTerms(candidate.title);
    const matched = terms.filter(term => titleTerms.includes(term));
    const candidateCodes = errorCodes(candidate);
    const sharedCodes = reportedCodes.filter(code => candidateCodes.includes(code)).slice(0, 3);
    if (!sharedCodes.length && (!matched.length || matched.length < minimumOverlap)) return [];
    seen.add(candidate.number);
    return [{ number: candidate.number, title: candidate.title, state: candidate.state, matched, sharedCodes }];
  }).sort((a, b) => b.sharedCodes.length - a.sharedCodes.length || b.matched.length - a.matched.length).slice(0, 3);

  const authorComments = comments.filter(comment => issue.user?.login && comment.user?.login === issue.user.login);
  const review = {
    bug: { title: '先按报告复现', detail: '在报告所述版本复现问题，再判断影响范围和优先级。' },
    feature: { title: '评估需求是否在仓库范围内', detail: '核对使用场景和期望能力，评估是否适合纳入项目。' },
    question: { title: '确认支持渠道', detail: '核对文档与项目约定，给出已有解答或合适的求助入口。' },
    unknown: { title: '进入人工分诊', detail: '核对正文与讨论，判断需要复现、评估需求或转到支持渠道。' },
  }[type];
  const action = issue.state === 'closed' ? { title: '核对结案记录', detail: '此 Issue 已关闭，可先核对关闭原因和后续讨论。', key: 'closed' }
    : related.length ? { title: '先核对相似 Issue', detail: '比对触发条件、版本和实际结果。确认描述的是同一问题后，再引用原帖。', key: 'compare' }
      : gaps.length ? { title: '核对后补齐信息', detail: authorComments.length ? '作者有后续留言，先核对是否已补充，再决定是否追问。' : '从原帖和讨论核对未识别项，再选择需要追问的字段。', key: 'more-info' }
        : { ...review, key: 'review' };

  return { kind: definition.name, classification, checks, gaps, suggestions, related, action, authorComments: authorComments.length };
}

export function replyDraft(type, { questions = [], duplicate } = {}) {
  if (type === 'duplicate' && duplicate) return `感谢报告！我核对后发现这个问题与 #${duplicate.number} 描述的是同一问题。我们会在原帖集中跟进，欢迎把新的复现信息补充到那里。`;
  if (type === 'more-info' && questions.length) return `感谢报告！为了继续排查，能补充以下信息吗？\n\n${questions.map(question => `- ${question}`).join('\n')}\n\n有了这些信息，我们就能更快地核对问题。`;
  return '感谢报告！我们会先核对当前描述和相关讨论。有新的复现结果或版本信息，也欢迎补充到这里。';
}
