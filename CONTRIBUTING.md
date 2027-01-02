# 贡献指南

欢迎提交问题报告和改进建议。

## 报告问题

在 [Issues](https://github.com/x1248322424-lang/pokecatch-helper/issues) 中说明脚本版本、浏览器、涉及的玩法、复现步骤、预期与实际表现。截图和经过脱敏的控制台错误有助于排查。请勿公开账号凭据或完整游戏存档。

## 提交修改

1. Fork 仓库，在独立分支修改 `pokecatch-capture-tamper.user.js` 或文档。
2. 使用 `node --check pokecatch-capture-tamper.user.js` 检查语法。
3. 在测试环境验证受影响的页面、开关和还原操作，避免影响已有设置。
4. 提交 Pull Request，说明改动目的、验证方式及已知限制。

脚本为单文件用户脚本。修改版本时，请同步脚本头部的 `@version`、运行时的 `SCRIPT_VERSION` 和 README 中的版本号。请保持安装及更新地址与仓库文件名一致。

提交的贡献适用仓库的 [MIT 许可证](LICENSE)。
