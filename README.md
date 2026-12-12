# Issue 分诊台

一个面向仓库维护者的 GitHub Issue 浏览器扩展。打开已提交的 Issue，侧栏给出建议下一步、同仓库相似 Issue、报告信息检查、仓库标签建议和可编辑的回复草稿。

## 安装与验收

1. 下载或克隆此仓库。在 Chrome 116+ 打开 `chrome://extensions`，或在支持扩展侧栏的 Edge 打开 `edge://extensions`。
2. 打开「开发者模式」，点击「加载已解压的扩展程序」，选择仓库里的 `extension` 文件夹。安装过程无需 Node.js、构建或 API 密钥。
3. 点击扩展图标打开分诊台，选择「离线示例」。三个场景无需联网，可在面试时直接演示。

[查看侧栏演示截图](docs/demo.png)

| 场景 | 验收操作 | 应看到的结果 |
| --- | --- | --- |
| 疑似重复 | 查看相似 Issue，在回复模板中选择「已核实重复 · #37」，点「生成草稿」 | 候选显示状态和共同关键词，草稿引用 `#37`，可继续编辑并复制 |
| 信息不足 | 勾选「复现步骤」，点「生成草稿」 | 草稿只包含选中的追问，展示仓库已有的 `bug` 和 `needs-info` 标签建议 |
| 功能请求 | 查看「报告检查」 | 已识别使用场景和期望能力，建议人工评估范围并考虑 `enhancement` 标签 |
| 真实 Issue | 打开 [VS Code #252510](https://github.com/microsoft/vscode/issues/252510)，切换到「当前 Issue」，再打开 [VS Code #250000](https://github.com/microsoft/vscode/issues/250000) | 侧栏随当前标签页加载，候选可打开原帖，也可进入 GitHub 原生搜索 |

非 Issue 页会显示打开指引。搜索或标签接口失败时，已读取的 Issue 仍可分诊。匿名额度不足时可使用离线示例，或在访问设置填写当前会话用的 GitHub 令牌。私有仓库可使用为目标仓库授权 **Issues: read** 的细粒度令牌。浏览器关闭或扩展重载时会话令牌会清除。

## 为什么这样做

维护者打开一条新 Issue 后，首先要决定下一步。侧栏在相似结果旁展示可核对的标题词，在报告字段旁展示正文摘录，让维护者能回到原文验证两类判断。建议的标签取自当前仓库，评论草稿由维护者选择、生成和确认。标签、评论和关闭状态最终在 GitHub 原页面操作。

- GitHub 原生查重预览出现在提交表单中。这个扩展的工作场景是维护者查看已提交的 Issue。相似检索直接采用 GitHub 搜索的排序和仓库范围，保留 GitHub 搜索链接。[GitHub 原生查重公告](https://blog.github.com/changelog/2026-06-18-duplicate-detection-and-issue-fields-mcp-support-for-github-issues/) · [GitHub REST Search](https://docs.github.com/en/rest/search/search#search-issues-and-pull-requests)
- VS Code 分诊扩展验证了维护者需要在浏览器内处理标签和回复。上游仓库已归档且采用 Manifest V2。本项目沿用 Chromium 的原生入口和 GitHub 原页面的写操作，以 Manifest V3 侧栏承载分诊证据。[微软 VS Code 分诊扩展](https://github.com/microsoft/vscode-github-triage-extension) · [Chromium Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- 报告检查沿用开源维护指南中的复现、预期结果、实际结果和环境等检查项。用户勾选具体缺项才会生成相应追问。GitHub Next 的工作流讨论了同样的分诊检查项，适用于在仓库内自动触发分诊的团队。[Python 开发者分诊指南](https://devguide.python.org/triage/triaging/) · [GitHub Next Issue Triage](https://github.com/githubnext/agentics/blob/main/workflows/issue-triage.md)

## 实现范围

- 只读使用 GitHub REST API。侧栏读取 `github.com` 当前标签的 URL，请求只发往 `api.github.com`。标题词用于在 GitHub 内检索。没有自建后端或模型调用，令牌只使用 `chrome.storage.session`。
- 候选来自标题搜索的前 25 条，显示最多 3 条同仓库 Issue。标题有至少两个检索词时，候选也需命中至少两个。标题近似只提供复核入口，重命名、同义词、正文中的共同报错仍可能需要手动搜索。
- 当前版本识别常见中英文 Markdown 标题或内联字段，正文没有明显结构时可能漏检。读取至多最近一页评论（1–20 条）和首批 100 个仓库标签。标签命名采用常见约定，特殊命名需要维护者自己确认。
- 处理建议覆盖 GitHub.com Issue。草稿当前为简体中文，复制前可编辑。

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
