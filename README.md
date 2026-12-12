# Issue 分诊台

在 GitHub Issue 旁边核对相似报告、查看作者补充，并起草中英文回复。适用于 Chrome 和支持扩展侧栏的 Edge。扩展只读访问 GitHub，发布评论、打标签和关闭 Issue 由维护者在原页面操作。

## 安装与试用

1. [下载源码 ZIP](https://github.com/wangbf123/GithubIssue/archive/refs/heads/main.zip) 并解压，或克隆本仓库。
2. 在 Chrome 116+ 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。开启开发者模式，选择「加载已解压的扩展程序」，指向包含 `manifest.json` 的 **`extension`** 文件夹。
3. 点击工具栏的扩展图标。先选「离线示例」体验五个场景，或打开 [VS Code #157275](https://github.com/microsoft/vscode/issues/157275) 选择「当前 Issue」。安装和离线演示都免构建、免令牌。

<table>
  <tr><th>对照原文，核实重复</th><th>识别作者补充，按缺项追问</th></tr>
  <tr>
    <td valign="top"><img src="docs/demo.png" width="340" alt="疑似重复示例，展开两条报告的 SYNC_LOCKED 原文，并起草引用第 37 号报告的回复"></td>
    <td valign="top"><img src="docs/english.png" width="340" alt="深色侧栏从作者评论识别运行环境，仅生成复现步骤的英文追问"></td>
  </tr>
</table>

## 一分钟验收

| 离线场景 | 操作 | 预期结果 |
| --- | --- | --- |
| 疑似重复 | 在 #37 下展开「对照」，确认后点击「已核实重复，引用 #37」 | 看到两条原文中的 `SYNC_LOCKED`，回复自动引用 #37 |
| 信息不足 | 勾选「复现步骤」，再点击这一行的「已有信息」 | 草稿移除这项追问，点「撤销确认」可重新选择 |
| 功能请求 | 查看「报告检查」和建议标签 | 检查使用场景与期望能力，建议评估范围并考虑 `enhancement` |
| 英文追问 | 勾选「复现步骤」，编辑草稿后切换到中文 | 作者已在评论中补充版本与环境，英文回复只追问复现步骤。手写内容保留，点「用模板替换」后才会切换文案 |
| 同码不同操作 | 展开 #71 的「对照」，查看报告检查 | 显示共同错误码与导入、导出的差异，优先提示补齐信息，识别原文的预期和实际结果 |

在线时，点「作者补充」可跳到对应评论。侧栏顶部展示从报告提取的要点。切换去看相似 Issue 再返回，同一侧栏可恢复最近 20 条草稿和相应的字段确认。已关闭的 Issue 显示结案提示，隐藏标签建议和回复编辑器。

## 判断依据与边界

- **分类与标签**优先使用可识别的 GitHub Issue 类型，再参考现有标签、标题和报告结构。对冲突标签保留人工判断。建议只从仓库前 100 个标签中选择，过滤已有的同类标签。
- **相似报告**使用 GitHub 同仓库搜索。标题取最多 5 个关键词，同时用错误码或出现在当前标题和正文中的两个检索词补搜。对 `ENOENT` 等常见系统错误，会尽量带上标题里的组件名。每路最多 25 条，排除 PR 和当前 Issue，去重后展示前 3 条。侧栏显示报错摘录、共同词和识别出的操作差异。
- **下一步**优先提示复核有多项证据的候选。单独的共同错误码或正文检索词只供参考。标题显示不同操作时，先展开对照，再人工核实是否涉及同一故障。
- **报告检查**识别常见中英文 Markdown 标题、行内字段、部分合并章节和明确的报错文本。原帖缺项会从最近 20 条评论中查找作者的补充。截图、更早的评论及复杂叙述仍需人工核对，维护者可以用「已有信息」排除对应追问。
- **响应速度**同一侧栏最多缓存 8 份报告和 8 个仓库的标签，分别复用 60 秒和 5 分钟。点击刷新会重新请求当前报告及标签。部分接口失败时保留可用结果，并显示失败范围。

## 访问权限与数据

公开仓库可匿名读取。访问私有仓库或遇到匿名限流时，可点击右上角设置，输入限定目标仓库且具有 **Issues 读取权限**的 GitHub 细粒度令牌。令牌存放在 `chrome.storage.session`，可随时移除。更换或移除令牌会清空旧会话的缓存和草稿。

扩展读取当前窗口的 GitHub 标签页地址，只向 `api.github.com` 发送 GET 请求。搜索词来自标题、组件名和识别出的错误码。正文只在本地用来筛选标题词和抽取报错，报告解析、排序和草稿生成都在浏览器内完成，关闭侧栏后释放缓存和草稿。

## 真实 Issue 评测

使用公开标注的 16 条 astral-sh/uv Issue，以 v1.2.0 为基线比较候选召回、前三命中和优先查重提示。另用真实 VS Code Issue 核对自由叙述中的报错识别。[评测方法、结果和复现命令](docs/evaluation/README.md)

## 开发与测试

使用 Node.js 22+。运行语法检查和单元测试只需执行以下命令。

```sh
npm run check
```

浏览器回归测试使用 Playwright 启动独立的 Chromium，加载真实扩展，用本地模拟的 GitHub 响应检查标签页切换、缓存、草稿、会话隔离和窄屏布局。

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

| 文件 | 职责 |
| --- | --- |
| `extension/github.js` | Issue 地址、REST 请求、评论分页、缓存和部分失败处理 |
| `extension/related.js` | 检索词提取、相似候选筛选、证据摘录与排序 |
| `extension/triage.js` | 报告分类、作者补充、处理建议和双语模板 |
| `extension/panel.js` | 标签页和令牌变化、请求取消、离线模式 |
| `extension/view.js` | 证据对照、字段选择、草稿保护与复制 |

## 开源参考

- 微软 VS Code 分诊扩展将常用操作放在浏览器中。这里使用 Manifest V3 侧栏，让维护者查阅候选时能保留原帖的工作上下文。[微软 VS Code 分诊扩展](https://github.com/microsoft/vscode-github-triage-extension) · [Chromium Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- GitHub Desktop 分诊流程要求说明相似点。这里复用 GitHub 的搜索能力，并提供可核对的原文摘录。[GitHub Desktop 分诊流程](https://github.com/desktop/desktop/blob/development/.github/workflows/issue-triage.md) · [GitHub 搜索语法](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests)
- GitHub CLI 与 GitHub Next 的分诊实践强调复现条件、功能价值和具体的补充请求，分别对应报告检查和按缺项生成回复。[GitHub CLI 分诊指南](https://github.com/cli/cli/blob/trunk/docs/triage.md) · [GitHub Next Issue Triage](https://github.com/githubnext/agentics/blob/main/workflows/issue-triage.md)
- 界面图标取自 Tabler Icons 3.34.1，扩展内仅打包所用字形。[Tabler Icons](https://github.com/tabler/tabler-icons) · [MIT 许可证](extension/icons/LICENSE)
