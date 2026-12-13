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
