# PokeCatch 全能助手（油猴脚本）

非官方第三方 Tampermonkey 用户脚本，为 [PokeCatch](https://pokecatch-online.app/) 提供配队预测、自动循环与数值修改等辅助功能。

> 当前版本：**v2.5.20** · 适用站点：`pokecatch-online.app`
>
> 仓库地址：<https://github.com/x1248322424-lang/pokecatch-helper>

## 安装

1. 浏览器先安装 [Tampermonkey（油猴）](https://www.tampermonkey.net/)（Chrome / Edge / Firefox）或 [ScriptCat（脚本猫）](https://scriptcat.org/)。
2. 点击下方链接，在打开的页面中点「安装」：
   - **[一键安装脚本](./pokecatch-capture-tamper.user.js?raw=1)**
   - 或者打开 `pokecatch-capture-tamper.user.js` 全文复制，在油猴管理面板「添加新脚本」中粘贴保存。
3. 打开 <https://pokecatch-online.app/>，右下角出现「PokeCatch 助手」浮动按钮即安装成功。

### 从 Releases 下载

在仓库右侧 **Releases** 中下载最新版 `pokecatch-capture-tamper.user.js`，拖入 Tampermonkey 管理面板即可安装。

### 自动更新

脚本头部已配置 `@updateURL` / `@downloadURL`（指向本仓库的 raw 地址），油猴会定期检查并自动更新到新版本。
面板右上角也提供醒目的「**脚本更新**」按钮：点击后直接打开油猴更新页面，在页面中点击「更新 / 重新安装」确认，完成后刷新游戏页面即可；更新中 / 打开成功 / 被弹窗拦截或离线时会给出对应状态提示。

如果 `raw.githubusercontent.com` 访问慢或被拦截，可改用 jsDelivr 镜像地址覆盖安装：
<https://cdn.jsdelivr.net/gh/x1248322424-lang/pokecatch-helper@main/pokecatch-capture-tamper.user.js>

## 主要功能

- **配队与预测**：主线 / 道馆 / 联盟 / 精英联盟 / 地下通道 / 世界首领 / 传说与精英传说 / 糖果工厂 / 宝可方块 / 团队战等玩法的配队推荐、胜率与掉落预测；地下通道后台实测择优以固定多种子均值的「稳定可达」强度优先，稳定层数相差 ≤ max(2 层, 1%) 的阵容之间再按当前出发真实种子挑手气最顺的；面板同时显示「稳定可达」（与种子无关，派出后基本不变）与「本种子可达」（每派出一次种子 +1，同队也会浮动）。
- **游戏内嵌面板**：在游戏队伍选择界面（`#evt-pick`）内嵌推荐阵容，支持一键上阵与拖动。
- **自动循环**：定点循环、自动孵蛋、定点特殊遭遇必出开关等。
- **数值修改**：捕捉概率、固定捕获率战斗、经验倍率（支持填写 + 下拉档位）、遭遇权重（含「稀有出现」：丑丑鱼、甜甜蜜树、区域额外等稀有宝可梦逐只独立设置占比，互不影响）、异色概率、掉落、口味（含彩色宝可方块每次使用增加点数）、游戏城玩法等。
- **界面**：右下角「PokeCatch 助手」浮动按钮可拖动移动；面板头部与底栏均显示当前版本号（点击版本徽标可查看提示），内嵌配队面板同样带版本徽标，右上角有「脚本更新」按钮；层级与间距统一，分区标题、分类导航与卡片样式更清晰。

## 注意事项

- 本脚本为**非官方工具**，与 PokeCatch 官方无关；修改数值 / 自动化行为可能违反游戏用户协议，使用与分享请自行评估风险。
- 脚本不会上传或收集你的账号信息与游戏存档；所有设置仅保存在浏览器本地（`localStorage`）。
- 游戏版本更新后脚本可能暂时失效，请等待仓库更新。

## 许可

[MIT](./LICENSE)
