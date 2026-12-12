const STOP_WORDS = new Set(
  ('bug report feature request error problem issue the a an with in on when after before is not for to of and or from ' +
   'does cannot can fails failure broken using gets this unable then how why are you it up down please add ' +
   '希望 支持 问题 建议 报错 无法 出现 使用 时候').split(' '),
);
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const ERROR_CODE = /\b(?:ERR(?:OR)?_[A-Z0-9_]{3,32}|[A-Z]{2,16}_(?:FAILED|TIMEOUT|LOCKED|DENIED|NOT_FOUND|UNAVAILABLE|INVALID|ERROR|MISMATCH)|E(?:ACCES|ADDRINUSE|AGAIN|CONNREFUSED|CONNRESET|EXIST|INVAL|IO|NOENT|NOSPC|PERM|PIPE|TIMEDOUT)|0x[\dA-Fa-f]{8})\b/g;
const SYSTEM_ERROR = /^E[A-Z]+$/;
const BROAD_CONTEXT_TERMS = new Set('cannot could does would using works work fail failure fails crash crashes version build package packages issue support unexpected add how title problem result error request summary'.split(' '));
const OPERATIONS = [
  ['导入', /\bimport(?:s|ed|ing)?\b|导入/i],
  ['导出', /\bexport(?:s|ed|ing)?\b|导出/i],
  ['安装', /\binstall(?:s|ed|ing|ation)?\b|安装/i],
  ['卸载', /\buninstall(?:s|ed|ing)?\b|卸载/i],
  ['连接', /\b(?:re)?connect(?:s|ed|ing|ion)?\b|连接/i],
  ['同步', /\bsync(?:s|ed|ing|hronization)?\b|同步/i],
  ['构建', /\bbuild(?:s|ing)?\b|构建/i],
  ['发布', /\bpublish(?:es|ed|ing)?\b|发布/i],
];

function titleOperations(title) {
  return OPERATIONS.filter(([, pattern]) => pattern.test(title)).map(([name]) => name);
}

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

function wordForm(word) {
  if (['windows', 'macos', 'status', 'alias', 'news', 'series'].includes(word)) return word;
  return word.replace(/([a-z]{4,})ies$/, '$1y').replace(/([a-z]{4,}[^s])s$/, '$1');
}

function contextWords(context, issue) {
  const repoWords = new Set(searchTerms(context.repo));
  const body = (issue.body ?? '').replace(/<!--[\s\S]*?-->/g, '').slice(0, 8000);
  const bodyWords = new Set(searchTerms(body).map(wordForm));
  return searchTerms(issue.title).filter(word => word.length >= 3
    && !repoWords.has(word) && !BROAD_CONTEXT_TERMS.has(word) && bodyWords.has(wordForm(word))
    && /^[\p{L}\p{N}]{3,30}$/u.test(word))
    .sort((a, b) => b.length - a.length).slice(0, 2).map(wordForm);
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
  } else {
    const anchors = contextWords(context, issue);
    if (new Set(anchors).size === 2) {
      const scope = 'repo:' + context.owner + '/' + context.repo + ' is:issue in:title,body';
      queries.push({ name: '正文线索', query: scope + ' ' + anchors.join(' '), anchors });
    }
  }
  return queries;
}

function evidence(item, code) {
  const text = [item.title, item.body].join('\n').replace(/<!--[\s\S]*?-->/g, '');
  const line = text.split(/\r?\n/).find(line => line.includes(code))?.trim() ?? '';
  const start = Math.max(0, line.indexOf(code) - 45);
  return (start ? '…' : '') + line.slice(start, start + 140) + (line.length > start + 140 ? '…' : '');
}

export function collectCandidates(searches, queries, repoUrl) {
  const candidates = new Map();
  searches.forEach((result, index) => {
    for (const item of result?.items ?? []) {
      if (item.repository_url?.toLowerCase() !== repoUrl.toLowerCase() || item.pull_request) continue;
      const previous = candidates.get(item.number);
      const searchAnchors = queries[index].anchors ?? previous?.searchAnchors;
      candidates.set(item.number, searchAnchors ? { ...item, searchAnchors } : item);
    }
  });
  return [...candidates.values()];
}

