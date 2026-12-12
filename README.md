# Issue 分诊台

一个面向仓库维护者的 GitHub Issue 浏览器扩展。打开已提交的 Issue，侧栏给出建议下一步、同仓库相似 Issue、报告信息检查、仓库标签建议和可编辑的回复草稿。查阅候选原帖再返回，仍能在同一侧栏接着编辑。

## 安装与验收

1. 下载或克隆此仓库。在 Chrome 116+ 打开 `chrome://extensions`，或在支持扩展侧栏的 Edge 打开 `edge://extensions`。
2. 打开「开发者模式」，点击「加载已解压的扩展程序」，选择仓库里的 `extension` 文件夹。安装过程无需 Node.js、构建或 API 密钥。
3. 点击扩展图标打开分诊台，选择「离线示例」。三个场景无需联网，可在面试时直接演示。

[查看侧栏演示截图](docs/demo.png)

| 场景 | 验收操作 | 应看到的结果 |
| --- | --- | --- |
| 疑似重复 | 查看相似 Issue，在回复模板中选择「已核实重复 · #37」，点「生成草稿」 | 优先显示共享 `SYNC_LOCKED` 错误码的候选，草稿引用 `#37`，可继续编辑并复制 |
| 信息不足 | 勾选「复现步骤」，点「生成草稿」 | 草稿只包含选中的追问，展示仓库已有的 `bug` 和 `needs-info` 标签建议 |
| 功能请求 | 查看「报告检查」 | 已识别使用场景和期望能力，建议人工评估范围并考虑 `enhancement` 标签 |
| 真实 Issue | 在 [VS Code #250000](https://github.com/microsoft/vscode/issues/250000) 的侧栏编辑草稿，打开候选后返回 | 侧栏随当前标签页加载，返回原 Issue 时草稿恢复，也可进入 GitHub 原生搜索 |

非 Issue 页会显示打开指引。搜索或标签接口失败时，已读取的 Issue 仍可分诊。匿名额度不足时可使用离线示例，或在访问设置填写当前会话用的 GitHub 令牌。私有仓库可使用为目标仓库授权 **Issues: read** 的细粒度令牌。浏览器关闭或扩展重载时会话令牌会清除。

## 为什么这样做

维护者打开一条新 Issue 后，首先要决定下一步。侧栏在相似结果旁展示可核对的标题词，在报告字段旁展示正文摘录，让维护者能回到原文验证两类判断。建议的标签取自当前仓库，评论草稿由维护者选择、生成和确认。标签、评论和关闭状态最终在 GitHub 原页面操作。

- **微软 VS Code 分诊扩展**将常用分诊操作放在 Issue 浏览器标签旁。本项目采用同样的入口思路，通过 Manifest V3 侧栏保留工作上下文，草稿按 Issue 暂存。上游仓库已归档，采用 Manifest V2。[微软 VS Code 分诊扩展](https://github.com/microsoft/vscode-github-triage-extension) · [Chromium Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- **GitHub Desktop 分诊流程**要求用具体证据解释相似和重复。本项目直接复用 GitHub 的仓库内搜索，从返回结果中展示共同错误码和标题词。维护者核实后可生成引用原帖的草稿。[GitHub Desktop 分诊流程](https://github.com/desktop/desktop/blob/development/.github/workflows/issue-triage.md) · [GitHub REST Search](https://docs.github.com/en/rest/search/search#search-issues-and-pull-requests)
- **GitHub CLI 与 GitHub Next 的分诊实践**强调可复现性、清晰的功能价值和具体的补充请求。本项目把这些判断转为报告检查和下一步建议，由维护者勾选要追问的字段。[GitHub CLI 分诊指南](https://github.com/cli/cli/blob/trunk/docs/triage.md) · [GitHub Next Issue Triage](https://github.com/githubnext/agentics/blob/main/workflows/issue-triage.md)
- **GitHub 原生查重预览**覆盖提交表单，本项目覆盖已提交 Issue 的复核和处理建议。[GitHub 原生查重公告](https://blog.github.com/changelog/2026-06-18-duplicate-detection-and-issue-fields-mcp-support-for-github-issues/)

## 实现范围

- 只读使用 GitHub REST API。侧栏读取 `github.com` 当前标签的 URL，请求只发往 `api.github.com`。标题词用于在 GitHub 内检索。没有自建后端或模型调用，令牌只使用 `chrome.storage.session`。
- 候选来自 GitHub 标题搜索的前 25 条，显示最多 3 条同仓库 Issue。候选有共同错误码时优先展示，否则按共同标题词排序。查重依赖 GitHub 搜索的召回，换词重报或只在正文中出现的相关报告仍可能需要手动搜索。
- 当前版本识别常见中英文 Markdown 标题或内联字段，正文没有明显结构时可能漏检。读取至多最近一页评论（1–20 条）和首批 100 个仓库标签。标签命名采用常见约定，特殊命名需要维护者自己确认。
- 处理建议覆盖 GitHub.com Issue。草稿当前为简体中文，复制前可编辑。同一侧栏打开期间可保留最近 20 条草稿，关闭侧栏后清除。

## 开发与测试

插件本身没有构建依赖。开发测试需 Node.js 22+。

```sh
npm run check
```

测试覆盖仓库范围、搜索降级、候选去重、Markdown 空字段、关闭状态和按字段生成草稿。修改 `extension` 后，在扩展管理页重新加载即可。

| 文件 | 职责 |
| --- | --- |
| `extension/github.js` | 识别 Issue 地址、调用 GitHub REST API、构造检索链接 |
| `extension/triage.js` | 报告检查、标签匹配、下一步建议、回复模板 |
| `extension/panel.js` | 随浏览器标签切换、渲染交互、会话令牌和草稿复制 |
| `extension/demo.js` | 三个离线验收场景 |
