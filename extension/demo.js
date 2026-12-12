const label = (name) => ({ name });
const samples = {
  duplicate: {
    issue: { number: 42, title: '切换工作区后同步崩溃', state: 'open', comments: 3, reactions: { '+1': 8 }, labels: [label('needs-triage')], user: { login: 'demo-reporter' },
      body: '### 复现步骤\n1. 在工作区 A 启动同步。\n2. 切换到工作区 B。\n\n### 预期结果\n切换后继续同步。\n\n### 实际结果\n同步进程崩溃，并出现 SYNC_LOCKED。\n\n### 版本与环境\n_No response_' },
    candidates: [
      { number: 37, title: '切换工作区时同步进程退出', body: '同步未完成时切换工作区，日志显示 SYNC_LOCKED。', state: 'open' },
      { number: 19, title: '切换工作区后同步暂停', state: 'closed' },
    ],
    comments: [{ id: 301, body: '版本与环境：SyncDesk 2.4.1 · macOS 15.3', user: { login: 'demo-reporter' } }],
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
  followup: {
    issue: {
      number: 62, title: 'CSV export stalls on large folders', state: 'open', comments: 2,
      type: { name: 'Bug' }, labels: [label('bug')], user: { login: 'elliot' },
      body: '### Actual behavior\nThe export progress stays at 99%.\n### Expected behavior\nThe CSV file should download.',
    },
    candidates: [],
    comments: [
      { id: 304, user: { login: 'ari' }, body: 'What is your setup?' },
      { id: 305, user: { login: 'elliot' }, body: '**Environment:** SyncDesk 2.4.1 on Windows 11' },
    ],
  },
  different: {
    issue: {
      number: 73, title: '导出 CSV 时应用崩溃', state: 'open', comments: 0,
      body: '## 预期与实际\n应用应该生成 CSV。执行导出后却崩溃，返回 ERR_FILE_OPEN。',
      labels: [],
    },
    candidates: [{
      number: 71, title: '导入 CSV 时应用崩溃', body: '导入时崩溃并返回 ERR_FILE_OPEN。', state: 'closed',
    }],
    comments: [],
  },
};

export function demoIssue(mode) {
  const data = samples[mode] ?? samples.duplicate;
  const context = { owner: 'demo-labs', repo: 'syncdesk', number: data.issue.number };
  return {
    context: { ...context, key: 'demo:' + data.issue.number },
    data: { ...data, labels: ['bug', 'enhancement', 'question', 'needs-info'].map(label), searchState: 'ok', warnings: [] },
  };
}
