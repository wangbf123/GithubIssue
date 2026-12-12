const STOP_WORDS = new Set(
  ('bug report feature request error problem issue the a an with in on when after before is not for to of and or from ' +
   'does cannot can fails failure broken using gets this unable then how why are you it up down please add ' +
   '希望 支持 问题 建议 报错 无法 出现 使用 时候').split(' '),
);
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const ERROR_CODE = /\b(?:ERR(?:OR)?_[A-Z0-9_]{3,32}|[A-Z]{2,16}_(?:FAILED|TIMEOUT|LOCKED|DENIED|NOT_FOUND|UNAVAILABLE|INVALID|ERROR|MISMATCH)|E(?:ACCES|ADDRINUSE|AGAIN|CONNREFUSED|CONNRESET|EXIST|INVAL|IO|NOENT|NOSPC|PERM|PIPE|TIMEDOUT)|0x[\dA-Fa-f]{8})\b/g;
const SYSTEM_ERROR = /^E[A-Z]+$/;

function componentName(title) {
  return title.match(/\b[a-zA-Z][a-zA-Z0-9]{2,}(?:[-.][a-zA-Z][a-zA-Z0-9]{1,}){1,3}\b/)?.[0];
}

export function searchTerms(value) {
  const terms = new Set();
  const words = value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]/g, ' ');
  for (const { segment, isWordLike } of segmenter.segment(words)) {
    const word = segment.toLowerCase();
    if (isWordLike && word.length > 1 && !/^\d+$/.test(word) && !STOP_WORDS.has(word)) terms.add(word);
  }
  return [...terms];
}

function errorCodes(item) {
  const content = [item.title, item.body].join('\n').replace(/<!--[\s\S]*?-->/g, '');
  return [...new Set(content.match(ERROR_CODE) ?? [])];
}

export function issueQuery(context, terms) {
  const keywords = terms.slice(0, 5).map(term => term.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 30)).filter(Boolean);
  const scope = `repo:${context.owner}/${context.repo} is:issue in:title`;
  return [scope, keywords.map(word => '"' + word + '"').join(' OR ')].filter(Boolean).join(' ');
}

export function searchQueries(context, issue) {
  const title = issueQuery(context, searchTerms(issue.title));
  const codes = errorCodes(issue).slice(0, 2);
  const queries = [];
  if (title.includes('"')) queries.push({ name: '标题', query: title });
  if (codes.length) {
    const scope = `repo:${context.owner}/${context.repo} is:issue in:title,body`;
    const component = componentName(issue.title);
    const terms = codes.map(code => '"' + code + '"').join(' OR ');
    // A platform error like ENOENT may occur in many independent subsystems.
    const narrow = codes.length === 1 && SYSTEM_ERROR.test(codes[0]) && component && component.length <= 60;
    const query = narrow ? scope + ' ' + terms + ' "' + component + '"' : scope + ' ' + terms;
    queries.push({ name: '错误码', query });
  }
  return queries;
}

function evidence(item, code) {
  const text = [item.title, item.body].join('\n').replace(/<!--[\s\S]*?-->/g, '');
  const line = text.split(/\r?\n/).find(line => line.includes(code))?.trim() ?? '';
  const start = Math.max(0, line.indexOf(code) - 45);
  return (start ? '…' : '') + line.slice(start, start + 140) + (line.length > start + 140 ? '…' : '');
}

export function findRelated(issue, candidates) {
  const terms = searchTerms(issue.title);
  const reportedCodes = errorCodes(issue);
  const component = componentName(issue.title)?.toLowerCase();
  const seen = new Set([issue.number]);
  const results = [];
  for (const candidate of candidates) {
    if (candidate.pull_request || seen.has(candidate.number)) continue;
    const titleTerms = searchTerms(candidate.title);
    const matched = terms.filter(term => titleTerms.includes(term));
    const candidateCodes = errorCodes(candidate);
    const sharedCodes = reportedCodes.filter(code => candidateCodes.includes(code)).slice(0, 3);
    if (!sharedCodes.length && (!matched.length || matched.length < Math.min(terms.length, 2))) continue;
    seen.add(candidate.number);
    const overlap = 2 * matched.length / (terms.length + titleTerms.length || 1);
    const code = sharedCodes[0];
    const sameComponent = component && [candidate.title, candidate.body].join('\n').toLowerCase().includes(component);
    const distinctiveCode = sharedCodes.some(item => !SYSTEM_ERROR.test(item));
    const strong = distinctiveCode || Boolean(code && sameComponent) || (matched.length >= 2 && overlap >= 0.75);
    results.push({
      number: candidate.number, title: candidate.title, state: candidate.state,
      matched, sharedCodes, overlap,
      excerpts: code ? [evidence(issue, code), evidence(candidate, code)] : [issue.title, candidate.title],
      strong,
    });
  }
  return results.sort((a, b) => Number(b.strong) - Number(a.strong)
    || b.sharedCodes.length - a.sharedCodes.length || b.overlap - a.overlap).slice(0, 3);
}
