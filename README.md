# Issue 分诊台

面向 GitHub 仓库维护者的浏览器侧栏扩展。在 Issue 详情页查看分诊建议、核对原文并起草回复。

- **检查报告**，从正文和作者近期评论中提取复现步骤、实际结果、版本与环境，提示缺项和可用标签。
- **对照相似 Issue**，搜索同仓库报告，展示共同关键词、错误码和原文摘录，供维护者确认是否重复。
- **起草中英文回复**，按勾选的缺项生成追问，或在人工确认重复后生成引用原帖的回复。草稿可编辑、复制。

## 安装与试用

1. [下载源码并解压](https://github.com/wangbf123/GithubIssue/archive/refs/heads/main.zip)。在 Chrome 116+ 打开 `chrome://extensions`，开启开发者模式，加载解压后的 `extension` 文件夹。
2. 从工具栏的扩展菜单打开「Issue 分诊台」。选择「离线示例」直接试用，或打开 GitHub Issue 后选择「当前 Issue」。

扩展以只读方式访问 GitHub。公开仓库可匿名使用，私有仓库可在设置中提供具备 Issues 读取权限的令牌。提取出的检索词会发送给 GitHub Search API，草稿在浏览器内生成。评论、标签和关闭操作由维护者在 GitHub 上完成。

[界面预览](docs/demo.png) · [真实 Issue 评测](docs/evaluation/README.md)

## 核心架构与设计

扩展采用 Chrome Manifest V3。后台脚本配置工具栏打开侧栏的行为，侧栏负责加载当前 Issue。离线示例和在线数据共用同一套分诊与渲染逻辑。

```mermaid
flowchart LR
    tab["活动 GitHub 标签页"] --> panel["panel.js · 标签页与请求协调"]
    panel --> api["github.js · GitHub API 与会话缓存"]
    panel --> view["view.js · 证据展示与草稿"]
    view --> triage["triage.js · 报告检查与处理建议"]
    api --> match["related.js · 检索词与相似度规则"]
    triage --> match
```

- **按证据分诊。** 在浏览器内从正文和作者评论提取证据，通过标题、错误码和操作线索筛选相似候选。建议依次判断结案、相似候选复核和报告缺项，最后按报告类型给出下一步。
- **隔离请求与会话。** 切换 Issue 或刷新时取消旧请求，并校验请求代次，防止迟到结果改写侧栏。报告和标签按会话缓存，刷新会重新读取。在线草稿按 Issue 隔离，切换令牌会重建缓存并清除旧草稿。
- **保留人工判断。** 候选项展示原文供对照，维护者确认重复后才生成引用草稿。
- **处理部分失败。** 评论、标签或搜索接口读取失败时，侧栏保留已读取的数据并提示失败范围。
