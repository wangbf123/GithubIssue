import { issueQuery, searchTerms } from './github.js';

const label = (name) => ({ name });
const samples = {
  duplicate: {
    issue: { number: 42, title: '切换工作区后同步崩溃', state: 'open', comments: 3, reactions: { '+1': 8 }, labels: [label('needs-triage')], user: { login: 'demo-reporter' },
      body: '### 复现步骤\n1. 在工作区 A 启动同步。\n2. 切换到工作区 B。\n\n### 预期结果\n切换后继续同步。\n\n### 实际结果\n同步进程崩溃，并出现 SYNC_LOCKED。\n\n### 版本与环境\n_No response_' },
    candidates: [{ number: 37, title: '切换工作区时同步崩溃（SYNC_LOCKED）', state: 'open' }, { number: 19, title: '切换工作区后同步暂停', state: 'closed' }],
    comments: [{ body: '第二次也复现了，正在确认版本。', user: { login: 'demo-reporter' } }],
  },
  missing: {
    issue: { number: 51, title: '导出记录时应用崩溃', state: 'open', comments: 0, reactions: { '+1': 2 }, labels: [],
      body: '### 实际结果\n选择导出 CSV 后，进程立即退出。\n\n### 复现步骤\n_No response_' },
    candidates: [], comments: [],
  },
  feature: {
    issue: { number: 58, title: '希望支持按工作区导出设置', state: 'open', comments: 1, reactions: { '+1': 4 }, labels: [],
      body: '### 使用场景\n团队交接时，需要把同一套工作区设置交给接班人。\n\n### 期望能力\n选择一个工作区，将其设置导出为可导入的 JSON 文件。' },
    candidates: [], comments: [],
  },
};

export function demoIssue(mode) {
  const data = samples[mode] ?? samples.duplicate;
  const context = { owner: 'demo-labs', repo: 'syncdesk', number: data.issue.number };
  return { context, data: { ...data, labels: ['bug', 'enhancement', 'question', 'needs-info'].map(label), query: issueQuery(context, searchTerms(data.issue.title)), searchState: 'ok', warnings: [] } };
}
