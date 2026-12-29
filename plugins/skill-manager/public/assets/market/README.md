# 技能管理

管理 AI 编程工具的技能（SKILL.md 文件夹）：发现、安装、集中存放、中英对照阅读、直接编辑。

## 功能

- **多来源发现**：搜索魔搭技能中心、腾讯 SkillHub、skills.sh、ClawHub，国内外技能一个入口
- **从链接安装**：粘贴 GitHub、GitLab、Gitee 仓库地址，列出里面的技能勾选安装
- **统一管理**：所有技能集中存到 `~/.agents/skills`（路径可改），各工具目录里建软链指过去
- **装到哪些工具**：安装时勾选 Codex、Claude Code、Cursor、Trae、Qoder 等，记住上次的选择
- **集中已有技能**：把散在各工具目录里的技能搬到统一目录，搬之前整个备份，同名的两份都留
- **中英对照**：打开技能即左右对照，按块对齐，格式一致，译文缓存
- **编辑技能文件**：SKILL.md、参考文档、脚本都能直接改，停止输入自动保存，插件外改了会提示
- **自动更新**：打开时检查各技能有没有新版本，有更新的标出来

## 技能目录

| 工具 | 目录 | 方式 |
|------|------|------|
| 通用 | `~/.agents/skills` | 主副本 |
| Claude Code | `~/.claude/skills` | 软链 |
| Codex | `~/.codex/skills` | 软链 |
| Cursor | `~/.cursor/skills` | 软链 |
| Gemini CLI | `~/.gemini/skills` | 软链 |
| OpenCode | `~/.config/opencode/skills` | 软链 |
| Trae | `~/.trae-cn/skills` | 软链 |
| Qoder | `~/.qoder-cn/skills` | 软链 |
| CodeBuddy | `~/.codebuddy/skills` | 软链 |
| 灵码 | `~/.lingma/skills` | 软链 |
| Kimi Code | `~/.kimi/skills` | 软链 |
| Antigravity | `~/.gemini/config/skills` | 只能拷贝 |

还可以添加自定义工具。关闭「统一管理」后，技能会分别下载到勾选的每个工具目录，各一份拷贝。

## 安全设计

- 搬动已有技能前先将整个技能备份到插件私有目录。清空插件数据或卸载插件会删除这些备份，主副本和用户工具目录独立保留。
- 卸载前留一份备份
- 安装和更新会覆盖本地改动，更新前自动备份
- 不执行技能里的脚本，只查看和编辑

## 已知边界

- 软链在 Windows 上需要开发者模式，否则回退成拷贝
- Antigravity 读不了目录外的软链，只能拷贝，主副本改了不会同步
- 翻译默认用免费接口，国内网络可能连不上，可在设置里换成国内大模型