function contextExcerpt(item, anchors) {
  const lines = [item.title, item.body].join('\n').replace(/<!--[\s\S]*?-->/g, '').slice(0, 8000).split(/\r?\n/);
  let best = item.title;
  let score = 0;
  for (const line of lines) {
    const words = new Set(searchTerms(line).map(wordForm));
    const hits = anchors.filter(word => words.has(word)).length;
    if (hits > score) {
      best = line.trim();
      score = hits;
    }
    if (score === anchors.length) break;
  }
  return best.length > 140 ? best.slice(0, 137) + '…' : best;
}

export function findRelated(issue, candidates) {
  const terms = searchTerms(issue.title);
  const reportedCodes = errorCodes(issue);
  const component = componentName(issue.title)?.toLowerCase();
  const currentOperations = titleOperations(issue.title);
  const seen = new Set([issue.number]);
  const results = [];
  for (const candidate of candidates) {
    if (candidate.pull_request || seen.has(candidate.number)) continue;
    const titleTerms = searchTerms(candidate.title);
    const matched = terms.filter(term => titleTerms.includes(term));
    const candidateCodes = errorCodes(candidate);
    const sharedCodes = reportedCodes.filter(code => candidateCodes.includes(code)).slice(0, 3);
    const contextTerms = [];
    if (candidate.searchAnchors?.length) {
      const body = (candidate.body ?? '').replace(/<!--[\s\S]*?-->/g, '').slice(0, 8000);
      const bodyTerms = new Set(searchTerms([candidate.title, body].join('\n')).map(wordForm));
      contextTerms.push(...candidate.searchAnchors.filter(word => bodyTerms.has(word)));
    }
    const contextualMatch = contextTerms.length >= 2;
    if (!sharedCodes.length && !contextualMatch && (!matched.length || matched.length < Math.min(terms.length, 2))) continue;
    seen.add(candidate.number);
    const overlap = 2 * matched.length / (terms.length + titleTerms.length || 1);
    const code = sharedCodes[0];
    const sameComponent = component && [candidate.title, candidate.body].join('\n').toLowerCase().includes(component);
    const distinctiveCode = sharedCodes.some(item => !SYSTEM_ERROR.test(item));
    const candidateOperations = titleOperations(candidate.title);
    const sharedOperations = currentOperations.filter(operation => candidateOperations.includes(operation));
    const differentOperations = currentOperations.length && candidateOperations.length && !sharedOperations.length;
    const similarTitle = matched.length >= 2 && overlap >= 0.75;
    const strong = !differentOperations && Boolean(similarTitle || (code && sameComponent)
      || (distinctiveCode && sharedOperations.length && matched.length >= 2));
    let comparisonNote = '';
    if (differentOperations) {
      comparisonNote = '标题操作不同 · 当前为' + currentOperations.join('、') + '，候选为' + candidateOperations.join('、');
    } else if (code && !strong) {
      comparisonNote = '有共同错误码，触发条件或组件仍需核对';
    } else if (code && sameComponent) {
      comparisonNote = '共同组件 · ' + component;
    } else if (sharedOperations.length && code) {
      comparisonNote = '标题操作相同 · ' + sharedOperations.join('、');
    } else if (contextualMatch && !strong) {
      comparisonNote = '检索词在两条报告中出现，复现条件仍需核对';
    }
    let excerpts = [issue.title, candidate.title];
    if (code) excerpts = [evidence(issue, code), evidence(candidate, code)];
    else if (contextualMatch) excerpts = [contextExcerpt(issue, contextTerms), contextExcerpt(candidate, contextTerms)];
    results.push({
      number: candidate.number, title: candidate.title, state: candidate.state,
      matched, sharedCodes, contextTerms, overlap, comparisonNote,
      excerpts,
      strong,
    });
  }
  return results.sort((a, b) => Number(b.strong) - Number(a.strong)
    || b.sharedCodes.length - a.sharedCodes.length || b.contextTerms.length - a.contextTerms.length
    || b.overlap - a.overlap).slice(0, 3);
}
