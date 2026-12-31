// ==UserScript==
// @name         PokeCatch 全能助手
// @namespace    https://pokecatch-online.app/
// @version      2.7.5
// @description  PokeCatch 助手：配队与掉落预测、定点循环、自动孵蛋，以及捕捉 / 经验 / 遭遇 / 口味等数值修改。
// @homepageURL  https://github.com/x1248322424-lang/pokecatch-helper
// @downloadURL  https://raw.githubusercontent.com/x1248322424-lang/pokecatch-helper/main/pokecatch-capture-tamper.user.js
// @updateURL    https://raw.githubusercontent.com/x1248322424-lang/pokecatch-helper/main/pokecatch-capture-tamper.user.js
// @match        *://pokecatch-online.app/*
// @match        *://*.pokecatch-online.app/*
// @match        *://*.pokecatch-online.pages.dev/*
// @match        *://localhost:*/*
// @match        *://127.0.0.1:*/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    /*
     * 原理（对应线上包 app.<hash>.js）：
     *
     * [捕捉] Ws(mon)：
     *   rate = battle.rate ?? (DEX.legendary || DEX.mythical ? CONFIG.LEGENDARY_CAPTURE_RATE : null)
     *   p    = rate != null ? rate / 255 : DEX.captureRate * CONFIG.CAPTURE_BONUS / 255
     *   p    = Math.min(CONFIG.CAPTURE_MAX * buff, p * buff)
     *
     * [捕捉·其它渠道]（直接传给捕捉函数的 prob，或走 rate/255）：
     *   CONFIG.ROAMING.CATCH            游走神兽捕捉概率（原始 .04；可乘 capture 加成）
     *   CONFIG.WORLDBOSS.CATCH          世界 Boss / 传说地带 Boss（原始 .01）
     *   CONFIG.RAID.CATCH               团队战每次投球捕捉概率（原始 .01）
     *   CONFIG.RAID.PITY                团队战保底：连续失败 PITY-1 次后下一球必中（原始 150）
     *   CONFIG.ELITE.CHROMA.CATCH       炫彩精英（ELITE.CHROMA）捕捉概率（原始 .01）
     *
     * [捕捉·固定捕获率战斗]（battle.rate，静态特殊遭遇）
     *   洛托姆本体（旧洋馆电视）与 5 种形态（加热/清洗/结冰/旋转/切割），以及红色暴鲤龙、
     *   花岩怪、卡比兽、暴雪王等 once 静态遭遇，开战时由 Wn() 把节点上的 rate 写入
     *   state.battle.rate（洛托姆各形态 = 13，暴鲤龙 = 3，卡比兽/暴雪王 = 25）。
     *   捕捉公式里 rate != null 时优先用它：p = min(CAPTURE_MAX, rate / 255) × buff，
     *   因此不受 CAPTURE_BONUS 影响（洛托姆形态原版仅 13/255 ≈ 5.1%，脚本的「必中」对它们无效）。
     *   本脚本在 Adventure.step 包装里读取 state.battle：若是带固定 rate 的静态战（非团队战/区域），
     *   按「固定捕获率战斗捕捉 %」改写 battle.rate（100% → 255，与 CAPTURE_BONUS=255 一致必中）；
     *   关闭该小开关或关闭总捕捉时还原节点上的原始 rate。
     *   野生洛托姆/形态（任务后在 HABITATS 的 quest:rotom-* 层出现）走普通公式，本来就受 CAPTURE_BONUS 控制。
     *
     * [经验] 最新线上包（v0.6.33x）核对：Co()/Tr 击倒结算
     *   perKO = 低等级补偿(XP_LOW：<10 级最高 ×3) × levelXp(目标等级) / CONFIG.XP_WINS_PER_LEVEL
     *           × √(BASE_EXP[物种] / XP_BASE_REF) × (训练家/道馆战 ×1.5)
     *           × (联盟战且该地区图鉴未完成 ? LEAGUE_TRAINERS.xp[地区] : 1)
     *   xpForNext = floor(baseXp(等级) × 成长系数 × CONFIG.XP_SCALE × 区域倍率 × RANK_XP^阶)
     *   队伍每人所得 = perKO × (出战成员 ? CONFIG.XP_ACTIVE_BONUS : 1)
     *                × (伙伴 ? CONFIG.BUDDY_XP_MULT : 1) × (离线 ? CONFIG.OFFLINE_XP_MULT : 1)
     *                × buffMult("xp")（芭娜娜果 ×1.25 等）
     *   官方近期调整（脚本不改这些规则，仅说明）：
     *   - 借用中的宝可梦（h.lent）不再获得经验；联盟训练家倍率仅在该地区图鉴未完成时生效。
     *   - 重复捕获 / 家族经验按等级差与进化阶段另算：CANDY_LEVEL_SHARE=3、
     *     DUP_XP_MARGIN=10、DUP_XP_GAP_POW=1.5（EXP 糖果走 EXP_CANDY_MULT=0.6），
     *     其「数值」不走 XP_WINS_PER_LEVEL；但所有途径的升级门槛仍受 XP_SCALE 影响。
     *   - 本脚本可运行时修改：XP_WINS_PER_LEVEL / XP_SCALE / XP_ACTIVE_BONUS /
     *     BUDDY_XP_MULT / OFFLINE_XP_MULT（均仍被线上包读取，实测生效）。
     *
     * [掉落] 可运行时修改的字段：
     *   Mega.DROPS[i].rate            野生 Mega 石掉率（各石原始 1% / 1.5% / 3%）
     *   CONFIG.MEGA_STONES.RATE       至高晶洞开出 Mega 石（原始 10%）
     *   CONFIG.MEGA_CHAPTER.GEM       章节 Boss 掉 Mega 石（原始 3%）；条目自带 gem 时被覆盖
     *   MegaChapters.RAIDS[i].gem     单个章节 Boss 的掉率覆盖（缺省用 MEGA_CHAPTER.GEM）；设 1 = 必掉
     *                                  判定：fixedRoll(boss, 1) < (RAIDS[i].gem ?? CONFIG.MEGA_CHAPTER.GEM)
     *   CONFIG.MEGA_CHAPTER.SHINY     章节 Boss 异色概率（原始 10%）
     *   CONFIG.UNDERGROUND.LOOT.LOOT_MULT   全局掉落倍率（原始 1.2；同时放大金币/碎片数量与额外掷骰概率）
     *   CONFIG.UNDERGROUND.LOOT.WALL_ROLLS  每层墙壁掉落掷骰次数（原始 2）
     *   CONFIG.UNDERGROUND.LOOT.GUARD_ROLLS 每 GUARD_EVERY 层守卫掉落掷骰次数（原始 2）
     *   CONFIG.UNDERGROUND.LOOT.ITEMS[i].w[] 各物品在 7 个深度段的权重（含晶洞 geode0~4、化石、石板、糖果…）
     *   抽中概率 = 该物品权重 ÷ 同深度段奖池内全部可用物品权重之和；权重设 0 即从奖池剔除。
     *   面板里直接填写（并显示）这份游戏原版权重 w[]（如 150–199 层：金币 617 / 碎片 20 / 神奇糖果 12 /
     *   至高晶洞 0.1）；「原始数值」恢复的是游戏原版权重本身，未改动的物品不保存覆盖值（始终跟随原版）。
     *
     * [预测] 读取 localStorage['gachamon-save-v1']：
     *   SEED = trainer.since + ':' + trainer.id
     *   roll(tag, counter, idx) = hash(SEED + '|' + tag + '|' + counter + '|' + idx)
     *   与游戏 fixedRoll 完全一致的确定性随机，直接推算“还差几次”
     *   （算法与数据表参考开源项目 ARIA0514/pokecatch-guanxing v2.6.2）。
     *
     * [遭遇概率] HABITATS（a.HABITATS，键形如 "Route 3|kanto-route-3-area"）：
     *   base / night / day / rain / storm / snow / spring … 各层的 { 物种id: 权重 }。
     *   在某一层生效时，若该层有物种键则其权重即该层数值 w（基础有值时为 base × w/base = w），
     *   否则沿用 base 权重；层里写 0 = 该条件下不出现；给本层原本没有的物种加键 = 仅该层追加。
     *   游戏内 Pa() 合并各层后按权重占比抽取；本脚本按 地点/层/物种 直接改写这些数值。
     *   另：丑丑鱼 #349 等不写入 HABITATS，而由 CONFIG.DAILY_SPOTS（每日稀有，按天轮换地点）/
     *   CONFIG.ZONE_EXTRAS（区域额外）按 share 额外注入野怪池；脚本在「遭遇概率修改 → 稀有」页签
     *   为每只稀有宝可梦单独配置它在遭遇池中的最终占比（0–99.99%，互不影响），并反推对应条目的
     *   share / pool 权重（以及 when 条件形态权重），开关关闭自动还原。
     *
     * [野生 / 化石异色（闪光）概率] CONFIG.SHINY_RATE（原始 1/2048）：
     *   生成野生宝可梦时判定：fixedRoll("wild", 种子) < min(1, shinyRate(地区) × buffMult("shiny"))
     *   其中 shinyRate(reg) = min(1, SHINY_RATE × (该地区图鉴已完成 ? 2 : 1))（ka()）；
     *   buffMult("shiny") 来自星星果（starf-berry，family "shiny"，×2）。
     *   所以原版最高是 1/2048 → 图鉴 ×2 → 1/1024 → 星星果 ×2 → 1/512。
     *   地下通道远征结算（返回地下通道）复活化石时共用同一 SHINY_RATE：
     *     makeMon(化石, ..., {shiny: fixedRoll("fossil", fossilN) < shinyRate(化石所属地区)})
     *     化石不吃星星果，地区图鉴完成同样 ×2；判定发生在结算瞬间，之后改概率只影响未结算的化石。
     *   本脚本直接把 SHINY_RATE 设为 1/N（N 可填 1 = 必出），同时作用于之后生成的野生遭遇与待结算的化石复活；
     *   孵蛋走 PENSION.SHINY_RATE（1/512）等独立字段，不在此处修改。
     *
     * [章节跳转] 点击预测条目 / 「前往章节」：
     *   sealMod.Screens.map.open(region, chapter) 打开地图并选中该章节，再点章节行展开详情；
     *   失败时退回页内按钮：在冒险页点击 #chapter-btn 打开地图后选择区域与章节行。
     *   活动 / 团战 / 区域等进行中时不跳转（与「观星」一致）。
     *
     * [定点循环刷野生]（Adventure 模块，模块对象本身未被冻结）：
     *   章节由 Da(chapter) 构建：adv.nodes = [...野生/训练家/道馆/回复/赠送/…节点]，adv.node 为当前下标；
     *   主循环每回合调用 Adventure.step()（= 内部 As()/Gs()），打赢野生节点后 ee() 把 node++，
     *   走完最后一个节点时 `!nodes[node]` → Fs() 结束本章（chapterEnd，推进解锁 / 下一章 / 循环）。
     *   本脚本把 Adventure.step 包一层：
     *     - 启用后若 adv.chapter 不是目标章节 → setChapter(目标)（需已解锁）；
     *     - 无战斗/无 pending 时把 adv.nodes 裁成「仅剩该章节里 name === 目标地点的 wild 节点」，node 归零；
     *     - 打完最后一个节点（node === nodes.length）时在下一步前把 node 绕回 0，于是永远不出 chapterEnd；
     *     - 战斗失败时游戏会重建本章（Da），下一次 step 前自动重新裁剪，继续刷；
     *     - 自动治疗：每发生 N 次目标野生遭遇后（且当前不在战斗 / 等待确认中），调用
     *       sealMod.Game.healTeam() —— 与游戏里宝可梦中心、章节开始、战败时用的是同一个函数
     *       （回满全队 HP、清除异常状态，并把当前编队同步为出战队伍）——再调用 Game.save() 写存档。
     *       直接调用不经过 heal 节点，因此不会切换场景、也不会触发城镇兑换 / NPC 事件。
     *     - 定点 Mega 石（Mega.SPOTS）：满足条件（通关卡洛斯、队伍带指定宝可梦、天气/时段）
     *       时 buildChapter 会在该地点的节点列表里插入 {type:"item", name, find:{gem}} 道具节点，
     *       踩到后游戏调用 Mega.take(gem) 发石并产出 {type:"megaGem", spot:true, node} 事件。
     *       循环裁剪节点时保留这类道具节点（不会当成普通节点裁掉），拾取后立即从节点列表移除；
     *       之后每 16 场目标野生遭遇自动 setChapter 重开本章一次，重新触发定点遭遇（需未同时拥有普通+异色）。
     *       开启「定点 Mega 石必出」后，满足前置（卡洛斯通关、队伍带指定宝可梦、未双持有）时直接写入
     *       state.mega.wait 并重开本章生成待拾取节点，跳过原版 1% 概率、15 场冷却与天气/时段要求；
     *       同一地点有多个定点石（如丰缘 Sommet du Mont Mémoria 的恰雷姆石/诅咒娃娃石）时逐个处理。
     *     - 定点特殊遭遇（static，如 217 号道路暴风雪夜晚的结冰罗托姆）：原版只在 setChapter 时以 25%
     *       概率、并满足时段 / 天气 / 先捕获洛托姆等条件才生成一次性节点，且会被循环裁剪掉导致永远遇不到。
     *       开启「定点特殊遭遇必出」后，重开本章时在已满足前置条件的情况下直接补入该 static 节点
     *       （跳过概率与时段 / 天气限制），循环裁剪时保留；捕获后（gifts[once]）自动移除不再补回。
     *   活动 / 区域 / 对战塔 / 联盟进行中不干预；关闭开关或更换目标时重开该章节恢复完整节点列表。
     *
     * [口味]（TASTES 模块，给予彩虹方块 mystery-candy 时调用）：
     *   Game.useMystery(mon) → a.TASTES.draw(prev, rng) 随机得到 { h: 不喜欢的属性, up: { 喜欢的属性: BASE() }, sw:{}, n:0 }
     *   其中 up 初始值为 TASTES.BASE()（对应喜欢属性 +10%），h 对应属性 −20%；彩色方块（taste-*）之后
     *   会提升 up 的数值（最高 +20%），彩虹方块会重新随机 h 与 up 并清空已提升的数值（n=0）。
     *   原版 draw() 从 5 个属性中随机取 h（≠ 旧 h），再从其余 4 个中随机取 up 属性。
     *   本脚本在 Object.defineProperty 钩子里跳过游戏 __seal 对 TASTES.draw 的锁定，并在捕获模块后包装
     *   TASTES.draw：开关开启时按「口味」页选定的喜欢 / 不喜欢属性直接返回合法的 taste 对象，
     *   跳过原版随机抽取；不喜欢可设「随机（避开喜欢）」，仍按原版随机取。关闭开关则完全走原版随机。
     *   只影响之后给予彩虹方块的结果；已获得口味的宝可梦不会被回改，彩色方块与后续 +% 逻辑也不变。
     *
     * [游戏城·老虎机]（Machine à sous，Casino 模块）：
     *   每局 Zs() → ks() 用 Game.fixedRoll("slot", `${Je}x${me}:${Mt}`, 0/1/2) 取三个滚轮的停轮下标
     *   （floor(roll * 20)）；随后 es(C) 按可见 3×3 牌面判 5 条线（三连 / 两树果 2 / 两大舌贝 1），
     *   滚轮停到同一个 C，中奖高亮与派彩也共用这一份判定结果。
     *   本脚本在 Object.defineProperty 钩子里跳过 __seal 对 Game.fixedRoll 的只读 getter 锁定，捕获模块后包装它：
     *   开关开启时对 key === "slot" 返回 (目标停轮下标 + 0.5) / 20，使 ks() 得到预设停轮下标，
     *   最终停止位置、展示牌面、中奖线与赔付全部按目标结果结算；其它 fixedRoll key 与关闭状态原样透传。
     *   目标 = 三个滚轮各自停在中间行（中奖线 1，rows [1,1,1]）的符号（默认 7 / 7 / 7，可选
     *   7 / BAR / 皮卡丘 / 小磁怪 / 可达鸭 / 大舌贝 / 树果 任意组合）；同一符号在滚轮条多处出现时，
     *   枚举所有停法并优先选择「其它 4 条线不额外出奖」的一组，保证展示与判定稳定一致。
     *
     * [游戏城·弹珠台]（Pachinko，Casino 模块）：
     *   弹珠台奖池进度（Z.S.casino.gauge）每满一档（W：25000 / 50000 / 100000 / 150000 / 200000 代币）时，
     *   游戏 w() 会按 0 / 4500ms 延迟调用内部 Zn(id)：Z.makeMon(id, 最高奖品等级, {shiny:true}) → Z.receive(mon)
     *   → 写存档 / 图鉴 / 弹珠台 shiny 计数并播放头奖动画。这是弹珠台获得异色宝可梦的唯一途径；
     *   底部格子（代币 / 空 / 神奇糖果）、洞口随机道具均不经过该流程。
     *   本脚本在 Object.defineProperty 钩子里跳过 __seal 对 Game.coinOut 的只读 getter 锁定，捕获模块后包装它：
     *   开关「奖池进度直接达标」开启时，在弹珠台页签（#screen-casino[data-tab="pachi"]）投币扣款之前，
     *   按游戏自身规则算出当前档位 / 剩余档位（zFrom/mFrom/kFrom 解锁的 2–5 档、got 已获得档位、stage 流转），
     *   把 Z.S.casino.gauge 直接补到「当前档位门槛 − 本次投币额」；随后游戏原版 w() 加回本次投币额，
     *   进度恰好达标，由游戏自身逻辑扣减进度、记 got、推进 stage 并按原流程 Zn(id) 发放该档位头奖。
     *   每次投币触发当前一个档位，直到当前解锁的全部档位领完（界面显示 Tous les lots obtenus）。
     *   只影响弹珠台投币；老虎机 / 推币机 / 商店兑换与关闭状态完全走原版逻辑。
     *
     * [游戏城·推币机]（Pousse-jetons，CoinPusher + Casino 模块）：
     *   每投 1 枚币（10 代币）推币机走一次 CoinPusher.path；每累计 SKY.every（50）次投币触发一次天空奖，
     *   由 Casino 的 nt() 提前用 Rl() = El(push.k) 判定本次奖池掉落并写入盘面（db.sky.it），落地后 vl() 取该结果。
     *   El(C) 的奖励判定全部来自 Game.fixedRoll("pushsky", C, salt)：
     *     salt 0 → 按 SKY.kinds 权重（原版 gem 55% / stone 30% / evo 15%）选大类；
     *     salt 1 → 若为 gem，按 GEM_TIERS 权重（原版普通 60% / 少见 28% / 稀有 10% / 传说 2%）选品阶；
     *     salt 2 → gem 属性（18 种等概率，本脚本保持原版不动）；
     *     salt 3 → stone / evo 类内具体物品（分别对商店进化石表、6 种进化道具等概率，本脚本保持原版不动）。
     *   本脚本在 Object.defineProperty 钩子里跳过 __seal 对 Game.fixedRoll 的只读 getter 锁定（与老虎机共用包装链），
     *   捕获模块后追加推币机包装：开关「启用推币机概率调整」开启且 key === "pushsky" 时，把 salt 0 / salt 1 的随机数
     *   重映射到配置权重对应的类别 / 品阶区间（0–100 的独立参数，总和不为 100 时按权重自动归一，全 0 回退原版权重），
     *   其它 salt、其它 fixedRoll key（slot / pachi / mys / wild …）与关闭状态原样透传；
     *   默认 55 / 30 / 15 与 60 / 28 / 10 / 2 恰好等于原版权重，开启但不改数值时分布与原版完全一致。
     *   底部代币 / 落空槽由物理盘面与 BINS 宽度决定，不在概率调整范围内。
     *   超级石（Méga-Gemme / alakazite）：原版由 Casino nt() 的保底计数 Be().push.mc 决定 —— 每枚有效投币
     *   （未触发天空奖、未集齐普通 + 异色两只、盘面无超级石、冷却结束）mc++，达到 3300 时强制生成天空超级石；
     *   落地后 vl() 在「普通 + 异色都已持有」（Wr() 为真，经 Mega.found 判断）时会把 mega 降级成 gem，
     *   拾取时 Mr() 调 Mega.give("alakazite", shiny)（两种都未持有时 shiny = Math.random() < 0.1）。
     *   本脚本包装 Game.coinOut（与弹珠台共用同一层，按 #screen-casino[data-tab="push"] 区分）：
     *   「超级石」概率 > 0 时，每枚推币机投币先按该概率判定；命中后直接向当前盘面拾取队列 Zo.out 注入一枚
     *   已落入代币槽的超级石（kind:"coin", item:"mega", g:"alakazite"），由游戏原版 Mr() 原样完成
     *   横幅 / Mega.give / 图鉴卡片 / 统计与保存。这样不再依赖天空石落进空气层后再靠物理滚落（空气层
     *   贴面悬停或盘面已有/已集齐时极易长期卡住而无法拾取），100% 时每枚推币机投币必出。
     *   「保留原版 3300 枚保底」关闭时在每枚投币前把 mc 清 0，阻止原版保底再额外触发；开启时保留原版累计。
     *   同时跳过 __seal 对 Mega.give / Mega.found 的只读锁定并包装：
     *     · 每次按概率触发时先确定本只超级石的异色意图 pushForceShiny —— 只差异色则必出异色、只差普通则必出普通
     *       （原版补齐逻辑）；普通/异色均未持有或均已持有（原版此时已停产）则按「异色超级石」概率（默认 10%）决定；
     *     · 在本次奖励被 Mr() 拾取前，Mega.found 对 alakazite 返回与意图一致的临时结果，使 Mr() 的 vn 判定
     *       与最终 Mega.give 收到的 shiny 完全一致（也已持有两只时因此仍能继续产出）；
     *     · Mega.give 将本次结果写入后将意图清空（60 秒未拾取自动过期），其它来源 / 其它 key / 关闭状态原样透传。
     *   修改任一概率输入会自动勾选「启用推币机概率调整」；默认 0% 额外概率 + 保留保底 = 完全原版行为。
     *
     * [孵蛋]（PENSION / Incubateur，寄养屋孵化器）：
     *   蛋由寄养屋产出：需队伍/寄养屋有百变怪（pensionHasDitto）与可产蛋的宝可梦（canLay），
     *   每 EGG_MIN（240 分钟）产一枚，最多同时存放 INCUBATOR（4）枚（满后暂停，挤出的进入 wait 队列）。
     *   每颗蛋记 {uid, id, laidAt, hatchAt}，hatchAt = laidAt + HATCH_MIN（240 分钟）；
     *   Game.eggReady(egg, now) 判定 now >= hatchAt（与游戏时钟 Game.time() 一致）。
     *   手动流程：点孵化器里就绪的蛋 → Game.openEgg(uid)（async；联网时向服务器确认蛋的异色结果，
     *   失败返回 {ok:false, wait:"off"|"auth"|"soon"|"net"}）；成功后再 Game.hatchEgg(uid)：
     *   校验蛋存在 / 已就绪 / 云结果已写入，建出 Lv.5 宝可梦（含异色判定与形态修正），重复则自动换糖果/经验，
     *   写入图鉴、触发 Mega.hatched，并从孵化器移除该蛋（自动补入等待队列），最后 Game.save()。
     *   本脚本开启「自动孵蛋」后轮询（约 1 秒）寄养屋蛋列表：对已就绪的蛋按原版顺序调用
     *   Game.openEgg → Game.hatchEgg，成功后调用 App.refresh() 刷新界面，记录名称/异色/新图鉴/重复；
     *   openEgg 等待或失败（未登录 / 服务器稍后 / 断网）按原因退避重试，不会漏掉蛋；
     *   只在蛋就绪时动手，不修改孵化时间、产蛋速度与异色概率（完全不碰 CONFIG.PENSION）。
     *
     * [孵蛋·飘浮泡泡形态]（FORMS.hatchForm + WEATHER.parkNode）：
     *   飘浮泡泡（351）的 3 个天气形态（35101 太阳 / 35102 雨水 / 35103 雪云）只在孵化瞬间决定：
     *   Game.hatchEgg 内先执行 egg.id = FORMS.hatchForm(egg.id) —— 读取当前寄养屋天气
     *   WEATHER.current(WEATHER.parkNode()) 并按 G[].weather 匹配（sun→35101、rain/storm→35102、snow→35103），
     *   无天气 / 不匹配则保持普通 351。与蛋何时产下、亲代、异色无关；蛋放了多久都一样。
     *   寄养屋天气：每整点（floor(Game.now()/3600000)）按确定性哈希变化，气候 prairie（晴 2 / 雨 2 / 暴风雨 0.5），
     *   丰缘开放后加入雪（1）；关都·城都章节剔除晴天；夜晚（20:00–07:59）晴天不参与抽取。
     *   本脚本在自动孵蛋的选蛋逻辑里给 4 种形态各设一个独立开关（晴 / 雨 / 雪 / 普，默认全开 = 不限制）：
     *   全开时完全走原版顺序；只要关了任意一个，原始飘浮泡泡蛋（id=351）只在当前天气对应形态的开关
     *   为开时才允许孵化（优先于其它蛋；关掉的形态对应的天气里暂缓留在孵化器，其它宝可梦的蛋照常）；
     *   openEgg 异步返回后再复查一次，跨整点导致天气变化会放弃本次 hatchEgg。
     *   不改游戏任何数值（不改天气、不改蛋 id、不碰 FORMS），只是挑时机调用原版 openEgg → hatchEgg。
     *
     * 线上站点启动时 Bt() 会冻结 CONFIG 等对象并调用 a.__seal()。
     * 本脚本在 document-start 钩住 Object.freeze：
     *  - 截获含 CAPTURE_BONUS/CAPTURE_MAX/LEGENDARY_CAPTURE_RATE 的 CONFIG，并跳过其整棵子树的冻结；
     *  - 截获 __seal 的模块表，拿到 Mega 模块引用（其 DROPS 数组未被冻结）；
     *  - 按结构识别 HABITATS（键含 "|" 且值为含 base 的对象），截获其引用并跳过整棵子树的冻结；
     * 因此上述字段在运行时可写。不依赖 app.<hash>.js 文件名，换版本无需改脚本。
     */

    var STORE_KEY = 'pc.capture.tamper.v2';
    var SAVE_KEY = 'gachamon-save-v1';

    // 游戏资源目录（assets/pokemon、assets/items、assets/ui）；Shadow DOM 里用绝对地址
    var ASSET_BASE = (function () {
        try {
            var u = String(location.href || '').split('#')[0].split('?')[0];
            return u.replace(/[^/]*$/, '') + 'assets/';
        } catch (e) { return 'assets/'; }
    })();

    // 下拉菜单预设值
    var PCT_OPTS = {
        roam: [0, 1, 4, 5, 10, 25, 50, 75, 100],
        world: [0, 1, 5, 10, 25, 50, 75, 100],
        raid: [0, 1, 5, 10, 25, 50, 75, 100],
        chroma: [0, 1, 5, 10, 25, 50, 75, 100],
        fixed: [0, 5, 10, 20, 25, 30, 40, 50, 60, 75, 100],
        geode: [0, 1, 5, 10, 20, 25, 50, 100],
        chapter: [0, 1, 3, 5, 10, 20, 25, 50, 100],
        chapterShiny: [0, 1, 5, 10, 20, 25, 50, 100]
    };
    var PITY_OPTS = [2, 3, 5, 10, 30, 50, 150];
    var ROLL_OPTS = [0, 1, 2, 3, 4, 5, 6, 8, 10];
    var WILD_MULT_OPTS = [1, 2, 3, 5, 10, 20, 50, 100];
    var UG_LOOT_OPTS = [1, 1.2, 1.5, 2, 2.5, 3, 5, 10];
    var SHINY_OPTS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
    // 罗托姆与 5 种形态（sp 与游戏 HABITATS 键一致；用于定点特殊遭遇名称显示）
    var ROTOM_FORMS = [
        { key: 'rotomOnBase', sp: '479', name: '罗托姆', short: '普通' },
        { key: 'rotomOnHeat', sp: '47901', name: '加热罗托姆', short: '加热' },
        { key: 'rotomOnWash', sp: '47902', name: '清洗罗托姆', short: '清洗' },
        { key: 'rotomOnFrost', sp: '47903', name: '结冰罗托姆', short: '结冰' },
        { key: 'rotomOnFan', sp: '47904', name: '旋转罗托姆', short: '旋转' },
        { key: 'rotomOnMow', sp: '47905', name: '切割罗托姆', short: '切割' }
    ];
    // 游戏城 · 老虎机（Machine à sous）：指定最终停止结果。
    // 数据与游戏主包 Casino 模块一致：3 条滚轮条各 20 格（$e）、5 条中奖线（se）、赔付表（ue / O / ce）。
    // 停轮下标 stop 对应可见窗口 [strip[stop], strip[stop+1], strip[stop+2]]，中间行是 strip[stop+1]。
    var SLOT_SYMS = [
        { key: 'seven', zh: '7' },
        { key: 'bar', zh: 'BAR' },
        { key: 'pika', zh: '皮卡丘' },
        { key: 'magneti', zh: '小磁怪' },
        { key: 'psy', zh: '可达鸭' },
        { key: 'koki', zh: '大舌贝' },
        { key: 'berry', zh: '树果' }
    ];
    var SLOT_SYM_KEYS = ['seven', 'bar', 'pika', 'magneti', 'psy', 'koki', 'berry'];
    var SLOT_SYM_ZH = { seven: '7', bar: 'BAR', pika: '皮卡丘', magneti: '小磁怪', psy: '可达鸭', koki: '大舌贝', berry: '树果' };
    var SLOT_DEFAULT_TARGET = ['seven', 'seven', 'seven'];
    var SLOT_STRIPS = [
        ['seven', 'berry', 'psy', 'koki', 'pika', 'bar', 'magneti', 'berry', 'psy', 'koki', 'seven', 'pika', 'magneti', 'berry', 'koki', 'psy', 'bar', 'pika', 'magneti', 'berry'],
        ['bar', 'psy', 'seven', 'koki', 'berry', 'magneti', 'pika', 'koki', 'psy', 'bar', 'berry', 'magneti', 'seven', 'pika', 'koki', 'psy', 'berry', 'magneti', 'pika', 'koki'],
        ['koki', 'seven', 'psy', 'berry', 'magneti', 'pika', 'bar', 'koki', 'psy', 'berry', 'magneti', 'psy', 'pika', 'koki', 'bar', 'berry', 'magneti', 'psy', 'pika', 'koki']
    ];
    var SLOT_STRIP_LEN = 20;
    var SLOT_PAY = { seven: 220, bar: 66, pika: 15, magneti: 12, psy: 10, koki: 8, berry: 6 };
    var SLOT_TWO_BERRY_PAY = 2;
    var SLOT_TWO_KOKI_PAY = 1;
    var SLOT_LINES = [
        { id: 1, rows: [1, 1, 1] },
        { id: 2, rows: [0, 0, 0] },
        { id: 3, rows: [2, 2, 2] },
        { id: 4, rows: [0, 1, 2] },
        { id: 5, rows: [2, 1, 0] }
    ];
    var SLOT_LINE_NAMES = { 1: '中间行', 2: '顶行', 3: '底行', 4: '斜线 左上→右下', 5: '斜线 左下→右上' };
    // 游戏城 · 弹珠台（Pachinko）：奖池进度直接达标。
    // 与游戏主包 Casino 模块一致：W = [{at:25000,id:137},{at:50000,id:233},{at:100000,id:474},
    // {at:150000,id:556},{at:200000,id:707}]（at = 档位所需代币进度），解锁档位数 2–5。
    var PACHI_LOT_ATS = [25000, 50000, 100000, 150000, 200000];
    var HEAL_OPTS = [1, 2, 3, 4, 5, 10, 20, 50];
    // 数值型设置的下拉档位（旧存档里的自定义值会自动补进选项）
    var BONUS_OPTS = [10, 25, 50, 100, 150, 200, 255];
    var CAPMAX_OPTS = [0.1, 0.25, 0.5, 0.75, 1, 2, 5, 10];
    var LEGEND_OPTS = [0, 10, 25, 50, 100, 150, 200, 255];
    var XP_WINS_OPTS = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 15, 20, 30, 50];
    var XP_SCALE_OPTS = [0.05, 0.1, 0.2, 0.3, 0.5, 1, 1.5, 2, 3];
    var XP_ACTIVE_OPTS = [1, 1.1, 1.5, 2, 5, 10, 20, 50];
    var XP_BUDDY_OPTS = [1, 1.3, 1.5, 2, 5, 10, 20, 50];
    var XP_OFFLINE_OPTS = [1, 1.2, 1.5, 2, 5, 10, 20, 50];
    // 「填写 + 下拉」组合控件：左输入框自由填写，右下拉选常用档位（经验页 5 项 + 口味页彩色方块每次增加点数）
    var COMBO_KEYS = ['wins', 'scale', 'activeBonus', 'buddyMult', 'offlineMult', 'tasteBoostGain'];
    var TASTE_BOOST_OPTS = [1, 2, 3, 5, 10, 25]; // 每次使用彩色方块增加的点数（原版 1；满 25 点 = +20%）
    var BOSS_GEM_OPTS = [1, 3, 5, 10, 25, 50, 75, 100];

    function optHtml(list, fmt) {
        return list.map(function (v) {
            var label = typeof fmt === 'function' ? fmt(v) : (String(v) + (fmt || ''));
            return '<option value="' + v + '">' + label + '</option>';
        }).join('');
    }

    // 经验倍率行：数字输入框（可直接填写任意值） + 常用档位下拉（选中即写入输入框）
    function xpComboHtml(id, list) {
        return '<span class="xpcombo" title="左侧可直接填写任意数值，右侧下拉选择常用档位">' +
            '<input type="number" id="' + id + '" step="any" min="0" autocomplete="off" inputmode="decimal">' +
            '<select class="xpPick" id="' + id + 'Pick" title="常用档位">' + optHtml(list) + '</select>' +
            '</span>';
    }

    // 给 <select> 赋值：已保存的自定义值不在选项里时补一个选项
    function setCtrlValue(el, val) {
        if (!el) return;
        var s = String(val);
        if (el.tagName === 'SELECT' && el.options) {
            var has = false;
            for (var i = 0; i < el.options.length; i++) {
                if (String(el.options[i].value) === s) { has = true; break; }
            }
            if (!has) {
                try {
                    var o = document.createElement('option');
                    o.value = s;
                    o.textContent = s;
                    el.appendChild(o);
                } catch (e) { /* ignore */ }
            }
        }
        el.value = s;
    }

    var DEFAULTS = {
        // 捕捉
        capOn: true, bonus: 255, max: 1, legend: 255,
        roamPct: 100, worldPct: 100, raidPct: 100, raidPity: 2, chromaPct: 100,
        fixedOn: true, fixedPct: 100,
        // 经验
        xpOn: true, wins: 1, scale: 0.2, activeBonus: 5, buddyMult: 5, offlineMult: 10,
        // 掉落
        dropOn: false, wildMult: 1, geodePct: 10, chapterPct: 3, chapterShinyPct: 10,
        // 地下通道掉落（UNDERGROUND.LOOT）
        ugLootMult: 1.2, ugWallRolls: 2, ugGuardRolls: 2,
        ugBand: 5, // 当前编辑的深度段索引（0~6），默认 150–199 层
        // 各层物品权重覆盖存于 state.ugRaw[band][id] = 游戏原版权重绝对值（缺省 = 用游戏原版）
        // 野生遭遇（HABITATS）：encOv[地点键][层键][物种id] = 权重（只存覆盖值）
        // 稀有出现（DAILY_SPOTS / ZONE_EXTRAS，不在 HABITATS 中）：encSpOv[条目键|物种键] = 该物种在遭遇池中的最终占比（只存覆盖值）
        encOn: false, encLoc: '', encLayer: 'base',
        // 野生异色（闪光）概率：CONFIG.SHINY_RATE 改为 1 / shinyDen（原版 1/2048）
        shinyOn: false, shinyDen: 2048,
        // 交易页：重复闪光高亮（默认开启；只给交易页的闪光宝可梦加高亮与角标，不改任何游戏数据）
        tradeDupOn: true,
        // 游戏城 · 老虎机：开启后每次旋转都按设定的三个滚轮目标结果停止并结算（默认 7 / 7 / 7）
        slotOn: false, slotTarget: ['seven', 'seven', 'seven'],
        // 游戏城 · 弹珠台：开启后每次投币都把当前档位奖池进度直接补到门槛并触发该档位头奖
        pachiFillOn: false,
        // 游戏城 · 推币机：开启后按下列独立权重改写天空奖（每 50 次投币的奖池掉落）判定；
        // 各类权重均为 0–100（总和不必为 100，按总和自动归一；全为 0 时沿用原版权重）
        pushOn: false,
        pushGemPct: 55, pushStonePct: 30, pushEvoPct: 15,          // 天空奖大类：宝石 / 进化石 / 进化道具
        pushTier0Pct: 60, pushTier1Pct: 28, pushTier2Pct: 10, pushTier3Pct: 2, // 宝石品阶：普通 / 少见 / 稀有 / 传说
        // 超级石（alakazite）：每枚可触发投币额外直接触发超级石的概率（0 = 仅原版 3300 枚保底；100 = 每枚可触发投币必出）
        // 异色超级石：首次获得（普通 + 异色均未持有）时的异色概率（原版 10%）；保底开关默认保留原版 3300 枚保底
        pushMegaPct: 0, pushMegaShinyPct: 10, pushMegaPityOn: true,
        // 定点循环刷野生：farmCh = 章节下标（-1 未选），farmLoc = 该章节内野生节点名（如 "Route 3"）
        // farmHeal = 循环时自动治疗（模拟宝可梦中心），farmHealEvery = 每 N 次野生遭遇治疗一次
        farmOn: false, farmCh: -1, farmLoc: '',
        farmHeal: true, farmHealEvery: 1,
        // 定点 Mega 石必出：满足游戏全部条件时直接写入待拾取状态并重开本章生成道具节点，
        // 跳过原版 1% 单次判定（每 15 场战斗仅判定一次，连续 30 次未中后每次 +0.5%）
        farmSpotForce: true,
        // 定点特殊遭遇必出（static）：洛托姆 5 种形态等一次性定点遭遇跳过原版重开 25% 判定与
        // 时段 / 天气限制，循环裁剪节点时保留并补回目标地点的 static 节点（先捕获洛托姆等前置仍按游戏要求）
        farmStaticForce: false,
        // 口味：给予彩虹方块（mystery-candy）后固定为选定口味（TASTES.draw 拦截）
        // tasteLike = 喜欢的属性（对应 +10%）；tasteHate = 不喜欢的属性（−20%，空串 = 随机避开喜欢）
        tasteOn: false, tasteLike: 'atk', tasteHate: '',
        // 彩色宝可方块（taste-*）增强：每次使用增加的点数（原版 1；满 25 点 = +20%），仅改写 TASTES.feed 返回的 up
        tasteBoostOn: false, tasteBoostGain: 5,
        // 孵蛋：自动检查寄养屋孵化器，已到时间的蛋自动 openEgg → hatchEgg 并领取宝可梦
        // hatchCastSun/Rain/Snow/Normal = 飘浮泡泡 4 种形态各自的孵化开关（默认全开 = 不限制）
        hatchOn: true, hatchCastSun: true, hatchCastRain: true, hatchCastSnow: true, hatchCastNormal: true,
        // 配队推荐（参考站 ranni0225/some-random-bugs 规则）：模式 / 档位（f2p 零资源 · luxury 成型实战）/ 策略（stable 稳定 · speed 速杀）/ 参考章节（-1 跟随存档）
        recMode: 'story_single', recTier: 'luxury', recStrategy: 'stable', recChapter: -1,
        // 允许提升级别 / 允许提升等级：测算与配队按满阶（5 阶）/ 等级上限折算（默认按实际面板）
        recAllowRankUp: false, recAllowLvUp: false,
        // 卸下超级石的成员（uid -> 1）：该成员不再按超级进化折算（不改动存档里的超级石）
        recMegaOff: null,
        // 各模式专属参数（章节之外的对手选择：传说 / 精英阶级 / 团战 BOSS / 主题属性 / 层数 / 进度等）
        rec: null
    };
    // 飘浮泡泡形态开关（form 值与游戏 POKEDEX 形态 id 一致；默认全开 = 不限制形态）
    var CASTFORM_BASE = 351;
    var CASTFORM_FLAGS = [
        { key: 'hatchCastSun', form: '35101', label: '晴天形态（太阳）', short: '晴', cond: '晴' },
        { key: 'hatchCastRain', form: '35102', label: '雨天形态（雨水）', short: '雨', cond: '雨 / 暴风雨' },
        { key: 'hatchCastSnow', form: '35103', label: '雪天形态（雪云）', short: '雪', cond: '雪' },
        { key: 'hatchCastNormal', form: '351', label: '普通形态（无天气）', short: '普', cond: '无天气' }
    ];
    var CASTFORM_FORM_NAME = {
        '351': '普通形态（无天气）', '35101': '晴天形态（太阳）',
        '35102': '雨天形态（雨水）', '35103': '雪天形态（雪云）'
    };
    // 寄养屋天气键 → 中文（只列 parkNode 可能出现 + 兜底）
    var CASTFORM_WEATHER_CN = {
        sun: '晴天', rain: '下雨', storm: '暴风雨', snow: '下雪',
        blizzard: '暴风雪', sand: '沙尘暴', ash: '火山灰', fog: '大雾', breeze: '微风', gale: '大风'
    };
    var CASTFORM_WEATHER_SHORT = { sun: '晴', rain: '雨', storm: '暴风雨', snow: '雪' };
    // 口味：游戏 TASTES 属性 / 口味对应关系（atk=辣、def=酸、spa=涩、spd=苦、spe=甜）
    var TASTE_STATS = ['atk', 'def', 'spa', 'spd', 'spe'];
    var TASTE_NAMES = {
        atk: '攻击（辣）', def: '防御（酸）', spa: '特攻（涩）', spd: '特防（苦）', spe: '速度（甜）'
    };
    var TASTE_BASE_FALLBACK = 9.037700438144583; // TASTES.BASE() 约值（仅游戏未提供 BASE 时回退）

    var CAP_PRESET = {
        bonus: 255, max: 1, legend: 255,
        roamPct: 100, worldPct: 100, raidPct: 100, raidPity: 2, chromaPct: 100,
        fixedOn: true, fixedPct: 100
    }; // 全部必中
    var EXTRA_CAP_KEYS = ['roamPct', 'worldPct', 'raidPct', 'raidPity', 'chromaPct', 'fixedPct'];
    var XP_PRESET = { wins: 0.1, scale: 0.05, activeBonus: 10, buddyMult: 10, offlineMult: 10 }; // 极速升级

    // 地下通道（UNDERGROUND.LOOT.ITEMS）全部掉落物；权重覆盖按深度段存于 state.ugRaw[band][id]（绝对值，缺省用原版）
    var UG_ITEMS = [
        { id: 'money', name: '金币' },
        { id: 'shards', name: '活动碎片' },
        { id: 'rare-candy', name: '神奇糖果' },
        { id: 'exp-candy-s', name: '小经验糖' },
        { id: 'exp-candy-m', name: '中经验糖' },
        { id: 'exp-candy-xl', name: '大经验糖 XL' },
        { id: 'exp-candy-big', name: '特大经验糖' },
        { id: 'stone', name: '进化石·常见' },
        { id: 'stone2', name: '进化石·稀有' },
        { id: 'evo-item', name: '进化道具·常见' },
        { id: 'evo-item-sinnoh', name: '进化道具·神奥' },
        { id: 'berry', name: '树果·常见' },
        { id: 'berry2', name: '树果·稀有' },
        { id: 'starf-berry', name: '星星果' },
        { id: 'geode0', name: '晶洞·普通' },
        { id: 'geode1', name: '晶洞·少见' },
        { id: 'geode2', name: '晶洞·稀有' },
        { id: 'geode3', name: '晶洞·传说' },
        { id: 'geode4', name: '晶洞·至高（出Mega石）' },
        { id: 'fossil', name: '化石' },
        { id: 'plate', name: '石板' }
    ];
    var UG_BANDS = [
        { idx: 0, label: '1–24 层' }, { idx: 1, label: '25–49 层' }, { idx: 2, label: '50–74 层' },
        { idx: 3, label: '75–99 层' }, { idx: 4, label: '100–149 层' }, { idx: 5, label: '150–199 层' },
        { idx: 6, label: '200 层以上' }
    ];
    var UG_BAND_COUNT = UG_BANDS.length;
    // state.ugRaw[band][id] = 该深度段内该物品的手动权重（绝对原值，缺省 = 用游戏原版权重 w[band]）
    // 7 个深度段彼此独立；只保存与原版不同的覆盖项，因此「原始数值」只需清空覆盖
    function makeUgRaw(template) {
        var out = [];
        for (var b = 0; b < UG_BAND_COUNT; b++) {
            var row = {};
            if (template && template[b]) {
                UG_ITEMS.forEach(function (it) {
                    var v = template[b][it.id];
                    if (typeof v === 'number' && isFinite(v) && v >= 0) row[it.id] = Math.min(1e9, v);
                });
            }
            out.push(row);
        }
        return out;
    }
    function ugBandOf(idx) {
        var b = parseInt(idx, 10);
        return isFinite(b) ? Math.max(0, Math.min(UG_BAND_COUNT - 1, b)) : 5;
    }
    function ugRawGet(band, id) {
        var row = state.ugRaw && state.ugRaw[band];
        if (!row || !Object.prototype.hasOwnProperty.call(row, id)) return null;
        var v = row[id];
        return typeof v === 'number' && isFinite(v) && v >= 0 ? v : null;
    }
    // base.lootItems 捕获后建立 id → 7 层原版权重 映射
    function ugOrigMap() {
        if (!base || !base.lootItems) return null;
        if (!base.ugOrigMap) {
            var m = {};
            base.lootItems.forEach(function (rec) { m[rec.id] = rec.orig; });
            base.ugOrigMap = m;
        }
        return base.ugOrigMap;
    }
    function ugOrigWeight(band, id) {
        var m = ugOrigMap();
        var arr = m && m[id];
        return arr ? (Number(arr[band]) || 0) : null;
    }
    function ugWeight(band, id) {
        var ov = ugRawGet(band, id);
        if (ov != null) return ov;
        var o = ugOrigWeight(band, id);
        return o == null ? 0 : o;
    }
    function ugSetWeight(band, id, value) {
        var v = Math.max(0, Math.min(1e9, num(value, 0)));
        if (!state.ugRaw) state.ugRaw = makeUgRaw();
        if (!state.ugRaw[band]) state.ugRaw[band] = {};
        var o = ugOrigWeight(band, id);
        if (o != null && Math.abs(v - o) < 1e-9) delete state.ugRaw[band][id];
        else state.ugRaw[band][id] = v;
    }
    function ugFmtW(v) {
        if (!isFinite(v)) return '0';
        return String(Math.round(v * 1e6) / 1e6);
    }
    // 拉满预设：按各层原版权重 × DROP_UG_PRESET 生成绝对权重覆盖
    function ugPresetRows(template) {
        var rows = makeUgRaw();
        if (!base || !base.lootItems) return rows;
        for (var b = 0; b < UG_BAND_COUNT; b++) {
            base.lootItems.forEach(function (rec) {
                var orig = Number(rec.orig[b]) || 0;
                var nw = orig * Math.max(0, num(template && template[rec.id], 1));
                if (Math.abs(nw - orig) > 1e-9) rows[b][rec.id] = Math.min(1e9, nw);
            });
        }
        return rows;
    }
    // 旧版存档的「倍率」（ugWB / ugW / geodeWMult）在截获游戏原权重后换算成绝对权重覆盖
    function ugMigrateLegacy() {
        if (!state.ugOldMult || !base || !base.lootItems) return;
        var old = state.ugOldMult;
        var rows = makeUgRaw();
        base.lootItems.forEach(function (rec) {
            for (var b = 0; b < UG_BAND_COUNT; b++) {
                var src = old[b];
                if (!src || src[rec.id] == null) continue;
                var orig = Number(rec.orig[b]) || 0;
                var nw = orig * Math.max(0, num(src[rec.id], 1));
                if (Math.abs(nw - orig) > 1e-9) rows[b][rec.id] = Math.min(1e9, nw);
            }
        });
        state.ugRaw = rows;
        delete state.ugOldMult;
        saveState();
    }

    // 预设用模板（应用到全部 7 个深度段）
    var DROP_UG_PRESET = {
        money: 0.1, shards: 2, 'rare-candy': 40,
        'exp-candy-s': 1, 'exp-candy-m': 3, 'exp-candy-xl': 3, 'exp-candy-big': 3,
        stone: 15, stone2: 15, 'evo-item': 15, 'evo-item-sinnoh': 15,
        berry: 2, berry2: 3, 'starf-berry': 20,
        geode0: 4, geode1: 4, geode2: 6, geode3: 10, geode4: 100,
        fossil: 20, plate: 30
    };
    var DROP_PRESET = {
        wildMult: 100, geodePct: 100, chapterPct: 100, chapterShinyPct: 100,
        ugLootMult: 2, ugWallRolls: 6, ugGuardRolls: 6
    }; // 拉满掉率（含地下通道偏稀有）

    // 章节 Boss（MegaChapters.RAIDS）—— 可单独写 gem 覆盖全局 GEM；gem:1 = 必掉
    var BOSS_GEMS = [
        { key: 'slowbronite', name: '呆壳兽' },
        { key: 'gyaradosite', name: '暴鲤龙' },
        { key: 'absolite', name: '阿勃梭鲁' },
        { key: 'abomasite', name: '暴雪王' },
        { key: 'pidgeotite', name: '大比鸟' },
        { key: 'manectite', name: '雷电兽' },
        { key: 'altarianite', name: '七夕青鸟' },
        { key: 'glalitite', name: '冰鬼护' },
        { key: 'sharpedonite', name: '巨牙鲨' },
        { key: 'lucarionite', name: '路卡利欧' }
    ];
    function makeBossGemAll(v) {
        var m = {};
        BOSS_GEMS.forEach(function (b) { m[b.key] = v; });
        return m;
    }
    function bossGemInputText(key) {
        if (state.bossGem && Object.prototype.hasOwnProperty.call(state.bossGem, key)) {
            var v = state.bossGem[key];
            return v == null ? '' : String(v);
        }
        // 未单独设置：有原版 gem 的条目（阿勃梭鲁 / 路卡利欧 gem:1）显示原版值
        var rec = bossOrig && bossOrig[key];
        return rec && rec.has && typeof rec.gem === 'number'
            ? String(Math.round(rec.gem * 1000) / 10) : '';
    }

    var cfg = null;        // 游戏 CONFIG 对象引用
    var cfgTree = null;    // CONFIG 及其所有子对象（跳过冻结）
    var base = null;       // CONFIG 原始值（关闭开关时恢复）
    var megaMod = null;    // __seal 暴露的 Mega 模块（含 DROPS）
    var megaChaptersMod = null; // __seal 暴露的 MegaChapters 模块（含 RAIDS）
    var bossOrig = null;   // 各章节 Boss 原始 gem 字段（缺省/数值）
    var baseDropRates = null; // Mega.DROPS 原始 rate
    var sealMod = null;    // __seal 的模块表（含 Adventure / App / Screens / Game / STORY）
    var habMod = null;     // 游戏的 HABITATS 对象（遭遇权重表）
    var habOrig = null;    // HABITATS 原始权重快照：{ 地点键: { 层键: { 物种id: 数值 } } }
    var encSpSel = null;   // 「按宝可梦搜索」当前选中的物种 id（不持久化）
    var encCurLocKey = null; // 「当前地点」对应的 HABITATS 地点键（供「在按地点修改中打开」使用）
    var encSpIdsCache = null; // HABITATS 中出现过的物种 id 缓存（升序）
    var habTree = null;    // HABITATS 及其所有子对象（跳过冻结）
    var ui = null;         // 面板元素引用
    var missed = false;    // 超时仍未截获配置对象
    var appFile = '';      // 当前加载的 app.<hash>.js（仅诊断显示）
    var activeTab = 'cap';
    var activeCat = 'mod';      // 一级分类：pred 预测 / loop 循环 / mod 修改
    var lastModTab = 'cap';     // 各分类最近停留的二级页签
    var lastPredTab = 'drop';
    var lastTeamTab = 'team';
    var sub3State = { enc: 'cur', drop: 'pred', casino: 'slot' }; // 三级页签：各页内分组当前项
    var panelOpen = false;
    var SCRIPT_VERSION = '2.7.5';
    var SCRIPT_UPDATE_PAGE = 'https://raw.githubusercontent.com/x1248322424-lang/pokecatch-helper/main/pokecatch-capture-tamper.user.js';
    var updBusy = false;
    var updToastTimer = 0;
    var ugShownBand = 5; // 面板 21 个输入框当前对应哪个深度段
    var PRED_TGTS = {}; // 预测条目可跳转目标：pk -> [{region, chapter, label}]
    var PRED_SEL = {};  // 多地点条目下拉选择：pk -> index（跨刷新保留）
    var PRED_GROUP_KEY = ['boss', 'wild', 'spot', 'special']; // 预测分组：超级 Boss / 野生掉落 / 定点仪式 / 特殊途径
    var PRED_GROUP_TITLE = { boss: '超级 Boss', wild: '野生掉落', spot: '定点仪式', special: '特殊途径' };
    var PRED_FOLD = { main: true, boss: true, wild: true, spot: true, special: true }; // 预测折叠状态：true = 展开
    var predMsgTimer = null;
    var jumpTimer = null;
    var farmPatch = null;      // Adventure.step 包装：{ adv, orig }
    var farmCount = 0;         // 启用后已触发的目标野生遭遇次数（仅本次页面）
    var farmHealCount = 0;     // 启用后自动治疗次数（仅本次页面）
    var farmSinceHeal = 0;     // 距离上一次自动治疗已发生的目标野生遭遇次数
    var farmGemCount = 0;      // 启用后拾取到的定点 Mega 石（SPOTS 道具节点）次数（仅本次页面）
    var farmGemLast = '';      // 最近拾取的定点石显示文本（如「艾路雷朵石」）
    var farmSinceRespot = 0;   // 距离上次重开章节（重新判定 SPOTS 定点遭遇）的目标野生遭遇次数
    var farmRenderTimer = null; // 战斗推进后刷新循环状态栏的节流计时器
    var farmForceNow = false;  // 下次安全时立即强制生成定点石（开启循环 / 换目标 / 刷新后）
    var farmSpotLog = [];      // 最近游戏 Mega.spot 调用记录（用于诊断）
    var farmSpotPatch = null;  // Mega.spot 探针包装：{ mod, orig }
    var tasteMod = null;       // __seal 暴露的 TASTES 模块（含 draw / feed / BASE / mult）
    var tastePatch = null;     // TASTES.draw 包装：{ mod, orig, wrapped }
    var tasteFeedPatch = null; // TASTES.feed 包装：{ mod, orig, wrapped }（彩色方块每次使用增加点数）
    var slotPatch = null;      // Game.fixedRoll 包装（老虎机指定结果）：{ mod, orig, wrapped }
    var slotStopsCache = { key: '', val: null }; // 目标三连 → 停轮方案缓存
    var pachiPatch = null;     // Game.coinOut 包装（弹珠台奖池进度直接达标）：{ mod, orig, wrapped }
    var pushPatch = null;      // Game.fixedRoll 包装链中的推币机层（天空奖概率）：{ mod, orig, wrapped }
    var pushMegaPatch = null;  // Mega.give 包装（推币机超级石异色概率）：{ mod, orig, wrapped }
    var pushMegaFoundPatch = null; // Mega.found 包装（推币机强制超级石期间临时放开已集齐/已占用判定）
    var pushForceShiny = null; // 当前待拾取超级石的异色意图（true/false；null 表示无强制）；拾取后清空
    var pushForceAt = 0;       // 上述意图的设置时间（60 秒未拾取自动过期）
    var PUSH_PCT_KEYS = ['pushGemPct', 'pushStonePct', 'pushEvoPct', 'pushTier0Pct', 'pushTier1Pct', 'pushTier2Pct', 'pushTier3Pct',
        'pushMegaPct', 'pushMegaShinyPct'];
    var PUSH_MEGA_KEY = 'alakazite';
    var PUSH_MEGA_PITY = 3300; // 原版 oi：有效投币累计 3300 枚触发一次超级石保底
    var PUSH_KINDS_FALLBACK = [['gem', 0.55], ['stone', 0.30], ['evo', 0.15]]; // 原版 SKY.kinds（用于读不到盘面时）
    var PUSH_TIERS_FALLBACK = [0.6, 0.28, 0.1, 0.02];                        // 原版 GEM_TIERS

    // ================================================================
    // 配队推荐（规则整理自参考站 ranni0225/some-random-bugs）
    //   · 模式约束：resolveModeContext / resolveModeSupportsSpeedFarm
    //   · 候选池两档：reachability.js buildTierCandidatePool（f2p 入门零资源 / luxury 成型实战）
    //   · 自动配队：custom_engine.js autoBuildTeamFromBox
    //   · 评分口径：scoreSimResult / computeObjectiveForAlert / calcTowerMonSixStatSum /
    //              calcWorldBossMonPower / evalWorldBossTeam6
    // 说明：本脚本不含参考站的 WASM 对战模拟引擎，此处按上述规则对己方 BOX 做
    //       规则化配队与评分（模式约束 / 档位过滤 / 传说与超级进化上限 / 同队互斥 /
    //       属性覆盖 / 参考站面板公式）；并用内置逐回合模拟（recSimEvaluate）先测算
    //       再按模拟结果择优推荐（recWinPredict 输出模拟胜率 / 平均剩余 HP / 平均回合 /
    //       每只输出占比），同时检测推荐招式与当前实战招式是否一致并支持一键对齐；
    //       精确战报仍可在参考站导入导出的 BOX Markdown 复算。
    // ================================================================

    var REC_STAT_CN = { hp: 'HP', atk: '攻击', def: '防御', spa: '特攻', spd: '特防', spe: '速度' };
    var REC_SHINY_BONUS = 0.1; // 世界首领 / 对战塔默认异色加成 allyShinyBonus = 0.1
    var REC_RANK_STAT = 1.15;  // CONFIG.RANK_STAT 默认：每阶 ×1.15
    var REC_TASTE_DEF = { MAX: 25, CAP: 0.2, LIN: 0.4, DIS0: 0.2 }; // CONFIG.TASTE 默认（同 calcTowerMonSixStatSum）
    var REC_TEAM_APART = [[643, [64602]], [644, [64601]]]; // 参考站 areMonsTeamApart / CONFIG.TEAM_APART
    var REC_WORLD_BOSS_HP = 500000; // 世界首领护盾保底值（游戏 CONFIG.WORLDBOSS.MIN_HP；实际护盾按当期公式/WorldBoss.state 动态计算，仅作默认回退）

    var REC_MODE_ORDER = ['story_single', 'story_gauntlet', 'league_elite', 'legend_capture', 'legend_elite',
        'raid', 'mega_raid', 'candy', 'tower', 'underground', 'world_boss', 'bloc', 'progression'];
    // maxLegends：-1 不限 / 0 禁用 / 正数上限 / 'ELITE' = CONFIG.ELITE.LEGENDS ?? 1
    // maxMegas：luxury 档下可同时进行超级进化的数量（-1 不限）；f2p 档恒为 0
    var REC_MODES = {
        story_single: {
            name: '主线单战', desc: '指定主线章节单场道馆或头目战',
            teamSize: 6, levelCap: 100, maxLegends: -1, maxMegas: 1, gauntlet: false, speed: true, metric: 'wr',
            searchStd: '38 / 48 / 150 / swap 2', searchDeep: '参考站 deep 档（更大候选池与更多模拟）',
            notes: ['6 只满编，超级进化限 1 只', '章节决定关底对手、等级上限与图鉴上限', '稳定：追求最高胜率；速杀：胜率 ≥95% 时压低平均回合']
        },
        story_gauntlet: {
            name: '主线连战', desc: '无回血长途、馆前直连或联盟连战',
            teamSize: 6, levelCap: 100, maxLegends: -1, maxMegas: 1, gauntlet: true, speed: true, metric: 'wr',
            searchStd: '按连战场数分档：≥24 场 22/18/84/1 · ≥12 场 28/22/96/1 · ≥5 场 34/30/120/1 · 其余 38/48/150/2',
            searchDeep: '参考站 deep 档',
            notes: ['6 只满编，连战中途不回血', '以最高胜率为目标']
        },
        league_elite: {
            name: '精英联盟', desc: '通关后精英联盟 I–V 阶连战',
            teamSize: 6, levelCap: 100, maxLegends: 'ELITE', maxMegas: 1, gauntlet: true, speed: true, metric: 'wr',
            searchStd: '按连战场数分档（同主线连战）', searchDeep: '参考站 deep 档',
            notes: ['6 只满编，精英 I–V 连战', '限带 1 只传说宝可梦']
        },
        legend_capture: {
            name: '传说捕获', desc: '传说区域、游走传说与世界首领捕获',
            teamSize: 6, levelCap: 100, maxLegends: -1, maxMegas: 1, gauntlet: false, speed: true, metric: 'wr',
            searchStd: '单场 38 / 48 / 150 / swap 2', searchDeep: '参考站 deep 档',
            notes: ['6 只满编，不限传说', '按所选传说目标的属性计算克制']
        },
        legend_elite: {
            name: '传说精英', desc: '传说区域精英 I–V 与 ✦ 异色阶挑战',
            teamSize: 6, levelCap: 100, maxLegends: 'ELITE', maxMegas: 1, gauntlet: false, speed: true, metric: 'wr',
            searchStd: '单场 38 / 48 / 150 / swap 2', searchDeep: '参考站 deep 档',
            notes: ['6 只满编，限带 1 只传说宝可梦', '对手带升阶光环']
        },
        raid: {
            name: '异色 / 庆典团战', desc: '异色团体战与庆典御三家团战（2 只己方 + 4 只随机助战）',
            teamSize: 2, levelCap: 100, maxLegends: -1, maxMegas: 1, gauntlet: false, speed: true, metric: 'wr',
            searchStd: 'final 180 / top_k 1', searchDeep: 'final 240',
            notes: ['2 只己方 + 4 只随机助战', '按团战 BOSS 强度与属性计算']
        },
        mega_raid: {
            name: '超级团体战', desc: '周二传说超级团体战与道路天气超级战',
            teamSize: 6, levelCap: 100, maxLegends: 'ELITE', maxMegas: 1, gauntlet: false, speed: true, metric: 'wr',
            searchStd: '单场 38 / 48 / 150 / swap 2', searchDeep: '参考站 deep 档',
            notes: ['6 只满编，超级进化限 1 只', '周二传说超级团体战：限带 1 只传说', '道路天气超级战：不限传说']
        },
        candy: {
            name: '糖果工厂', desc: '每日轮换单属性爬塔（按层数与糖果产出评分）',
            teamSize: 6, levelCap: 100, maxLegends: -1, maxMegas: 1, gauntlet: true, speed: false, metric: 'floor',
            searchStd: 'final 60', searchDeep: '参考站 deep 档',
            notes: ['6 只满编，单属性爬塔', '以最高层数与糖果产出为目标', '部分进度池会禁用超级进化']
        },
        tower: {
            name: '对战塔', desc: '对战塔单层配队（双属性主题 / 本周对手）或全盒接力冲层',
            teamSize: 6, levelCap: 100, maxLegends: -1, maxMegas: -1, gauntlet: false, speed: true, metric: 'floor',
            searchStd: '单层 38 / 48 / 150 / swap 2 · 冲层 runs 40', searchDeep: '参考站 deep 档',
            notes: ['单层：可选层数与双属性主题，每 10 层为开拓头脑 Boss', '冲层：全盒接力，按最高到达层数与里程碑评分', '冲层不限制超级进化']
        },
        underground: {
            name: '地下通道', desc: '神奥地下通道探险阵容（期望推进层数与挖掘产出）',
            teamSize: 3, levelCap: 100, maxLegends: -1, maxMegas: 1, gauntlet: false, speed: false, metric: 'floor',
            searchStd: 'runs 60', searchDeep: '参考站 deep 档',
            notes: ['3 只满编，按坑道主题属性配队', '以期望推进层数、碎片与晶洞产出为目标']
        },
        world_boss: {
            name: '世界首领', desc: '世界首领阿尔宙斯一阶段破盾（3 队 × 6 只不重复，共 18 只）',
            teamSize: 18, levelCap: 100, maxLegends: -1, maxMegas: -1, gauntlet: false, speed: false, metric: 'worldboss',
            searchStd: '3 队 × 6 只 · 同队不重复且遵守互斥', searchDeep: '参考站 deep 档',
            notes: ['18 只 = 3 队 × 6 只，不重复', '每队伤害受当日加成与浮动影响', '每次攻击只上 1 队 6 只：切第1/2/3队逐队一键上场', '以三日总伤破盾为目标']
        },
        bloc: {
            name: '宝可方块首领', desc: '宝可方块首领战（10 只 · 150 秒实时战 · 按口味配队）',
            teamSize: 10, levelCap: 100, maxLegends: -1, maxMegas: -1, gauntlet: false, speed: false, metric: 'bloc',
            searchStd: 'final 45 · 固定 seed 42', searchDeep: 'final 120',
            notes: ['10 只 · 150 秒实时战', '按当日首领口味配队', '以推进步数与总伤害为目标']
        },
        progression: {
            name: '地区开荒演进', desc: '单地区从首章到解锁下一地区的逐阶段阵容演进',
            teamSize: 6, levelCap: 100, maxLegends: 0, maxMegas: 1, gauntlet: true, speed: false, metric: 'wr',
            searchStd: '按每章节点数分档（同主线连战）', searchDeep: '参考站 deep 档',
            notes: ['6 只 · 入门档不适用传说与超级进化', '每阶段沿用并进化主力，不足时补强替换', '以稳定推进为目标']
        }
    };
    var REC_TIER_LABEL = { f2p: '入门 / 零资源档', luxury: '成型实战档' };
    var REC_STRATEGY_LABEL = { stable: '稳定（最高胜率 · 稳健通关）', speed: '速杀（高胜率下压低回合数）' };
    var REC_METRIC_LABEL = { wr: '胜率 / 存活 / 回合', floor: '推进层数 + 里程碑', bloc: '推进步数 + 总伤害', worldboss: '世界首领三队总伤' };
    // 自动配队优先级（参考站 autoBuildTeamFromBox / autoOptimizeCustomBans / progression.js）
    var REC_AUTO_RULES = [
        '① 只从己方 BOX 选取；超级进化需持有对应超级石',
        '② 满足队伍人数、传说上限、超级进化上限与互斥限制',
        '③ 入门档按 0 阶 / 无异色 / 无口味评估；成型档按实际等阶、异色、口味与超级石评估',
        '④ 支持速杀的模式在胜率 ≥95% 时优先压低平均回合；其余按层数 / 伤害 / 总伤评分',
        '⑤ 自动禁用会降低胜率或推进层数的变化技'
    ];

    // ---- 各模式可选目标清单（参考站 reachability_battles.json / game_data_web.json / modes.js getDefaultModeConfig）----
    // 地区：k=key zh=中文名 starters=御三家 fc/lf/ll/uc=首章/联盟首章/联盟末章/解锁章 next=下一地区 elite=精英联盟对手 eb=精英联盟末位对手物种
    var REC_REGION_LIST = [
        {"k":"kanto","zh":"关都","starters":[1,4,7],"fc":0,"lf":9,"ll":13,"uc":13,"next":"johto","elite":["科拿","希巴","菊子","阿渡","青绿 / 冠军"],"eb":[87,91,73,80,124,131,95,107,57,106,68,94,42,110,93,24,130,148,117,142,149,18,65,112,103,59,9]},
        {"k":"johto","zh":"城都","starters":[152,155,158],"fc":14,"lf":25,"ll":29,"uc":30,"next":"hoenn","elite":["一树","阿桔","希巴","梨花","阿渡 / 城都冠军"],"eb":[178,203,124,103,80,168,49,73,205,89,169,237,106,107,95,214,68,197,45,215,198,94,229,130,149,142,6]},
        {"k":"hoenn","zh":"丰缘","starters":[252,255,258],"fc":31,"lf":43,"ll":47,"uc":47,"next":"sinnoh","elite":["花月","芙蓉","波妮","源治","大吾 / 丰缘冠军"],"eb":[262,275,332,342,302,359,356,354,355,364,362,365,372,334,330,230,373,227,344,306,346,348,376]},
        {"k":"sinnoh","zh":"神奥","starters":[387,390,393],"fc":48,"lf":60,"ll":64,"uc":65,"next":"unova","elite":["阿柳","菊野","大叶","悟松","竹兰 / 神奥冠军"],"eb":[269,267,416,214,452,340,472,76,464,450,229,136,78,392,467,122,203,308,65,437,442,407,468,448,350,445]},
        {"k":"unova","zh":"合众","starters":[495,498,501],"fc":66,"lf":77,"ll":82,"uc":83,"next":"kalos","elite":["婉龙","越橘","嘉德丽雅","连武","N","魁奇思 / 合众冠军"],"eb":[563,593,623,609,560,510,553,625,579,518,561,576,538,539,534,620,565,584,567,571,601,643,626,537,604,635]},
        {"k":"kalos","zh":"卡洛斯","starters":[650,653,656],"fc":84,"lf":96,"ll":100,"uc":101,"next":null,"elite":["帕琦拉","志米","雁铠","朵拉塞娜","卡露妮 / 卡洛斯冠军"],"eb":[668,324,609,663,72291,693,130,121,689,72601,707,476,227,681,72121,691,621,330,715,73341,701,697,699,711,706,72821]}
    ];
    // 主线章节：i=序号 t=标题 r=地区 lv=等级上限 d=图鉴上限 lg=是否联盟章 sd=关底对手 e=关底敌方物种
    var REC_CHAPTERS = [
        {"i":0,"t":"[00] 关都 · 灰色徽章","r":"kanto","lv":20,"d":151,"lg":0,"sd":"小刚 / 灰色","e":[74,95]},
        {"i":1,"t":"[01] 关都 · 蓝色徽章","r":"kanto","lv":24,"d":151,"lg":0,"sd":"小霞 / 蓝色","e":[120,54,121]},
        {"i":2,"t":"[02] 关都 · 橙色徽章","r":"kanto","lv":30,"d":151,"lg":0,"sd":"马志士 / 橙色","e":[100,25,82,26]},
        {"i":3,"t":"[03] 关都 · 彩虹徽章","r":"kanto","lv":38,"d":151,"lg":0,"sd":"莉佳 / 彩虹","e":[114,47,103,71,45]},
        {"i":4,"t":"[04] 关都 · 粉红徽章","r":"kanto","lv":46,"d":151,"lg":0,"sd":"阿桔 / 粉红","e":[109,42,89,49,110]},
        {"i":5,"t":"[05] 关都 · 金色徽章","r":"kanto","lv":54,"d":151,"lg":0,"sd":"娜姿 / 金色","e":[64,122,97,121,49,65]},
        {"i":6,"t":"[06] 关都 · 深红徽章","r":"kanto","lv":62,"d":151,"lg":0,"sd":"夏伯 / 深红","e":[58,77,126,38,78,59]},
        {"i":7,"t":"[07] 关都 · 绿色徽章","r":"kanto","lv":70,"d":151,"lg":0,"sd":"坂木 / 绿色","e":[111,51,53,31,34,112]},
        {"i":8,"t":"[08] 关都 · 冠军之路","r":"kanto","lv":75,"d":151,"lg":0,"sd":"青绿","e":[18,65,112,103,59,9]},
        {"i":9,"t":"[09] 关都 · 四天王：科拿","r":"kanto","lv":83,"d":151,"lg":1,"sd":"科拿","e":[87,91,73,80,124,131]},
        {"i":10,"t":"[10] 关都 · 四天王：希巴","r":"kanto","lv":88,"d":151,"lg":1,"sd":"希巴","e":[95,107,57,106,68]},
        {"i":11,"t":"[11] 关都 · 四天王：菊子","r":"kanto","lv":93,"d":151,"lg":1,"sd":"菊子","e":[94,42,110,93,24]},
        {"i":12,"t":"[12] 关都 · 四天王：阿渡","r":"kanto","lv":95,"d":151,"lg":1,"sd":"阿渡","e":[130,148,117,142,149]},
        {"i":13,"t":"[13] 关都 · 联盟冠军","r":"kanto","lv":100,"d":151,"lg":1,"sd":"青绿 / 冠军","e":[18,65,112,103,59,9]},
        {"i":14,"t":"[14] 城都 · 飞翼徽章","r":"johto","lv":18,"d":251,"lg":0,"sd":"阿速 / 飞翼","e":[16,17]},
        {"i":15,"t":"[15] 城都 · 昆虫徽章","r":"johto","lv":24,"d":251,"lg":0,"sd":"阿笔 / 昆虫","e":[11,14,123]},
        {"i":16,"t":"[16] 城都 · 平原徽章","r":"johto","lv":30,"d":251,"lg":0,"sd":"小茜 / 平原","e":[35,162,203,241]},
        {"i":17,"t":"[17] 城都 · 雾徽章","r":"johto","lv":38,"d":251,"lg":0,"sd":"松叶 / 雾","e":[92,93,200,94]},
        {"i":18,"t":"[18] 城都 · 冲击徽章","r":"johto","lv":46,"d":251,"lg":0,"sd":"阿四 / 冲击","e":[57,67,237,106,107,62]},
        {"i":19,"t":"[19] 城都 · 钢铁徽章","r":"johto","lv":54,"d":251,"lg":0,"sd":"阿蜜 / 钢铁","e":[81,227,205,82,208]},
        {"i":20,"t":"[20] 城都 · 愤怒之湖","r":"johto","lv":58,"d":251,"lg":0,"sd":"定点遭遇 暴鲤龙 (Lv.58)","e":[130]},
        {"i":21,"t":"[21] 城都 · 冰河徽章","r":"johto","lv":62,"d":251,"lg":0,"sd":"柳伯 / 冰河","e":[86,87,215,124,91,221]},
        {"i":22,"t":"[22] 城都 · 广播塔","r":"johto","lv":66,"d":251,"lg":0,"sd":"火箭队干部","e":[228,109,24,110,42,229]},
        {"i":23,"t":"[23] 城都 · 升龙徽章","r":"johto","lv":70,"d":251,"lg":0,"sd":"小椿 / 升龙","e":[130,148,117,230]},
        {"i":24,"t":"[24] 城都 · 冠军之路","r":"johto","lv":75,"d":251,"lg":0,"sd":"银","e":[215,169,82,94,65,160]},
        {"i":25,"t":"[25] 城都 · 四天王：一树","r":"johto","lv":83,"d":251,"lg":1,"sd":"一树","e":[178,203,124,103,80]},
        {"i":26,"t":"[26] 城都 · 四天王：阿桔","r":"johto","lv":88,"d":251,"lg":1,"sd":"阿桔","e":[168,49,73,205,89,169]},
        {"i":27,"t":"[27] 城都 · 四天王：希巴","r":"johto","lv":93,"d":251,"lg":1,"sd":"希巴","e":[237,106,107,95,214,68]},
        {"i":28,"t":"[28] 城都 · 四天王：梨花","r":"johto","lv":95,"d":251,"lg":1,"sd":"梨花","e":[197,45,215,198,94,229]},
        {"i":29,"t":"[29] 城都 · 联盟冠军","r":"johto","lv":100,"d":251,"lg":1,"sd":"阿渡 / 城都冠军","e":[130,149,142,6]},
        {"i":30,"t":"[30] 城都 · 白银山","r":"johto","lv":100,"d":251,"lg":0,"sd":"赤红 / 传说","e":[25,196,143,3,6,9]},
        {"i":31,"t":"[31] 丰缘 · 原石徽章","r":"hoenn","lv":18,"d":386,"lg":0,"sd":"杜娟 / 原石","e":[74,299]},
        {"i":32,"t":"[32] 丰缘 · 拳头徽章","r":"hoenn","lv":22,"d":386,"lg":0,"sd":"藤树 / 拳头","e":[66,307,296]},
        {"i":33,"t":"[33] 丰缘 · 发电徽章","r":"hoenn","lv":27,"d":386,"lg":0,"sd":"铁旋 / 发电","e":[100,309,82,310]},
        {"i":34,"t":"[34] 丰缘 · 热量徽章","r":"hoenn","lv":32,"d":386,"lg":0,"sd":"亚莎 / 热量","e":[322,218,323,219,324]},
        {"i":35,"t":"[35] 丰缘 · 烟囱山","r":"hoenn","lv":37,"d":386,"lg":0,"sd":"首领赤焰松","e":[262,42,323]},
        {"i":36,"t":"[36] 丰缘 · 平衡徽章","r":"hoenn","lv":42,"d":386,"lg":0,"sd":"千里 / 平衡","e":[327,288,335,277,264,289]},
        {"i":37,"t":"[37] 丰缘 · 羽毛徽章","r":"hoenn","lv":47,"d":386,"lg":0,"sd":"娜琪 / 羽毛","e":[333,357,279,227,277,334]},
        {"i":38,"t":"[38] 丰缘 · 送神山","r":"hoenn","lv":52,"d":386,"lg":0,"sd":"海洋队干部","e":[262,42,319]},
        {"i":39,"t":"[39] 丰缘 · 心灵徽章","r":"hoenn","lv":57,"d":386,"lg":0,"sd":"小枫与小南 / 心灵 [双打]","e":[344,178,337,338,358,282]},
        {"i":40,"t":"[40] 丰缘 · 危机","r":"hoenn","lv":62,"d":386,"lg":0,"sd":"首领水梧桐","e":[262,169,319]},
        {"i":41,"t":"[41] 丰缘 · 雨滴徽章","r":"hoenn","lv":67,"d":386,"lg":0,"sd":"亚当 / 下雨","e":[370,340,364,342,350,230]},
        {"i":42,"t":"[42] 丰缘 · 冠军之路","r":"hoenn","lv":72,"d":386,"lg":0,"sd":"满充","e":[334,301,315,82,282]},
        {"i":43,"t":"[43] 丰缘 · 四天王：花月","r":"hoenn","lv":83,"d":386,"lg":1,"sd":"花月","e":[262,275,332,342,302,359]},
        {"i":44,"t":"[44] 丰缘 · 四天王：芙蓉","r":"hoenn","lv":88,"d":386,"lg":1,"sd":"芙蓉","e":[356,354,302,355]},
        {"i":45,"t":"[45] 丰缘 · 四天王：波妮","r":"hoenn","lv":93,"d":386,"lg":1,"sd":"波妮","e":[364,362,365]},
        {"i":46,"t":"[46] 丰缘 · 四天王：源治","r":"hoenn","lv":95,"d":386,"lg":1,"sd":"源治","e":[372,334,330,230,373]},
        {"i":47,"t":"[47] 丰缘 · 联盟冠军","r":"hoenn","lv":100,"d":386,"lg":1,"sd":"大吾 / 丰缘冠军","e":[227,344,306,346,348,376]},
        {"i":48,"t":"[48] 神奥 · 煤炭徽章","r":"sinnoh","lv":18,"d":493,"lg":0,"sd":"瓢太 / 煤炭","e":[74,95,408]},
        {"i":49,"t":"[49] 神奥 · 森林徽章","r":"sinnoh","lv":22,"d":493,"lg":0,"sd":"菜种 / 森林","e":[420,387,407]},
        {"i":50,"t":"[50] 神奥 · 遗迹徽章","r":"sinnoh","lv":27,"d":493,"lg":0,"sd":"梅丽莎 / 遗迹","e":[355,93,429]},
        {"i":51,"t":"[51] 神奥 · 铺石徽章","r":"sinnoh","lv":32,"d":493,"lg":0,"sd":"阿李 / 铺石","e":[307,67,448]},
        {"i":52,"t":"[52] 神奥 · 湿地徽章","r":"sinnoh","lv":37,"d":493,"lg":0,"sd":"吉宪 / 湿地","e":[130,195,419]},
        {"i":53,"t":"[53] 神奥 · 矿山徽章","r":"sinnoh","lv":42,"d":493,"lg":0,"sd":"东瓜 / 矿山","e":[82,208,411]},
        {"i":54,"t":"[54] 神奥 · 三座湖","r":"sinnoh","lv":47,"d":493,"lg":0,"sd":"伙星","e":[42,436,432]},
        {"i":55,"t":"[55] 神奥 · 冰河徽章","r":"sinnoh","lv":52,"d":493,"lg":0,"sd":"小菘 / 冰河","e":[215,221,460,478]},
        {"i":56,"t":"[56] 神奥 · 银河队基地","r":"sinnoh","lv":57,"d":493,"lg":0,"sd":"镇星","e":[64,436,454]},
        {"i":57,"t":"[57] 神奥 · 毁坏的世界","r":"sinnoh","lv":62,"d":493,"lg":0,"sd":"赤日","e":[229,430,169,130,461]},
        {"i":58,"t":"[58] 神奥 · 灯塔徽章","r":"sinnoh","lv":67,"d":493,"lg":0,"sd":"电次 / 灯塔","e":[135,26,405,466]},
        {"i":59,"t":"[59] 神奥 · 冠军之路","r":"sinnoh","lv":72,"d":493,"lg":0,"sd":"阿驯","e":[398,419,407,143,214,392]},
        {"i":60,"t":"[60] 神奥 · 四天王：阿柳","r":"sinnoh","lv":83,"d":493,"lg":1,"sd":"阿柳","e":[269,267,416,214,452]},
        {"i":61,"t":"[61] 神奥 · 四天王：菊野","r":"sinnoh","lv":88,"d":493,"lg":1,"sd":"菊野","e":[340,472,76,464,450]},
        {"i":62,"t":"[62] 神奥 · 四天王：大叶","r":"sinnoh","lv":93,"d":493,"lg":1,"sd":"大叶","e":[229,136,78,392,467]},
        {"i":63,"t":"[63] 神奥 · 四天王：悟松","r":"sinnoh","lv":95,"d":493,"lg":1,"sd":"悟松","e":[122,203,308,65,437]},
        {"i":64,"t":"[64] 神奥 · 联盟冠军","r":"sinnoh","lv":100,"d":493,"lg":1,"sd":"竹兰 / 神奥冠军","e":[442,407,468,448,350,445]},
        {"i":65,"t":"[65] 神奥 · 严酷山","r":"sinnoh","lv":100,"d":493,"lg":0,"sd":"冥王","e":[101,437,435,454,462,479]},
        {"i":66,"t":"[66] 合众 · 三元徽章","r":"unova","lv":18,"d":649,"lg":0,"sd":"天桐 / 三元","e":[506,511]},
        {"i":67,"t":"[67] 合众 · 基础徽章","r":"unova","lv":22,"d":649,"lg":0,"sd":"芦荟 / 基础","e":[507,505]},
        {"i":68,"t":"[68] 合众 · 甲虫徽章","r":"unova","lv":27,"d":649,"lg":0,"sd":"亚堤 / 甲虫","e":[544,557,542]},
        {"i":69,"t":"[69] 合众 · 古代城","r":"unova","lv":32,"d":649,"lg":0,"sd":"黑连","e":[505,520,522]},
        {"i":70,"t":"[70] 合众 · 伏特徽章","r":"unova","lv":38,"d":649,"lg":0,"sd":"小菊儿 / 伏特","e":[587,596,523]},
        {"i":71,"t":"[71] 合众 · 震动徽章","r":"unova","lv":43,"d":649,"lg":0,"sd":"菊老大 / 震动","e":[552,536,618,530]},
        {"i":72,"t":"[72] 合众 · 喷射徽章","r":"unova","lv":48,"d":649,"lg":0,"sd":"风露 / 喷射","e":[528,521,561,581]},
        {"i":73,"t":"[73] 合众 · 冰柱徽章","r":"unova","lv":55,"d":649,"lg":0,"sd":"哈奇库 / 冰柱","e":[583,615,584,614]},
        {"i":74,"t":"[74] 合众 · 龙螺旋之塔","r":"unova","lv":58,"d":649,"lg":0,"sd":"白露","e":[508,518,512]},
        {"i":75,"t":"[75] 合众 · 传说徽章","r":"unova","lv":63,"d":649,"lg":0,"sd":"夏卡 / 传说","e":[611,621,634,612]},
        {"i":76,"t":"[76] 合众 · 冠军之路","r":"unova","lv":70,"d":649,"lg":0,"sd":"黑连","e":[505,521,510]},
        {"i":77,"t":"[77] 合众 · 四天王：婉龙","r":"unova","lv":83,"d":649,"lg":1,"sd":"婉龙","e":[563,593,623,609]},
        {"i":78,"t":"[78] 合众 · 四天王：越橘","r":"unova","lv":88,"d":649,"lg":1,"sd":"越橘","e":[560,510,553,625]},
        {"i":79,"t":"[79] 合众 · 四天王：嘉德丽雅","r":"unova","lv":93,"d":649,"lg":1,"sd":"嘉德丽雅","e":[579,518,561,576]},
        {"i":80,"t":"[80] 合众 · 四天王：连武","r":"unova","lv":95,"d":649,"lg":1,"sd":"连武","e":[538,539,534,620]},
        {"i":81,"t":"[81] 合众 · N的城堡","r":"unova","lv":100,"d":649,"lg":1,"sd":"N","e":[565,584,567,571,601,643]},
        {"i":82,"t":"[82] 合众 · 魁奇思","r":"unova","lv":100,"d":649,"lg":1,"sd":"魁奇思 / 合众冠军","e":[563,626,537,625,604,635]},
        {"i":83,"t":"[83] 合众 · 巨人洞窟","r":"unova","lv":100,"d":649,"lg":0,"sd":"阿戴克","e":[617,626,621,584,589,637]},
        {"i":84,"t":"[84] 卡洛斯 · 虫虫徽章","r":"kalos","lv":18,"d":721,"lg":0,"sd":"紫罗兰 / 虫虫","e":[283,666]},
        {"i":85,"t":"[85] 卡洛斯 · 密阿雷市","r":"kalos","lv":22,"d":721,"lg":0,"sd":"首领训练家 布拉塔诺博士","e":[5,8,2]},
        {"i":86,"t":"[86] 卡洛斯 · 巴尔法姆香殿","r":"kalos","lv":27,"d":721,"lg":0,"sd":"定点遭遇 超级大嘴娃 (Lv.27)","e":[73031]},
        {"i":87,"t":"[87] 卡洛斯 · 岩壁徽章","r":"kalos","lv":32,"d":721,"lg":0,"sd":"查克洛 / 岩壁","e":[698,696]},
        {"i":88,"t":"[88] 卡洛斯 · 战斗徽章","r":"kalos","lv":37,"d":721,"lg":0,"sd":"可尔妮 / 战斗","e":[619,67,701]},
        {"i":89,"t":"[89] 卡洛斯 · 植物徽章","r":"kalos","lv":42,"d":721,"lg":0,"sd":"福爷 / 植物","e":[189,70,673]},
        {"i":90,"t":"[90] 卡洛斯 · 电压徽章","r":"kalos","lv":47,"d":721,"lg":0,"sd":"希特隆 / 电压","e":[587,82,695]},
        {"i":91,"t":"[91] 卡洛斯 · 妖精徽章","r":"kalos","lv":52,"d":721,"lg":0,"sd":"玛绣 / 妖精","e":[303,122,700]},
        {"i":92,"t":"[92] 卡洛斯 · 超能徽章","r":"kalos","lv":57,"d":721,"lg":0,"sd":"葛吉花 / 超能","e":[561,199,122,678]},
        {"i":93,"t":"[93] 卡洛斯 · 闪焰队","r":"kalos","lv":62,"d":721,"lg":0,"sd":"首领训练家 弗拉达利","e":[620,430,668,359,229,71301]},
        {"i":94,"t":"[94] 卡洛斯 · 冰山徽章","r":"kalos","lv":67,"d":721,"lg":0,"sd":"得抚 / 冰山","e":[615,460,473,713]},
        {"i":95,"t":"[95] 卡洛斯 · 冠军之路","r":"kalos","lv":72,"d":721,"lg":0,"sd":"定点遭遇 超级班基拉斯 (Lv.72)","e":[72481]},
        {"i":96,"t":"[96] 卡洛斯 · 四天王：帕琦拉","r":"kalos","lv":83,"d":721,"lg":1,"sd":"帕琦拉","e":[668,324,609,663,72291]},
        {"i":97,"t":"[97] 卡洛斯 · 四天王：志米","r":"kalos","lv":88,"d":721,"lg":1,"sd":"志米","e":[693,130,121,689,72601]},
        {"i":98,"t":"[98] 卡洛斯 · 四天王：雁铠","r":"kalos","lv":93,"d":721,"lg":1,"sd":"雁铠","e":[707,476,227,681,72121]},
        {"i":99,"t":"[99] 卡洛斯 · 四天王：朵拉塞娜","r":"kalos","lv":95,"d":721,"lg":1,"sd":"朵拉塞娜","e":[691,621,330,715,73341]},
        {"i":100,"t":"[100] 卡洛斯 · 联盟冠军","r":"kalos","lv":100,"d":721,"lg":1,"sd":"卡露妮 / 卡洛斯冠军","e":[701,697,699,711,706,72821]},
        {"i":101,"t":"[101] 卡洛斯 · 打败联盟后","r":"kalos","lv":100,"d":721,"lg":0,"sd":"ＡＺ","e":[324,623,561]}
    ];
    // 传说战：key=zone:foe region flags（1 游走 / 2 可异色✦ / 4 有精英模板 / 8 区域内升阶光环） desc
    var REC_LEGENDS = [
        ["145:145","kanto",14,"闪电鸟 (Lv.100) @ 无人发电厂"],
        ["144:144","kanto",14,"急冻鸟 (Lv.100) @ 双子岛"],
        ["146:146","kanto",14,"火焰鸟 (Lv.100) @ 炽热洞窟"],
        ["150:150","kanto",14,"超梦 (Lv.100) @ 华蓝洞窟"],
        ["151:151","kanto",14,"梦幻 (Lv.100) @ 遥远的孤岛"],
        ["250:250","johto",14,"凤王 (Lv.100) @ 铃铛塔"],
        ["249:249","johto",14,"洛奇亚 (Lv.100) @ 漩涡列岛"],
        ["251:251","johto",14,"时拉比 (Lv.100) @ 桐树林"],
        ["377:377","hoenn",14,"雷吉洛克 (Lv.100) @ 沙漠遗迹"],
        ["378:378","hoenn",14,"雷吉艾斯 (Lv.100) @ 小岛横穴"],
        ["379:379","hoenn",14,"雷吉斯奇鲁 (Lv.100) @ 古代墓穴"],
        ["383:383","hoenn",14,"固拉多 (Lv.100) @ 大地洞穴"],
        ["382:382","hoenn",14,"盖欧卡 (Lv.100) @ 海洋洞穴"],
        ["385:385","hoenn",14,"基拉祈 (Lv.100) @ 许愿山顶"],
        ["386:386","hoenn",14,"代欧奇希斯 (Lv.100) @ 诞生之岛"],
        ["386:38601","hoenn",14,"代欧奇希斯 (攻击形态) (Lv.100) @ 诞生之岛"],
        ["386:38602","hoenn",14,"代欧奇希斯 (防御形态) (Lv.100) @ 诞生之岛"],
        ["386:38603","hoenn",14,"代欧奇希斯 (速度形态) (Lv.100) @ 诞生之岛"],
        ["480:480","sinnoh",14,"由克希 (Lv.100) @ 睿智洞窟"],
        ["482:482","sinnoh",14,"亚克诺姆 (Lv.100) @ 立志洞窟"],
        ["483:483","sinnoh",14,"帝牙卢卡 (Lv.100) @ 枪之柱"],
        ["484:484","sinnoh",14,"帕路奇亚 (Lv.100) @ 枪之柱"],
        ["487:487","sinnoh",14,"骑拉帝纳 (Lv.100) @ 归途洞窟"],
        ["48701:48701","sinnoh",14,"骑拉帝纳 (起源形态) (Lv.100) @ 毁坏的世界"],
        ["485:485","sinnoh",14,"席多蓝恩 (Lv.100) @ 严酷山深处"],
        ["486:486","sinnoh",14,"雷吉奇卡斯 (Lv.100) @ 雪峰神殿"],
        ["643:643","unova",14,"莱希拉姆 (Lv.100) @ 龙螺旋之塔"],
        ["644:644","unova",14,"捷克罗姆 (Lv.100) @ 龙螺旋之塔"],
        ["646:646","unova",14,"酋雷姆 (Lv.100) @ 巨人洞窟"],
        ["64601:64601","unova",14,"暗黑酋雷姆 (Lv.100) @ 巨人洞窟"],
        ["64602:64602","unova",14,"焰白酋雷姆 (Lv.100) @ 巨人洞窟"],
        ["638:638","unova",14,"勾帕路翁 (Lv.100) @ 吹寄洞穴"],
        ["639:639","unova",14,"代拉基翁 (Lv.100) @ 试练之室"],
        ["640:640","unova",14,"毕力吉翁 (Lv.100) @ 矢车森林"],
        ["649:649","unova",14,"盖诺赛克特 (Lv.100) @ P2实验室"],
        ["64901:64901","unova",10,"盖诺赛克特 (水流卡带) (Lv.100) @ P2实验室"],
        ["64902:64902","unova",10,"盖诺赛克特 (闪电卡带) (Lv.100) @ P2实验室"],
        ["64903:64903","unova",10,"盖诺赛克特 (火焰卡带) (Lv.100) @ P2实验室"],
        ["64904:64904","unova",10,"盖诺赛克特 (冰冻卡带) (Lv.100) @ P2实验室"],
        ["494:494","unova",14,"比克提尼 (Lv.100) @ 自由庭园岛"],
        ["648:648","unova",14,"美洛耶塔 (Lv.100) @ 雷文市音乐剧剧场"],
        ["64801:64801","unova",14,"美洛耶塔 (舞步形态) (Lv.100) @ 雷文市音乐剧剧场"],
        ["647:647","unova",14,"凯路迪欧 (Lv.100) @ 雪花湿地"],
        ["645:645","unova",14,"土地云 (Lv.100) @ 丰饶之祠"],
        ["64101:64101","unova",14,"龙卷云 (灵兽形态) (Lv.100) @ 丰饶之祠"],
        ["64201:64201","unova",14,"雷电云 (灵兽形态) (Lv.100) @ 丰饶之祠"],
        ["64501:64501","unova",14,"土地云 (灵兽形态) (Lv.100) @ 丰饶之祠"],
        ["716:716","kalos",14,"哲尔尼亚斯 (Lv.100) @ 闪焰队秘密基地"],
        ["717:717","kalos",14,"伊裴尔塔尔 (Lv.100) @ 闪焰队秘密基地"],
        ["718:718","kalos",14,"基格尔德 (Lv.100) @ 终结洞窟"],
        ["719:719","kalos",14,"蒂安希 (Lv.100) @ 镜穴"],
        ["720:720","kalos",14,"胡帕 (Lv.100) @ 奇楠市"],
        ["72001:72001","kalos",14,"解放胡帕 (Lv.100) @ 奇楠市"],
        ["721:721","kalos",14,"波尔凯尼恩 (Lv.100) @ 17号道路"],
        ["488:488","sinnoh",14,"克雷色利亚 (Lv.100) @ 满月岛"],
        ["491:491","sinnoh",14,"达克莱伊 (Lv.100) @ 新月岛"],
        ["492:492","sinnoh",14,"谢米 (Lv.100) @ 花之乐园"],
        ["49201:49201","sinnoh",14,"谢米 (天空形态) (Lv.100) @ 花之乐园"],
        ["384:384","hoenn",14,"烈空坐 (Lv.100) @ 天空柱"],
        ["243:243","johto",7,"游走神兽 雷公 (Lv.100)"],
        ["244:244","johto",7,"游走神兽 炎帝 (Lv.100)"],
        ["245:245","johto",7,"游走神兽 水君 (Lv.100)"],
        ["380:380","hoenn",7,"游走神兽 拉帝亚斯 (Lv.100)"],
        ["381:381","hoenn",7,"游走神兽 拉帝欧斯 (Lv.100)"],
        ["481:481","sinnoh",7,"游走神兽 艾姆利多 (Lv.100)"],
        ["641:641","unova",7,"游走神兽 龙卷云 (Lv.100)"],
        ["642:642","unova",7,"游走神兽 雷电云 (Lv.100)"],
        ["493:493","sinnoh",8,"阿尔宙斯 (Lv.100) [世界首领] @ 起始之间"]
    ];
    // 超级团体战·传说区域：key mega_id region flags（1 可异色✦） desc
    var REC_MEGA_ZONES = [
        ["71501:71501",71501,"kalos",1,"超级超梦X (Lv.100) @ 华蓝洞窟"],
        ["71502:71502",71502,"kalos",1,"超级超梦Y (Lv.100) @ 华蓝洞窟"],
        ["73801:73801",73801,"kalos",1,"超级拉帝亚斯 (Lv.100) @ 南方孤岛"],
        ["73811:73811",73811,"kalos",1,"超级拉帝欧斯 (Lv.100) @ 南方孤岛"],
        ["73841:73841",73841,"kalos",1,"超级烈空坐 (Lv.100) @ 天空柱"],
        ["77191:77191",77191,"kalos",1,"超级蒂安希 (Lv.100) @ 镜穴"],
        ["73821:73821",73821,"kalos",1,"原始盖欧卡 (Lv.100) @ 觉醒祠堂"],
        ["73831:73831",73831,"kalos",1,"原始固拉多 (Lv.100) @ 觉醒祠堂"]
    ];
    // 超级团体战·道路天气章：key mega_id 名称 region 章节 at when shiny
    var REC_MEGA_CHAPTERS = [
        ["slowbronite:70801",70801,"超级呆壳兽","kanto","粉红徽章","12-13号道路","rain",0],
        ["gyaradosite:71301",71301,"超级暴鲤龙","johto","愤怒之湖","愤怒之湖","storm",0],
        ["absolite:73591",73591,"超级阿勃梭鲁","hoenn","羽毛徽章","120号道路","storm",0],
        ["abomasite:74601",74601,"超级暴雪王","sinnoh","冰河徽章","216号道路/217号道路","blizzard",0],
        ["pidgeotite:70181",70181,"超级大比鸟","kanto","灰色徽章","1号道路/2号道路","gale",0],
        ["manectite:73101",73101,"超级雷电兽","hoenn","发电徽章","110号道路","storm",0],
        ["altarianite:73341",73341,"超级七夕青鸟","hoenn","烟囱山","114号道路","gale",0],
        ["glalitite:73621",73621,"超级冰鬼护","hoenn","送神山","送神山山顶","snow",0],
        ["sharpedonite:73191",73191,"超级巨牙鲨","hoenn","心灵徽章","124号道路","rain",0],
        ["lucarionite:74481",74481,"超级路卡利欧","kalos","植物徽章","精练之塔","",1]
    ];
    // 团战敌方池：shiny=异色团体战（按属性） fete15=庆典御三家团战（按属性；无匹配则全部御三家）
    var REC_RAID_BOSSES = {"shiny":{"normal":[16,17,19,20,21,22,39,40,52,53,84,161,162,163,164,174,203,206,216,263,264,276,287,288,293,294,298,300,301,327,333,335,352,396,397,399,400,427,428,431,432,440,504,505,506,507,519,520,572,573,585,586,627,628,659,660,661,667,668,676,694,695],"fire":[37,58,77,218,219,228,322,323,324,513,514,554,555,607,608,631,662,667,668],"water":[54,60,61,72,79,80,86,87,90,98,99,116,117,118,119,120,129,170,171,183,184,194,195,199,222,223,224,270,271,278,283,318,319,320,339,340,341,342,349,363,364,366,367,368,370,400,418,419,422,423,456,457,515,516,535,536,592,593,688,690,692,693],"grass":[43,44,46,47,69,70,102,187,188,191,192,270,271,273,274,285,286,315,331,332,357,406,455,459,460,511,512,540,541,546,547,548,549,585,586,590,591,597,598,672,708,709,710,711],"electric":[25,26,81,82,100,101,170,171,172,179,180,309,311,312,403,404,417,522,523,595,596,602,603,618,694,695,702],"ice":[87,215,220,221,361,362,363,364,459,460,478,582,583,613,614,712,713],"fighting":[56,57,66,67,236,286,296,297,307,308,447,453,454,532,533,559,560,619,674,675,701],"poison":[13,14,23,24,29,30,32,33,41,42,43,44,48,49,69,70,72,88,92,93,109,110,167,168,315,316,317,336,406,434,435,451,453,454,543,544,568,569,590,591,690,691],"ground":[27,28,50,51,74,75,104,105,111,112,194,195,207,220,221,231,290,322,323,328,329,339,340,343,423,449,530,536,551,552,618,622,623,660],"flying":[16,17,21,22,41,42,84,163,164,165,166,176,177,178,187,188,193,207,276,278,284,291,333,357,396,397,425,426,519,520,527,627,628,629,630,661,662,701,714],"psychic":[63,64,79,80,96,97,102,177,178,199,201,203,280,281,307,308,325,326,343,360,433,436,439,517,518,527,574,575,576,577,578,579,605,606,677,678,686,687],"bug":[10,11,13,14,46,47,48,49,165,166,167,168,193,204,205,265,266,268,283,284,290,291,313,314,401,451,540,541,543,544,557,558,588,589,595,596,616,617,632,664,665],"rock":[74,75,111,112,185,219,222,299,304,305,438,524,525,557,558,688,703],"ghost":[92,93,353,355,356,425,426,478,562,563,592,593,607,608,622,623,679,680,708,709,710,711],"dragon":[329,691,714],"dark":[215,228,261,262,274,318,319,332,342,434,435,509,510,551,552,559,560,570,624,629,630,675,686,687],"steel":[81,82,205,304,305,436,530,589,597,598,599,600,624,632,679,680],"fairy":[35,39,40,173,174,175,176,183,184,209,210,280,281,298,439,546,547,669,670,682,683,684,685,702,703]},"fete15":{"normal":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"fire":[4,155,255,390,498],"water":[7,158,258,393,501],"grass":[1,152,252,387,495],"electric":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"ice":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"fighting":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"poison":[1],"ground":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"flying":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"psychic":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"bug":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"rock":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"ghost":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"dragon":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"dark":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"steel":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501],"fairy":[1,4,7,152,155,158,252,255,258,387,390,393,495,498,501]}};
    // 团战首领强度修正 RAID.BOSS.ADJ
    var REC_RAID_ADJ = {"1":0.88,"19":0.9,"23":0.83,"24":0.86,"29":0.79,"30":0.84,"31":0.77,"32":0.79,"33":0.79,"34":0.79,"39":0.88,"40":0.89,"43":0.73,"44":0.82,"45":0.89,"56":0.83,"57":0.9,"66":0.74,"67":0.73,"68":0.88,"73":0.84,"80":0.89,"83":0.87,"84":0.87,"86":0.81,"88":0.66,"89":0.85,"96":0.74,"97":0.77,"103":0.86,"107":0.84,"108":0.78,"115":0.76,"118":0.92,"122":0.88,"128":0.83,"130":0.94,"133":0.83,"143":0.84,"147":0.88,"161":0.71,"162":0.87,"185":0.68,"199":0.89,"206":0.8,"209":0.83,"210":0.85,"211":0.86,"216":0.84,"217":0.71,"218":0.83,"220":0.86,"221":0.84,"224":0.85,"230":0.74,"236":0.88,"241":0.78,"261":0.76,"262":0.89,"287":0.76,"288":0.9,"289":0.76,"294":0.92,"295":0.89,"296":0.79,"297":0.87,"300":0.84,"302":0.81,"327":0.92,"328":0.74,"335":0.89,"338":0.83,"348":0.92,"355":0.84,"356":0.79,"363":0.89,"371":0.91,"372":0.95,"374":0.91,"375":0.93,"393":0.82,"394":0.86,"395":0.88,"398":0.84,"399":0.84,"438":0.86,"442":0.93,"452":0.88,"463":0.88,"473":0.89,"477":0.83,"499":0.9,"506":0.88,"507":0.94,"517":0.86,"518":0.91,"554":0.79,"559":0.81,"562":0.78,"563":0.86,"590":0.93,"607":0.73,"608":0.84,"609":0.89,"610":0.89,"618":0.92,"621":0.69,"622":0.79,"626":0.78,"628":0.85,"674":0.95,"690":0.65,"691":0.93,"692":0.92,"696":0.78,"697":0.84,"708":0.81,"709":0.81};
    var REC_RAID_BOSS_CFG = {"HP":3.3,"POWER":0.7,"BST_REF":500,"HP_EXP":1.8,"POWER_EXP":1,"ADJ":{"1":0.88,"19":0.9,"23":0.83,"24":0.86,"29":0.79,"30":0.84,"31":0.77,"32":0.79,"33":0.79,"34":0.79,"39":0.88,"40":0.89,"43":0.73,"44":0.82,"45":0.89,"56":0.83,"57":0.9,"66":0.74,"67":0.73,"68":0.88,"73":0.84,"80":0.89,"83":0.87,"84":0.87,"86":0.81,"88":0.66,"89":0.85,"96":0.74,"97":0.77,"103":0.86,"107":0.84,"108":0.78,"115":0.76,"118":0.92,"122":0.88,"128":0.83,"130":0.94,"133":0.83,"143":0.84,"147":0.88,"161":0.71,"162":0.87,"185":0.68,"199":0.89,"206":0.8,"209":0.83,"210":0.85,"211":0.86,"216":0.84,"217":0.71,"218":0.83,"220":0.86,"221":0.84,"224":0.85,"230":0.74,"236":0.88,"241":0.78,"261":0.76,"262":0.89,"287":0.76,"288":0.9,"289":0.76,"294":0.92,"295":0.89,"296":0.79,"297":0.87,"300":0.84,"302":0.81,"327":0.92,"328":0.74,"335":0.89,"338":0.83,"348":0.92,"355":0.84,"356":0.79,"363":0.89,"371":0.91,"372":0.95,"374":0.91,"375":0.93,"393":0.82,"394":0.86,"395":0.88,"398":0.84,"399":0.84,"438":0.86,"442":0.93,"452":0.88,"463":0.88,"473":0.89,"477":0.83,"499":0.9,"506":0.88,"507":0.94,"517":0.86,"518":0.91,"554":0.79,"559":0.81,"562":0.78,"563":0.86,"590":0.93,"607":0.73,"608":0.84,"609":0.89,"610":0.89,"618":0.92,"621":0.69,"622":0.79,"626":0.78,"628":0.85,"674":0.95,"690":0.65,"691":0.93,"692":0.92,"696":0.78,"697":0.84,"708":0.81,"709":0.81}};
    // 宝可方块首领轮换池（side_modes.bloc_boss_ids / config.BLOC_BOSS.BOSSES）
    var REC_BLOC_BOSSES = [143,217,463,631,317,89,518,321,71,450,306,604,473,297,214,279];
    // 地下通道主题：key 中文名 属性列表
    // 地下通道主题：key 中文名 属性列表（游戏 2026-12 更新后由 6 个扩到 12 个：新增繁茂/工业/冰封/骨冢/藏身处/陨石）
    var REC_UG_THEMES = [
        ["flooded", "水淹", ["water", "grass", "electric"]],
        ["volcanic", "火山", ["fire", "rock", "ground"]],
        ["crystal", "水晶", ["ice", "psychic", "steel"]],
        ["dark", "幽暗", ["ghost", "dark", "poison"]],
        ["ancient", "远古", ["dragon", "fighting", "fairy"]],
        ["galleries", "坑道", ["normal", "bug", "flying"]],
        ["lush", "繁茂", ["grass", "bug", "fairy"]],
        ["industrial", "工业", ["electric", "steel", "poison"]],
        ["frozen", "冰封", ["ice", "water", "flying"]],
        ["ossuary", "骨冢", ["ghost", "ground", "rock"]],
        ["hideout", "藏身处", ["fighting", "dark", "normal"]],
        ["meteor", "陨石", ["dragon", "fire", "psychic"]]
    ];
    // 对战塔开拓头脑：floor 名称（每 10 层一位）
    var REC_TOWER_BRAINS = [[10,"Anabel"],[20,"Noland"],[30,"Greta"],[40,"Tucker"],[50,"Lucy"],[60,"Spenser"],[70,"Brandon"],[80,"桄榔"],[90,"捩木"],[100,"大丽"],[110,"石兰"],[120,"青葙"],[130,"北尚"],[140,"南厦"],[150,"夜妮"],[160,"昼珠"],[170,"夕丝"],[180,"朝蜜"]]
    // 糖果工厂进度：value 标签 敌方池上限（0=多进度混合 721）
    var REC_CANDY_PROG = [['mixed','多进度混合',0],['hoenn','丰缘 #386',386],['sinnoh','神奥 #493',493],['unova','合众 #649',649],['kalos','卡洛斯 #721',721]];
    // ----------------------------------------------------------------
    // 各模式参数默认值与归一化（对应参考站 getDefaultModeConfig / sanitizeModeConfig）
    // ----------------------------------------------------------------
    var REC_OPT_DEFAULT = {
        gauntletKind: 'pre_gym', gauntletRegion: 'auto',
        leagueRegion: 'auto', leagueTier: 1,
        legendKey: '150:150', legendEliteKey: '487:487', legendEliteTier: 1,
        raidSub: 'shiny', raidType: 'water', raidBoss: 0,
        megaSub: 'mega_zone', megaZoneKey: 'auto', megaTier: 'auto', megaChapterKey: 'slowbronite:70801',
        candyType: 'auto', candyProgress: 'auto', candyDay: 'current', candyMaxFloor: 500,
        towerSub: 'single', towerFloor: 250, towerTheme1: 'dragon', towerTheme2: 'ice', towerWeek: 'current', towerMaxFloor: 500,
        ugSlot: 1, ugTheme: 'galleries', ugStart: 'auto', ugMax: 1000, ugNight: false, ugArceus: true,
        blocBoss: 'auto', blocTaste: 'auto',
        progRegion: 'auto', progStarter: 1, progStyle: 'f2p', progDepth: 'standard', progPost: true
    };
    var REC_GAUNTLET_KINDS = [
        ['pre_gym', '馆前直连（道馆内部训练家+馆主）'],
        ['joint', '长途 + 馆前联合'],
        ['road', '道路最长无回血段'],
        ['league_unhealed', '联盟无回血连战'],
        ['league_healed', '联盟有回血连战']
    ];
    var REC_ROMAN = ['I', 'II', 'III', 'IV', 'V'];
    var REC_WEATHER_LABEL = {
        rain: '下雨', storm: '暴雨', gale: '大风', snow: '下雪', blizzard: '暴风雪',
        sun: '晴天', fog: '雾', sand: '沙暴', clear: '晴朗'
    };
    var REC_BLOC_TASTE_LABEL = {
        all: '周末多彩日（5 彩虹上限）', atk: '辣味（+物攻）', def: '酸味（+物防）',
        spa: '涩味（+特攻）', spd: '苦味（+特防）', spe: '甜味（+速度）'
    };
    // 配队推荐子参数版本：2 起默认自动读取今日真实数据（旧版保存的手动默认值一次性迁移）
    var REC_OPT_MIGRATE = 2;

    function recClampInt(v, lo, hi, def) {
        var n = parseInt(String(v == null ? '' : v), 10);
        if (!isFinite(n)) n = def;
        n = Math.floor(n);
        if (n < lo) n = lo;
        if (n > hi) n = hi;
        return n;
    }
    function recTypeIdx(key) { return REC_TYPES_EN.indexOf(String(key == null ? '' : key)); }
    function recTypeKeyOk(key) { return recTypeIdx(key) >= 0; }
    function recRegionInfo(key) {
        var s = String(key == null ? '' : key);
        for (var i = 0; i < REC_REGION_LIST.length; i++) if (REC_REGION_LIST[i].k === s) return REC_REGION_LIST[i];
        return null;
    }
    function recLegendRow(row) {
        var parts = String(row[0]).split(':');
        var flags = +row[2] || 0;
        return {
            key: row[0], zoneId: +parts[0] || 0, foeId: +parts[1] || 0, region: row[1],
            isRoam: !!(flags & 1), hasChroma: !!(flags & 2), hasElite: !!(flags & 4),
            hasAura: !!(flags & 8), desc: row[3]
        };
    }
    function recLegendInfo(key) {
        var s = String(key == null ? '' : key);
        if (!s) return null;
        for (var i = 0; i < REC_LEGENDS.length; i++) {
            if (REC_LEGENDS[i][0] === s) return recLegendRow(REC_LEGENDS[i]);
        }
        var tail = s.indexOf(':') >= 0 ? s.slice(s.lastIndexOf(':') + 1) : s;
        var foe = parseInt(tail, 10);
        if (isFinite(foe) && foe > 0) {
            for (var j = 0; j < REC_LEGENDS.length; j++) {
                if (parseInt(String(REC_LEGENDS[j][0]).split(':')[1], 10) === foe) return recLegendRow(REC_LEGENDS[j]);
            }
        }
        return null;
    }
    // 按传说区域 id（EventTeam 的 key = "zone:<区域id>"）反查传说目标；同一区域可能有多种形态，优先按对手物种与是否需要精英模板匹配
    function recLegendByZone(zoneId, foeId, needElite) {
        var zid = parseInt(zoneId, 10);
        var fid = parseInt(foeId, 10);
        if (!isFinite(zid) || zid <= 0) return null;
        var first = null, firstElite = null, exact = null, exactElite = null;
        for (var i = 0; i < REC_LEGENDS.length; i++) {
            var r = recLegendRow(REC_LEGENDS[i]);
            if (r.zoneId !== zid) continue;
            if (!first) first = r;
            if (r.hasElite && !firstElite) firstElite = r;
            if (isFinite(fid) && fid > 0 && r.foeId === fid) {
                if (!exact) exact = r;
                if (r.hasElite && !exactElite) exactElite = r;
            }
        }
        if (needElite) return exactElite || firstElite || null;
        return exact || exactElite || first || firstElite || null;
    }
    function recMegaZoneRowByZone(zoneId) {
        var zid = parseInt(zoneId, 10);
        if (!isFinite(zid) || zid <= 0) return null;
        for (var i = 0; i < REC_MEGA_ZONES.length; i++) {
            var row = REC_MEGA_ZONES[i], parts = String(row[0]).split(':');
            if (parseInt(parts[0], 10) === zid || parseInt(row[1], 10) === zid) return row;
        }
        return null;
    }
    function recMegaBossName(megaId) {
        var info = recMegaZoneInfo(megaId);
        return info ? recMonName(info.speciesId) : ('#' + megaId);
    }
    function recMegaZoneInfo(key) {
        var s = String(key == null ? '' : key);
        for (var i = 0; i < REC_MEGA_ZONES.length; i++) {
            var row = REC_MEGA_ZONES[i], parts = String(row[0]).split(':');
            if (row[0] === s || (parts[1] === s) || (parts[0] === s)) {
                var megaId = +row[1] || 0;
                return {
                    key: row[0], zoneId: +parts[0] || 0, foeId: +parts[1] || 0, megaId: megaId,
                    speciesId: Math.floor((megaId - 70000) / 10), region: row[2],
                    hasChroma: !!(+row[3] & 1), desc: row[4]
                };
            }
        }
        return null;
    }
    function recMegaChapterInfo(key) {
        var s = String(key == null ? '' : key);
        if (!s) return null;
        var num = /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
        for (var i = 0; i < REC_MEGA_CHAPTERS.length; i++) {
            var row = REC_MEGA_CHAPTERS[i], head = String(row[0]).split(':')[0], mega = +row[1] || 0;
            if (row[0] === s || head === s ||
                (isFinite(num) && mega > 0 && (num === mega || num === 9000000 + mega))) {
                return {
                    key: row[0], megaId: mega, speciesId: Math.floor((mega - 70000) / 10),
                    name: row[2], region: row[3], chapterZh: row[4], at: row[5],
                    when: row[6] || '', shiny: !!row[7]
                };
            }
        }
        return null;
    }
    // 道路天气超级战（游戏内「超级团体战：<地点>」/ MegaChapters）在 LegendZones 里的区域 id = 9000000 + megaId；
    // 游戏点击 [data-lz-team] 时 EventTeam.open 的 key 是 "zone:<9000000+megaId>"（如 zone:90070801）
    function recMegaChapterByZone(zoneId) {
        var zid = parseInt(zoneId, 10);
        if (!isFinite(zid) || zid <= 0) return null;
        // 优先读游戏实时 MegaChapters.zone(id)（未来若区域 id 规则调整也能跟上）
        try {
            var mcMod = sealMod && sealMod.MegaChapters;
            var z = mcMod && typeof mcMod.zone === 'function' ? mcMod.zone(zid) : null;
            if (z && z.mch) {
                var gi = recMegaChapterInfo(String(z.mch));
                if (gi) return gi;
            }
        } catch (e) { /* ignore */ }
        // 兜底：静态表按 zoneId = 9000000 + megaId（也兼容直接传 megaId 如 70801）
        for (var i = 0; i < REC_MEGA_CHAPTERS.length; i++) {
            var row = REC_MEGA_CHAPTERS[i], mega = +row[1] || 0;
            if (mega > 0 && (zid === 9000000 + mega || zid === mega)) return recMegaChapterInfo(row[0]);
        }
        return null;
    }
    function recCandyProgInfo(v) {
        var s = String(v == null ? '' : v);
        for (var i = 0; i < REC_CANDY_PROG.length; i++) if (REC_CANDY_PROG[i][0] === s) return REC_CANDY_PROG[i];
        return null;
    }
    // 游戏运行时地下通道主题表（CONFIG.UNDERGROUND.THEMES）：后续版本再新增主题也能读到 key / 属性
    function recUgGameThemes() {
        try {
            var l = sealMod && sealMod.CONFIG && sealMod.CONFIG.UNDERGROUND && sealMod.CONFIG.UNDERGROUND.THEMES;
            if (Array.isArray(l) && l.length) return l;
        } catch (e) { /* ignore */ }
        return null;
    }
    // 主题解析：优先用游戏实时主题表（属性以游戏为准），中文名优先取内置表；未知新主题也不会被当成默认坑道
    function recUgThemeInfo(key) {
        var s = String(key == null ? '' : key);
        if (!s) return null;
        var zh = null;
        for (var i = 0; i < REC_UG_THEMES.length; i++) if (REC_UG_THEMES[i][0] === s) { zh = REC_UG_THEMES[i]; break; }
        var gl = recUgGameThemes();
        if (gl) {
            for (var j = 0; j < gl.length; j++) {
                var g = gl[j];
                if (g && String(g.key) === s) {
                    var types = (Array.isArray(g.types) && g.types.length) ? g.types.slice() : (zh ? zh[2].slice() : []);
                    return [s, zh ? zh[1] : String(g.name || s), types];
                }
            }
        }
        return zh;
    }
    function recRaidBossList(sub, typeKey) {
        var box = REC_RAID_BOSSES[sub === 'fete15' ? 'fete15' : 'shiny'] || {};
        return (box[typeKey] || []).slice();
    }
    function recRaidDefaultBoss(list) {
        if (!list || !list.length) return 0;
        var sorted = list.slice().sort(function (a, b) {
            var sa = recSpecies(a), sb = recSpecies(b);
            return ((sb ? sb.bst : 0) - (sa ? sa.bst : 0)) || (a - b);
        });
        return sorted[Math.floor(sorted.length * 0.35)] || sorted[0];
    }
    function recTowerBrain(floor) {
        var F = +floor || 0;
        for (var i = 0; i < REC_TOWER_BRAINS.length; i++) if (REC_TOWER_BRAINS[i][0] === F) return REC_TOWER_BRAINS[i][1];
        return '';
    }
    function recParisDateKey(tsMs) {
        try {
            return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(tsMs == null ? Date.now() : tsMs));
        } catch (e) {
            var d = new Date(tsMs == null ? Date.now() : tsMs);
            return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        }
    }
    // 今日日期键：优先与游戏 Raids.dateKey() 一致（游戏时间 + 巴黎时区），否则按巴黎日期
    function recGameTodayKey() {
        try {
            var k = (sealMod && sealMod.Raids && typeof sealMod.Raids.dateKey === 'function') ? sealMod.Raids.dateKey() : '';
            if (/^\d{4}-\d{2}-\d{2}$/.test(String(k || ''))) return String(k);
        } catch (e) { /* ignore */ }
        return recParisDateKey();
    }
    // 与参考站 utils.js 完全一致的 FNV-1a 32 位 + Park-Miller（16807）
    function recFnv1a32(str) {
        var s = String(str == null ? '' : str), h = 2166136261;
        for (var i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul ? Math.imul(h, 16777619) : ((h * 16777619) | 0);
        }
        return h >>> 0;
    }
    function recParkMiller(seed) {
        var s = Math.trunc(Number(seed) || 0) % 2147483647;
        if (s <= 0) s += 2147483646;
        return function () { s = (s * 16807) % 2147483647; return s / 2147483647; };
    }
    // 每日数据（与游戏同源）：DayFile（.../day/{巴黎日期}.json）同时提供
    //   candy:{day,type}、bloc:{day,boss,taste}、mega:{week,boss}、megaNext:{week,boss}、raids.days[今日]（各地区团战 Boss）
    // 游戏线上 CandyRun.today() / BlocBoss.today() 只在 localhost 等本地模式返回数据，线上返回 null；
    // 真实数据来自游戏自己的 DayFile（内存 DayFile.file / localStorage['pokecatch.dayfile']）或本脚本代拉的在线 DayFile。
    var REC_DAYFILE_URL = 'https://qglircqqrtgdvxawisoz.supabase.co/storage/v1/object/public/day/';
    var REC_DAILY_CACHE_KEY = 'pc.daily.v1';
    function recBlocTasteOk(t) { return /^(all|atk|def|spa|spd|spe)$/.test(String(t || '')); }
    function recReadJsonStore(key) {
        try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
    }
    function recMegaRowOk(m) {
        return !!(m && typeof m === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(m.week || '')) && recMegaZoneInfo(m.boss));
    }
    function recExtractDayFile(obj, key) {
        var out = { candy: null, bloc: null, mega: null, megaNext: null, raidsToday: null };
        if (!obj || typeof obj !== 'object') return out;
        var day = String(obj.day || '');
        if (key && day && day !== key) return out;
        var c = obj.candy;
        if (c && typeof c === 'object' && recTypeKeyOk(c.type) && (!c.day || !key || String(c.day) === key)) out.candy = { type: c.type };
        else if (recTypeKeyOk(obj.candyType) && (!day || !key || day === key)) out.candy = { type: obj.candyType };
        var b = obj.bloc;
        if (b && typeof b === 'object' && REC_BLOC_BOSSES.indexOf(+b.boss) >= 0 && recBlocTasteOk(b.taste) && (!b.day || !key || String(b.day) === key)) {
            out.bloc = { boss: +b.boss, taste: String(b.taste) };
        }
        if (recMegaRowOk(obj.mega)) out.mega = { week: String(obj.mega.week), boss: +obj.mega.boss };
        if (recMegaRowOk(obj.megaNext)) out.megaNext = { week: String(obj.megaNext.week), boss: +obj.megaNext.boss };
        var rd = obj.raids && obj.raids.days;
        if (rd && typeof rd === 'object') {
            var dk = key || day;
            var map = dk && rd[dk] && typeof rd[dk] === 'object' ? rd[dk] : null;
            if (map) {
                var clean = {};
                REC_REGION_LIST.forEach(function (rg) {
                    var v = map[rg.k];
                    if (v != null && isFinite(+v) && +v > 0) clean[rg.k] = Math.floor(+v);
                });
                if (Object.keys(clean).length) out.raidsToday = clean;
            }
        }
        return out;
    }
    function recParisWeekdayOfKey(k) { return new Date(String(k || '') + 'T12:00:00Z').getUTCDay(); }
    function recDateAddDays(k, n) { return new Date(Date.parse(String(k) + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
    // 与游戏 MegaRaid.weekKey 一致：最近一个周二（巴黎日期）
    function recMegaWeekKey(key) {
        var d = recParisWeekdayOfKey(key);
        return recDateAddDays(key, -((d - 2 + 7) % 7));
    }
    function recRuntimeDaily(key) {
        var out = { candy: null, bloc: null, file: null, fileSrc: '' };
        // 1) 游戏模块内存中的当日 DayFile（线上实际来源；DayFile.file 为原始 DayFile JSON）
        try {
            var df = sealMod && sealMod.DayFile;
            var f = df && df.file;
            if (f && typeof f === 'object' && String(f.day || '') === key) {
                out.file = recExtractDayFile(f, key);
                out.fileSrc = '游戏每日数据';
            }
        } catch (e) { /* ignore */ }
        // 2) 本地 / 开发模式接口（线上 today() 返回 null，仅 localhost 或 ?dayfile=local 时可用）
        try {
            var cr = sealMod && sealMod.CandyRun;
            if (cr && typeof cr.today === 'function') {
                var t = cr.today();
                if (t && typeof t === 'object' && recTypeKeyOk(t.type) && t.day && String(t.day) === key) out.candy = { type: t.type, day: key, src: '游戏接口' };
            }
        } catch (e) { /* ignore */ }
        try {
            var bb = sealMod && sealMod.BlocBoss;
            if (bb && typeof bb.today === 'function') {
                var b = bb.today();
                if (b && typeof b === 'object' && b.day && String(b.day) === key && REC_BLOC_BOSSES.indexOf(+b.boss) >= 0 && recBlocTasteOk(b.taste)) {
                    out.bloc = { bossId: +b.boss, taste: String(b.taste), day: key, src: '游戏接口' };
                }
            }
        } catch (e) { /* ignore */ }
        // 3) 游戏模块里保存的今日进行中 / 最近记录（CandyRun.run() / BlocBoss.last()，对应 S.candy.run / S.bloc.last）
        try {
            var cr2 = sealMod && sealMod.CandyRun;
            if (!out.candy && cr2 && typeof cr2.run === 'function') {
                var run = cr2.run();
                if (run && recTypeKeyOk(run.type) && run.day && String(run.day) === key) out.candy = { type: run.type, day: key, src: '游戏进行中记录' };
            }
        } catch (e) { /* ignore */ }
        try {
            var bb2 = sealMod && sealMod.BlocBoss;
            if (!out.bloc && bb2 && typeof bb2.last === 'function') {
                var last = bb2.last();
                if (last && String(last.day || '') === key && REC_BLOC_BOSSES.indexOf(+last.boss) >= 0 && recBlocTasteOk(last.taste)) {
                    out.bloc = { bossId: +last.boss, taste: String(last.taste), day: key, src: '游戏最近记录' };
                }
            }
        } catch (e) { /* ignore */ }
        if (out.file) {
            var fs = out.fileSrc;
            if (!out.candy && out.file.candy) out.candy = { type: out.file.candy.type, day: key, src: fs };
            if (!out.bloc && out.file.bloc) out.bloc = { bossId: out.file.bloc.boss, taste: out.file.bloc.taste, day: key, src: fs };
        }
        return out;
    }
    function recLocalDaily(key) {
        var res = { candy: null, bloc: null, mega: null, megaNext: null, raidsToday: null, raidsSrc: '' };
        var stores = [
            ['pokecatch.dayfile', '游戏缓存'],
            ['pokecatch_web_dayfile_v1', '在线缓存'],
            [REC_DAILY_CACHE_KEY, '在线数据']
        ];
        for (var i = 0; i < stores.length; i++) {
            var obj = recReadJsonStore(stores[i][0]);
            if (!obj || typeof obj !== 'object') continue;
            var o = recExtractDayFile(obj, key);
            var src = stores[i][1];
            if (!res.candy && o.candy) res.candy = { type: o.candy.type, day: key, src: src };
            if (!res.bloc && o.bloc) res.bloc = { bossId: o.bloc.boss, taste: o.bloc.taste, day: key, src: src };
            if (!res.mega && o.mega) res.mega = { week: o.mega.week, boss: o.mega.boss, src: src };
            if (!res.megaNext && o.megaNext) res.megaNext = { week: o.megaNext.week, boss: o.megaNext.boss, src: src };
            if (!res.raidsToday && o.raidsToday) { res.raidsToday = o.raidsToday; res.raidsSrc = src; }
        }
        if (!res.candy) {
            var legacy = recReadJsonStore('pc.candy.dayfile.v1');
            if (legacy && recTypeKeyOk(legacy.type) && String(legacy.day || '') === key) res.candy = { type: legacy.type, day: key, src: '旧缓存' };
        }
        return res;
    }
    // 超级团体战阶数自动：按存档该区域精英进度（MegaRaid.best/capture/nextStep、LegendZones.eliteBest、save.elite）推算下一阶
    function recMegaEliteAuto(zoneId, save) {
        var best = 0, chroma = 0, ns = null, capDone = false;
        try {
            var mr = sealMod && sealMod.MegaRaid;
            if (mr) {
                if (typeof mr.best === 'function') best = Math.max(0, +mr.best(zoneId) || 0);
                if (typeof mr.capture === 'function') chroma = +mr.capture(zoneId) || 0;
                if (typeof mr.capDone === 'function') capDone = !!mr.capDone(zoneId);
                if (typeof mr.nextStep === 'function') ns = +mr.nextStep(zoneId);
            }
            var lz = sealMod && sealMod.LegendZones;
            if (lz) {
                if (typeof lz.eliteBest === 'function') best = Math.max(best, +lz.eliteBest(zoneId) || 0);
                if (typeof lz.chromaStage === 'function' && !chroma) chroma = +lz.chromaStage(zoneId) || 0;
            }
        } catch (e) { /* ignore */ }
        try {
            var el = save && save.elite && save.elite[zoneId];
            if (el && typeof el === 'object') {
                var t = (el.r && el.r.t != null) ? +el.r.t : (el.t != null ? +el.t : 0);
                if (isFinite(t) && t > best) best = Math.floor(t);
            }
        } catch (e) { /* ignore */ }
        var tier = 1, how = '';
        if (best >= 5) {
            if (chroma === 2) { tier = 6; how = '已击败 精英 V，可尝试 ✦ 异色捕获 → ✦ 阶'; }
            else { tier = 5; how = '已击败 精英 V' + (chroma === 3 ? '（已捕获 ✦）' : '（等待 ✦ 捕获 / 已通关）') + ' → 沿用 V 阶'; }
        } else if (best >= 1) {
            tier = best + 1;
            how = '存档该区域已击败 精英 ' + REC_ROMAN[best - 1] + ' → 下一阶 精英 ' + REC_ROMAN[tier - 1];
        } else {
            tier = 1; how = '未读取到该区域精英进度 → I 阶';
        }
        if (ns != null && ns >= 1 && ns <= 6 && (best < 5 || ns === 6)) {
            tier = ns;
            if (ns === 6) how = '已击败 精英 V，可尝试 ✦ 异色捕获 → ✦ 阶';
            else how = '存档该区域已击败 精英 ' + REC_ROMAN[Math.max(0, ns - 2)] + ' → 下一阶 精英 ' + REC_ROMAN[ns - 1];
        }
        return { best: best, tier: tier, how: how, chroma: chroma, capDone: capDone };
    }
    // 超级团体战自动目标：周二取本周 Boss；非周二取下一周二预告 Boss（游戏界面在非周二展示的正是这个预告）
    function recMegaAutoTarget(daily, save, key) {
        var todayKey = key || recGameTodayKey();
        var isTue = recParisWeekdayOfKey(todayKey) === 2;
        var wk = recMegaWeekKey(todayKey);
        var nextWk = recDateAddDays(wk, 7);
        var targetWeek = isTue ? wk : nextWk;
        var boss = 0, src = '', week = targetWeek, when = isTue ? 'today' : 'next';
        var mRow = (daily && daily.mega) ? daily.mega : null;
        var nRow = (daily && daily.megaNext) ? daily.megaNext : null;
        // 1) 游戏接口
        try {
            var mr = sealMod && sealMod.MegaRaid;
            if (mr) {
                if (!isTue && typeof mr.next === 'function') {
                    var nx = mr.next();
                    if (nx && String(nx.week || '') === nextWk && recMegaZoneInfo(nx.boss)) {
                        boss = +nx.boss;
                        src = '游戏接口 MegaRaid.next()（下周二 ' + nextWk + ' 预告）';
                    }
                }
                if (!boss && isTue && typeof mr.week === 'function') {
                    var w = mr.week();
                    if (w && String(w.week || '') === wk && recMegaZoneInfo(w.boss)) { boss = +w.boss; src = '游戏接口（本周 Boss）'; }
                }
                if (!boss && isTue && typeof mr.boss === 'function') {
                    var cb = mr.boss();
                    if (cb && recMegaZoneInfo(cb)) { boss = +cb; src = '游戏接口（本周 Boss）'; }
                }
            }
        } catch (e) { /* ignore */ }
        // 2) DayFile（今日数据）
        if (!boss && isTue) {
            if (mRow && String(mRow.week || '') === wk && recMegaZoneInfo(mRow.boss)) { boss = +mRow.boss; src = '每日数据（' + (mRow.src || '每日数据') + ' · 本周 ' + wk + '）'; }
            else if (nRow && String(nRow.week || '') === wk && recMegaZoneInfo(nRow.boss)) { boss = +nRow.boss; src = '每日数据（' + (nRow.src || '每日数据') + ' · 本周 ' + wk + '）'; }
        }
        if (!boss && !isTue) {
            if (nRow && String(nRow.week || '') === nextWk && recMegaZoneInfo(nRow.boss)) { boss = +nRow.boss; src = '每日数据（' + (nRow.src || '每日数据') + ' · 下周二 ' + nextWk + ' 预告）'; }
        }
        // 3) 非周二且没有下周预告：回退本周（已结束）Boss
        if (!boss && !isTue && mRow && recMegaZoneInfo(mRow.boss)) {
            boss = +mRow.boss; week = String(mRow.week || wk); when = 'last';
            src = '每日数据（' + (mRow.src || '每日数据') + ' · 本周 ' + week + ' 已结束）';
        }
        var fallback = false;
        if (!boss) { boss = 71501; week = targetWeek; fallback = true; src = '未读取到团战数据，使用默认'; }
        var info = recMegaZoneInfo(boss) || recMegaZoneInfo(71501);
        var zoneId = info ? (info.zoneId || +String(info.key).split(':')[0]) : boss;
        var el = recMegaEliteAuto(zoneId, save);
        var tier = el.tier;
        if (tier === 6 && info && !info.hasChroma) tier = 5;
        return {
            key: info ? info.key : '71501:71501', bossId: boss, speciesId: info ? info.speciesId : 150, zoneId: zoneId,
            week: week, targetWeek: targetWeek, when: when, isTue: isTue, fallback: fallback,
            source: src, tier: tier, tierHow: el.how, best: el.best, hasChroma: !!(info && info.hasChroma),
            curWeekBoss: mRow ? +mRow.boss : 0, nextWeekBoss: nRow ? +nRow.boss : 0,
            nextWeekKey: nextWk, weekKey: wk
        };
    }
    function recDailyInfo(save) {
        var key = recGameTodayKey();
        var out = { todayKey: key, candy: null, bloc: null, mega: null, megaNext: null, raidsToday: null, raidsSrc: '' };
        var rt = recRuntimeDaily(key);
        var loc = recLocalDaily(key);
        if (rt.candy) out.candy = rt.candy; else if (loc.candy) out.candy = loc.candy;
        if (rt.bloc) out.bloc = rt.bloc; else if (loc.bloc) out.bloc = loc.bloc;
        var f = rt.file || null, fs = rt.fileSrc || '游戏每日数据';
        if (f && f.candy && !out.candy) out.candy = { type: f.candy.type, day: key, src: fs };
        if (f && f.bloc && !out.bloc) out.bloc = { bossId: f.bloc.boss, taste: f.bloc.taste, day: key, src: fs };
        if (out.candy && !out.candy.day) out.candy.day = key;
        if (out.bloc && !out.bloc.day) out.bloc.day = key;
        if (f && f.mega) out.mega = { week: f.mega.week, boss: f.mega.boss, src: fs };
        else if (loc.mega) out.mega = loc.mega;
        if (f && f.megaNext) out.megaNext = { week: f.megaNext.week, boss: f.megaNext.boss, src: fs };
        else if (loc.megaNext) out.megaNext = loc.megaNext;
        if (f && f.raidsToday) { out.raidsToday = f.raidsToday; out.raidsSrc = fs; }
        else if (loc.raidsToday) { out.raidsToday = loc.raidsToday; out.raidsSrc = loc.raidsSrc; }
        if (save && typeof save === 'object') {
            if (!out.candy) {
                var cy = (save.candy && typeof save.candy === 'object') ? save.candy : null;
                if (cy) {
                    var rows = [[cy.run, 'candy.run'], [cy.last, 'candy.last']];
                    for (var ri = 0; ri < rows.length; ri++) {
                        var row = rows[ri][0];
                        if (row && recTypeKeyOk(row.type) && row.day && String(row.day) === key) {
                            out.candy = { type: row.type, day: key, src: '存档今日记录' };
                            break;
                        }
                    }
                }
            }
            if (!out.bloc) {
                var bl = (save.bloc && typeof save.bloc === 'object') ? save.bloc : null;
                var blLast = (bl && bl.last && typeof bl.last === 'object') ? bl.last : null;
                if (blLast && blLast.day && String(blLast.day) === key && REC_BLOC_BOSSES.indexOf(+blLast.boss) >= 0 && recBlocTasteOk(blLast.taste)) {
                    out.bloc = { bossId: +blLast.boss, taste: String(blLast.taste), day: key, src: '存档今日记录' };
                }
            }
        }
        out.megaAuto = recMegaAutoTarget(out, save, key);
        return out;
    }
    // 对战塔本周种子日期键（ISO 周一 00:00 UTC）
    function recTowerWeekKey(tsMs) {
        var d = new Date(tsMs == null ? Date.now() : tsMs);
        var diff = (d.getUTCDay() + 6) % 7;
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff)).toISOString().slice(0, 10);
    }
    // 与参考站 resolveTowerWeekThemes / 游戏 Tower Ze() 一致：按周种子与层数区间推算双属性主题
    function recTowerWeekThemes(floor, weekKey) {
        var tf = 10, f0 = Math.max(1, Math.floor(Number(floor) || 1)) - 1;
        var pairs = REC_TYPES_EN.length / 2;
        var cycle = Math.floor(f0 / (tf * pairs));
        var rng = recParkMiller(recFnv1a32(String(weekKey || recTowerWeekKey()) + '|' + cycle));
        var arr = REC_TYPES_EN.slice();
        for (var i = arr.length - 1; i > 0; i--) {
            var j = Math.floor(rng() * (i + 1));
            var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        }
        var pairIdx = Math.floor((f0 % (tf * pairs)) / tf);
        return [arr[2 * pairIdx], arr[2 * pairIdx + 1]];
    }
    var recDailyFetchState = { key: '', at: 0, busy: false, gameKey: '' };
    function recDayFileBase() {
        try {
            var base = sealMod && sealMod.CONFIG && sealMod.CONFIG.DAY_FILE && sealMod.CONFIG.DAY_FILE.URL;
            if (base) return String(base).replace(/\/?$/, '/');
        } catch (e) { /* ignore */ }
        return REC_DAYFILE_URL;
    }
    // 拉取今日完整 DayFile（同文件含 candy / bloc / mega / megaNext / raids），成功后写自有缓存并刷新相关面板
    var recDailyModeNeedsFile = { candy: 1, bloc: 1, mega_raid: 1, raid: 1 };
    function recMaybeFetchDaily() {
        var key = recGameTodayKey();
        var loc = recLocalDaily(key);
        var complete = !!(loc.candy && loc.bloc && (loc.mega || loc.megaNext) && loc.raidsToday);
        var ownRaw = recReadJsonStore(REC_DAILY_CACHE_KEY);
        var ownFresh = !!(ownRaw && String(ownRaw.day || '') === key && (Date.now() - (+ownRaw.at || 0) < 10 * 60 * 1000));
        // 让游戏自己去拉 DayFile（拿到后会写进 pokecatch.dayfile，同时更新 DayFile.file）
        try {
            var df = sealMod && sealMod.DayFile;
            if (df && typeof df.get === 'function' && !(typeof df.fresh === 'function' && df.fresh()) && recDailyFetchState.gameKey !== key) {
                recDailyFetchState.gameKey = key;
                Promise.resolve(df.get()).then(function (f) {
                    if (f && typeof f === 'object') {
                        recDailyFetchState.key = ''; recDailyFetchState.at = 0;
                        if (typeof ui !== 'undefined' && ui && state.recMode && recDailyModeNeedsFile[state.recMode] && activeTab === 'team') renderTeam();
                    }
                }, function () { /* ignore */ });
            }
        } catch (e) { /* ignore */ }
        if (complete || ownFresh) return;
        if (typeof fetch !== 'function') return;
        var now = Date.now();
        if (recDailyFetchState.busy) return;
        if (recDailyFetchState.key === key && now - recDailyFetchState.at < 60000) return;
        recDailyFetchState.key = key; recDailyFetchState.at = now; recDailyFetchState.busy = true;
        try {
            fetch(recDayFileBase() + key + '.json', { cache: 'no-store' }).then(function (r) {
                return (r && r.ok) ? r.json() : null;
            }).then(function (data) {
                recDailyFetchState.busy = false;
                if (!data || typeof data !== 'object') { recDailyFetchState.at = Date.now(); return; }
                var day = String(data.day || '');
                if (day && day !== key) { recDailyFetchState.at = Date.now(); return; }
                // 整份缓存（含 mega / megaNext / raids），供糖果、方块、超级团体战、团战共用
                var merged = Object.assign({}, data, { day: key, at: Date.now() });
                if (!merged.v) merged.v = 1;
                try { localStorage.setItem(REC_DAILY_CACHE_KEY, JSON.stringify(merged)); } catch (e) { /* ignore */ }
                if (typeof ui !== 'undefined' && ui && state.recMode && recDailyModeNeedsFile[state.recMode] && activeTab === 'team') renderTeam();
            }).catch(function () { recDailyFetchState.busy = false; recDailyFetchState.at = Date.now(); });
        } catch (e) { recDailyFetchState.busy = false; recDailyFetchState.at = Date.now(); }
    }
    // 读取存档自动判断当前目标（地下队伍主题 / 糖果今日属性与进度 / 对战塔记录 / 方块今日首领与口味 / 当前地区与已通关地区）
    function recAutoDetect(save) {
        var d = { hasSave: !!(save && typeof save === 'object'), chapterIdx: -1, region: '', unlocked: 0, badges: [], regionsDone: [],
            under: null, candy: null, tower: null, bloc: null, mega: null };
        if (!d.hasSave) return d;
        var adv = (save.adv && typeof save.adv === 'object') ? save.adv : {};
        if (adv.chapter != null && isFinite(+adv.chapter)) d.chapterIdx = Math.max(0, Math.floor(+adv.chapter));
        if (adv.unlocked != null && isFinite(+adv.unlocked)) d.unlocked = Math.max(0, Math.floor(+adv.unlocked));
        if (Array.isArray(adv.badges)) d.badges = adv.badges.map(String);
        if (d.chapterIdx >= 0 && REC_CHAPTERS[d.chapterIdx]) d.region = REC_CHAPTERS[d.chapterIdx].r || '';
        if (!d.region && adv.league && recRegionInfo(adv.league.reg)) d.region = adv.league.reg;
        if (d.region && !recRegionInfo(d.region)) d.region = '';
        // 已通关地区：与游戏 regionDone 口径一致（解锁进度越过联盟末章，或当前章节已通过联盟末章）
        REC_REGION_LIST.forEach(function (rg) {
            if (d.unlocked > rg.ll || (d.chapterIdx >= 0 && d.chapterIdx > rg.ll)) d.regionsDone.push(rg.k);
        });
        // 地下通道：under.slots[].theme / under.next[bay] → 第 1–4 队
        var under = (save.under && typeof save.under === 'object' && !Array.isArray(save.under)) ? save.under : null;
        if (under) {
            var slots = Array.isArray(under.slots) ? under.slots : [];
            var next = (under.next && typeof under.next === 'object') ? under.next : {};
            // 已解锁编队位数量：与游戏 Underground.slotsMax() 同口径 = max(SLOTS(1) + extra, slots.length)
            var extraN = Math.max(0, Math.min(3, Math.floor(num(under.extra, 0)) || 0));
            var bays = Math.max(1 + extraN, slots.length, 1);
            if (bays > 4) bays = 4;
            var teams = [];
            for (var b = 0; b < 4; b++) {
                var sl = null;
                for (var si = 0; si < slots.length; si++) {
                    if (slots[si] && +(slots[si].bay == null ? -1 : slots[si].bay) === b) { sl = slots[si]; break; }
                }
                var thKey = (sl && sl.theme) ? String(sl.theme) : (next[b] != null ? String(next[b]) : '');
                var th = recUgThemeInfo(thKey);
                teams.push({ bay: b, theme: th ? th[0] : '', label: th ? th[1] : '', types: th ? th[2] : [],
                    occupied: !!sl, fromSlot: !!(sl && sl.theme), locked: b >= bays });
            }
            var best = recClampInt(under.best, 0, 1000, 0);
            var starts = [1];
            [25, 50, 75, 100, 150].forEach(function (f) { if (best >= f) starts.push(f); });
            d.under = { teams: teams, best: best, starts: starts, bays: bays, extra: extraN,
                unlocked: d.badges.indexOf('Forêt') >= 0 || !!under.slots || d.chapterIdx >= 48 };
        }
        // 糖果工厂 / 宝可方块：今日真实数据（游戏接口 / DayFile / 存档今日记录），进度池按已通关地区推断
        var daily = recDailyInfo(save);
        var todayKey = daily.todayKey;
        var cy = (save.candy && typeof save.candy === 'object') ? save.candy : null;
        var todayType = daily.candy ? daily.candy.type : '';
        var todaySrc = daily.candy ? daily.candy.src : '';
        var cProg = '';
        if (d.regionsDone.indexOf('kalos') >= 0) cProg = 'kalos';
        else if (d.regionsDone.indexOf('unova') >= 0) cProg = 'unova';
        else if (d.regionsDone.indexOf('sinnoh') >= 0) cProg = 'sinnoh';
        else if (d.regionsDone.indexOf('hoenn') >= 0) cProg = 'hoenn';
        else if (cy) cProg = 'hoenn'; // 糖果工厂解锁条件即丰缘通关
        var cBest = 0, cRunFloor = 0;
        if (cy) {
            cBest = recClampInt(cy.best, 0, 500, 0);
            if (cy.run && cy.run.floor && (!cy.run.day || String(cy.run.day) === todayKey)) cRunFloor = recClampInt(cy.run.floor, 0, 500, 0);
        }
        d.candy = { todayType: recTypeKeyOk(todayType) ? todayType : '', todaySrc: todaySrc,
            progress: cProg, best: cBest, runFloor: cRunFloor };
        // 对战塔：当前周记录（save.tower.run / best）
        var tw = (save.tower && typeof save.tower === 'object') ? save.tower : null;
        var twk = recTowerWeekKey();
        var tBest = 0, tRun = 0;
        if (tw) {
            var tb = tw.best;
            tBest = (tb && typeof tb === 'object') ? recClampInt(tb.floor, 0, 500, 0) : recClampInt(tb, 0, 500, 0);
            if (tw.run && typeof tw.run === 'object' && String(tw.run.week || '') === twk) tRun = recClampInt(tw.run.floor, 0, 500, 0);
        }
        d.tower = { weekKey: twk, best: tBest, runFloor: tRun, hasRun: tRun > 0 };
        // 宝可方块：今日首领与口味（游戏接口 / DayFile / save.bloc.last 今日记录）
        d.bloc = daily.bloc
            ? { bossId: daily.bloc.bossId, taste: daily.bloc.taste, src: daily.bloc.src, todayKey: todayKey }
            : { bossId: 0, taste: '', src: '未读取到今日数据', todayKey: todayKey };
        d.mega = daily.megaAuto || null;
        d.daily = daily;
        return d;
    }
    function recSanitizeOpts(raw) {
        var d = REC_OPT_DEFAULT, r = (raw && typeof raw === 'object') ? raw : {};
        var o = {};
        var gk = null;
        REC_GAUNTLET_KINDS.forEach(function (k) { if (k[0] === r.gauntletKind) gk = k[0]; });
        o.gauntletKind = gk || d.gauntletKind;
        o.gauntletRegion = r.gauntletRegion === 'auto' ? 'auto' : (recRegionInfo(r.gauntletRegion) ? r.gauntletRegion : d.gauntletRegion);
        o.leagueRegion = r.leagueRegion === 'auto' ? 'auto' : (recRegionInfo(r.leagueRegion) ? r.leagueRegion : d.leagueRegion);
        o.leagueTier = recClampInt(r.leagueTier, 1, 5, d.leagueTier);
        var lg = recLegendInfo(r.legendKey);
        o.legendKey = lg ? lg.key : d.legendKey;
        var el = recLegendInfo(r.legendEliteKey);
        o.legendEliteKey = (el && el.hasElite) ? el.key : d.legendEliteKey;
        var elCur = recLegendInfo(o.legendEliteKey) || recLegendInfo(d.legendEliteKey);
        o.legendEliteTier = recClampInt(r.legendEliteTier, 1, (elCur && elCur.hasChroma) ? 6 : 5, d.legendEliteTier);
        o.raidSub = r.raidSub === 'fete15' ? 'fete15' : 'shiny';
        o.raidType = recTypeKeyOk(r.raidType) ? r.raidType : d.raidType;
        o.raidBoss = recClampInt(r.raidBoss, 0, 999999, 0);
        o.megaSub = r.megaSub === 'mega_chapter' ? 'mega_chapter' : 'mega_zone';
        var mz = recMegaZoneInfo(r.megaZoneKey);
        o.megaZoneKey = String(r.megaZoneKey) === 'auto' ? 'auto' : (mz ? mz.key : d.megaZoneKey);
        var mzCur = (String(o.megaZoneKey) !== 'auto' ? recMegaZoneInfo(o.megaZoneKey) : null) || recMegaZoneInfo(d.megaZoneKey);
        o.megaTier = (r.megaTier == null || String(r.megaTier) === 'auto') ? 'auto' : recClampInt(r.megaTier, 1, (mzCur ? (mzCur.hasChroma ? 6 : 5) : 6), 1);
        var mc = recMegaChapterInfo(r.megaChapterKey);
        o.megaChapterKey = mc ? mc.key : d.megaChapterKey;
        o.candyType = (String(r.candyType) === 'auto' || recTypeKeyOk(r.candyType)) ? String(r.candyType) : d.candyType;
        o.candyProgress = (r.candyProgress === 'auto' || recCandyProgInfo(r.candyProgress)) ? r.candyProgress : d.candyProgress;
        o.candyDay = r.candyDay === 'random' ? 'random' : (r.candyDay === 'current' ? 'current' : d.candyDay);
        o.candyMaxFloor = recClampInt(r.candyMaxFloor, 20, 500, d.candyMaxFloor);
        o.towerSub = r.towerSub === 'climb' ? 'climb' : 'single';
        o.towerFloor = recClampInt(r.towerFloor, 1, 500, d.towerFloor);
        o.towerTheme1 = recTypeKeyOk(r.towerTheme1) ? r.towerTheme1 : d.towerTheme1;
        o.towerTheme2 = recTypeKeyOk(r.towerTheme2) ? r.towerTheme2 : d.towerTheme2;
        o.towerWeek = r.towerWeek === 'random' ? 'random' : 'current';
        o.towerMaxFloor = recClampInt(r.towerMaxFloor, 50, 500, d.towerMaxFloor);
        o.ugSlot = recClampInt(r.ugSlot, 1, 4, d.ugSlot);
        o.ugTheme = recUgThemeInfo(r.ugTheme) ? r.ugTheme : d.ugTheme;
        o.ugStart = (r.ugStart == null || r.ugStart === '' || String(r.ugStart) === 'auto') ? 'auto' : recClampInt(r.ugStart, 1, 1000, 1);
        o.ugMax = Math.max(50, recClampInt(r.ugMax, 50, 1000, d.ugMax));
        o.ugNight = !!r.ugNight;
        o.ugArceus = r.ugArceus === undefined ? d.ugArceus : !!r.ugArceus;
        var bb = parseInt(String(r.blocBoss == null ? '' : r.blocBoss), 10);
        o.blocBoss = String(r.blocBoss) === 'auto' ? 'auto' : (REC_BLOC_BOSSES.indexOf(bb) >= 0 ? bb : d.blocBoss);
        o.blocTaste = /^(auto|all|atk|def|spa|spd|spe)$/.test(String(r.blocTaste || '')) ? String(r.blocTaste) : d.blocTaste;
        o.progRegion = r.progRegion === 'auto' ? 'auto' : (recRegionInfo(r.progRegion) ? r.progRegion : d.progRegion);
        o.progStarter = recClampInt(r.progStarter, 0, 721, d.progStarter);
        var prgNorm = recRegionInfo(o.progRegion);
        if (o.progStarter !== 0 && prgNorm && prgNorm.starters.indexOf(o.progStarter) < 0) o.progStarter = 0;
        o.progStyle = r.progStyle === 'full' ? 'full' : 'f2p';
        o.progDepth = r.progDepth === 'deep' ? 'deep' : 'standard';
        o.progPost = r.progPost === undefined ? d.progPost : !!r.progPost;
        return o;
    }
    function recTypeNamesByKeys(keys) {
        return (keys || []).map(function (k) { return REC_TYPES[recTypeIdx(k)] || k; }).join('/');
    }
    function recTypesFromIds(ids) {
        var seen = {}, out = [];
        (ids || []).forEach(function (id) {
            var sp = recSpecies(id);
            if (!sp) return;
            sp.types.forEach(function (t) { if (!seen[t]) { seen[t] = 1; out.push(t); } });
        });
        return out;
    }
    // 对手属性被哪些进攻属性克制 / 无效
    function recEffText(targetTypes) {
        if (!targetTypes || !targetTypes.length) return '';
        var weak = [], immune = [];
        for (var a = 0; a < REC_TYPES.length; a++) {
            var eff = recTypeEff([a], targetTypes);
            if (eff > 1) weak.push(REC_TYPES[a] + (eff >= 4 ? '×4' : '×2'));
            else if (eff === 0) immune.push(REC_TYPES[a]);
        }
        var s = '';
        if (weak.length) s += '有效克制：' + weak.join(' / ');
        if (immune.length) s += (s ? ' ｜ ' : '') + '无效：' + immune.join(' / ');
        return s || '无属性克制优势';
    }
    // 目标克制加成：本系属性对目标属性的最高倍率 → ×(1 + 0.18×(倍率−1))；完全打不动 ×0.7
    function recEffBonus(sp, targetTypes) {
        if (!sp || !targetTypes || !targetTypes.length) return 1;
        var eff = recTypeEff(sp.types, targetTypes);
        if (eff <= 0) return 0.7;
        return 1 + 0.18 * Math.min(4, eff - 1);
    }

    // 按参考站 resolveModeContext / getDefaultModeConfig 解析当前模式的目标、约束与可选参数
    function recModeSetup(modeKey, tier, strategy, save) {
        if (!REC_MODES[modeKey]) modeKey = 'story_single';
        var mode = REC_MODES[modeKey];
        tier = tier === 'f2p' ? 'f2p' : 'luxury';
        var o = recSanitizeOpts(state && state.rec);
        var chapters = REC_CHAPTERS;
        var curCh = (save && save.adv && save.adv.chapter != null && isFinite(+save.adv.chapter))
            ? Math.max(0, Math.floor(+save.adv.chapter)) : -1;
        var selCh = (state && typeof state.recChapter === 'number' && state.recChapter >= 0 && state.recChapter < chapters.length)
            ? Math.floor(state.recChapter) : (curCh >= 0 ? Math.min(chapters.length - 1, curCh) : 0);
        var chapter = chapters[selCh] || chapters[0];
        var speed = modeKey === 'tower' ? (o.towerSub === 'single') : !!mode.speed;
        var det = recAutoDetect(save);
        var setup = {
            modeKey: modeKey, mode: mode, tier: tier, opts: o,
            allowRankUp: !!(state && state.recAllowRankUp), allowLvUp: !!(state && state.recAllowLvUp),
            strategy: (speed && strategy === 'speed') ? 'speed' : 'stable',
            supportsSpeed: !!speed,
            teamSize: mode.teamSize, levelCap: mode.levelCap || 100,
            gauntlet: !!mode.gauntlet, metric: mode.metric,
            chapterIdx: selCh, chapter: chapter, chapterFollow: !(state && state.recChapter >= 0),
            maxLegends: recLegendCap(mode, tier),
            maxMegas: recMegaCap(mode, tier),
            capLevel: 100, candyCapDex: 0, preferSpdGhost: false, progStarter: 0,
            target: { name: '', types: [], bossIds: [], notes: [], level: null, extra: '' },
            milestones: null, auto: det
        };
        var T = setup.target;
        var tIdx, typeKey, i, j, sp, name;

        if (modeKey === 'story_single') {
            setup.capLevel = Math.max(1, Math.min(100, +chapter.lv || 100));
            setup.levelCap = setup.capLevel;
            T.name = chapter.t + ' · ' + (chapter.sd || '主线战斗');
            T.types = recTypesFromIds(chapter.e);
            T.bossIds = chapter.e.slice();
            T.level = setup.capLevel;
            T.notes = [
                '章节：' + chapter.t + '（地区 ' + ((recRegionInfo(chapter.r) || {}).zh || chapter.r) + ' · 图鉴上限 #' + chapter.d + '）',
                '关底对手：' + (chapter.sd || '—') + (chapter.e.length ? '（图鉴 #' + chapter.e.join(' / #') + '）' : ''),
                '等级按章节上限 Lv.' + setup.capLevel + ' 折算'
            ];
        } else if (modeKey === 'story_gauntlet') {
            var gk = o.gauntletKind;
            if (gk === 'league_healed' || gk === 'league_unhealed') {
                var gRegKey = o.gauntletRegion === 'auto' ? ((chapter && chapter.r) || det.region || 'sinnoh') : o.gauntletRegion;
                var grg = recRegionInfo(gRegKey) || recRegionInfo('sinnoh') || REC_REGION_LIST[0];
                setup.gauntletRegionResolved = grg.k;
                var gLast = chapters[grg.ll] || chapters[chapters.length - 1];
                setup.capLevel = Math.max(1, Math.min(100, +gLast.lv || 100));
                setup.levelCap = setup.capLevel;
                T.name = grg.zh + (gk === 'league_healed' ? ' 联盟连战（有回血）' : ' 联盟连战（无回血）');
                T.types = recTypesFromIds(grg.eb);
                T.bossIds = grg.eb.slice();
                T.level = setup.capLevel;
                T.notes = [
                    '对手顺序：' + grg.elite.join(' → '),
                    '连战不回血' + (gk === 'league_healed' ? '（联盟房间间可回复）' : '（含门前训练家）') + ' · 等级上限 Lv.' + setup.capLevel,
                    '连战阶段通过阈值 ≥0.84，联盟阈值 ≥0.89'
                ];
            } else {
                var gCh = chapter;
                setup.capLevel = Math.max(1, Math.min(100, +gCh.lv || 100));
                setup.levelCap = setup.capLevel;
                var gkLabel = gk === 'road' ? '道路最长无回血段' : gk === 'joint' ? '长途 + 馆前联合' : '馆前直连';
                T.name = gCh.t + ' · ' + gkLabel + ' · ' + (gCh.sd || '');
                T.types = recTypesFromIds(gCh.e);
                T.bossIds = gCh.e.slice();
                T.level = setup.capLevel;
                T.notes = [
                    '章节：' + gCh.t + ' · 连战形态：' + gkLabel,
                    '关底对手：' + (gCh.sd || '—') + ' · 连战全程不回血',
                    '章节等级上限 Lv.' + setup.capLevel + '（超出按上限折算）· 连战阈值 ≥0.84'
                ];
            }
        } else if (modeKey === 'league_elite') {
            var leagueAdv = save && save.adv && save.adv.league;
            var lRegKey = o.leagueRegion === 'auto'
                ? ((leagueAdv && recRegionInfo(leagueAdv.reg) ? leagueAdv.reg : '') || det.region || 'kanto')
                : o.leagueRegion;
            var lrg = recRegionInfo(lRegKey) || REC_REGION_LIST[0];
            setup.leagueRegionResolved = lrg.k;
            var lt = recClampInt(o.leagueTier, 1, 5, 1);
            setup.teamSize = 6;
            T.name = lrg.zh + ' 精英联盟 · 精英 ' + REC_ROMAN[lt - 1] + '（' + lrg.elite.length + ' 连战 · 限带 1 只传说宝可梦）';
            T.types = recTypesFromIds(lrg.eb);
            T.bossIds = lrg.eb.slice();
            T.level = 100;
            T.notes = [
                '精英联盟房间：' + lrg.elite.join(' → ') + '（共 ' + lrg.elite.length + ' 连战）',
                '精英阶 ' + REC_ROMAN[lt - 1] + '：对手精英等阶 ' + lt + ' · 等级 Lv.100',
                '限带 1 只传说宝可梦：' + recCapText(setup.maxLegends)
            ];
        } else if (modeKey === 'legend_capture') {
            var lf = recLegendInfo(o.legendKey) || recLegendInfo('150:150') || recLegendRow(REC_LEGENDS[0]);
            sp = recSpecies(lf.foeId);
            setup.preferSpdGhost = lf.foeId === 493;
            T.name = lf.desc;
            T.types = sp ? sp.types.slice() : [];
            T.bossIds = [lf.foeId];
            T.level = 100;
            T.notes = [
                '传说目标：' + lf.desc + (sp ? ' · 属性 ' + recTypeNames(sp.types) + ' · BST ' + sp.bst : ''),
                lf.isRoam ? '游走传说：无区域升阶光环' : (lf.hasAura ? '区域内传说：对手带升阶光环（按实际 BOX 等阶与属性克制评分）' : '特殊传说战：无升阶光环'),
                '6 只满编 · 不限传说上限' + (lf.foeId === 493 ? ' · 阿尔宙斯捕获：按特防口径评估' : '')
            ];
        } else if (modeKey === 'legend_elite') {
            var lelf = recLegendInfo(o.legendEliteKey);
            if (!lelf || !lelf.hasElite) {
                for (i = 0; i < REC_LEGENDS.length; i++) {
                    var cand = recLegendRow(REC_LEGENDS[i]);
                    if (cand.hasElite) { lelf = cand; break; }
                }
            }
            var leSp = recSpecies(lelf.foeId);
            var leMax = lelf.hasChroma ? 6 : 5;
            var leTier = recClampInt(o.legendEliteTier, 1, leMax, 1);
            var letLbl = leTier === 6 ? '✦' : REC_ROMAN[leTier - 1];
            T.name = lelf.desc + ' · 精英 ' + letLbl + '（限带 1 只传说宝可梦）';
            T.types = leSp ? leSp.types.slice() : [];
            T.bossIds = [lelf.foeId];
            T.level = 100;
            T.notes = [
                '对手：' + lelf.desc + (leSp ? ' · 属性 ' + recTypeNames(leSp.types) : '') + ' · 等级 Lv.100',
                '精英阶 ' + letLbl + (leTier === 6 ? '（✦ 异色阶：按 5 阶等阶 + 异色面板 + 异色倍率测算）' : '') + '：对手等阶 +' + Math.min(5, leTier) + '（按实际 BOX 等阶与属性克制评分）',
                '限带 1 只传说宝可梦：' + recCapText(setup.maxLegends),
                lelf.hasAura ? '区域内传说精英：对手带升阶光环（按实际 BOX 等阶评分）' : '无区域升阶光环'
            ];
        } else if (modeKey === 'raid') {
            var rSub = o.raidSub === 'fete15' ? 'fete15' : 'shiny';
            var rType = recTypeKeyOk(o.raidType) ? o.raidType : 'water';
            var rList = recRaidBossList(rSub, rType);
            var rBossId = rList.indexOf(o.raidBoss) >= 0 ? o.raidBoss : recRaidDefaultBoss(rList);
            var rSp = recSpecies(rBossId);
            var rBst = rSp ? rSp.bst : 500;
            var rCfg = REC_RAID_BOSS_CFG || {};
            var rAdj = Number(REC_RAID_ADJ[String(rBossId)] || 1);
            var rHp = (Number(rCfg.HP) || 3.3) * Math.pow((Number(rCfg.BST_REF) || 500) / Math.max(180, rBst), Number(rCfg.HP_EXP) || 1.8) * rAdj;
            var rAtk = (Number(rCfg.POWER) || 0.7) * Math.pow((Number(rCfg.BST_REF) || 500) / Math.max(180, rBst), Number(rCfg.POWER_EXP) || 1.0) * rAdj;
            setup.teamSize = 2;
            T.name = (rSub === 'fete15' ? '庆典御三家团战' : '异色团体战 [' + REC_TYPES[recTypeIdx(rType)] + ']') +
                ' · #' + rBossId + ' ' + recMonName(rBossId) + '（2 只己方 + 4 只随机助战）';
            T.types = rSp ? rSp.types.slice() : [];
            T.bossIds = [rBossId];
            T.level = 100;
            T.notes = [
                '团战 BOSS：#' + rBossId + ' ' + recMonName(rBossId) + (rSp ? ' · 属性 ' + recTypeNames(rSp.types) : ''),
                (rSub === 'fete15' ? '庆典御三家团战' : '异色团体战') + ' · 属性 ' + REC_TYPES[recTypeIdx(rType)] + '：敌方池 ' + rList.length + ' 只（非传说/幻兽、捕获率>45、排除活动禁用）',
                'BOSS 强度：HP×' + rHp.toFixed(2) + ' · 强度×' + rAtk.toFixed(2),
                '2 只己方出战 + 4 只随机助战'
            ];
        } else if (modeKey === 'mega_raid') {
            if (o.megaSub === 'mega_chapter') {
                var mc = recMegaChapterInfo(o.megaChapterKey);
                if (!mc) {
                    for (i = 0; i < REC_MEGA_CHAPTERS.length; i++) { mc = recMegaChapterInfo(REC_MEGA_CHAPTERS[i][0]); if (mc) break; }
                }
                var mcSp = recSpecies(mc.speciesId);
                setup.maxLegends = tier === 'f2p' ? 0 : -1;
                setup.gauntlet = false;
                var mcRegZh = (recRegionInfo(mc.region) || {}).zh || mc.region;
                T.name = '道路天气超级战 · #' + mc.megaId + ' ' + mc.name + '（' + mcRegZh + ' · ' + mc.chapterZh + (mc.at ? ' · ' + mc.at : '') + '）';
                T.types = mcSp ? mcSp.types.slice() : [];
                T.bossIds = [mc.speciesId];
                T.level = 100;
                T.notes = [
                    '道路天气超级战：#' + mc.megaId + ' ' + mc.name + (mcSp ? ' · 属性 ' + recTypeNames(mcSp.types) : ''),
                    '出现条件：' + mcRegZh + ' · ' + mc.chapterZh + (mc.at ? ' · ' + mc.at : '') + ' · 天气 ' + (REC_WEATHER_LABEL[mc.when] || mc.when || '无'),
                    '对手带升阶光环（按实际 BOX 等阶与属性克制评分）',
                    '不限传说上限 · 6 只满编 · 超级进化上限 ' + recCapText(setup.maxMegas)
                ];
            } else {
                var detM = det.mega || {};
                var mzAuto = String(o.megaZoneKey) === 'auto';
                var mzKey = mzAuto ? (detM.key || '71501:71501') : o.megaZoneKey;
                var mz = recMegaZoneInfo(mzKey);
                if (!mz) {
                    for (i = 0; i < REC_MEGA_ZONES.length; i++) { mz = recMegaZoneInfo(REC_MEGA_ZONES[i][0]); if (mz) break; }
                }
                var mzSp = recSpecies(mz.speciesId);
                var mzMaxT = mz.hasChroma ? 6 : 5;
                var mzTierAuto = String(o.megaTier) === 'auto';
                var mzTier = mzTierAuto ? recClampInt(detM.tier || 1, 1, mzMaxT, 1) : recClampInt(o.megaTier, 1, mzMaxT, 1);
                var mzLbl = mzTier === 6 ? '✦' : REC_ROMAN[mzTier - 1];
                var mzWhenTxt = detM.when === 'next' ? ('下周二 ' + (detM.targetWeek || '') + ' 预告')
                    : detM.when === 'today' ? ('今日周二 · 本周 ' + (detM.week || ''))
                    : detM.when === 'last' ? ('本周 ' + (detM.week || '') + ' 已结束') : '';
                setup.maxLegends = recLegendCap(mode, tier);
                setup.megaResolved = { auto: mzAuto, tierAuto: mzTierAuto, key: mz.key, tier: mzTier, hasChroma: mz.hasChroma,
                    bossId: mz.zoneId || mz.speciesId, when: detM.when || '', week: detM.week || '', targetWeek: detM.targetWeek || '',
                    source: detM.source || '', tierHow: detM.tierHow || '' };
                T.name = '周二传说超级团体战 · ' + mz.desc + ' · 精英 ' + mzLbl + '（限带 1 只传说宝可梦）' +
                    (mzAuto ? ' · 自动' + (mzWhenTxt ? '（' + mzWhenTxt + '）' : '') : '');
                T.types = mzSp ? mzSp.types.slice() : [];
                T.bossIds = [mz.speciesId];
                T.level = 100;
                var mzNotes = [
                    '传说目标：' + mz.desc + (mzSp ? ' · 属性 ' + recTypeNames(mzSp.types) : ''),
                    '精英阶 ' + mzLbl + (mzTier === 6 ? '（✦ 异色阶）' : '') + '：' + (mzTierAuto ? '自动 → ' : '') + '对手阶数 +' + Math.min(5, mzTier) + '（按实际 BOX 等阶与属性克制评分）',
                    '限带 1 只传说宝可梦：' + recCapText(setup.maxLegends) + ' · 6 只满编 · 超级进化上限 ' + recCapText(setup.maxMegas)
                ];
                if (mzAuto) {
                    var curMegaTxt = detM.curWeekBoss ? ('本周 Boss：#' + detM.curWeekBoss + ' ' + recMegaBossName(detM.curWeekBoss)) : '';
                    var nextMegaTxt = detM.nextWeekBoss ? ('下周预告：#' + detM.nextWeekBoss + ' ' + recMegaBossName(detM.nextWeekBoss)) : '';
                    mzNotes.splice(1, 0, '自动读取：' + (detM.source || '未读取到团战数据') +
                        (detM.isTue == null ? '' : (detM.isTue ? '（采用本周 Boss）' : '（采用下周二预告 Boss）')) +
                        (curMegaTxt ? ' · ' + curMegaTxt : '') + (nextMegaTxt && detM.when !== 'next' ? ' · ' + nextMegaTxt : ''));
                }
                if (mzTierAuto) {
                    mzNotes.splice(mzAuto ? 2 : 1, 0, '精英阶：' + (detM.tierHow || '未读取到进度，默认 I 阶'));
                }
                T.notes = mzNotes;
            }
        } else if (modeKey === 'candy') {
            var detC = det.candy || { todayType: '', todaySrc: '', progress: '', best: 0, runFloor: 0 };
            var cProgAuto = o.candyProgress === 'auto';
            var cProgKey = cProgAuto ? (detC.progress || 'mixed') : o.candyProgress;
            var cProg = recCandyProgInfo(cProgKey) || recCandyProgInfo('mixed') || REC_CANDY_PROG[0];
            var cCapDex = cProg[2] || 0;
            var cMaxF = recClampInt(o.candyMaxFloor, 20, 500, 500);
            var cTypeAuto = String(o.candyType) === 'auto';
            var cType = 'dragon', cTypeSrc = '自选';
            // 手动指定属性优先：即便「日期口径」是当日固定阵容，也要按所选属性重新生成对手
            if (!cTypeAuto) {
                cType = recTypeKeyOk(o.candyType) ? o.candyType : 'dragon';
                cTypeSrc = '自选';
            } else if (detC.todayType) {
                cType = detC.todayType; cTypeSrc = detC.todaySrc || '每日数据';
            } else {
                cType = 'dragon'; cTypeSrc = '未读取到今日数据，回退龙';
            }
            if (!recTypeKeyOk(cType)) cType = 'dragon';
            setup.teamSize = 6;
            setup.gauntlet = true;
            setup.candyCapDex = (cCapDex > 0 && cCapDex < 721) ? cCapDex : 0;
            setup.maxMegas = tier === 'f2p' ? 0 : (setup.candyCapDex ? 0 : 1);
            setup.maxLegends = recLegendCap(mode, tier);
            setup.candyTypeResolved = cType;
            setup.candyTypeAuto = cTypeAuto;
            setup.candyProgressResolved = cProg[0];
            setup.candyProgressAuto = cProgAuto;
            tIdx = recTypeIdx(cType);
            T.name = '糖果工厂 [' + REC_TYPES[tIdx] + '属性日 · ' + cProg[1] + ' · ' + (o.candyDay === 'current' ? '当日固定阵容' : '随机日均值') + '] · F1 → F' + cMaxF;
            T.types = [tIdx];
            var cNotes = [
                '单属性日：' + REC_TYPES[tIdx] + ' 属性' + (o.candyDay === 'current' ? ' · 今日来源：' + cTypeSrc : (cTypeAuto ? ' · 属性来源：' + cTypeSrc : ' · 属性来源：自选')) + ' · 敌方池 ' + (cCapDex ? '#1–#' + cCapDex : '多地区混合') + ' · 上限 F' + cMaxF,
                '进度池：' + cProg[1] + (cProgAuto ? '（自动）' : '（手动）'),
                '选敌：同属性终阶非传说（不足 6 只时放宽）；F1–F56 等级 80→100（F56 起 Lv.100）；F60 起每 5 层敌方升 1 阶（至多 5 阶）；F80 后每层强度 +4%',
                '6 只连战 · 传说上限 ' + recCapText(setup.maxLegends) + ' · 超级进化上限 ' + recCapText(setup.maxMegas) + (setup.candyCapDex ? '（该进度禁用超级进化）' : ''),
                '不支持速杀：以最高层数与糖果产出为目标'
            ];
            if (detC.todayType) {
                var cUsed = (String(detC.todayType) === String(cType));
                cNotes.splice(1, 0, '今日属性：' + REC_TYPES[recTypeIdx(detC.todayType)] + '（' + detC.todaySrc + '）' + (cUsed ? '，已采用' : ' · 未采用，按自选属性测算'));
            } else {
                cNotes.splice(1, 0, '未读取到今日实时属性，暂用自选属性');
            }
            if (detC.best || detC.runFloor) {
                cNotes.splice(1, 0, '存档记录：最高 F' + detC.best + (detC.runFloor ? ' · 进行中 F' + detC.runFloor : ''));
            }
            T.notes = cNotes;
        } else if (modeKey === 'tower') {
            var tSub = o.towerSub === 'climb' ? 'climb' : 'single';
            var tF = recClampInt(o.towerFloor, 1, 500, 250);
            var tWeekKey = recTowerWeekKey();
            var tAutoTh = recTowerWeekThemes(tF, tWeekKey);
            var t1 = o.towerWeek === 'current' ? tAutoTh[0] : (recTypeKeyOk(o.towerTheme1) ? o.towerTheme1 : 'dragon');
            var t2 = o.towerWeek === 'current' ? tAutoTh[1] : (recTypeKeyOk(o.towerTheme2) ? o.towerTheme2 : 'ice');
            var t1i = recTypeIdx(t1), t2i = recTypeIdx(t2);
            if (t1i < 0) t1i = 0; if (t2i < 0) t2i = 0;
            var twDet = det.tower || { best: 0, runFloor: 0, weekKey: tWeekKey };
            setup.teamSize = 6;
            setup.gauntlet = false;
            setup.maxLegends = recLegendCap(mode, tier);
            setup.maxMegas = tier === 'f2p' ? 0 : -1;
            setup.towerThemesResolved = [REC_TYPES_EN[t1i], REC_TYPES_EN[t2i]];
            setup.towerWeekResolved = tWeekKey;
            tIdx = t1i;
            if (tSub === 'single') {
                var tBoss = tF % 10 === 0;
                var tBaseLv = Math.min(100, Math.floor(50 + 1.5 * (tF - 1)));
                var tFlv = Math.min(100, tBaseLv + (tBoss ? 3 : 0));
                var tBrain = tBoss ? recTowerBrain(tF) : '';
                T.name = '对战塔单层 · F' + tF + (tBoss ? ' 开拓头脑' + (tBrain ? ' ' + tBrain : '') : '') +
                    ' [' + REC_TYPES[t1i] + ' + ' + REC_TYPES[t2i] + ']';
                T.types = [t1i, t2i];
                T.level = tFlv;
                var tWeekZh = o.towerWeek === 'current' ? '本周主题（自动）' : '自选属性均值';
                var tNotes = [
                    '对手主题属性：' + REC_TYPES[t1i] + ' / ' + REC_TYPES[t2i] + '（终阶非传说随机 3 只；' + tWeekZh + (o.towerWeek === 'current' ? '；每 10 层换一对属性' : '') + '）',
                    '对手等级 Lv.' + tFlv,
                    tBoss ? 'F' + tF + ' 为 Boss 层：开拓头脑' + (tBrain ? ' ' + tBrain : '') : 'F' + tF + ' 为普通层（每 10 层为开拓头脑 Boss）',
                    (twDet.runFloor || twDet.best ? '存档对战塔记录：' + (twDet.runFloor ? '本周进行中 F' + twDet.runFloor + ' · ' : '') + '历史最高 F' + (twDet.best || 0) : '未读取到对战塔存档记录'),
                    '6 只满编 · 传说不限 · 超级进化不限' + (setup.supportsSpeed ? '' : ' · 不支持速杀')
                ];
                T.notes = tNotes;
            } else {
                var tMaxF = recClampInt(o.towerMaxFloor, 50, 500, 500);
                setup.gauntlet = false;
                T.name = '对战塔 · 全盒自动接力冲层（' + (o.towerWeek === 'current' ? '本周对手' : '跨周随机均值') + ' · 上限 F' + tMaxF + '）';
                T.types = [];
                T.notes = [
                    '全盒 6 只接力自动冲层，按最高到达层数与里程碑（F50 / F200 / F1000）评分',
                    '对手每 10 层换一对属性（每 9 对一轮；' + (o.towerWeek === 'current' ? '本周对手自动推算' : '跨周随机均值') + '）；每 10 层开拓头脑 Boss',
                    (twDet.runFloor || twDet.best ? '存档对战塔记录：' + (twDet.runFloor ? '本周进行中 F' + twDet.runFloor + ' · ' : '') + '历史最高 F' + (twDet.best || 0) : '未读取到对战塔存档记录'),
                    '全盒可参与 · 超级进化与传说不限 · 冲层不支持速杀'
                ];
            }
        } else if (modeKey === 'underground') {
            var detU = det.under;
            var ugSlotReq = recClampInt(o.ugSlot, 1, 4, 1);
            // 只能对已解锁的编队位做测算 / 上阵：未解锁的编队位在游戏里不存在，写了也不会出场
            var ugBays = (detU && detU.bays) ? Math.max(1, Math.min(4, detU.bays)) : 0;
            var ugSlot = (ugBays && ugSlotReq > ugBays) ? ugBays : ugSlotReq;
            var ugSlotNames = ['第一队', '第二队', '第三队', '第四队'];
            var ugSlotZh = ugSlotNames[ugSlot - 1];
            var ugTeam = detU && detU.teams && detU.teams[ugSlot - 1] ? detU.teams[ugSlot - 1] : null;
            var ugSlotObj = recUgSlotOf(save, ugSlot - 1);
            var ugOccupied = !!ugSlotObj || !!(ugTeam && ugTeam.occupied);
            var ugKey = (ugTeam && ugTeam.theme) ? ugTeam.theme : o.ugTheme;
            var ug = recUgThemeInfo(ugKey) || REC_UG_THEMES[0];
            var ugStartRes = recUgResolveStart(save, { opts: { ugStart: o.ugStart } });
            var ugStart = ugStartRes.start;
            var ugMax = Math.max(ugStart, recClampInt(o.ugMax, 50, 1000, 1000));
            setup.ugStartResolved = ugStart;
            setup.ugStartInfo = ugStartRes;
            var ugTypes = (ug[2] || []).map(recTypeIdx).filter(function (x) { return x >= 0; });
            setup.teamSize = 3;
            setup.gauntlet = false;
            setup.maxLegends = recLegendCap(mode, tier);
            setup.maxMegas = tier === 'f2p' ? 0 : 1;
            setup.ugResolved = { slot: ugSlot, themeKey: ug[0], fromSave: !!(ugTeam && ugTeam.theme),
                bays: ugBays, adjusted: ugSlot !== ugSlotReq, requested: ugSlotReq, occupied: ugOccupied };
            var ugFromTxt = (ugTeam && ugTeam.theme)
                ? ('存档识别 · ' + ugSlotZh)
                : (detU ? (ugSlotZh + ' 未读取到主题，回退' + (o.ugTheme === ug[0] ? '默认' : '上次手动') + '主题') : '未读到存档 under，回退默认主题');
            var ugNotes = [
                '队伍：' + ugSlotZh + ' → 主题 ' + ug[1] + '（' + recTypeNamesByKeys(ug[2]) + '）· ' + ugFromTxt,
                '起始层：F' + ugStart + '（' + (ugStartRes.requested == null ? '最高已解锁起点' : '已选起点') +
                    (ugStartRes.adjusted ? '；所选 F' + ugStartRes.requested + ' 未解锁，已改为 F' + ugStart : '') +
                    ' · 可选 F1 / F25 / F50 / F75 / F100 / F150）',
                'F100 起每 50 层守卫 +1 阶（至多 5 阶）；F200 后深层强度继续成长',
                '3 只满编 · 传说 ' + recCapText(setup.maxLegends) + ' · 超级进化 ' + recCapText(setup.maxMegas) + ' · ' + (o.ugNight ? '夜间模式' : '白天模式'),
                '阿尔宙斯：' + (o.ugArceus ? '已解锁' : '未解锁')
            ];
            if (ugSlot !== ugSlotReq) {
                ugNotes.splice(1, 0, '⚠ 已选' + ugSlotNames[ugSlotReq - 1] + '尚未解锁：存档仅解锁 ' + ugBays + ' 个地下通道编队位，已自动改用' + ugSlotZh +
                    '（第二、三、四队需在地下通道商店用晶洞碎片解锁）');
            }
            if (ugOccupied) {
                ugNotes.splice(1, 0, '⚠ ' + ugSlotZh + ' 当前正在远征 / 有奖励待领取：本队显示本次远征结果（不再重算）；游戏里需先领取奖励后，才能编队和出发下一场');
            }
            if (detU) {
                var ugTeamsTxt = ugSlotNames.map(function (zn, zi) {
                    var tt = detU.teams[zi];
                    var lk = (detU.bays && zi >= detU.bays) ? '（未解锁）' : '';
                    return zn + lk + (tt && tt.theme ? ' ' + tt.label : (lk ? '' : ' 未设置'));
                }).join(' / ');
                ugNotes.splice(1, 0, '存档记录：最高 F' + detU.best + ' · 已解锁起点 ' + detU.starts.join(' / ') +
                    ' · 已解锁编队位 ' + (detU.bays || 1) + '/4 · 各队：' + ugTeamsTxt);
            }
            T.name = '神奥地下通道 [' + ugSlotZh + ' · ' + ug[1] + ' · ' + recTypeNamesByKeys(ug[2]) + '] · ' + ugStart + 'F → ' + ugMax + 'F' +
                (ugStartRes.adjusted ? '（所选 F' + ugStartRes.requested + ' 未解锁，已按已解锁起点）' : '');
            T.types = ugTypes;
            T.notes = ugNotes;
        } else if (modeKey === 'world_boss') {
            setup.teamSize = 18;
            setup.maxLegends = tier === 'f2p' ? 0 : -1;
            setup.maxMegas = tier === 'f2p' ? 0 : -1;
            T.name = '世界首领 #493 阿尔宙斯 · 一阶段破盾战（3 队 × 6 只不重复）';
            T.types = recTypesFromIds([493]);
            T.bossIds = [493];
            var wbCtx0 = recWorldBossCtx(save, setup);
            setup.wbCtx = wbCtx0;
            T.level = 100;
            T.notes = [
                '世界首领 #493 阿尔宙斯 · 一阶段护盾 ' + wbCtx0.hp + '（第 ' + wbCtx0.edition + ' 期 · ' + wbCtx0.source + ' · 当日 boost ×' + wbCtx0.boost.toFixed(1) + '）',
                '单只战力按攻击 / 特攻、异色与等阶加成计算',
                '单队约 20–80 秒 · 三日总伤 = 单日 × 3 · 每队 ±' + Math.round(wbCtx0.spread * 100) + '% 浮动'
            ];
        } else if (modeKey === 'bloc') {
            var detB = det.bloc || { bossId: 0, taste: '', src: '' };
            var blocHasData = !!detB.bossId;
            var blocHasTaste = !!detB.taste;
            var blocAutoSel = String(o.blocBoss) === 'auto';
            var blocFromData = blocAutoSel && blocHasData;
            var blocId = blocAutoSel ? (blocHasData ? detB.bossId : 143) : recClampInt(o.blocBoss, 100, 999, 143);
            if (REC_BLOC_BOSSES.indexOf(blocId) < 0) blocId = blocHasData ? detB.bossId : 143;
            var blocSp = recSpecies(blocId);
            var blocTaste = o.blocTaste;
            var tasteSrc = '';
            if (blocTaste === 'auto') {
                if (blocHasData && detB.taste) { blocTaste = detB.taste; tasteSrc = '每日数据（' + detB.src + '）→ '; }
                else { blocTaste = 'atk'; tasteSrc = '未读取到今日数据，默认 → '; }
            } else {
                tasteSrc = '手动 → ';
            }
            setup.teamSize = 10;
            setup.gauntlet = false;
            setup.maxLegends = recLegendCap(mode, tier);
            setup.maxMegas = tier === 'f2p' ? 0 : 1;
            setup.blocResolved = { bossId: blocId, taste: blocTaste, fromData: blocFromData };
            tIdx = blocSp ? blocSp.types[0] : 0;
            T.name = '宝可方块首领 · #' + blocId + ' ' + recMonName(blocId) + ' [' + (REC_BLOC_TASTE_LABEL[blocTaste] || blocTaste) + ']（10 只 · 150 秒实时战）';
            T.types = blocSp ? blocSp.types.slice() : [];
            T.bossIds = [blocId];
            T.notes = [
                '首领：#' + blocId + ' ' + recMonName(blocId) + (blocSp ? ' · 属性 ' + recTypeNames(blocSp.types) : '') + '（共 ' + REC_BLOC_BOSSES.length + ' 只轮换池）',
                '首领来源：' + (blocAutoSel ? (blocFromData ? '每日数据 · ' + detB.src : '未读取到今日数据（默认 #143）') : '手动选择'),
                '当前口味：' + tasteSrc + (REC_BLOC_TASTE_LABEL[blocTaste] || blocTaste) + (blocAutoSel ? (blocHasTaste ? '' : '（未读取到今日口味）') : ''),
                '10 只出战 · 150 秒实时战 · 按推进步数与总伤害评分',
                '不支持速杀 · 传说上限 ' + recCapText(setup.maxLegends) + ' · 超级进化上限 ' + recCapText(setup.maxMegas)
            ];
        } else if (modeKey === 'progression') {
            var pRegKey = o.progRegion === 'auto' ? (det.region || 'kanto') : o.progRegion;
            var prg = recRegionInfo(pRegKey) || REC_REGION_LIST[0];
            setup.progRegionResolved = prg.k;
            var pStarter = recClampInt(o.progStarter, 0, 721, 0);
            if (pStarter !== 0 && prg.starters.indexOf(pStarter) < 0) pStarter = prg.starters[0];
            setup.progStarter = pStarter;
            var msList = [];
            for (i = 0; i < chapters.length; i++) {
                var c = chapters[i];
                if ((c.i >= prg.fc && c.i <= prg.ll) || (o.progPost && c.i > prg.ll && c.i <= prg.uc)) msList.push(c);
            }
            var pLast = chapters[prg.ll] || chapters[chapters.length - 1];
            var pUnlock = chapters[prg.uc] || pLast;
            var nextZh = prg.next ? ((recRegionInfo(prg.next) || {}).zh || prg.next) : '当前全部主线终章';
            setup.milestones = msList;
            setup.teamSize = 6;
            setup.gauntlet = true;
            setup.maxLegends = tier === 'f2p' ? 0 : 0;
            setup.maxMegas = tier === 'f2p' ? 0 : 1;
            setup.capLevel = Math.max(1, Math.min(100, +pUnlock.lv || 100));
            setup.levelCap = setup.capLevel;
            T.name = prg.zh + '地区开荒演进（' + (chapters[prg.fc] || pLast).t + ' → ' + pUnlock.t + ' · 解锁' + nextZh + '）';
            T.types = recTypesFromIds(pLast.e);
            T.bossIds = pLast.e.slice();
            T.notes = [
                '开荒地区：' + prg.zh + ' · ' + (o.progRegion === 'auto' ? '自动读取存档当前地区（' + ((recRegionInfo(det.region || 'kanto') || {}).zh || '关都') + '）' : '手动选择'),
                '阶段数：' + msList.length + ' 章（首章→联盟末章' + (o.progPost && prg.uc > prg.ll ? ' + 联盟后解锁章节 #' + prg.uc : '') + '）',
                '每阶段先沿用并进化上一阶段主力，不足时在候选池补强；已满 6 只按贡献最低者替换 1–2 只',
                '通过阈值：联盟 ≥0.89 · 连战 ≥0.84 · 单场 ≥0.88',
                '开荒过滤：禁用传说 · 排除夜晚/白天/天气/季节/潮汐/推币机/每日定点/50 万商店/特殊现象/地下/高门槛定点',
                '起手御三家：' + (pStarter ? '#' + pStarter + ' ' + recMonName(pStarter) : '不锁定') +
                    ' · 风格：' + (o.progStyle === 'full' ? '自定义开荒' : '稳定速通') +
                    ' · 搜索：' + (o.progDepth === 'deep' ? '深度' : '标准')
            ];
        }

        // 目标属性克制文案
        T.effText = recEffText(T.types);
        // 章节阶段串（地区开荒演进）
        if (setup.milestones) {
            T.extra = '阶段节点：' + setup.milestones.map(function (c) { return c.t.replace(/^\[(\d+)\]\s*/, '#$1 '); }).join(' → ');
        }
        return setup;
    }

    // 物种基础数据（来自参考站 game_data_web.json）：id:hp,atk,def,spa,spd,spe:属性码:标记;
    // 属性码为 REC_TYPES 下标的 base18 字符（1~2 位）；标记 L=传说 M=幻兽
    var REC_TYPES = ['一般','火','水','草','电','冰','格斗','毒','地面','飞行','超能力','虫','岩石','幽灵','龙','恶','钢','妖精'];
    var REC_TYPES_EN = ['normal','fire','water','grass','electric','ice','fighting','poison','ground','flying','psychic','bug','rock','ghost','dragon','dark','steel','fairy'];
    var REC_SPECIES_RAW = ''
        + '1:45,49,49,65,65,45:37:;2:60,62,63,80,80,60:37:;3:80,82,83,100,100,80:37:;4:39,52,43,60,50,65:1:;5:58,64,58,80,65,80:1'
        + ':;6:78,84,78,109,85,100:19:;7:44,48,65,50,64,43:2:;8:59,63,80,65,80,58:2:;9:79,83,100,85,105,78:2:;10:45,30,35,20,20,4'
        + '5:b:;11:50,20,55,25,25,30:b:;12:60,45,50,90,80,70:b9:;13:40,35,30,20,20,50:b7:;14:45,25,50,25,25,35:b7:;15:65,90,40,45'
        + ',80,75:b7:;16:40,45,40,35,35,56:09:;17:63,60,55,50,50,71:09:;18:83,80,75,70,70,101:09:;19:30,56,35,25,35,72:0:;20:55,8'
        + '1,60,50,70,97:0:;21:40,60,30,31,31,70:09:;22:65,90,65,61,61,100:09:;23:35,60,44,40,54,55:7:;24:60,95,69,65,79,80:7:;25'
        + ':35,55,40,50,50,90:4:;26:60,90,55,90,80,110:4:;27:50,75,85,20,30,40:8:;28:75,100,110,45,55,65:8:;29:55,47,52,40,40,41:'
        + '7:;30:70,62,67,55,55,56:7:;31:90,92,87,75,85,76:78:;32:46,57,40,40,40,50:7:;33:61,72,57,55,55,65:7:;34:81,102,77,85,75'
        + ',85:78:;35:70,45,48,60,65,35:h:;36:95,70,73,95,90,60:h:;37:38,41,40,50,65,65:1:;38:73,76,75,81,100,100:1:;39:115,45,20'
        + ',45,25,20:0h:;40:140,70,45,85,50,45:0h:;41:40,45,35,30,40,55:79:;42:75,80,70,65,75,90:79:;43:45,50,55,75,65,30:37:;44:'
        + '60,65,70,85,75,40:37:;45:75,80,85,110,90,50:37:;46:35,70,55,45,55,25:b3:;47:60,95,80,60,80,30:b3:;48:60,55,50,40,55,45'
        + ':b7:;49:70,65,60,90,75,90:b7:;50:10,55,25,35,45,95:8:;51:35,100,50,50,70,120:8:;52:40,45,35,40,40,90:0:;53:65,70,60,65'
        + ',65,115:0:;54:50,52,48,65,50,55:2:;55:80,82,78,95,80,85:2:;56:40,80,35,35,45,70:6:;57:65,105,60,60,70,95:6:;58:55,70,4'
        + '5,70,50,60:1:;59:90,110,80,100,80,95:1:;60:40,50,40,40,40,90:2:;61:65,65,65,50,50,90:2:;62:90,95,95,70,90,70:26:;63:25'
        + ',20,15,105,55,90:a:;64:40,35,30,120,70,105:a:;65:55,50,45,135,95,120:a:;66:70,80,50,35,35,35:6:;67:80,100,70,50,60,45:'
        + '6:;68:90,130,80,65,85,55:6:;69:50,75,35,70,30,40:37:;70:65,90,50,85,45,55:37:;71:80,105,65,100,70,70:37:;72:40,40,35,5'
        + '0,100,70:27:;73:80,70,65,80,120,100:27:;74:40,80,100,30,30,20:c8:;75:55,95,115,45,45,35:c8:;76:80,120,130,55,65,45:c8:'
        + ';77:50,85,55,65,65,90:1:;78:65,100,70,80,80,105:1:;79:90,65,65,40,40,15:2a:;80:95,75,110,100,80,30:2a:;81:25,35,70,95,'
        + '55,45:4g:;82:50,60,95,120,70,70:4g:;83:52,90,55,58,62,60:09:;84:35,85,45,35,35,75:09:;85:60,110,70,60,60,110:09:;86:65'
        + ',45,55,45,70,45:2:;87:90,70,80,70,95,70:25:;88:80,80,50,40,50,25:7:;89:105,105,75,65,100,50:7:;90:30,65,100,45,25,40:2'
        + ':;91:50,95,180,85,45,70:25:;92:30,35,30,100,35,80:d7:;93:45,50,45,115,55,95:d7:;94:60,65,60,130,75,110:d7:;95:35,45,16'
        + '0,30,45,70:c8:;96:60,48,45,43,90,42:a:;97:85,73,70,73,115,67:a:;98:30,105,90,25,25,50:2:;99:55,130,115,50,50,75:2:;100'
        + ':40,30,50,55,55,100:4:;101:60,50,70,80,80,150:4:;102:60,40,80,60,45,40:3a:;103:95,95,85,125,75,55:3a:;104:50,50,95,40,'
        + '50,35:8:;105:60,80,110,50,80,45:8:;106:50,120,53,35,110,87:6:;107:50,105,79,35,110,76:6:;108:90,55,75,60,75,30:0:;109:'
        + '40,65,95,60,45,35:7:;110:65,90,120,85,70,60:7:;111:80,85,95,30,30,25:8c:;112:105,130,120,45,45,40:8c:;113:250,5,5,35,1'
        + '05,50:0:;114:65,55,115,100,40,60:3:;115:105,95,80,40,80,90:0:;116:30,40,70,70,25,60:2:;117:55,65,95,95,45,85:2:;118:45'
        + ',67,60,35,50,63:2:;119:80,92,65,65,80,68:2:;120:30,45,55,70,55,85:2:;121:60,75,85,100,85,115:2a:;122:40,45,65,100,120,'
        + '90:ah:;123:70,110,80,55,80,105:b9:;124:65,50,35,115,95,95:5a:;125:65,83,57,95,85,105:4:;126:65,95,57,100,85,93:1:;127:'
        + '65,125,100,55,70,85:b:;128:75,100,95,40,70,110:0:;129:20,10,55,15,20,80:2:;130:95,125,79,60,100,81:29:;131:130,85,80,8'
        + '5,95,60:25:;132:48,48,48,48,48,48:0:;133:55,55,50,45,65,55:0:;134:130,65,60,110,95,65:2:;135:65,65,60,110,95,130:4:;13'
        + '6:65,130,60,95,110,65:1:;137:65,60,70,85,75,40:0:;138:35,40,100,90,55,35:c2:;139:70,60,125,115,70,55:c2:;140:30,80,90,'
        + '55,45,55:c2:;141:60,115,105,65,70,80:c2:;142:80,105,65,60,75,130:c9:;143:160,110,65,65,110,30:0:;144:90,85,100,95,125,'
        + '85:59:L;145:90,90,85,125,90,100:49:L;146:90,100,90,125,85,90:19:L;147:41,64,45,50,50,50:e:;148:61,84,65,70,70,70:e:;14'
        + '9:91,134,95,100,100,80:e9:;150:106,110,90,154,90,130:a:L;151:100,100,100,100,100,100:a:M;152:45,49,65,49,65,45:3:;153:'
        + '60,62,80,63,80,60:3:;154:80,82,100,83,100,80:3:;155:39,52,43,60,50,65:1:;156:58,64,58,80,65,80:1:;157:78,84,78,109,85,'
        + '100:1:;158:50,65,64,44,48,43:2:;159:65,80,80,59,63,58:2:;160:85,105,100,79,83,78:2:;161:35,46,34,35,45,20:0:;162:85,76'
        + ',64,45,55,90:0:;163:60,30,30,36,56,50:09:;164:100,50,50,86,96,70:09:;165:40,20,30,40,80,55:b9:;166:55,35,50,55,110,85:'
        + 'b9:;167:40,60,40,40,40,30:b7:;168:70,90,70,60,70,40:b7:;169:85,90,80,70,80,130:79:;170:75,38,38,56,56,67:24:;171:125,5'
        + '8,58,76,76,67:24:;172:20,40,15,35,35,60:4:;173:50,25,28,45,55,15:h:;174:90,30,15,40,20,15:0h:;175:35,20,65,40,65,20:h:'
        + ';176:55,40,85,80,105,40:h9:;177:40,50,45,70,45,70:a9:;178:65,75,70,95,70,95:a9:;179:55,40,40,65,45,35:4:;180:70,55,55,'
        + '80,60,45:4:;181:90,75,85,115,90,55:4:;182:75,80,95,90,100,50:3:;183:70,20,50,20,50,40:2h:;184:100,50,80,60,80,50:2h:;1'
        + '85:70,100,115,30,65,30:c:;186:90,75,75,90,100,70:2:;187:35,35,40,35,55,50:39:;188:55,45,50,45,65,80:39:;189:75,55,70,5'
        + '5,95,110:39:;190:55,70,55,40,55,85:0:;191:30,30,30,30,30,30:3:;192:75,75,55,105,85,30:3:;193:65,65,45,75,45,95:b9:;194'
        + ':55,45,45,25,25,15:28:;195:95,85,85,65,65,35:28:;196:65,65,60,130,95,110:a:;197:95,65,110,60,130,65:f:;198:60,85,42,85'
        + ',42,91:f9:;199:95,75,80,100,110,30:2a:;200:60,60,60,85,85,85:d:;201:48,72,48,72,48,48:a:;202:190,33,58,33,58,33:a:;203'
        + ':70,80,65,90,65,85:0a:;204:50,65,90,35,35,15:b:;205:75,90,140,60,60,40:bg:;206:100,70,70,65,65,45:0:;207:65,75,105,35,'
        + '65,85:89:;208:75,85,200,55,65,30:g8:;209:60,80,50,40,40,30:h:;210:90,120,75,60,60,45:h:;211:65,95,85,55,55,85:27:;212:'
        + '70,130,100,55,80,65:bg:;213:20,10,230,10,230,5:bc:;214:80,125,75,40,95,85:b6:;215:55,95,55,35,75,115:f5:;216:60,80,50,'
        + '50,50,40:0:;217:90,130,75,75,75,55:0:;218:40,40,40,70,40,20:1:;219:60,50,120,90,80,30:1c:;220:50,50,40,30,30,50:58:;22'
        + '1:100,100,80,60,60,50:58:;222:65,55,95,65,95,35:2c:;223:35,65,35,65,35,65:2:;224:75,105,75,105,75,45:2:;225:45,55,45,6'
        + '5,45,75:59:;226:85,40,70,80,140,70:29:;227:65,80,140,40,70,70:g9:;228:45,60,30,80,50,65:f1:;229:75,90,50,110,80,95:f1:'
        + ';230:75,95,95,95,95,85:2e:;231:90,60,60,40,40,40:8:;232:90,120,120,60,60,50:8:;233:85,80,90,105,95,60:0:;234:73,95,62,'
        + '85,65,85:0:;235:55,20,35,20,45,75:0:;236:35,35,35,35,35,35:6:;237:50,95,95,35,110,70:6:;238:45,30,15,85,65,65:5a:;239:'
        + '45,63,37,65,55,95:4:;240:45,75,37,70,55,83:1:;241:95,80,105,40,70,100:0:;242:255,10,10,75,135,55:0:;243:90,85,75,115,1'
        + '00,115:4:L;244:115,115,85,90,75,100:1:L;245:100,75,115,90,115,85:2:L;246:50,64,50,45,50,41:c8:;247:70,84,70,65,70,51:c'
        + '8:;248:100,134,110,95,100,61:cf:;249:106,90,130,90,154,110:a9:L;250:106,130,90,110,154,90:19:L;251:100,100,100,100,100'
        + ',100:a3:M;252:40,45,35,65,55,70:3:;253:50,65,45,85,65,95:3:;254:70,85,65,105,85,120:3:;255:45,60,40,70,50,45:1:;256:60'
        + ',85,60,85,60,55:16:;257:80,120,70,110,70,80:16:;258:50,70,50,50,50,40:2:;259:70,85,70,60,70,50:28:;260:100,110,90,85,9'
        + '0,60:28:;261:35,55,35,30,30,35:f:;262:70,90,70,60,60,70:f:;263:38,30,41,30,41,60:0:;264:78,70,61,50,61,100:0:;265:45,4'
        + '5,35,20,30,20:b:;266:50,35,55,25,25,15:b:;267:60,70,50,100,50,65:b9:;268:50,35,55,25,25,15:b:;269:60,50,70,50,90,65:b7'
        + ':;270:40,30,30,40,50,30:23:;271:60,50,50,60,70,50:23:;272:80,70,70,90,100,70:23:;273:40,40,50,30,30,30:3:;274:70,70,40'
        + ',60,40,60:3f:;275:90,100,60,90,60,80:3f:;276:40,55,30,30,30,85:09:;277:60,85,60,75,50,125:09:;278:40,30,30,55,30,85:29'
        + ':;279:60,50,100,95,70,65:29:;280:28,25,25,45,35,40:ah:;281:38,35,35,65,55,50:ah:;282:68,65,65,125,115,80:ah:;283:40,30'
        + ',32,50,52,65:b2:;284:70,60,62,100,82,80:b9:;285:60,40,60,40,60,35:3:;286:60,130,80,60,60,70:36:;287:60,60,60,35,35,30:'
        + '0:;288:80,80,80,55,55,90:0:;289:150,160,100,95,65,100:0:;290:31,45,90,30,30,40:b8:;291:61,90,45,50,50,160:b9:;292:1,90'
        + ',45,30,30,40:bd:;293:64,51,23,51,23,28:0:;294:84,71,43,71,43,48:0:;295:104,91,63,91,73,68:0:;296:72,60,30,20,30,25:6:;'
        + '297:144,120,60,40,60,50:6:;298:50,20,40,20,40,20:0h:;299:30,45,135,45,90,30:c:;300:50,45,45,35,35,50:0:;301:70,65,65,5'
        + '5,55,90:0:;302:50,75,75,65,65,50:fd:;303:50,85,85,55,55,50:gh:;304:50,70,100,40,40,30:gc:;305:60,90,140,50,50,40:gc:;3'
        + '06:70,110,180,60,60,50:gc:;307:30,40,55,40,55,60:6a:;308:60,60,75,60,75,80:6a:;309:40,45,40,65,40,65:4:;310:70,75,60,1'
        + '05,60,105:4:;311:60,50,40,85,75,95:4:;312:60,40,50,75,85,95:4:;313:65,73,75,47,85,85:b:;314:65,47,75,73,85,85:b:;315:5'
        + '0,60,45,100,80,65:37:;316:70,43,53,43,53,40:7:;317:100,73,83,73,83,55:7:;318:45,90,20,65,20,65:2f:;319:70,120,40,95,40'
        + ',95:2f:;320:130,70,35,70,35,60:2:;321:170,90,45,90,45,60:2:;322:60,60,40,65,45,35:18:;323:70,100,70,105,75,40:18:;324:'
        + '70,85,140,85,70,20:1:;325:60,25,35,70,80,60:a:;326:80,45,65,90,110,80:a:;327:60,60,60,60,60,60:0:;328:45,100,45,45,45,'
        + '10:8:;329:50,70,50,50,50,70:8e:;330:80,100,80,80,80,100:8e:;331:50,85,40,85,40,35:3:;332:70,115,60,115,60,55:3f:;333:4'
        + '5,40,60,40,75,50:09:;334:75,70,90,70,105,80:e9:;335:73,115,60,60,60,90:0:;336:73,100,60,100,60,65:7:;337:90,55,65,95,8'
        + '5,70:ca:;338:90,95,85,55,65,70:ca:;339:50,48,43,46,41,60:28:;340:110,78,73,76,71,60:28:;341:43,80,65,50,35,35:2:;342:6'
        + '3,120,85,90,55,55:2f:;343:40,40,55,40,70,55:8a:;344:60,70,105,70,120,75:8a:;345:66,41,77,61,87,23:c3:;346:86,81,97,81,'
        + '107,43:c3:;347:45,95,50,40,50,75:cb:;348:75,125,100,70,80,45:cb:;349:20,15,20,10,55,80:2:;350:95,60,79,100,125,81:2:;3'
        + '51:70,70,70,70,70,70:0:;352:60,90,70,60,120,40:0:;353:44,75,35,63,33,45:d:;354:64,115,65,83,63,65:d:;355:20,40,90,30,9'
        + '0,25:d:;356:40,70,130,60,130,25:d:;357:99,68,83,72,87,51:39:;358:75,50,80,95,90,65:a:;359:65,130,60,75,60,75:f:;360:95'
        + ',23,48,23,48,23:a:;361:50,50,50,50,50,50:5:;362:80,80,80,80,80,80:5:;363:70,40,50,55,50,25:52:;364:90,60,70,75,70,45:5'
        + '2:;365:110,80,90,95,90,65:52:;366:35,64,85,74,55,32:2:;367:55,104,105,94,75,52:2:;368:55,84,105,114,75,52:2:;369:100,9'
        + '0,130,45,65,55:2c:;370:43,30,55,40,65,97:2:;371:45,75,60,40,30,50:e:;372:65,95,100,60,50,50:e:;373:95,135,80,110,80,10'
        + '0:e9:;374:40,55,80,35,60,30:ga:;375:60,75,100,55,80,50:ga:;376:80,135,130,95,90,70:ga:;377:80,100,200,50,100,50:c:L;37'
        + '8:80,50,100,100,200,50:5:L;379:80,75,150,75,150,50:g:L;380:80,80,90,110,130,110:ea:L;381:80,90,80,130,110,110:ea:L;382'
        + ':100,100,90,150,140,90:2:L;383:100,150,140,100,90,90:8:L;384:105,150,90,150,90,95:e9:L;385:100,100,100,100,100,100:ga:'
        + 'M;386:50,150,50,150,50,150:a:M;387:55,68,64,45,55,31:3:;388:75,89,85,55,65,36:3:;389:95,109,105,75,85,56:38:;390:44,58'
        + ',44,58,44,61:1:;391:64,78,52,78,52,81:16:;392:76,104,71,104,71,108:16:;393:53,51,53,61,56,40:2:;394:64,66,68,81,76,50:'
        + '2:;395:84,86,88,111,101,60:2g:;396:40,55,30,30,30,60:09:;397:55,75,50,40,40,80:09:;398:85,120,70,50,60,100:09:;399:59,'
        + '45,40,35,40,31:0:;400:79,85,60,55,60,71:02:;401:37,25,41,25,41,25:b:;402:77,85,51,55,51,65:b:;403:45,65,34,40,34,45:4:'
        + ';404:60,85,49,60,49,60:4:;405:80,120,79,95,79,70:4:;406:40,30,35,50,70,55:37:;407:60,70,65,125,105,90:37:;408:67,125,4'
        + '0,30,30,58:c:;409:97,165,60,65,50,58:c:;410:30,42,118,42,88,30:cg:;411:60,52,168,47,138,30:cg:;412:40,29,45,29,45,36:b'
        + ':;413:60,59,85,79,105,36:b3:;414:70,94,50,94,50,66:b9:;415:30,30,42,30,42,70:b9:;416:70,80,102,80,102,40:b9:;417:60,45'
        + ',70,45,90,95:4:;418:55,65,35,60,30,85:2:;419:85,105,55,85,50,115:2:;420:45,35,45,62,53,35:3:;421:70,60,70,87,78,85:3:;'
        + '422:76,48,48,57,62,34:2:;423:111,83,68,92,82,39:28:;424:75,100,66,60,66,115:0:;425:90,50,34,60,44,70:d9:;426:150,80,44'
        + ',90,54,80:d9:;427:55,66,44,44,56,85:0:;428:65,76,84,54,96,105:0:;429:60,60,60,105,105,105:d:;430:100,125,52,105,52,71:'
        + 'f9:;431:49,55,42,42,37,85:0:;432:71,82,64,64,59,112:0:;433:45,30,50,65,50,45:a:;434:63,63,47,41,41,74:7f:;435:103,93,6'
        + '7,71,61,84:7f:;436:57,24,86,24,86,23:ga:;437:67,89,116,79,116,33:ga:;438:50,80,95,10,45,10:c:;439:20,25,45,70,90,60:ah'
        + ':;440:100,5,5,15,65,30:0:;441:76,65,45,92,42,91:09:;442:50,92,108,92,108,35:df:;443:58,70,45,40,45,42:e8:;444:68,90,65'
        + ',50,55,82:e8:;445:108,130,95,80,85,102:e8:;446:135,85,40,40,85,5:0:;447:40,70,40,35,40,60:6:;448:70,110,70,115,70,90:6'
        + 'g:;449:68,72,78,38,42,32:8:;450:108,112,118,68,72,47:8:;451:40,50,90,30,55,65:7b:;452:70,90,110,60,75,95:7f:;453:48,61'
        + ',40,61,40,50:76:;454:83,106,65,86,65,85:76:;455:74,100,72,90,72,46:3:;456:49,49,56,49,61,66:2:;457:69,69,76,69,86,91:2'
        + ':;458:45,20,50,60,120,50:29:;459:60,62,50,62,60,40:35:;460:90,92,75,92,85,60:35:;461:70,120,65,45,85,125:f5:;462:70,70'
        + ',115,130,90,60:4g:;463:110,85,95,80,95,50:0:;464:115,140,130,55,55,40:8c:;465:100,100,125,110,50,50:3:;466:75,123,67,9'
        + '5,85,95:4:;467:75,95,67,125,95,83:1:;468:85,50,95,120,115,80:h9:;469:86,76,86,116,56,95:b9:;470:65,110,130,60,65,95:3:'
        + ';471:65,60,110,130,95,65:5:;472:75,95,125,45,75,95:89:;473:110,130,80,70,60,80:58:;474:85,80,70,135,75,90:0:;475:68,12'
        + '5,65,65,115,80:a6:;476:60,55,145,75,150,40:cg:;477:45,100,135,65,135,45:d:;478:70,80,70,80,70,110:5d:;479:50,50,77,95,'
        + '77,91:4d:;480:75,75,130,75,130,95:a:L;481:80,105,105,105,105,80:a:L;482:75,125,70,125,70,115:a:L;483:100,120,120,150,1'
        + '00,90:ge:L;484:90,120,100,150,120,100:2e:L;485:91,90,106,130,106,77:1g:L;486:110,160,110,80,110,100:0:L;487:150,100,12'
        + '0,100,120,90:de:L;488:120,70,110,75,120,85:a:L;489:80,80,80,80,80,80:2:M;490:100,100,100,100,100,100:2:M;491:70,90,90,'
        + '135,90,125:f:M;492:100,100,100,100,100,100:3:M;493:120,120,120,120,120,120:0:M;494:100,100,100,100,100,100:a1:M;495:45'
        + ',45,55,45,55,63:3:;496:60,60,75,60,75,83:3:;497:75,75,95,75,95,113:3:;498:65,63,45,45,45,45:1:;499:90,93,55,70,55,55:1'
        + '6:;500:110,123,65,100,65,65:16:;501:55,55,45,63,45,45:2:;502:75,75,60,83,60,60:2:;503:95,100,85,108,70,70:2:;504:45,55'
        + ',39,35,39,42:0:;505:60,85,69,60,69,77:0:;506:45,60,45,25,45,55:0:;507:65,80,65,35,65,60:0:;508:85,110,90,45,90,80:0:;5'
        + '09:41,50,37,50,37,66:f:;510:64,88,50,88,50,106:f:;511:50,53,48,53,48,64:3:;512:75,98,63,98,63,101:3:;513:50,53,48,53,4'
        + '8,64:1:;514:75,98,63,98,63,101:1:;515:50,53,48,53,48,64:2:;516:75,98,63,98,63,101:2:;517:76,25,45,67,55,24:a:;518:116,'
        + '55,85,107,95,29:a:;519:50,55,50,36,30,43:09:;520:62,77,62,50,42,65:09:;521:80,115,80,65,55,93:09:;522:45,60,32,50,32,7'
        + '6:4:;523:75,100,63,80,63,116:4:;524:55,75,85,25,25,15:c:;525:70,105,105,50,40,20:c:;526:85,135,130,60,80,25:c:;527:65,'
        + '45,43,55,43,72:a9:;528:67,57,55,77,55,114:a9:;529:60,85,40,30,45,68:8:;530:110,135,60,50,65,88:8g:;531:103,60,86,60,86'
        + ',50:0:;532:75,80,55,25,35,35:6:;533:85,105,85,40,50,40:6:;534:105,140,95,55,65,45:6:;535:50,50,40,50,40,64:2:;536:75,6'
        + '5,55,65,55,69:28:;537:105,95,75,85,75,74:28:;538:120,100,85,30,85,45:6:;539:75,125,75,30,75,85:6:;540:45,53,70,40,60,4'
        + '2:b3:;541:55,63,90,50,80,42:b3:;542:75,103,80,70,80,92:b3:;543:30,45,59,30,39,57:b7:;544:40,55,99,40,79,47:b7:;545:60,'
        + '100,89,55,69,112:b7:;546:40,27,60,37,50,66:3h:;547:60,67,85,77,75,116:3h:;548:45,35,50,70,50,30:3:;549:70,60,75,110,75'
        + ',90:3:;550:70,92,65,80,55,98:2:;551:50,72,35,35,35,65:8f:;552:60,82,45,45,45,74:8f:;553:95,117,80,65,70,92:8f:;554:70,'
        + '90,45,15,45,50:1:;555:105,140,55,30,55,95:1:;556:75,86,67,106,67,60:3:;557:50,65,85,35,35,55:bc:;558:70,105,125,65,75,'
        + '45:bc:;559:50,75,70,35,70,48:f6:;560:65,90,115,45,115,58:f6:;561:72,58,80,103,80,97:a9:;562:38,30,85,55,65,30:d:;563:5'
        + '8,50,145,95,105,30:d:;564:54,78,103,53,45,22:2c:;565:74,108,133,83,65,32:2c:;566:55,112,45,74,45,70:c9:;567:75,140,65,'
        + '112,65,110:c9:;568:50,50,62,40,62,65:7:;569:80,95,82,60,82,75:7:;570:40,65,40,80,40,65:f:;571:60,105,60,120,60,105:f:;'
        + '572:55,50,40,40,40,75:0:;573:75,95,60,65,60,115:0:;574:45,30,50,55,65,45:a:;575:60,45,70,75,85,55:a:;576:70,55,95,95,1'
        + '10,65:a:;577:45,30,40,105,50,20:a:;578:65,40,50,125,60,30:a:;579:110,65,75,125,85,30:a:;580:62,44,50,44,50,55:29:;581:'
        + '75,87,63,87,63,98:29:;582:36,50,50,65,60,44:5:;583:51,65,65,80,75,59:5:;584:71,95,85,110,95,79:5:;585:60,60,50,40,50,7'
        + '5:03:;586:80,100,70,60,70,95:03:;587:55,75,60,75,60,103:49:;588:50,75,45,40,45,60:b:;589:70,135,105,60,105,20:bg:;590:'
        + '69,55,45,55,55,15:37:;591:114,85,70,85,80,30:37:;592:55,40,50,65,85,40:2d:;593:100,60,70,85,105,60:2d:;594:165,75,80,4'
        + '0,45,65:2:;595:50,47,50,57,50,65:b4:;596:70,77,60,97,60,108:b4:;597:44,50,91,24,86,10:3g:;598:74,94,131,54,116,20:3g:;'
        + '599:40,55,70,45,60,30:g:;600:60,80,95,70,85,50:g:;601:60,100,115,70,85,90:g:;602:35,55,40,45,40,60:4:;603:65,85,70,75,'
        + '70,40:4:;604:85,115,80,105,80,50:4:;605:55,55,55,85,55,30:a:;606:75,75,75,125,95,40:a:;607:50,30,55,65,55,20:d1:;608:6'
        + '0,40,60,95,60,55:d1:;609:60,55,90,145,90,80:d1:;610:46,87,60,30,40,57:e:;611:66,117,70,40,50,67:e:;612:76,147,90,60,70'
        + ',97:e:;613:55,70,40,60,40,40:5:;614:95,130,80,70,80,50:5:;615:80,50,50,95,135,105:5:;616:50,40,85,40,65,25:b:;617:80,7'
        + '0,40,100,60,145:b:;618:109,66,84,81,99,32:84:;619:45,85,50,55,50,65:6:;620:65,125,60,95,60,105:6:;621:77,120,90,60,90,'
        + '48:e:;622:59,74,50,35,50,35:8d:;623:89,124,80,55,80,55:8d:;624:45,85,70,40,40,60:fg:;625:65,125,100,60,70,70:fg:;626:9'
        + '5,110,95,40,95,55:0:;627:70,83,50,37,50,60:09:;628:100,123,75,57,75,80:09:;629:70,55,75,45,65,60:f9:;630:110,65,105,55'
        + ',95,80:f9:;631:85,97,66,105,66,65:1:;632:58,109,112,48,48,109:bg:;633:52,65,50,45,50,38:fe:;634:72,85,70,65,70,58:fe:;'
        + '635:92,105,90,125,90,98:fe:;636:55,85,55,50,55,60:b1:;637:85,60,65,135,105,100:b1:;638:91,90,129,90,72,108:g6:L;639:91'
        + ',129,90,72,90,108:c6:L;640:91,90,72,90,129,108:36:L;641:79,115,70,125,80,111:9:L;642:79,115,70,125,80,111:49:L;643:100'
        + ',120,100,150,120,90:e1:L;644:100,150,120,120,100,90:e4:L;645:89,125,90,115,80,101:89:L;646:125,130,90,130,90,95:e5:L;6'
        + '47:91,72,90,129,90,108:26:M;648:100,77,77,128,128,90:0a:M;649:71,120,95,120,95,99:bg:M;650:56,61,65,48,45,38:3:;651:61'
        + ',78,95,56,58,57:3:;652:88,107,122,74,75,64:36:;653:40,45,40,62,60,60:1:;654:59,59,58,90,70,73:1:;655:75,69,72,114,100,'
        + '104:1a:;656:41,56,40,62,44,71:2:;657:54,63,52,83,56,97:2:;658:72,95,67,103,71,122:2f:;659:38,36,38,32,36,57:0:;660:85,'
        + '56,77,50,77,78:08:;661:45,50,43,40,38,62:09:;662:62,73,55,56,52,84:19:;663:78,81,71,74,69,126:19:;664:38,35,40,27,25,3'
        + '5:b:;665:45,22,60,27,30,29:b:;666:80,52,50,90,50,89:b9:;667:62,50,58,73,54,72:10:;668:86,68,72,109,66,106:10:;669:44,3'
        + '8,39,61,79,42:h:;670:54,45,47,75,98,52:h:;671:78,65,68,112,154,75:h:;672:66,65,48,62,57,52:3:;673:123,100,62,97,81,68:'
        + '3:;674:67,82,62,46,48,43:6:;675:95,124,78,69,71,58:6f:;676:75,80,60,65,90,102:0:;677:62,48,54,63,60,68:a:;678:74,48,76'
        + ',83,81,104:a:;679:45,80,100,35,37,28:gd:;680:59,110,150,45,49,35:gd:;681:60,50,140,50,140,60:gd:;682:78,52,60,63,65,23'
        + ':h:;683:101,72,72,99,89,29:h:;684:62,48,66,59,57,49:h:;685:82,80,86,85,75,72:h:;686:53,54,53,37,46,45:fa:;687:86,92,88'
        + ',68,75,73:fa:;688:42,52,67,39,56,50:c2:;689:72,105,115,54,86,68:c2:;690:50,60,60,60,60,30:72:;691:65,75,90,97,123,44:7'
        + 'e:;692:50,53,62,58,63,44:2:;693:71,73,88,120,89,59:2:;694:44,38,33,61,43,70:40:;695:62,55,52,109,94,109:40:;696:58,89,'
        + '77,45,45,48:ce:;697:82,121,119,69,59,71:ce:;698:77,59,50,67,63,46:c5:;699:123,77,72,99,92,58:c5:;700:95,65,65,110,130,'
        + '60:h:;701:78,92,75,74,63,118:69:;702:67,58,57,81,67,101:4h:;703:50,50,150,50,150,50:ch:;704:45,50,35,55,75,40:e:;705:6'
        + '8,75,53,83,113,60:e:;706:90,100,70,110,150,80:e:;707:57,80,91,80,87,75:gh:;708:43,70,48,50,60,38:d3:;709:85,110,76,65,'
        + '82,56:d3:;710:49,66,70,44,55,51:d3:;711:65,90,122,58,75,84:d3:;712:55,69,85,32,35,28:5:;713:95,117,184,44,46,28:5:;714'
        + ':40,30,35,45,40,55:9e:;715:85,70,80,97,80,123:9e:;716:126,131,95,131,98,99:h:L;717:126,131,95,131,98,99:f9:L;718:108,1'
        + '00,121,81,95,95:e8:L;719:50,100,150,100,150,50:ch:M;720:80,110,60,150,130,70:ad:M;721:80,110,120,130,90,70:12:M;';
    // 游戏 Mega / 原始形态物种（id 7xxxx = 基础编号×10 + 形态序号；种族值/属性来自游戏 DEX；G 标记 Mega 形态）
    var REC_MEGA_RAW = ''
        + '70031:80,100,123,122,120,80:37:G;70061:78,130,111,130,85,100:1e:G;'
        + '70062:78,104,78,159,115,100:19:G;70091:79,103,120,135,115,78:2:G;'
        + '70151:65,150,40,15,80,145:b7:G;70181:83,80,80,135,80,121:09:G;'
        + '70651:55,50,65,175,105,150:a:G;70801:95,75,180,130,80,30:2a:G;'
        + '70941:60,65,80,170,95,130:d7:G;71151:105,125,100,60,100,100:0:G;'
        + '71271:65,155,120,65,90,105:b9:G;71301:95,155,109,70,130,81:2f:G;'
        + '71421:80,135,85,70,95,150:c9:G;71501:106,190,100,154,100,130:a6:LG;'
        + '71502:106,150,70,194,120,140:a:LG;71811:90,95,105,165,110,45:4e:G;'
        + '72081:75,125,230,55,95,30:g8:G;72121:70,150,140,65,100,75:bg:G;'
        + '72141:80,185,115,40,105,75:b6:G;72291:75,90,90,140,90,115:f1:G;'
        + '72481:100,164,150,95,120,71:cf:G;72541:70,110,75,145,85,145:3e:G;'
        + '72571:80,160,80,130,80,100:16:G;72601:100,150,110,95,110,70:28:G;'
        + '72821:68,85,65,165,135,100:ah:G;73021:50,85,125,85,115,20:fd:G;'
        + '73031:50,105,125,55,95,50:gh:G;73061:70,140,230,60,80,50:g:G;'
        + '73081:60,100,85,80,85,100:6a:G;73101:70,75,80,135,80,135:4:G;'
        + '73191:70,140,70,110,65,105:2f:G;73231:70,120,100,145,105,20:18:G;'
        + '73341:75,110,110,110,105,80:eh:G;73541:64,165,75,93,83,75:d:G;'
        + '73591:65,150,60,115,60,115:f:G;73621:80,120,80,120,80,100:5:G;'
        + '73731:95,145,130,120,90,120:e9:G;73761:80,145,150,105,110,110:ga:G;'
        + '73801:80,100,120,140,150,110:ea:LG;73811:80,130,100,160,120,110:ea:LG;'
        + '73821:100,150,90,180,160,90:2:LG;73831:100,180,160,150,90,90:81:LG;'
        + '73841:105,180,100,180,100,115:e9:LG;74281:65,136,94,54,96,135:06:G;'
        + '74451:108,170,115,120,95,92:e8:G;74481:70,145,88,140,70,112:6g:G;'
        + '74601:90,132,105,132,105,30:35:G;74751:68,165,95,65,115,110:a6:G;'
        + '75311:103,60,126,80,126,50:0h:G;77191:50,160,110,160,110,110:ch:MG;';

    // 游戏特殊形态物种（5 位 id = 基础图鉴号×100 + 形态序号，如 64901 水流卡带盖诺赛克特、64601 暗黑酋雷姆、38601 攻击形态代欧奇希斯）
    var REC_FORM_RAW = ''
        + '17201:20,40,15,35,35,60:4:;20101:48,72,48,72,48,48:a:;20102:48,72,48,72,48,48:a:;'
        + '20103:48,72,48,72,48,48:a:;20104:48,72,48,72,48,48:a:;20105:48,72,48,72,48,48:a:;'
        + '20106:48,72,48,72,48,48:a:;20107:48,72,48,72,48,48:a:;20108:48,72,48,72,48,48:a:;'
        + '20109:48,72,48,72,48,48:a:;20110:48,72,48,72,48,48:a:;20111:48,72,48,72,48,48:a:;'
        + '20112:48,72,48,72,48,48:a:;20113:48,72,48,72,48,48:a:;20114:48,72,48,72,48,48:a:;'
        + '20115:48,72,48,72,48,48:a:;20116:48,72,48,72,48,48:a:;20117:48,72,48,72,48,48:a:;'
        + '20118:48,72,48,72,48,48:a:;20119:48,72,48,72,48,48:a:;20120:48,72,48,72,48,48:a:;'
        + '20121:48,72,48,72,48,48:a:;20122:48,72,48,72,48,48:a:;20123:48,72,48,72,48,48:a:;'
        + '20124:48,72,48,72,48,48:a:;20125:48,72,48,72,48,48:a:;20126:48,72,48,72,48,48:a:;'
        + '20127:48,72,48,72,48,48:a:;35101:70,70,70,70,70,70:1:;35102:70,70,70,70,70,70:2:;'
        + '35103:70,70,70,70,70,70:5:;38601:50,180,20,180,20,150:a:M;38602:50,70,160,70,160,90:a:M;'
        + '38603:50,95,90,95,90,180:a:M;41201:40,29,45,29,45,36:b:;41202:40,29,45,29,45,36:b:;'
        + '41301:60,79,105,59,85,36:b8:;41302:60,69,95,69,95,36:bg:;42101:70,60,70,87,78,85:3:;'
        + '42201:76,48,48,57,62,34:2:;42301:111,83,68,92,82,39:28:;47901:50,65,107,105,107,86:41:;'
        + '47902:50,65,107,105,107,86:42:;47903:50,65,107,105,107,86:45:;'
        + '47904:50,65,107,105,107,86:49:;47905:50,65,107,105,107,86:43:;'
        + '48701:150,120,100,120,100,90:de:L;49201:100,103,75,120,75,127:39:M;'
        + '49301:120,120,120,120,120,120:1:M;49302:120,120,120,120,120,120:2:M;'
        + '49303:120,120,120,120,120,120:3:M;49304:120,120,120,120,120,120:4:M;'
        + '49305:120,120,120,120,120,120:5:M;49306:120,120,120,120,120,120:6:M;'
        + '49307:120,120,120,120,120,120:7:M;49308:120,120,120,120,120,120:8:M;'
        + '49309:120,120,120,120,120,120:9:M;49310:120,120,120,120,120,120:a:M;'
        + '49311:120,120,120,120,120,120:b:M;49312:120,120,120,120,120,120:c:M;'
        + '49313:120,120,120,120,120,120:d:M;49314:120,120,120,120,120,120:e:M;'
        + '49315:120,120,120,120,120,120:f:M;49316:120,120,120,120,120,120:g:M;'
        + '49317:120,120,120,120,120,120:h:M;52101:80,115,80,65,55,93:09:;55001:70,92,65,80,55,98:2:;'
        + '55501:105,30,105,140,105,55:1a:;58501:60,60,50,40,50,75:03:;58502:60,60,50,40,50,75:03:;'
        + '58503:60,60,50,40,50,75:03:;58601:80,100,70,60,70,95:03:;58602:80,100,70,60,70,95:03:;'
        + '58603:80,100,70,60,70,95:03:;59201:55,40,50,65,85,40:2d:;59301:100,60,70,85,105,60:2d:;'
        + '64101:79,100,80,110,90,121:9:L;64201:79,105,70,145,80,101:49:L;'
        + '64501:89,145,90,105,80,91:89:L;64601:125,170,100,120,90,95:e5:L;'
        + '64602:125,120,90,170,100,95:e5:L;64801:100,128,90,77,77,128:06:M;'
        + '64901:71,120,95,120,95,99:bg:M;64902:71,120,95,120,95,99:bg:M;'
        + '64903:71,120,95,120,95,99:bg:M;64904:71,120,95,120,95,99:bg:M;66601:80,52,50,90,50,89:b9:;'
        + '66602:80,52,50,90,50,89:b9:;66603:80,52,50,90,50,89:b9:;66604:80,52,50,90,50,89:b9:;'
        + '66605:80,52,50,90,50,89:b9:;66606:80,52,50,90,50,89:b9:;66607:80,52,50,90,50,89:b9:;'
        + '66608:80,52,50,90,50,89:b9:;66609:80,52,50,90,50,89:b9:;66610:80,52,50,90,50,89:b9:;'
        + '66611:80,52,50,90,50,89:b9:;66612:80,52,50,90,50,89:b9:;66613:80,52,50,90,50,89:b9:;'
        + '66614:80,52,50,90,50,89:b9:;66615:80,52,50,90,50,89:b9:;66616:80,52,50,90,50,89:b9:;'
        + '66617:80,52,50,90,50,89:b9:;66618:80,52,50,90,50,89:b9:;66619:80,52,50,90,50,89:b9:;'
        + '66801:86,68,72,109,66,106:10:;66901:44,38,39,61,79,42:h:;66902:44,38,39,61,79,42:h:;'
        + '66903:44,38,39,61,79,42:h:;66904:44,38,39,61,79,42:h:;67001:54,45,47,75,98,52:h:;'
        + '67002:54,45,47,75,98,52:h:;67003:54,45,47,75,98,52:h:;67004:54,45,47,75,98,52:h:;'
        + '67101:78,65,68,112,154,75:h:;67102:78,65,68,112,154,75:h:;67103:78,65,68,112,154,75:h:;'
        + '67104:78,65,68,112,154,75:h:;67601:75,80,60,65,90,102:0:;67602:75,80,60,65,90,102:0:;'
        + '67603:75,80,60,65,90,102:0:;67604:75,80,60,65,90,102:0:;67605:75,80,60,65,90,102:0:;'
        + '67606:75,80,60,65,90,102:0:;67607:75,80,60,65,90,102:0:;67608:75,80,60,65,90,102:0:;'
        + '67609:75,80,60,65,90,102:0:;67801:74,48,76,83,81,104:a:;68101:60,140,50,140,50,60:gd:;72001:80,160,60,170,130,80:af:M;';

    // 属性相克表：18×18，行=进攻属性、列=防御属性（REC_TYPES_EN 顺序）；字符 0=无效 1=½× 2=1× 3=2×
    var REC_TYPE_CHART_RAW = ''
        + '222222222222102212'
        + '211323222223121232'
        + '231122223222321222'
        + '213122213121321212'
        + '223112220322221222'
        + '211321223322223212'
        + '322223212111302331'
        + '222322211222112203'
        + '232132232021322232'
        + '222312322223122212'
        + '222222332212222012'
        + '212322112132212311'
        + '232223121323222212'
        + '022222222232232122'
        + '222222222222223210'
        + '222222122232232121'
        + '211213222222322213'
        + '212222312222223312';
    var REC_SP_CACHE = null;
    var REC_CHART_STR = null;

    function recSpecies(id) {
        if (!REC_SP_CACHE) {
            REC_SP_CACHE = {};
            function parseSpRaw(raw) {
                String(raw || '').split(';').forEach(function (row) {
                    if (!row) return;
                    var p = row.split(':');
                    if (p.length < 4) return;
                    var st = p[1].split(',');
                    var tc = p[2] || '';
                    var types = [];
                    for (var i = 0; i < tc.length; i++) {
                        var v = '0123456789abcdefgh'.indexOf(tc.charAt(i));
                        if (v >= 0) types.push(v);
                    }
                    var stats = {
                        hp: +st[0] || 0, atk: +st[1] || 0, def: +st[2] || 0,
                        spa: +st[3] || 0, spd: +st[4] || 0, spe: +st[5] || 0
                    };
                    var fl = p[3] || '';
                    var spRow = {
                        id: +p[0], stats: stats, types: types, flags: fl,
                        legendary: fl.indexOf('L') >= 0, mythical: fl.indexOf('M') >= 0,
                        bst: stats.hp + stats.atk + stats.def + stats.spa + stats.spd + stats.spe
                    };
                    if (fl.indexOf('G') >= 0) { spRow.mega = true; spRow.baseId = recMegaBaseId(spRow.id); }
                    else if (spRow.id >= 10000) {
                        // 特殊形态（5 位 id）：基础图鉴号 + 形态序号（如 64901 水流卡带盖诺赛克特）
                        spRow.isForm = true; spRow.baseId = recFormBaseId(spRow.id);
                    }
                    REC_SP_CACHE[+p[0]] = spRow;
                });
            }
            parseSpRaw(REC_SPECIES_RAW);
            parseSpRaw(REC_MEGA_RAW);
            parseSpRaw(REC_FORM_RAW);
        }
        var spHit = REC_SP_CACHE[+id] || null;
        if (!spHit && +id > 721) {
            // 线上新增 / 未内置的 Mega 与特殊形态兜底：直接读游戏 DEX（属性 / 种族值 / 传说标记）
            try {
                var Gsp = sealMod && sealMod.Game;
                var dsp = Gsp && Gsp.DEX && Gsp.DEX[+id];
                if (dsp && dsp.stats && Array.isArray(dsp.types)) {
                    var tlist = [];
                    for (var ti = 0; ti < dsp.types.length; ti++) {
                        var tvi = recTypeIdx(dsp.types[ti]);
                        if (tvi >= 0 && tlist.indexOf(tvi) < 0) tlist.push(tvi);
                    }
                    if (tlist.length) {
                        var st2 = { hp: +dsp.stats.hp || 0, atk: +dsp.stats.atk || 0, def: +dsp.stats.def || 0, spa: +dsp.stats.spa || 0, spd: +dsp.stats.spd || 0, spe: +dsp.stats.spe || 0 };
                        var isMegaDyn = !!dsp.mega || (+id > 70000 && +id < 80000 && !dsp.form);
                        spHit = REC_SP_CACHE[+id] = {
                            id: +id, stats: st2, types: tlist, flags: (isMegaDyn ? 'G' : '') + (dsp.legendary ? 'L' : '') + (dsp.mythical ? 'M' : ''),
                            legendary: !!dsp.legendary, mythical: !!dsp.mythical,
                            mega: isMegaDyn,
                            isForm: !isMegaDyn && (+id >= 10000),
                            baseId: isMegaDyn ? recMegaBaseId(id) : recFormBaseId(id),
                            bst: st2.hp + st2.atk + st2.def + st2.spa + st2.spd + st2.spe
                        };
                    }
                }
            } catch (eDyn) { /* ignore */ }
        }
        return spHit;
    }

    function recTypeMult(atkIdx, defIdx) {
        if (REC_CHART_STR == null) REC_CHART_STR = String(REC_TYPE_CHART_RAW || '');
        if (atkIdx < 0 || atkIdx > 17 || defIdx < 0 || defIdx > 17) return 1;
        var c = REC_CHART_STR.charAt(atkIdx * 18 + defIdx);
        return c === '0' ? 0 : c === '1' ? 0.5 : c === '3' ? 2 : 1;
    }
    // 一组属性（进攻）对另一组属性的最高倍率
    function recTypeEff(atkTypes, defTypes) {
        var best = 0;
        for (var i = 0; i < atkTypes.length; i++) {
            var m = 1;
            for (var j = 0; j < defTypes.length; j++) m *= recTypeMult(atkTypes[i], defTypes[j]);
            if (m > best) best = m;
        }
        return best;
    }
    function recTypeNames(types) {
        return (types || []).map(function (i) { return REC_TYPES[i] || String(i); }).join('/');
    }

    // 参考站 lookups：Mega 石 → 物种，及物种 → 可用的 Mega 石（来自 side_modes.mega_gems）
    var REC_MEGA_SPECIES = { venusaurite: 3, 'charizardite-x': 6, 'charizardite-y': 6, blastoisinite: 9, beedrillite: 15, pidgeotite: 18, alakazite: 65, slowbronite: 80, gengarite: 94, kangaskhanite: 115, pinsirite: 127, gyaradosite: 130, aerodactylite: 142, ampharosite: 181, steelixite: 208, scizorite: 212, heracronite: 214, houndoominite: 229, tyranitarite: 248, sceptilite: 254, blazikenite: 257, swampertite: 260, gardevoirite: 282, sablenite: 302, mawilite: 303, aggronite: 306, medichamite: 308, manectite: 310, sharpedonite: 319, cameruptite: 323, altarianite: 334, banettite: 354, absolite: 359, glalitite: 362, salamencite: 373, metagrossite: 376, lopunnite: 428, garchompite: 445, lucarionite: 448, abomasite: 460, galladite: 475, audinite: 531 };
    var REC_SPECIES_STONES = null;
    function recStonesForSpecies(id) {
        if (!REC_SPECIES_STONES) {
            REC_SPECIES_STONES = {};
            Object.keys(REC_MEGA_SPECIES).forEach(function (stone) {
                var sp = REC_MEGA_SPECIES[stone];
                if (!REC_SPECIES_STONES[sp]) REC_SPECIES_STONES[sp] = [];
                REC_SPECIES_STONES[sp].push(stone);
            });
        }
        return (REC_SPECIES_STONES[+id] || []).slice();
    }
    function recStoneSlot(save, kind, stone) {
        var mg = (save && save.mega) || {};
        var store = mg[kind] || {};
        var v = store[stone];
        return v ? (Number(v[0]) || 0) + (Number(v[1]) || 0) > 0 : false;
    }
    // 该槽位还有几颗「未消耗」的超级石（游戏 Mega.evolve 消耗的是 [可用, 已用] 的第 0 项）
    function recStoneReadyCount(save, kind, stone) {
        var mg = (save && save.mega) || {};
        var store = mg[kind] || {};
        var v = store[stone];
        if (!v) return 0;
        var n = Array.isArray(v) ? Number(v[0]) : Number(v);
        return (isFinite(n) && n > 0) ? Math.floor(n) : 0;
    }
    // Mega / 原始形态 id（70000 + 基础图鉴号×10 + 形态序号，如 72571 = 超级火焰鸡）
    var REC_MEGA_NAME_EX = {
        70061: '超级喷火龙X', 70062: '超级喷火龙Y', 71501: '超级超梦X', 71502: '超级超梦Y',
        73821: '原始盖欧卡', 73831: '原始固拉多'
    };
    function recMegaBaseId(id) {
        var n = +id;
        if (!(n > 70000 && n < 80000)) return 0;
        var b = Math.floor((n - 70000) / 10);
        return (b >= 1 && b <= 1025) ? b : 0;
    }
    function recMegaName(id) {
        var n = +id;
        if (REC_MEGA_NAME_EX[n]) return REC_MEGA_NAME_EX[n];
        var b = recMegaBaseId(n);
        if (b > 0 && b <= MON_CN.length) return '超级' + MON_CN[b - 1];
        return 'Mega#' + n;
    }
    // 特殊形态（5 位 id = 基础图鉴号×100 + 形态序号，如 64901 水流卡带盖诺赛克特 / 64601 暗黑酋雷姆 / 38601 攻击形态代欧奇希斯）
    var REC_FORM_NAME_CN = {
        17201: '刺刺耳皮丘',
        35101: '飘浮泡泡 (太阳形态)', 35102: '飘浮泡泡 (雨天形态)', 35103: '飘浮泡泡 (雪云形态)',
        38601: '代欧奇希斯 (攻击形态)', 38602: '代欧奇希斯 (防御形态)', 38603: '代欧奇希斯 (速度形态)',
        41301: '结草贵妇 (砂衣)', 41302: '结草贵妇 (垃圾衣)',
        42301: '海兔兽 (东海)', 47901: '洛托姆 (加热形态)', 47902: '洛托姆 (清洗形态)',
        47903: '洛托姆 (结冰形态)', 47904: '洛托姆 (旋转形态)', 47905: '洛托姆 (切割形态)',
        48701: '骑拉帝纳 (起源形态)', 49201: '谢米 (天空形态)',
        52101: '高傲雉鸡 (雌性)', 55001: '野蛮鲈鱼 (蓝条纹)', 55501: '达摩狒狒 (达摩模式)',
        58501: '四季鹿 (夏季)', 58502: '四季鹿 (秋季)', 58503: '四季鹿 (冬季)',
        58601: '萌芽鹿 (夏季)', 58602: '萌芽鹿 (秋季)', 58603: '萌芽鹿 (冬季)',
        59201: '轻飘飘 (雌性)', 59301: '胖嘟嘟 (雌性)',
        64101: '龙卷云 (灵兽形态)', 64201: '雷电云 (灵兽形态)', 64501: '土地云 (灵兽形态)',
        64601: '暗黑酋雷姆', 64602: '焰白酋雷姆', 64801: '美洛耶塔 (舞步形态)',
        64901: '盖诺赛克特 (水流卡带)', 64902: '盖诺赛克特 (闪电卡带)',
        64903: '盖诺赛克特 (火焰卡带)', 64904: '盖诺赛克特 (冰冻卡带)',
        42101: '樱花儿 (晴天形态)',
        66801: '火炎狮 (雌性)', 669: '花蓓蓓 (红色)', 66901: '花蓓蓓 (黄色)', 66902: '花蓓蓓 (橙色)',
        66903: '花蓓蓓 (蓝色)', 66904: '花蓓蓓 (白色)',
        67001: '花叶蒂 (黄花)', 67002: '花叶蒂 (橙花)', 67003: '花叶蒂 (蓝花)', 67004: '花叶蒂 (白花)',
        67101: '花洁夫人 (黄花)', 67102: '花洁夫人 (橙花)', 67103: '花洁夫人 (蓝花)', 67104: '花洁夫人 (白花)',
        67801: '超能妙喵 (雌性)', 68101: '坚盾剑怪 (刀剑形态)', 72001: '胡帕 (解放形态)'
    };
    // 未知图腾 28 种形态：201=A，20101–20125=B–Z，20126='!'，20127='?'
    (function () {
        var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        REC_FORM_NAME_CN[201] = '未知图腾 (A)';
        for (var i = 1; i < letters.length; i++) REC_FORM_NAME_CN[20100 + i] = '未知图腾 (' + letters.charAt(i) + ')';
        REC_FORM_NAME_CN[20126] = '未知图腾 (!)';
        REC_FORM_NAME_CN[20127] = '未知图腾 (?)';
    })();
    function recFormBaseId(id) {
        var n = +id;
        if (!(n >= 10000) || (n > 70000 && n < 80000) || n >= 90000) return 0;
        var b = Math.floor(n / 100), f = n % 100;
        if (f <= 0) return 0;
        return (b >= 1 && b <= 1025) ? b : 0;
    }
    function recMegaState(save, id) {
        var mb = recMegaBaseId(id);
        if (mb > 0) {
            // 存档里已是 Mega 形态的成员：本身即 Mega，不再消耗/需要超级石
            return { stones: [], normal: false, shiny: false, owned: true, ready: false, isForm: true, baseId: mb, keys: [], readyKeys: [] };
        }
        var stones = recStonesForSpecies(id);
        var normal = false, shiny = false, owned = [], readyKeys = [], readyN = 0, readyS = 0;
        stones.forEach(function (st) {
            var g = recStoneSlot(save, 'g', st), s = recStoneSlot(save, 's', st);
            if (g) normal = true;
            if (s) shiny = true;
            if (g || s) owned.push(st);
            var rn = recStoneReadyCount(save, 'g', st), rs = recStoneReadyCount(save, 's', st);
            if (rn > 0) readyN++;
            if (rs > 0) readyS++;
            if (rn > 0 || rs > 0) readyKeys.push(st);
        });
        return { stones: stones, normal: normal, shiny: shiny, owned: owned.length > 0, keys: owned,
            ready: readyKeys.length > 0, readyKeys: readyKeys, readyNormal: readyN > 0, readyShiny: readyS > 0, isForm: false, baseId: 0 };
    }

    // 参考站 makeOptimalTaste：以较高的攻击 / 特攻作为喜欢口味，另一项作为讨厌口味
    // （传说捕获 · 鬼系偏好特防坦克时固定为 讨厌特防 / 喜欢特防）
    function recTasteRule(sp, preferSpdTank) {
        var useAtk = sp.stats.atk >= sp.stats.spa;
        var hated = useAtk ? 'spa' : 'atk';
        if (preferSpdTank) return { h: hated, up: { spd: 25 } };
        var up = {};
        up[useAtk ? 'atk' : 'spa'] = 25;
        return { h: hated, up: up };
    }
    function recTasteText(t) {
        if (!t || typeof t !== 'object' || !t.h || !t.up) return '';
        var ups = Object.keys(t.up).filter(function (k) { return num(t.up[k], 0) > 0 && k !== t.h; });
        if (!ups.length) return '';
        return '喜欢 ' + ups.map(function (k) { return REC_STAT_CN[k] || k; }).join('/') +
            ' · 讨厌 ' + (REC_STAT_CN[t.h] || t.h);
    }
    function recMonTasteSame(a, b) {
        if (!a || !b || !a.h || !b.h) return false;
        if (a.h !== b.h) return false;
        var ka = Object.keys(a.up || {}).filter(function (k) { return num(a.up[k], 0) > 0; }).sort();
        var kb = Object.keys(b.up || {}).filter(function (k) { return num(b.up[k], 0) > 0; }).sort();
        return ka.length > 0 && ka.length === kb.length && ka.every(function (k, i) { return k === kb[i]; });
    }

    // 参考站 calcTowerMonSixStatSum：按实际等阶 / 异色 / 口味计算 6 项面板（资源档 f2p 强制 0 阶 / 无异色 / 无口味）
    function recCalcStats(sp, mon, opt) {
        var tc = (cfg && cfg.TASTE) || {};
        var tasteMax = positive(tc.MAX, REC_TASTE_DEF.MAX);
        var tasteCap = num(tc.CAP, REC_TASTE_DEF.CAP);
        var tasteLin = num(tc.LIN, REC_TASTE_DEF.LIN);
        var tasteDis0 = num(tc.DIS0, REC_TASTE_DEF.DIS0);
        var maxLv = (opt && opt.capLevel) ? Math.max(1, Math.min(100, Math.floor(opt.capLevel))) : 100;
        var assumeLevel = !!(opt && opt.assumeLevel);
        var assumeRank = !!(opt && opt.assumeRank);
        var level = assumeLevel ? maxLv : Math.max(1, Math.min(maxLv, Math.floor(num(mon.level, 1))));
        var luxury = opt && opt.tier === 'luxury';
        var rank = luxury ? (assumeRank ? 5 : Math.max(0, Math.min(5, Math.floor(num(mon.rank, 0))))) : 0;
        var shiny = luxury && !!mon.shiny;
        var mult = (shiny ? 1 + recShinyBonusFor(mon, 'luxury') : 1) * Math.pow(REC_RANK_STAT, rank);
        var taste = (luxury && mon.taste && typeof mon.taste === 'object') ? mon.taste : null;
        var tActive = !!(taste && taste.h && taste.up && Object.keys(taste.up).length);
        function other(base, key) {
            var tm = 1;
            if (tActive) {
                var rawUp = num(taste.up[key], 0);
                var m = Math.min(Math.max(rawUp, 0), tasteMax) / tasteMax;
                var eff = tasteCap * ((1 - tasteLin) * (1 - (1 - m) * (1 - m)) + tasteLin * m);
                tm = 1 + eff - (taste.h === key ? tasteDis0 : 0);
            }
            return Math.max(1, Math.floor((Math.floor(2 * base * level / 100) + 5) * mult * tm));
        }
        return {
            hp: Math.max(1, Math.floor((Math.floor(2 * sp.stats.hp * level / 100) + level + 10) * mult)),
            atk: other(sp.stats.atk, 'atk'), def: other(sp.stats.def, 'def'),
            spa: other(sp.stats.spa, 'spa'), spd: other(sp.stats.spd, 'spd'), spe: other(sp.stats.spe, 'spe'),
            mult: mult
        };
    }

    // 世界首领异色倍率：与游戏 WorldBoss.power 一致，固定使用 CONFIG.SHINY_STAT_BONUS（10%），
    // 不读取异色图鉴的 shinyStat（那是最多 +20%，只用于战斗面板，不用于世界首领战力）
    function recWorldBossShinyBonus() {
        var v = recCfgNum('SHINY_STAT_BONUS', REC_SHINY_BONUS);
        return (typeof v === 'number' && isFinite(v) && v >= 0) ? Math.min(0.2, v) : REC_SHINY_BONUS;
    }
    // 优先调用游戏真实 WorldBoss.power（拿到的是与当期线上包完全一致的实时战力）
    function recWorldBossGamePower(mon, tier, opt) {
        if (tier !== 'luxury') return null;
        if (opt && (opt.assumeRank || opt.assumeLevel)) return null;
        try {
            var WB = sealMod && sealMod.WorldBoss;
            var G = sealMod && sealMod.Game;
            if (!WB || typeof WB.power !== 'function' || !G) return null;
            var live = null;
            if (mon && mon.uid != null && typeof G.getMon === 'function') live = G.getMon(mon.uid);
            if (!live || !live.id) return null;
            // 解码值与实时存档需一致（等级 / 等阶 / 异色），避免显示与实时不符
            if (mon.id != null && +live.id !== +mon.id) return null;
            if (live.rank != null || mon.rank != null) {
                if (Math.floor(num(live.rank, 0)) !== Math.floor(num(mon.rank, 0))) return null;
            }
            if (!!live.shiny !== !!mon.shiny) return null;
            if (Math.floor(num(live.level, 1)) !== Math.floor(num(mon.level, 1))) return null;
            var p = WB.power(live);
            return (typeof p === 'number' && isFinite(p) && p >= 0) ? Math.floor(p) : null;
        } catch (e) { return null; }
    }
    // 参考站 calcWorldBossMonPower：max(atk, spa) 的有效值（异色固定 +10% / 每阶 ×RANK_STAT），不含口味
    function recWorldBossPower(sp, mon, tier, opt) {
        var liveP = recWorldBossGamePower(mon, tier, opt);
        if (liveP != null) return liveP;
        var capLv = (opt && opt.capLevel) ? Math.max(1, Math.min(100, Math.floor(opt.capLevel))) : 100;
        var level = (opt && opt.assumeLevel) ? capLv : Math.max(1, Math.min(100, Math.floor(num(mon.level, 1))));
        var luxury = tier === 'luxury';
        var rank = luxury ? ((opt && opt.assumeRank) ? 5 : Math.max(0, Math.min(5, Math.floor(num(mon.rank, 0))))) : 0;
        var mult = (luxury && mon.shiny ? 1 + recWorldBossShinyBonus() : 1) * Math.pow(recRankStat(), rank);
        function p(base) { return Math.floor((Math.floor(2 * base * level / 100) + 5) * mult); }
        return Math.max(p(sp.stats.atk), p(sp.stats.spa));
    }

    // 参考站 evalWorldBossTeam6：单队战报（Σpower → 时长 clamp(MIN_S, MAX_S) → 期望伤害 + ±SPREAD 浮动区间）
    function recEvalWorldBossTeam(team) {
        var WC = {};
        try { var c = recCfgSrc(); WC = (c && c.WORLDBOSS) || {}; } catch (e) { WC = {}; }
        var runS = num(WC.RUN_S, 60) || 60, ref = num(WC.REF, 1300) || 1300;
        var runExp = (typeof WC.RUN_EXP === 'number' && isFinite(WC.RUN_EXP)) ? WC.RUN_EXP : 0.5;
        var minS = num(WC.MIN_S, 20) || 20, maxS = num(WC.MAX_S, 80) || 80;
        var spread = num(WC.SPREAD, 0.1);
        var sumPower = 0;
        (team || []).forEach(function (r) { sumPower += num(r.power, 0); });
        var dur = sumPower > 0 ? Math.min(maxS, Math.max(minS, runS * Math.pow(sumPower / ref, runExp))) : 0;
        var dmg = 0;
        (team || []).forEach(function (r) { dmg += Math.round(num(r.power, 0) * dur); });
        return { sumPower: sumPower, durationS: dur, expectedDamage: dmg,
            lo: Math.round(dmg * (1 - spread)), hi: Math.round(dmg * (1 + spread)) };
    }

    // ================================================================
    // 模拟测算（结果汇总 / 面板战力因子）
    //   引擎优先级：
    //     · 通用胜率：游戏导出的 Adventure.winChance（与游戏 DUEL_RUNS=200 同源，Kt）
    //     · 游戏引擎不可用时回退本地逐回合模拟；本地模型补齐真实公式：
    //       HP = floor(statsOf.hp × min(HP_LEVEL_MAX, 1+HP_LEVEL_SCALE×Lv/100) × HP_BOOST)
    //       伤害含 LEVEL_GAP^(攻Lv−防Lv)、命中率 ACC_CURVE[40,150,80]、招式威力覆盖/多段/招牌
    //       等阶 ×RANK_STAT^rank（1.15^阶）；禁用招式（mon.ban）与游戏 learnOf 同口径生效
    //     · 层数目标（糖果 / 对战塔 / 地下）的胜率与输出占比由各自真实关卡生成器 / 真实引擎驱动
    // ================================================================
    var REC_WIN_K = 2.35;
    var REC_WIN_MEGA_MULT = 1.18;       // 超级进化近似 +18% 面板
    var REC_WIN_RAID_ALLY = 2.4;        // 团战 2 只己方 + 4 只随机助战 ≈ 己方 2 只 × 2.4
    var REC_WIN_THRESHOLDS = { single: 0.88, gauntlet: 0.84, league: 0.89 };
    var REC_WIN_BANDS = [
        { min: 0.90, cls: 'great', text: '稳过（优势明显）' },
        { min: 0.75, cls: 'good', text: '较稳（优势）' },
        { min: 0.55, cls: 'fair', text: '均势偏优（有翻车风险）' },
        { min: 0.35, cls: 'weak', text: '均势偏劣（建议补强）' },
        { min: 0.15, cls: 'bad', text: '劣势（较难通过）' },
        { min: 0, cls: 'dire', text: '很难通过（建议换队 / 提升）' }
    ];
    // 与游戏 CONFIG 同名的默认值（游戏 CONFIG 未加载 / 测试夹具缺字段时使用）
    var REC_GAME_DEF = {
        HP_LEVEL_SCALE: 1.5, HP_LEVEL_MAX: 2.5, HP_BOOST: 1.1, LEVEL_GAP: 1.06,
        CRIT_CHANCE: 1 / 24, CRIT_MULT: 1.5, RANK_STAT: 1.15,
        ACC_CURVE: [40, 150, 80], MULTI_HIT_ODDS: [0.35, 0.35, 0.15, 0.15],
        DUEL_RUNS: 200, MAX_ROUNDS: 200, STALL_ROUNDS: 8,
        TEAM_SIZE: 6, GYM_HP_MULT: 1.3, GYM_DAMAGE: 1.3, GYM_TEAM_EXP: 0.7,
        ENEMY_DAMAGE: { wild: 0.85, trainer: 0.9, static: 1 },
        LEAGUE_TRAINERS: { below: [6, 5, 4, 3], sizes: [2, 2, 3, 3] },
        LEGEND_ZONE: { RAGE: 8, BURST: 1, COUNTER: 0.3, RAGE_TEAM: true }
    };
    function recWinBand(p) {
        for (var i = 0; i < REC_WIN_BANDS.length; i++) {
            if (p >= REC_WIN_BANDS[i].min) return REC_WIN_BANDS[i];
        }
        return REC_WIN_BANDS[REC_WIN_BANDS.length - 1];
    }
    // 引擎/配置读取（游戏运行时 > CONFIG > 内置默认；任何异常都不影响本地回退）
    function recCfgSrc() {
        try { if (sealMod && sealMod.CONFIG) return sealMod.CONFIG; } catch (e) { /* ignore */ }
        return cfg || {};
    }
    function recCfgNum(key, def) {
        var c = recCfgSrc();
        var v = c && c[key];
        if (typeof v === 'number' && isFinite(v)) return v;
        return (REC_GAME_DEF[key] != null) ? REC_GAME_DEF[key] : def;
    }
    function recAccCurve() {
        var c = recCfgSrc();
        var a = c && c.ACC_CURVE;
        if (Array.isArray(a) && a.length >= 3 && isFinite(+a[0]) && isFinite(+a[1]) && isFinite(+a[2])) return a;
        return REC_GAME_DEF.ACC_CURVE;
    }
    // 区域传说 / 精英 Boss（LegendZones 节点）怒气配置（CONFIG.LEGEND_ZONE）
    function recLegendZoneCfg() {
        var c = recCfgSrc();
        var src = (c && c.LEGEND_ZONE && typeof c.LEGEND_ZONE === 'object') ? c.LEGEND_ZONE : null;
        var d = REC_GAME_DEF.LEGEND_ZONE;
        function pickNum(k, def) {
            return (src && typeof src[k] === 'number' && isFinite(src[k])) ? src[k] : def;
        }
        return {
            RAGE: Math.max(1, pickNum('RAGE', d.RAGE)),
            BURST: Math.max(0, pickNum('BURST', d.BURST)),
            COUNTER: Math.max(0, pickNum('COUNTER', d.COUNTER)),
            RAGE_TEAM: src ? !!src.RAGE_TEAM : d.RAGE_TEAM
        };
    }
    // 与游戏 maxHp 同口径：statsOf.hp × min(HP_LEVEL_MAX, 1+HP_LEVEL_SCALE×等级/100) × HP_BOOST
    function recHpFactorFor(level) {
        var c = recCfgSrc();
        var scale = (c && typeof c.HP_LEVEL_SCALE === 'number') ? c.HP_LEVEL_SCALE : REC_GAME_DEF.HP_LEVEL_SCALE;
        var maxV = (c && typeof c.HP_LEVEL_MAX === 'number') ? c.HP_LEVEL_MAX : REC_GAME_DEF.HP_LEVEL_MAX;
        var boost = (c && typeof c.HP_BOOST === 'number') ? c.HP_BOOST : REC_GAME_DEF.HP_BOOST;
        var lv = Math.max(1, Math.min(100, num(level, 100)));
        return Math.min(maxV, 1 + scale * lv / 100) * boost;
    }
    function recRankStat() {
        return recCfgNum('RANK_STAT', REC_RANK_STAT) || REC_RANK_STAT;
    }
    // 异色加成：优先读取游戏 shinyStat（随异色图鉴进度最高 +20%），读不到时退回 10%
    function recShinyBonusFor(mon, tier) {
        if (tier !== 'luxury' || !(mon && mon.shiny)) return 0;
        try {
            var G = sealMod && sealMod.Game;
            if (G && typeof G.shinyStat === 'function') {
                var v = +G.shinyStat(mon);
                if (isFinite(v) && v >= 0) return Math.min(0.2, v);
            }
        } catch (e) { /* ignore */ }
        return REC_SHINY_BONUS;
    }
    // 游戏真实等级上限（Game.levelCap 等）与战斗通用工具
    function recGameRef() {
        var g = null;
        try { g = sealMod && sealMod.Game; } catch (e) { g = null; }
        return g || null;
    }
    function recWinStats(sp, level, mult) {
        level = Math.max(1, Math.min(100, Math.floor(+level || 100)));
        mult = (mult && mult > 0) ? mult : 1;
        function stat(base) { return Math.max(1, Math.floor((Math.floor(2 * base * level / 100) + 5) * mult)); }
        return {
            hp: Math.max(1, Math.floor((Math.floor(2 * sp.stats.hp * level / 100) + level + 10) * mult)),
            atk: stat(sp.stats.atk), def: stat(sp.stats.def), spa: stat(sp.stats.spa),
            spd: stat(sp.stats.spd), spe: stat(sp.stats.spe)
        };
    }
    function recWinPower(st) {
        var off = Math.max(st.atk, st.spa);
        var bulk = Math.sqrt(Math.max(1, st.hp * (st.def + st.spd) / 2));
        return Math.sqrt(Math.max(1, off * bulk)) * (1 + Math.min(400, Math.max(0, st.spe)) / 1600);
    }
    // 无具体物种的目标（糖果 / 对战塔 / 地下按属性估算）：按 BST 均分 6 项的合成面板
    function recWinSynthSp(types, bst) {
        var per = Math.max(1, Math.round((bst || 500) / 6));
        return { id: 0, stats: { hp: per, atk: per, def: per, spa: per, spd: per, spe: per }, types: (types || []).slice(), bst: per * 6 };
    }
    // 属性对位：对敌方阵容逐只算「最优本系输出倍率」与「受到的最高倍率」，取对数均值
    function recWinTypeRating(ownTypes, enemyTypesList) {
        var lAtk = 0, lDef = 0, n = 0;
        (enemyTypesList || []).forEach(function (et) {
            if (!et || !et.length) return;
            var bestAtk = 0, bestDef = 0;
            (ownTypes || []).forEach(function (a) {
                var m = 1;
                et.forEach(function (d) { m *= recTypeMult(a, d); });
                if (m > bestAtk) bestAtk = m;
            });
            et.forEach(function (d) {
                var m = 1;
                (ownTypes || []).forEach(function (o) { m *= recTypeMult(d, o); });
                if (m > bestDef) bestDef = m;
            });
            lAtk += Math.log(Math.max(0.5, Math.min(2.5, bestAtk)));
            lDef += Math.log(Math.max(0.5, Math.min(2.5, bestDef)));
            n++;
        });
        if (!n) return { factor: 1, off: 1, def: 1 };
        var off = Math.exp(lAtk / n), def = Math.exp(lDef / n);
        return { factor: Math.pow(off, 0.6) * Math.pow(1 / Math.max(0.5, def), 0.4), off: off, def: def };
    }

    // ================================================================
    // 招式识别 / 招式不一致检测（消息源与游戏同源：sealMod.MOVES + Game.DEX[id].learnAll）
    //   游戏战斗选招口径：learnOf 已按 mon.ban 过滤（全禁回退完整表）；
    //   评分 = 实际威力(含 SIGNATURE_POWER / MOVE_POWER_OVERRIDES / MULTI_HIT 期望) ×
    //          ACC_CURVE 命中率 × 本系1.5 × 属性倍率 × 物攻/特攻
    // ================================================================
    var REC_MOVE_FALLBACK_POWER = 80;
    var recMoveTblCache = { seal: undefined, val: null };
    function recMoveTable() {
        if (recMoveTblCache.seal === sealMod) return recMoveTblCache.val;
        var val = null;
        try {
            var G = sealMod && sealMod.Game;
            var mv = (sealMod && sealMod.MOVES) || (G && G.MOVES) || null;
            var dex = (G && G.DEX) || (sealMod && sealMod.POKEDEX) || null;
            if (mv && dex) val = { moves: mv, dex: dex };
        } catch (e) { val = null; }
        recMoveTblCache.seal = sealMod;
        recMoveTblCache.val = val;
        return val;
    }
    function recTypeIdxByKey(k) { return REC_TYPES_EN.indexOf(String(k || '')); }
    function recMoveBlacklist() {
        var c = recCfgSrc();
        var bl = c && c.MOVE_BLACKLIST;
        return Array.isArray(bl) ? bl : [];
    }
    // 敌方防御属性下标：优先目标 Boss 物种属性，没有具体物种时退回目标属性
    function recEnemyTypeIdx(setup) {
        var T = (setup && setup.target) || {}, out = [];
        (T.bossIds || []).forEach(function (id) {
            var sp = recSpecies(id);
            if (sp) sp.types.forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
        });
        if (!out.length) (T.types || []).forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
        return out;
    }
    // 招式实际威力（含招牌 / 覆盖 / 多段期望；优先调用游戏 Game.movePower）
    function recMovePower(key, mv, monLike) {
        if (!mv) return 0;
        var base = num(mv.power, 0);
        if (!(base > 0)) return 0;
        var G = null;
        try { G = sealMod && sealMod.Game; } catch (e) { G = null; }
        if (key && G && typeof G.movePower === 'function') {
            try {
                var pv = +G.movePower(key, monLike || { ban: [] });
                if (isFinite(pv) && pv >= 0) return pv;
            } catch (e) { /* fallthrough */ }
        }
        var c = recCfgSrc();
        var sig = c && c.SIGNATURE_POWER;
        if (key && sig && sig[key] != null && !(monLike && monLike.learn)) return +sig[key];
        var ov = c && c.MOVE_POWER_OVERRIDES;
        if (key && ov && ov[key] != null) return +ov[key];
        var mh = c && c.MULTI_HIT;
        if (key && mh && mh[key] != null) {
            var spec = mh[key];
            if (Array.isArray(spec)) {
                var sum = 0;
                spec.forEach(function (x) { sum += num(x, 0); });
                return sum;
            }
            if (spec === '2-5') {
                var odds = (Array.isArray(c.MULTI_HIT_ODDS) && c.MULTI_HIT_ODDS.length >= 4) ? c.MULTI_HIT_ODDS : REC_GAME_DEF.MULTI_HIT_ODDS;
                var expHits = 0;
                for (var i = 0; i < odds.length; i++) expHits += (i + 2) * num(odds[i], 0);
                return base * expHits;
            }
            return base * (num(spec, 1) || 1);
        }
        return base;
    }
    // 招式命中率：与游戏 kn() 同口径，按实际威力走 ACC_CURVE [40,150,80]
    function recMoveAcc(key, mv, monLike, power) {
        if (!mv) return 0;
        var G = null;
        try { G = sealMod && sealMod.Game; } catch (e) { G = null; }
        if (key && G && typeof G.moveAcc === 'function') {
            try {
                var av = +G.moveAcc(key, monLike || { ban: [] });
                if (isFinite(av) && av >= 0) return av;
            } catch (e) { /* fallthrough */ }
        }
        var p = (power != null) ? power : recMovePower(key, mv, monLike);
        if (!(p > 0)) return num(mv.acc, 100) > 0 ? num(mv.acc, 100) : 100;
        var cv = recAccCurve();
        var lo = num(cv[0], 40), hi = num(cv[1], 150), cap = num(cv[2], 80);
        var t = Math.min(1, Math.max(0, (p - lo) / Math.max(1, hi - lo)));
        return 100 - (100 - cap) * t;
    }
    // 单次出招的每段威力（多段招式按游戏 MULTI_HIT 展开；供逐回合战斗逐段结算）
    function recMoveHitList(key, mv, rnd) {
        var base = mv ? num(mv.power, 0) : 0;
        if (!(base > 0)) return [];
        var c = recCfgSrc();
        var mh = c && c.MULTI_HIT;
        var spec = key && mh ? mh[key] : null;
        var sig = c && c.SIGNATURE_POWER;
        var ov = c && c.MOVE_POWER_OVERRIDES;
        var hitBase = base;
        if (spec == null && key && sig && sig[key] != null) hitBase = num(sig[key], base);
        else if (spec == null && key && ov && ov[key] != null) hitBase = num(ov[key], base);
        if (Array.isArray(spec)) {
            var arr = [];
            for (var i = 0; i < spec.length; i++) arr.push(num(spec[i], hitBase));
            return arr;
        }
        if (spec === '2-5') {
            var odds = (Array.isArray(c.MULTI_HIT_ODDS) && c.MULTI_HIT_ODDS.length >= 4) ? c.MULTI_HIT_ODDS : REC_GAME_DEF.MULTI_HIT_ODDS;
            var r = (rnd ? rnd() : 0.5), cnt = 2;
            for (var j = 0; j < odds.length; j++) { r -= num(odds[j], 0); if (r < 0) { cnt = j + 2; break; } if (j === odds.length - 1) cnt = j + 2; }
            var out = [];
            for (var k = 0; k < cnt; k++) out.push(hitBase);
            return out;
        }
        if (spec != null) {
            var n = Math.max(1, Math.round(num(spec, 1) || 1));
            var o2 = [];
            for (var m = 0; m < n; m++) o2.push(hitBase);
            return o2;
        }
        return [hitBase];
    }
    // 单个招式的实战评分（与游戏 Game.mainMove / bestMoveAgainst 口径一致）
    function recMoveScoreVs(mv, ownTypes, enemyTypeIdx, atkStat, spaStat, key, monLike) {
        if (!mv || !(num(mv.power, 0) > 0)) return 0;
        var power = recMovePower(key, mv, monLike);
        if (!(power > 0)) return 0;
        var acc = recMoveAcc(key, mv, monLike, power);
        var ti = recTypeIdxByKey(mv.type);
        var eff = 1;
        for (var i = 0; i < enemyTypeIdx.length; i++) eff *= recTypeMult(ti, enemyTypeIdx[i]);
        if (!(eff > 0)) return 0;
        var stab = (ti >= 0 && ownTypes.indexOf(ti) >= 0) ? 1.5 : 1;
        var stat = String(mv.cat) === 'phys' ? atkStat : spaStat;
        return power * (acc / 100) * stab * eff * Math.max(1, num(stat, 0));
    }
    // 已学招式中挑当前最优攻击招式；ban 非空时忽略被禁用的招式（ban 后没有可用攻击招式则退回完整表，与游戏 learnOf 一致）
    function recPickMove(id, level, ownTypes, enemyTypeIdx, atkStat, spaStat, ban) {
        var tbl = recMoveTable();
        if (!tbl) return null;
        var dexRow = tbl.dex[id];
        if (!dexRow || !Array.isArray(dexRow.learnAll)) return null;
        var lv = Math.max(1, Math.floor(num(level, 1)));
        var bl = recMoveBlacklist();
        var list = dexRow.learnAll, best = null;
        var monLike = { id: id, level: lv, ban: Array.isArray(ban) ? ban.slice() : [] };
        for (var pass = 0; pass < 2; pass++) {
            var skipBan = pass === 0 && Array.isArray(ban) && ban.length > 0;
            var usable = false, bestV = 0;
            best = null;
            for (var i = 0; i < list.length; i++) {
                var e = list[i];
                if (!Array.isArray(e) || e.length < 2 || +e[0] > lv) continue;
                var key = String(e[1] || '');
                if (!key || bl.indexOf(key) >= 0) continue;
                if (skipBan && ban.indexOf(key) >= 0) continue;
                var mv = tbl.moves[key];
                if (!mv || !(num(mv.power, 0) > 0)) continue;
                usable = true;
                var pEff = recMovePower(key, mv, monLike);
                if (!(pEff > 0)) continue;
                var v = recMoveScoreVs(mv, ownTypes, enemyTypeIdx, atkStat, spaStat, key, monLike);
                if (v > bestV) {
                    bestV = v;
                    var ti = recTypeIdxByKey(mv.type);
                    var eff = 1;
                    for (var j = 0; j < enemyTypeIdx.length; j++) eff *= recTypeMult(ti, enemyTypeIdx[j]);
                    var acc = recMoveAcc(key, mv, monLike, pEff);
                    best = {
                        key: key, name: String(mv.name || key), type: ti, power: pEff,
                        basePower: num(mv.power, 0), rawPower: pEff,
                        cat: String(mv.cat || 'phys'), acc: acc,
                        stab: (ti >= 0 && ownTypes.indexOf(ti) >= 0) ? 1.5 : 1, eff: eff
                    };
                }
            }
            if (best || usable) break;
        }
        return best;
    }
    // 没有运行时招式数据时的合成招式：按自身属性找对敌方倍率最高的本系，威力按 80 估算
    function recSynthMove(sp, atkStat, spaStat, enemyTypeIdx) {
        var own = (sp && sp.types) || [], bestT = own.length ? own[0] : 0, bestEff = 0;
        own.forEach(function (t) {
            var m = 1;
            for (var i = 0; i < enemyTypeIdx.length; i++) m *= recTypeMult(t, enemyTypeIdx[i]);
            if (m > bestEff) { bestEff = m; bestT = t; }
        });
        if (!(bestEff > 0)) bestEff = 1;
        return {
            key: '', name: (REC_TYPES[bestT] || '') + '系招式（合成）', type: bestT, power: REC_MOVE_FALLBACK_POWER,
            basePower: REC_MOVE_FALLBACK_POWER, rawPower: REC_MOVE_FALLBACK_POWER,
            cat: num(atkStat, 0) >= num(spaStat, 0) ? 'phys' : 'spec', acc: 100, stab: 1.5, eff: bestEff, synth: true
        };
    }
    function recBestMoveFor(id, sp, level, stats, enemyTypeIdx, ban) {
        var m = recPickMove(id, level, (sp && sp.types) || [], enemyTypeIdx, stats && stats.atk, stats && stats.spa, ban);
        if (m) return m;
        return recSynthMove(sp, stats && stats.atk, stats && stats.spa, enemyTypeIdx);
    }
    function recMonBanOf(mon) {
        if (!mon) return [];
        var ban = Array.isArray(mon.ban) ? mon.ban.map(String) : [];
        if (mon.uid != null) {
            try {
                var live = recLiveMonEntry(mon.uid);
                if (live && Array.isArray(live.mon.ban)) ban = live.mon.ban.map(String);
            } catch (e) { /* ignore */ }
        }
        return ban;
    }
    // 运行时 BOX 里的禁用列表（以游戏内存为准；没有运行时则读存档解码出的 mon.ban）
    function recLiveMonEntry(uid) {
        try {
            var gs = sealMod && sealMod.Game && sealMod.Game.S;
            if (gs && Array.isArray(gs.mons)) {
                for (var i = 0; i < gs.mons.length; i++) {
                    var d = recDecodeMon(gs.mons[i]);
                    if (d && String(d.uid) === String(uid)) return { row: gs.mons[i], mon: d };
                }
            }
        } catch (e) { /* ignore */ }
        return null;
    }
    // 招式不一致检测：推荐招式（全部已学招式中最优） vs 实战招式（排除已禁用招式后的剩余招式中最优）
    function recMoveCheck(row, setup, tier) {
        var tbl = recMoveTable();
        if (!tbl || !row || !row.sp || !row.mon) return null;
        var enemyIdx = recEnemyTypeIdx(setup);
        var st = recCalcStats(row.sp, row.mon, {
            capLevel: setup.capLevel || 100, tier: tier,
            assumeRank: !!setup.allowRankUp, assumeLevel: !!setup.allowLvUp
        });
        var capLv = setup.capLevel || 100;
        var lv = setup.allowLvUp ? capLv : Math.max(1, Math.min(capLv, Math.floor(num(row.mon.level, 1))));
        var ban = recMonBanOf(row.mon);
        var rec = recPickMove(row.id, lv, row.sp.types, enemyIdx, st.atk, st.spa, null);
        if (!rec) return null;
        var cur = ban.length ? recPickMove(row.id, lv, row.sp.types, enemyIdx, st.atk, st.spa, ban) : rec;
        if (!cur) cur = rec;
        return { rec: rec, cur: cur, ban: ban, mismatch: cur.key !== rec.key, synth: false };
    }
    var recLastView = null;   // 最近一次渲染的推荐快照（点击入队 / 对齐招式 / 详情用）
    var recMoveNotice = '';   // 招式对齐结果提示（下次渲染显示在招式检查区）
    // 对齐招式：把推荐招式从禁用列表里移除（其余禁用保持不变），游戏自动改用推荐招式并保存
    function recFixMoves(onlyUid) {
        var view = recLastView, tbl = recMoveTable(), game = sealMod && sealMod.Game;
        function done(ok, text) {
            recMoveNotice = text;
            try { renderTeam(); } catch (e) { /* ignore */ }
            return ok;
        }
        if (!view || !view.plan) return done(false, '未读取到推荐快照：请先点「读取存档并刷新」。');
        if (!tbl) return done(false, '未读取到招式表，请确认游戏已加载后再试。');
        if (!game || !game.S || !Array.isArray(game.S.mons)) return done(false, '未读取到存档，无法调整招式。');
        var fixed = 0, skipped = 0, names = [];
        var want = String(onlyUid == null ? '' : onlyUid);
        view.plan.picked.forEach(function (r) {
            var chk = r.moveChk, uid = r.mon && r.mon.uid;
            if (!chk || !chk.mismatch) return;
            if (want && String(uid) !== want) return;
            var ent = recLiveMonEntry(uid);
            if (!ent) { skipped++; return; }
            var nextBan = chk.ban.filter(function (k) { return k !== chk.rec.key; });
            var ref = ent.row;
            if (Array.isArray(ref)) {
                if (!ref[7] || typeof ref[7] !== 'object') ref[7] = {};
                if (nextBan.length) ref[7].ban = nextBan; else delete ref[7].ban;
            } else if (ref && typeof ref === 'object') {
                if (nextBan.length) ref.ban = nextBan;
                else { try { delete ref.ban; } catch (e1) { ref.ban = undefined; } }
            } else { skipped++; return; }
            fixed++;
            names.push((r.name || ('#' + r.id)) + '：' + chk.cur.name + ' → ' + chk.rec.name);
        });
        if (!fixed) {
            return done(false, skipped ? ('未能在游戏运行时 BOX 中找到对应宝可梦（' + skipped + ' 只跳过）。') : '当前没有招式不一致的推荐成员。');
        }
        try { if (typeof game.save === 'function') game.save(); } catch (e2) { /* ignore */ }
        try {
            var app = sealMod && sealMod.App;
            if (app && typeof app.refresh === 'function') app.refresh();
        } catch (e3) { /* ignore */ }
        return done(true, '已对齐 ' + fixed + ' 只招式（把推荐招式移出禁用列表，其余禁用保持不变；由游戏自动选用推荐招式并保存）' +
            (skipped ? ('，' + skipped + ' 只未在运行时 BOX 中找到已跳过') : '') + '：' + names.join('、'));
    }

    // ================================================================
    // 逐回合模拟（本地引擎，作为游戏引擎不可用 / 需要逐回合明细时的回退）
    //   · 活跃位模型：双方各只有当前首位存活成员在场（与游戏 na=1 一致），倒下后下一只补位
    //   · 输出占比只累计有效伤害（溢出伤害不计入）；平均剩余 HP / 回合按多局统计
    //   · 招式按当前对手属性动态选择，己方遵守禁用列表，敌方不受限
    //   · 伤害公式与游戏 qn() 一致：floor(((2L/5+2)×威力×攻/防)/50+2) × 本系 × 属性 ×
    //     LEVEL_GAP^(攻Lv−防Lv) × 暴击 × (0.85~1.00)
    // ================================================================
    var REC_SIM_RUNS = 32;   // 展示用本地逐回合模拟局数（游戏 winChance 可用时以游戏局数为准）
    var REC_SIM_FAST = 10;   // 选队阶段每名候选的快速测算局数
    var REC_SIM_MAX_ROUNDS = 200;
    function recSimSeed(setup, picked, tier, runs) {
        var key = [setup && setup.modeKey, tier, runs,
            (setup && setup.target && setup.target.name) || '',
            (setup && setup.target && (setup.target.bossIds || []).join(',')) || '',
            setup && setup.level, setup && setup.rank, setup && setup.rooms,
            setup && setup.allowRankUp ? 'R' : '', setup && setup.allowLvUp ? 'L' : ''].join('|');
        (picked || []).forEach(function (r) {
            key += '|' + (r.id || '') + ':' + ((r.mon && r.mon.level) || '') + ':' + ((r.mon && r.mon.uid) || '') +
                ':' + (r.megaPick && r.mega && r.mega.owned ? 'M' : '') + ':' + ((r.mon && r.mon.ban || []).join(','));
        });
        return recFnv1a32(key) || 1;
    }
    // 有效招式：根据当前对手属性动态选择（带缓存）
    function recUnitMoveFor(unit, defTypes) {
        var key = (defTypes || []).join(',');
        if (unit._mvKey === key && unit._mv) return unit._mv;
        var mv = null;
        try {
            mv = recBestMoveFor(unit.id, unit.sp, unit.level, { atk: unit.atk, spa: unit.spa }, defTypes || [], unit.isAlly ? unit.ban : null);
        } catch (e) { mv = null; }
        if (!mv) mv = recSynthMove(unit.sp, unit.atk, unit.spa, defTypes || []);
        unit._mvKey = key;
        unit._mv = mv;
        return mv;
    }
    // 与游戏 qn() 同口径的单次伤害
    function recDmgCalc(att, def, mv, power, rnd) {
        var atk = String(mv.cat) === 'phys' ? att.atk : att.spa;
        var df = String(mv.cat) === 'phys' ? def.def : def.spd;
        var base = ((2 * (att.level || 100) / 5 + 2) * power * atk / Math.max(1, df)) / 50 + 2;
        var gapBase = recCfgNum('LEVEL_GAP', 1.06);
        var gap = (gapBase === 1.06 && (att.level || 100) >= (def.level || 100))
            ? Math.pow(1.06, (att.level || 100) - (def.level || 100))
            : Math.pow(gapBase, (att.level || 100) - (def.level || 100));
        var stab = (mv.type >= 0 && att.types && att.types.indexOf(mv.type) >= 0) ? 1.5 : 1;
        var eff = 1;
        var defTypes = def.types || [];
        for (var i = 0; i < defTypes.length; i++) eff *= recTypeMult(mv.type, defTypes[i]);
        if (!(eff > 0)) return 0;
        var d = base * (mv.synth ? (mv.stab || 1) : stab) * (mv.synth ? (mv.eff || 1) : eff) * gap * (0.85 + rnd() * 0.15);
        var critC = recCfgNum('CRIT_CHANCE', 1 / 24);
        if (rnd() < critC) d *= recCfgNum('CRIT_MULT', 1.5);
        return Math.max(1, Math.floor(d));
    }
    function recUnitStrike(att, attIsAlly, def, rnd, state, dmgMul) {
        var mv = recUnitMoveFor(att, def.types || []);
        if (!mv) return 0;
        if (rnd() * 100 >= num(mv.acc, 100)) {
            att._mv = null; att._mvKey = ''; // 命中率受命中判定影响时重算无意义，保留缓存
            return 0;
        }
        var hits = recMoveHitList(mv.key || '', mv, rnd);
        if (!hits.length) hits = [num(mv.rawPower, num(mv.power, 1))];
        var total = 0;
        for (var i = 0; i < hits.length; i++) {
            var target = state.enemyHp ? (attIsAlly ? state.enemyHp : state.allyHp) : null;
            var idx = attIsAlly ? state.ei : state.ai;
            var curHp = attIsAlly ? state.enemyHp[idx] : state.allyHp[idx];
            if (curHp <= 0) break;
            var d = recDmgCalc(att, def, mv, hits[i], rnd);
            if (!(d > 0)) break;
            if (dmgMul != null && isFinite(dmgMul) && dmgMul !== 1) d = Math.max(1, Math.round(d * dmgMul));
            var real = Math.min(d, curHp); // 溢出伤害不计入输出占比
            if (attIsAlly) {
                state.enemyHp[state.ei] = Math.max(0, state.enemyHp[state.ei] - d);
                if (state.dmg) state.dmg[att.idx] = (state.dmg[att.idx] || 0) + real;
            } else {
                state.allyHp[state.ai] = Math.max(0, state.allyHp[state.ai] - d);
            }
            total += real;
            if ((attIsAlly ? state.enemyHp[state.ei] : state.allyHp[state.ai]) <= 0) break;
        }
        return total;
    }
    // 单场战斗（支持多只连续上场；allyHp 可跨房间继承，enemyHp 每房间重置）
    // 区域传说 / 精英 Boss 战（kind:"static" + zone 节点，含精英传说与普通传说捕获）在游戏里是
    //   slots=6 的 6 打 1 战场：我方最多 6 只同时在场、每回合全部出手（按速度排序），Boss 单体随机攻击存活成员，
    //   并带怒气机制（wr()）。与普通 1v1 逐只替补完全不同，因此单独走 recZoneBossFight()。
    function recBattleFight(ally, foes, rnd, opt) {
        opt = opt || {};
        if (opt.zoneBoss) return recZoneBossFight(ally, foes, rnd, opt);
        var allyHp = opt.allyHp || ally.map(function (u) { return u.maxHp; });
        var enemyHp = foes.map(function (u) { return u.maxHp; });
        var dmg = opt.dmg || ally.map(function () { return 0; });
        var maxRounds = recCfgNum('MAX_ROUNDS', REC_SIM_MAX_ROUNDS) || REC_SIM_MAX_ROUNDS;
        if (maxRounds > 400) maxRounds = 400;
        var turns = 0, ai = -1, ei = -1, guard = 0, rr = 0;
        var state = { allyHp: allyHp, enemyHp: enemyHp, dmg: dmg, ai: 0, ei: 0 };
        while (guard++ < maxRounds) {
            if (opt.rotate) {
                // 输出贡献专用：存活成员按队伍顺序轮换出手（仅用于统计占比，不用于胜负 / HP 预测）
                ai = -1;
                for (var ri = 0; ri < ally.length; ri++) {
                    var rp = (rr + ri) % ally.length;
                    if (allyHp[rp] > 0) { ai = rp; break; }
                }
                if (ai >= 0) rr = (ai + 1) % ally.length;
            } else if (ai < 0 || ai >= ally.length || allyHp[ai] <= 0) {
                ai = -1;
                for (var i = 0; i < ally.length; i++) if (allyHp[i] > 0) { ai = i; break; }
            }
            if (ei < 0 || ei >= foes.length || enemyHp[ei] <= 0) {
                ei = -1;
                for (var j = 0; j < foes.length; j++) if (enemyHp[j] > 0) { ei = j; break; }
            }
            if (ai < 0 || ei < 0) break;
            state.ai = ai; state.ei = ei;
            turns++;
            var a = ally[ai], e = foes[ei];
            var aFirst = a.spe > e.spe || (a.spe === e.spe && rnd() < 0.5);
            if (aFirst) {
                recUnitStrike(a, true, e, rnd, state);
                if (enemyHp[ei] > 0 && allyHp[ai] > 0) recUnitStrike(e, false, a, rnd, state);
            } else {
                recUnitStrike(e, false, a, rnd, state);
                if (allyHp[ai] > 0 && enemyHp[ei] > 0) recUnitStrike(a, true, e, rnd, state);
            }
            if (allyHp[ai] <= 0) ai = -1;
            if (enemyHp[ei] <= 0) ei = -1;
        }
        var aliveEnemy = false, aliveAlly = false;
        for (var k = 0; k < enemyHp.length; k++) if (enemyHp[k] > 0) aliveEnemy = true;
        for (var m = 0; m < allyHp.length; m++) if (allyHp[m] > 0) aliveAlly = true;
        return { win: aliveAlly && !aliveEnemy, turns: turns, hp: allyHp, dmg: dmg };
    }
    // 区域传说 / 精英 Boss 战（6 打 1 同时在场 + 怒气），与游戏 Rs/Ms/pn/wr/step 对齐：
    //   · 场上：我方全部存活成员 + Boss；每回合按速度降序各行动一次（平速随机先后）
    //   · Boss 普通行动：随机攻击一只存活我方成员（singles）
    //   · 怒气（wr()）：我方每次对 Boss 的有效命中 → 怒气 += TEAM_SIZE / brought（满编 6 只 = +1）
    //       未满：Boss 以 COUNTER(0.3)× 反击随机存活成员；满 RAGE(8) 格：清零并以 BURST(1)× 对全体存活成员爆发
    //     （6 只满编时每回合 6 次命中 → 约 1.33 回合触发一次全体爆发，与带几只在队无关：RAGE_TEAM 按 brought 归一）
    //   · 回合上限 MAX_ROUNDS(200) / 连续 STALL_ROUNDS(8) 回合零伤害中断（calm）：
    //       精英战（opt.eliteBoss）→ 判负（Combat bloqué）；非精英静态 Boss → 我方总剩余 HP 占比更高才判胜，否则脱战
    function recZoneBossFight(ally, foes, rnd, opt) {
        opt = opt || {};
        var allyHp = opt.allyHp || ally.map(function (u) { return u.maxHp; });
        var enemyHp = foes.map(function (u) { return u.maxHp; });
        var dmg = opt.dmg || ally.map(function () { return 0; });
        var maxRounds = recCfgNum('MAX_ROUNDS', REC_SIM_MAX_ROUNDS) || REC_SIM_MAX_ROUNDS;
        if (maxRounds > 400) maxRounds = 400;
        var stallCap = Math.max(1, Math.floor(recCfgNum('STALL_ROUNDS', 8) || 8));
        var teamSize = Math.max(1, Math.floor(recCfgNum('TEAM_SIZE', 6) || 6));
        var brought = Math.max(1, Math.min(teamSize, Math.floor(opt.brought || ally.length || teamSize)));
        var zc = recLegendZoneCfg();
        var state = { allyHp: allyHp, enemyHp: enemyHp, dmg: dmg, ai: 0, ei: 0 };
        var rage = foes.map(function () { return 0; });
        var turns = 0, calm = 0, guard = 0, limited = false, limitWin = null;
        function firstAliveAlly() {
            for (var z = 0; z < ally.length; z++) if (allyHp[z] > 0) return z;
            return -1;
        }
        function firstAliveFoe() {
            for (var z = 0; z < enemyHp.length; z++) if (enemyHp[z] > 0) return z;
            return -1;
        }
        function hpRatioOf(hpArr, units) {
            var s = 0, m = 0;
            for (var z = 0; z < hpArr.length; z++) {
                s += Math.max(0, hpArr[z]);
                m += Math.max(1, units[z] && units[z].maxHp ? units[z].maxHp : hpArr[z]);
            }
            return m > 0 ? s / m : 0;
        }
        function limitOutcome() {
            if (opt.eliteBoss) return false; // 精英战：超时 / 卡住 → stall 判负
            return hpRatioOf(allyHp, ally) > hpRatioOf(enemyHp, foes);
        }
        // 我方一次行动：攻击指定 Boss，命中造成伤害后触发 Boss 怒气（wr）
        function allyAct(ai, ei) {
            if (allyHp[ai] <= 0 || enemyHp[ei] <= 0) return false;
            state.ai = ai; state.ei = ei;
            var d = recUnitStrike(ally[ai], true, foes[ei], rnd, state);
            if (!(d > 0)) return false;
            if (enemyHp[ei] <= 0) return true; // Boss 已倒下：不再怒气反击
            rage[ei] = Math.min(zc.RAGE, rage[ei] + (zc.RAGE_TEAM ? teamSize / brought : 1));
            if (rage[ei] >= zc.RAGE - 1e-9) {
                rage[ei] = 0;
                for (var z = 0; z < ally.length; z++) {
                    if (allyHp[z] <= 0) continue;
                    state.ai = z; state.ei = ei;
                    recUnitStrike(foes[ei], false, ally[z], rnd, state, zc.BURST);
                }
            } else {
                var alive = [];
                for (var y = 0; y < ally.length; y++) if (allyHp[y] > 0) alive.push(y);
                if (alive.length) {
                    var ti = alive[Math.floor(rnd() * alive.length) % alive.length];
                    state.ai = ti; state.ei = ei;
                    recUnitStrike(foes[ei], false, ally[ti], rnd, state, zc.COUNTER);
                }
            }
            return true;
        }
        while (guard++ < maxRounds) {
            if (firstAliveAlly() < 0 || firstAliveFoe() < 0) break;
            turns++;
            var order = [];
            for (var a = 0; a < ally.length; a++) if (allyHp[a] > 0) order.push({ side: 1, idx: a, spe: num(ally[a].spe, 0), tie: rnd() });
            for (var b = 0; b < foes.length; b++) if (enemyHp[b] > 0) order.push({ side: 0, idx: b, spe: num(foes[b].spe, 0), tie: rnd() });
            order.sort(function (p, q) { return (q.spe - p.spe) || (q.tie - p.tie); });
            var roundDmg = false;
            for (var qi = 0; qi < order.length; qi++) {
                var act = order[qi];
                if (act.side === 1) {
                    if (allyHp[act.idx] <= 0) continue;
                    var te = firstAliveFoe();
                    if (te < 0) break;
                    if (allyAct(act.idx, te)) roundDmg = true;
                } else {
                    if (enemyHp[act.idx] <= 0) continue;
                    // Boss 普通行动：随机攻击一只存活我方成员（po → j($n(l))）
                    var aliveT = [];
                    for (var z2 = 0; z2 < ally.length; z2++) if (allyHp[z2] > 0) aliveT.push(z2);
                    if (!aliveT.length) break;
                    var t2 = aliveT[Math.floor(rnd() * aliveT.length) % aliveT.length];
                    state.ai = t2; state.ei = act.idx;
                    if (recUnitStrike(foes[act.idx], false, ally[t2], rnd, state) > 0) roundDmg = true;
                }
                if (firstAliveAlly() < 0 || firstAliveFoe() < 0) break;
            }
            if (firstAliveAlly() < 0 || firstAliveFoe() < 0) break;
            calm = roundDmg ? 0 : calm + 1;
            if (calm >= stallCap) { limitWin = limitOutcome(); limited = true; break; }
        }
        var aAlive = firstAliveAlly() >= 0, eAlive = firstAliveFoe() >= 0;
        if (limitWin === null && aAlive && eAlive) { limitWin = limitOutcome(); limited = true; }
        var win = (limitWin !== null) ? limitWin : (aAlive && !eAlive);
        return { win: win, turns: turns, hp: allyHp, dmg: dmg, limit: limited };
    }

    // 输出贡献占比：全队轮换出手的独立统计场（只用于「输出 xx%」，不影响胜负 / 平均剩余 HP / 回合的真实活跃位模拟）
    //   · 真实战斗为活跃位 1v1：首发够强时替补全程不出手，旧口径会把替补全算成 0%，用户看到 100% / 0% / 0%…
    //   · 这里用同一套伤害公式 / 招式 / 命中 / 等阶，但按队伍顺序轮换存活成员出手统计各成员实际造成的有效伤害
    function recTeamSharesRaw(ally, waves, seedBase, runs, zoneOpt) {
        var out = ally.map(function () { return 0; });
        if (!ally.length || !waves || !waves.length) return out;
        runs = Math.max(1, Math.floor(runs || 3));
        for (var r = 0; r < runs; r++) {
            var rnd = recParkMiller(((seedBase + r * 7919) >>> 0) || 1);
            var hp = ally.map(function (u) { return u.maxHp; });
            for (var wi = 0; wi < waves.length; wi++) {
                var wave = waves[wi] || [];
                if (!wave.length) continue;
                var res = recBattleFight(ally, wave, rnd, {
                    allyHp: hp, dmg: out, rotate: true,
                    zoneBoss: !!(zoneOpt && zoneOpt.zoneBoss), eliteBoss: !!(zoneOpt && zoneOpt.eliteBoss),
                    brought: zoneOpt && zoneOpt.brought
                });
                hp = res.hp;
                if (!res.win) break;
            }
        }
        return out;
    }
    function recSharesNorm(list) {
        var tot = 0;
        for (var i = 0; i < list.length; i++) tot += Math.max(0, num(list[i], 0));
        return list.map(function (x) { return tot > 0 ? Math.max(0, num(x, 0)) / tot : 0; });
    }
    function recTeamShares(ally, waves, seedBase, runs, zoneOpt) {
        var raw = recTeamSharesRaw(ally, waves, seedBase, runs, zoneOpt);
        var sum = 0;
        for (var i = 0; i < raw.length; i++) sum += raw[i];
        return sum > 0 ? recSharesNorm(raw) : [];
    }

    // 单局模拟：ally 为战斗单元数组，waves 为每个房间的敌方单元数组（HP 逐房间重置，己方 HP 跨房间继承）
    function recSimRunOne(ally, waves, seed, zoneOpt) {
        var rnd = recParkMiller(seed);
        var hp = ally.map(function (u) { return u.maxHp; });
        var dmg = ally.map(function () { return 0; });
        var totalHp = 0; ally.forEach(function (u) { totalHp += u.maxHp; });
        var turns = 0, winAll = ally.length > 0 && waves.length > 0, limited = false;
        for (var wi = 0; wi < waves.length; wi++) {
            var res = recBattleFight(ally, waves[wi] || [], rnd, {
                allyHp: hp, dmg: dmg,
                zoneBoss: !!(zoneOpt && zoneOpt.zoneBoss), eliteBoss: !!(zoneOpt && zoneOpt.eliteBoss),
                brought: zoneOpt && zoneOpt.brought
            });
            turns += res.turns;
            if (res.limit) limited = true;
            hp = res.hp; dmg = res.dmg;
            if (!res.win) { winAll = false; break; }
        }
        var hpSum = 0;
        for (var i = 0; i < hp.length; i++) hpSum += Math.max(0, hp[i]);
        return { win: winAll, turns: turns, hpPct: totalHp > 0 ? hpSum / totalHp : 0, dmg: dmg, limit: limited };
    }
    // 己方战斗单元（档位 / 等阶 / 异色 / 口味 / 超级进化 / 允许提升 / 禁用招式）
    function recBuildAllyUnit(r, idx, setup, tier) {
        var capLv = setup.capLevel || 100;
        var st = recCalcStats(r.sp, r.mon, {
            capLevel: capLv, tier: tier,
            assumeRank: !!setup.allowRankUp, assumeLevel: !!setup.allowLvUp
        });
        var mega = tier === 'luxury' && r.mega && r.mega.owned && r.megaPick && !r.isMegaForm;
        var mult = mega ? REC_WIN_MEGA_MULT : 1;
        var lv = setup.allowLvUp ? capLv : Math.max(1, Math.min(capLv, Math.floor(num(r.mon.level, 1))));
        var hpBase = st.hp;
        return {
            isAlly: true, idx: idx, id: r.id, uid: r.mon && r.mon.uid, name: r.name,
            sp: r.sp, types: (r.sp && r.sp.types ? r.sp.types : []).slice(), level: lv,
            maxHp: Math.max(1, Math.round(hpBase * recHpFactorFor(lv) * mult)),
            atk: Math.max(1, Math.round(st.atk * mult)), spa: Math.max(1, Math.round(st.spa * mult)),
            def: Math.max(1, Math.round(st.def * mult)), spd: Math.max(1, Math.round(st.spd * mult)),
            spe: Math.max(0, Math.round(st.spe)),
            ban: recMonBanOf(r.mon)
        };
    }
    // 敌方战斗单元：rank 等阶 ×RANK_STAT^rank、statMult、hpMul(hpPower)、atkMul(power)
    function recBuildFoeUnit(sp, level, opt) {
        opt = opt || {};
        var lv = Math.max(1, Math.min(100, Math.floor(num(level, 100))));
        var rank = Math.max(0, Math.floor(num(opt.rank, 0)));
        var rk = rank;
        var statMult = num(opt.statMult, 1) || 1;
        var rankBase = recRankStat();
        var rankMul = rankBase === 1.15 ? Math.pow(1.15, rk) : Math.pow(rankBase, rk);
        var mul = statMult * rankMul;
        var st = recWinStats(sp, lv, mul);
        var atkMul = num(opt.atkMul, 1) || 1;
        var hpMul = num(opt.hpMul, 1) || 1;
        return {
            isAlly: false, idx: -1, id: sp.id, sp: sp, types: (sp.types || []).slice(), level: lv,
            maxHp: Math.max(1, Math.round(st.hp * recHpFactorFor(lv) * hpMul)),
            atk: Math.max(1, Math.round(st.atk * atkMul)), spa: Math.max(1, Math.round(st.spa * atkMul)),
            def: Math.max(1, Math.round(st.def)),
            spd: Math.max(1, Math.round(st.spd)),
            spe: Math.max(0, Math.round(st.spe)),
            rank: rank, statMult: statMult, hpMul: hpMul, atkMul: atkMul,
            ban: []
        };
    }
    // 对一套阵容做多局测算
    function recSimEvaluate(setup, pickedRows, tier, save, opt) {
        var c = (opt && opt.ctx) || recWinCtx(setup, tier, save);
        var runs = Math.max(4, Math.floor((opt && opt.runs) || REC_SIM_FAST));
        var picked = pickedRows || [];
        var assumeMega = !!(opt && opt.assumeMega);
        var allyScale = c.modeKey === 'raid' ? Math.sqrt(REC_WIN_RAID_ALLY) : 1;
        var ally = picked.map(function (r, idx) {
            var u = recBuildAllyUnit(r, idx, setup, tier);
            if (assumeMega && !u.megaUsed && !r.isMegaForm && !(r.megaPick && r.mega && r.mega.owned) && setup.maxMegas !== 0 && tier === 'luxury' && r.mega && r.mega.stones.length) {
                u.maxHp = Math.round(u.maxHp * REC_WIN_MEGA_MULT);
                u.atk = Math.round(u.atk * REC_WIN_MEGA_MULT);
                u.spa = Math.round(u.spa * REC_WIN_MEGA_MULT);
                u.def = Math.round(u.def * REC_WIN_MEGA_MULT);
                u.spd = Math.round(u.spd * REC_WIN_MEGA_MULT);
            }
            if (allyScale !== 1) {
                u.maxHp = Math.round(u.maxHp * allyScale);
                u.atk = Math.round(u.atk * allyScale); u.spa = Math.round(u.spa * allyScale);
                u.def = Math.round(u.def * allyScale); u.spd = Math.round(u.spd * allyScale);
            }
            return u;
        });
        var waves = c.waves && c.waves.length ? c.waves : [c.foeUnits || []];
        // 确保每次评估使用独立 unit 拷贝（战斗过程会缓存招式）
        var seed = (opt && opt.seed != null) ? ((opt.seed >>> 0) || 1) : recSimSeed(setup, picked, tier, runs);
        var zoneBoss = c.modeKey === 'legend_capture' || c.modeKey === 'legend_elite';
        var eliteBoss = c.modeKey === 'legend_elite';
        var zoneOpt = { zoneBoss: zoneBoss, eliteBoss: eliteBoss, brought: ally.length };
        var wins = 0, hpSum = 0, turnSum = 0, dmgSum = [], limitN = 0;
        var x;
        for (x = 0; x < ally.length; x++) dmgSum.push(0);
        for (var run = 0; run < runs; run++) {
            var res = recSimRunOne(ally, waves, ((seed + run * 7919) >>> 0) || 1, zoneOpt);
            if (res.win) wins++;
            if (res.limit) limitN++;
            hpSum += res.hpPct;
            turnSum += res.turns;
            for (x = 0; x < ally.length; x++) dmgSum[x] += res.dmg[x] || 0;
        }
        var totDmg = 0;
        for (x = 0; x < dmgSum.length; x++) totDmg += dmgSum[x];
        var shares = [];
        for (x = 0; x < dmgSum.length; x++) shares.push(totDmg > 0 ? dmgSum[x] / totDmg : 0);
        // 输出贡献：改用全队轮换出手统计（否则首发单刷时替补全是 0%）
        var rotShares = recTeamShares(ally, waves, (((seed || 1) ^ 0x5bd1e995) >>> 0) || 1, 4, zoneOpt);
        if (rotShares.length) shares = rotShares;
        return {
            ok: true, p: (wins + 0.5) / (runs + 1), rawWin: runs ? wins / runs : 0, runs: runs,
            avgHpPct: runs ? hpSum / runs : 0, avgTurns: runs ? turnSum / runs : 0, shares: shares, ctx: c,
            limitRate: runs ? limitN / runs : 0, limitN: limitN, zoneBoss: zoneBoss, eliteBoss: eliteBoss
        };
    }

    // 游戏真实胜率引擎适配：Adventure.winChance(allyMons, foeMons, kind, na=1, ze=1, lt=null)
    // 只有游戏模块完整（Adventure.winChance + Game.statsOf/DEX/MOVES）时启用
    function recGameAllyClone(r, setup, tier, idx) {
        var src = r && r.mon;
        if (!src || !(r.id || src.id) || !recSpecies(r.id || src.id)) return null;
        var G = recGameRef();
        if (!G || !G.DEX || !G.DEX[r.id || src.id]) return null;
        var m = {};
        try { m = JSON.parse(JSON.stringify(src)); } catch (e) { m = { uid: src.uid, id: src.id, level: src.level }; }
        m.id = +(r.id || m.id);
        if (m.uid == null) m.uid = 'pred-a' + idx;
        m.level = setup.allowLvUp ? Math.max(1, Math.min(100, setup.capLevel || 100)) : Math.max(1, Math.min(setup.capLevel || 100, Math.floor(num(m.level, 1))));
        if (tier === 'f2p') { m.rank = 0; m.shiny = false; delete m.taste; }
        else if (setup.allowRankUp) m.rank = 5;
        var mega = tier === 'luxury' && r.megaPick && r.mega && r.mega.owned && !r.isMegaForm;
        if (mega) m.statMult = (+m.statMult || 1) * REC_WIN_MEGA_MULT;
        if (m.ban != null && !Array.isArray(m.ban)) delete m.ban;
        m.foe = true;
        delete m.hp;
        try { if (G.statsOf) G.statsOf(m, true); } catch (e) { /* ignore */ }
        try { if (typeof G.maxHp === 'function') m.hp = Math.max(1, G.maxHp(m)); } catch (e2) { /* ignore */ }
        return m;
    }
    function recGameFoeClone(spec, idx) {
        var G = recGameRef();
        if (!G || !G.DEX || !G.DEX[spec.sp.id]) return null;
        var m = {
            uid: 'pred-f' + idx, id: spec.sp.id, level: Math.max(1, Math.min(100, Math.floor(num(spec.level, 100)))),
            rank: Math.max(0, Math.floor(num(spec.rank, 0))),
            statMult: (num(spec.statMult, 1) || 1) * (num(spec.atkMul, 1) || 1) * (num(spec.hpMul, 1) || 1),
            shiny: false, taste: null, ban: [], foe: true
        };
        if (typeof G.maxHp === 'function') {
            try { m.hp = Math.max(1, G.maxHp(m)); } catch (e) { /* ignore */ }
        }
        return m;
    }
    function recRealWinChance(setup, picked, tier, c) {
        if (!c || !c.realEngineOk) return null;
        try {
            var adv = sealMod && sealMod.Adventure;
            if (!adv || typeof adv.winChance !== 'function') return null;
            var G = recGameRef();
            if (!G || !G.DEX || typeof G.statsOf !== 'function') return null;
            var ally = [];
            for (var i = 0; i < picked.length; i++) {
                var am = recGameAllyClone(picked[i], setup, tier, i);
                if (!am) return null;
                ally.push(am);
            }
            var foes = [], fi = 0;
            (c.waves || []).forEach(function (w) {
                (w || []).forEach(function (spec) {
                    var fm = recGameFoeClone(spec, fi++);
                    if (fm) foes.push(fm);
                });
            });
            if (!ally.length || !foes.length) return null;
            var kind = 'trainer';
            if (c.gymBattle) kind = 'gym';
            else if (setup.modeKey === 'legend_capture' || setup.modeKey === 'legend_elite' || setup.modeKey === 'raid' || setup.modeKey === 'mega_raid') kind = 'static';
            var p = +adv.winChance(ally, foes, kind, 1, 1, null);
            if (!isFinite(p)) return null;
            var runs = Math.max(20, Math.floor(recCfgNum('DUEL_RUNS', 200)));
            return { p: Math.max(0, Math.min(1, p)), runs: runs };
        } catch (e) { return null; }
    }
    // 80%~95% Wilson 置信区间（二项分布）
    function recWilson(p, n) {
        n = Math.max(1, Math.floor(num(n, 1)));
        p = Math.max(0, Math.min(1, num(p, 0)));
        var z = 1.96;
        var z2 = z * z;
        var den = 1 + z2 / n;
        var mid = (p + z2 / (2 * n)) / den;
        var half = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n) / den;
        return { lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) };
    }

    // 静态 Boss 战（zone 精英 / 传说等）：战斗初始化时 slots=TEAM_SIZE(6)，全体敌人 HP 额外 ×(1+ENEMY_HP_PER_ALLY×(6-1))
    function recStaticBossHpBonus() {
        var teamN = Math.max(1, Math.floor(recCfgNum('TEAM_SIZE', 6) || 6));
        var per = recCfgNum('ENEMY_HP_PER_ALLY', 0.7);
        return Math.max(1, 1 + (isFinite(per) ? per : 0.7) * (teamN - 1));
    }

    // 读取游戏传说区域 knobs（自定义 Boss 的 hp/power 倍率）
    function recLegendKnobs(modeKey, setup) {
        var out = { hp: 1, power: 1, source: '', chroma: false, foeId: 0 };
        try {
            var lz = sealMod && sealMod.LegendZones;
            if (!lz) return out;
            var o = (setup && setup.opts) || {};
            var zoneId = 0, foeId = 0;
            if (modeKey === 'legend_capture') {
                var lf = recLegendInfo(o.legendKey);
                if (lf) { zoneId = lf.zoneId; foeId = lf.foeId; }
            } else             if (modeKey === 'legend_elite') {
                var le = recLegendInfo(o.legendEliteKey);
                if (le) { zoneId = le.zoneId; foeId = le.foeId; }
            } else if (modeKey === 'mega_raid') {
                var mz = setup && setup.megaResolved;
                if (mz) { zoneId = +String(mz.bossId || 0) || 0; foeId = +String(mz.key || '').split(':')[1] || 0; }
            }
            out.foeId = foeId || 0;
            if (!zoneId) return out;
            if (modeKey === 'legend_elite' && typeof lz.eliteKnobs === 'function') {
                var leRawTier = recClampInt(o.legendEliteTier, 1, 6, 1);
                var leChroma = leRawTier === 6;
                // 游戏内异色阶（✦）= zone.elite 仍为 5 阶，另带 chroma 标记（eliteKnobs 第 4 参）
                var leTierArg = leChroma ? 5 : leRawTier;
                out.chroma = leChroma;
                var ek = lz.eliteKnobs(zoneId, foeId, leTierArg, leChroma);
                if (ek && typeof ek === 'object' && (isFinite(+ek.hp) || isFinite(+ek.power))) {
                    if (isFinite(+ek.hp)) out.hp = Math.max(0.1, +ek.hp);
                    if (isFinite(+ek.power)) out.power = Math.max(0.1, +ek.power);
                    out.source = 'LegendZones.eliteKnobs';
                    return out;
                }
            }
            if (typeof lz.knobs === 'function') {
                var k = lz.knobs(zoneId, foeId);
                if (k && typeof k === 'object') {
                    if (isFinite(+k.hp)) out.hp = Math.max(0.1, +k.hp);
                    if (isFinite(+k.power)) out.power = Math.max(0.1, +k.power);
                    if (isFinite(+k.hp) || isFinite(+k.power)) out.source = 'LegendZones.knobs';
                }
            }
        } catch (e) { /* ignore */ }
        return out;
    }

    // 真实层数关卡生成器适配（CandyRun / Tower）；不可用时返回 null 走内置同规则回退
    function recRealCandyFloor(f, setup, runIdx) {
        try {
            var C = sealMod && sealMod.CandyRun;
            if (!C || typeof C.floorOf !== 'function') return null;
            var o = (setup && setup.opts) || {};
            var type = (setup && setup.candyTypeResolved) || 'dragon';
            // 手动指定进度池且与当前存档可解锁图鉴不同：游戏 floorOf 无法注入上限 → 走带图鉴上限的本地生成器
            if (o.candyProgress && o.candyProgress !== 'auto' && setup && setup.candyCapDex) {
                var realDex = 0;
                try { if (typeof C.maxDex === 'function') realDex = +C.maxDex() || 0; } catch (e0) { realDex = 0; }
                if (!realDex || realDex !== +setup.candyCapDex) return null;
            }
            var day = {};
            try {
                if (o.candyDay === 'random') {
                    // 随机日均值：用不同日期种子逐局取不同当日阵容（与每日固定阵容区分）
                    day.day = 'pc-rand-day-' + (runIdx || 0);
                } else if (typeof C.dayKey === 'function') {
                    day.day = String(C.dayKey() || '');
                }
            } catch (e) { day.day = ''; }
            if (!day.day) day.day = 'pred';
            day.type = type;
            var node = C.floorNode ? C.floorNode(f) : null;
            if (node && node.type === 'candy') return { kind: 'candy', floor: f, node: node };
            var fl = C.floorOf(f, day);
            if (!fl) return null;
            return {
                kind: 'battle', floor: f, level: fl.level, rank: fl.rank, statMult: fl.statMult,
                type: fl.type, team: fl.team || [], node: node || fl
            };
        } catch (e) { return null; }
    }
    function recRealCandyCandy(f, setup) {
        try {
            var C = sealMod && sealMod.CandyRun;
            if (C && typeof C.candiesOf === 'function') {
                var r = C.candiesOf(f);
                if (Array.isArray(r) && r.length >= 2) return { item: String(r[0] || ''), n: Math.max(0, Math.round(num(r[1], 0))) };
            }
        } catch (e) { /* ignore */ }
        return null;
    }
    function recRealTowerFloor(f, setup) {
        try {
            var T = sealMod && sealMod.Tower;
            if (!T || typeof T.floorOf !== 'function') return null;
            var week = (setup && setup.towerWeekResolved) || '';
            if (!week && typeof T.weekKey === 'function') week = T.weekKey();
            var fl = T.floorOf(f, week || undefined);
            if (!fl) return null;
            return {
                kind: 'battle', floor: f, theme: fl.theme || [], boss: !!fl.boss, brain: fl.brain || null,
                level: fl.level, statMult: fl.statMult, team: fl.team || []
            };
        } catch (e) { return null; }
    }
    // 对战塔层对手：本周对手 → 真实 Tower.floorOf；跨周随机均值 / 自选主题 → 按所选主题属性生成（否则改主题不会改变对手）
    function recTowerFloorFor(f, setup, rnd) {
        var o = (setup && setup.opts) || {};
        if (o.towerWeek === 'random') return recFallbackTowerFloor(f, setup, rnd) || recRealTowerFloor(f, setup);
        var rf = recRealTowerFloor(f, setup);
        if (rf) return rf;
        return recFallbackTowerFloor(f, setup, rnd) || null;
    }
    // 糖果层对手：真实 CandyRun.floorOf 优先；手动进度池 / 未捕获模块时回退到带图鉴上限的本地同规则生成器
    function recCandyFloorFor(f, setup, runIdx) {
        var rf = recRealCandyFloor(f, setup, runIdx);
        if (rf) return rf;
        var fb = recFallbackCandyFloor(f, setup, runIdx || 0, null);
        if (fb && fb.kind === 'battle') fb.approx = true;
        return fb;
    }
    // 糖果工厂 / 对战塔 内置层生成器（与游戏 CandyRun / Tower 同规则的回退）
    var REC_CANDY_POOL_CACHE = {};
    function recCandyPoolFor(typeIdx, capDex) {
        var key = String(typeIdx) + '|' + String(capDex || 0);
        if (REC_CANDY_POOL_CACHE[key]) return REC_CANDY_POOL_CACHE[key];
        var maxId = capDex > 0 ? capDex : 721, list = [];
        for (var id = 1; id <= maxId; id++) {
            var sp = recSpecies(id);
            if (!sp || !sp.types || sp.legendary || sp.mythical) continue;
            if (sp.types.indexOf(typeIdx) < 0) continue;
            list.push(sp);
        }
        if (!list.length && capDex > 0) list = recCandyPoolFor(typeIdx, 0);
        REC_CANDY_POOL_CACHE[key] = list;
        return list;
    }
    function recFallbackCandyFloor(f, setup, run, rnd) {
        var c = recCfgSrc();
        var CR = c && c.CANDY_RUN ? c.CANDY_RUN : {};
        var step = num(CR.STEP, 5) || 5;
        if (f % step === 0) return { kind: 'candy', floor: f };
        var curve = CR.CURVE || [[1, 80], [56, 100]];
        var lvF = 100;
        for (var i = 1; i < curve.length; i++) {
            if (f <= curve[i][0]) {
                lvF = curve[i - 1][1] + (curve[i][1] - curve[i - 1][1]) * (f - curve[i - 1][0]) / Math.max(1, curve[i][0] - curve[i - 1][0]);
                break;
            }
        }
        var level = Math.min(100, Math.floor(lvF));
        var rankFrom = num(CR.RANK_FROM, 60), rankEvery = num(CR.RANK_EVERY, 5), maxRank = (c.UNDERGROUND && num(c.UNDERGROUND.RANK_MAX, 5)) || 5;
        var rank = f < rankFrom ? 0 : Math.min(maxRank, 1 + Math.floor((f - rankFrom) / Math.max(1, rankEvery)));
        var overAfter = num(CR.OVER_AFTER, 0.04);
        var statMult = 1 + overAfter * Math.max(0, f - (rankFrom + (maxRank - 1) * rankEvery));
        var typeIdx = recTypeIdx(setup && setup.candyTypeResolved || 'dragon');
        if (typeIdx < 0) typeIdx = 0;
        var capDex = (setup && setup.candyCapDex) || 0;
        var pool = recCandyPoolFor(typeIdx, capDex);
        var size = num(CR.SIZE, 6) || 6;
        var team = [];
        var seedBase = recFnv1a32('candyfallback|' + f + '|' + (setup && setup.candyTypeResolved || '') + '|' + capDex + '|' + ((setup && setup.opts && setup.opts.candyDay) || '')) || 1;
        var rr = recParkMiller(seedBase);
        for (var k = 0; k < size; k++) {
            var sp = pool.length ? pool[Math.floor(rr() * pool.length)] : null;
            var id = sp ? sp.id : null;
            if (!id) {
                team.push({ sp: recWinSynthSp([typeIdx], 480 + Math.min(80, Math.round(f * 0.4))), level: level, rank: rank, statMult: statMult });
            } else {
                team.push({ sp: recSpecies(id), level: level, rank: rank, statMult: statMult });
            }
        }
        return { kind: 'battle', floor: f, level: level, rank: rank, statMult: statMult, type: recTypeIdxKeyOf(typeIdx), team: team };
    }
    function recTypeIdxKeyOf(i) { return REC_TYPES_EN[i] || 'normal'; }
    function recFallbackTowerFloor(f, setup, rnd) {
        var T = sealMod && sealMod.Tower;
        // 与游戏 Tower.ka/ve 同规则的简化回退（无 Tower 模块时）
        var c = recCfgSrc();
        var TC = c && c.TOWER ? c.TOWER : {};
        var types = ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];
        var themeFloors = num(TC.THEME_FLOORS, 10) || 10;
        var pairIdx = Math.floor((f - 1) % (themeFloors * 9) / themeFloors);
        var t1 = setup && setup.towerThemesResolved ? recTypeIdx(setup.towerThemesResolved[0]) : pairIdx * 2;
        var t2 = setup && setup.towerThemesResolved ? recTypeIdx(setup.towerThemesResolved[1]) : pairIdx * 2 + 1;
        if (t1 < 0) t1 = 0; if (t2 < 0) t2 = 1;
        var isBoss = f % (num(TC.BOSS_EVERY, 10) || 10) === 0;
        var baseLv = Math.floor(num(TC.LEVEL_START, 50) + (f - 1) * num(TC.LEVEL_STEP, 1.5));
        var level = Math.min(num(TC.LEVEL_MAX, 100) || 100, baseLv + (isBoss ? 0 : 0)) ;
        if (isBoss) level = Math.min(100, level + num(TC.BOSS_LEVEL, 3));
        // 等阶：RANKS.CURVE [[35,0],[65,3],[85,6],[160,15]] + RANKS.BOSS
        var curve = (TC.RANKS && TC.RANKS.CURVE) || [[35, 0], [65, 3], [85, 6], [160, 15]];
        var rankPts = 0;
        var idx = -1;
        for (var i = 0; i < curve.length; i++) if (curve[i][0] >= f) { idx = i; break; }
        if (idx < 0) idx = curve.length - 1;
        if (idx === 0 && f <= curve[0][0]) rankPts = 0;
        else {
            var a = curve[idx - 1], b = curve[idx];
            rankPts = Math.max(0, Math.floor(a[1] + (f - a[0]) * (b[1] - a[1]) / Math.max(1, b[0] - a[0])));
        }
        if (isBoss) rankPts += num(TC.RANKS && TC.RANKS.BOSS, 2) || 2;
        var size = num(TC.SIZE, 3) || 3;
        var maxRank = recCfgNum('RANK_MAX', 5) || 5;
        var cap = rankPts * maxRank;
        var total = Math.min(rankPts, cap);
        var ranks = [], statMult = 1 + num(TC.RANKS && TC.RANKS.OVER_PT, 0.1) * Math.max(0, rankPts - cap);
        for (var k = 0; k < size; k++) ranks.push(Math.floor(total / size) + (k < total % size ? 1 : 0));
        var pool = [];
        try {
            var ids = T && typeof T.maxDex === 'function' ? T.maxDex() : 721;
            var maxLoop = Math.min(1025, Math.max(721, +ids || 721));
            for (var id = 1; id <= maxLoop; id++) {
                var sp = recSpecies(id);
                if (!sp || sp.legendary || sp.mythical || !sp.types) continue;
                if (sp.types.indexOf(t1) < 0 && sp.types.indexOf(t2) < 0) continue;
                pool.push(sp);
            }
            if (isBoss) pool = pool.sort(function (x, y) { return y.bst - x.bst; }).slice(0, num(TC.BOSS_TOP, 8) || 8);
        } catch (e) { pool = []; }
        if (!pool.length) pool = [recWinSynthSp([t1, t2], 480 + Math.min(70, Math.round(f * 0.35)))];
        var team = [];
        var seedBase = recFnv1a32('towerfallback|' + f + '|' + (setup && setup.towerWeekResolved || '')) || 1;
        var rr = recParkMiller(seedBase);
        for (var j = 0; j < size; j++) {
            var sp2 = pool[Math.floor(rr() * pool.length)];
            team.push({ sp: sp2, level: level, rank: ranks[j] || 0, statMult: statMult });
        }
        return { kind: 'battle', floor: f, theme: [REC_TYPES_EN[t1], REC_TYPES_EN[t2]], boss: isBoss, level: level, statMult: statMult, team: team };
    }

    // 模式目标折算（等级 / 阶数 / 连战场数 / 真实敌方队伍），测算与胜率明细共用
    function recWinCtx(setup, tier, save) {
        var modeKey = setup.modeKey, mode = setup.mode || REC_MODES[modeKey] || {};
        var T = setup.target || {}, o = setup.opts || {};
        var teamSize = Math.max(1, setup.teamSize || mode.teamSize || 6);
        var ids = (T.bossIds || []).slice();
        var baseTypes = (T.types || []).slice();
        var level = (T.level != null && isFinite(+T.level)) ? +T.level : (setup.capLevel || 100);
        var rank = 0, rooms = 1, bias = 0, synthBst = 500, th = null, thLabel = '';
        var gk = o.gauntletKind;
        var enemyHpMul = 1, enemyAtkMul = 1, enemyStatMult = 1;
        var realEngineOk = true;
        var gymBattle = false, leagueRoomsMode = false;
        var enemySpecsSrc = null; // 显式敌方队伍（真实层生成器返回）
        var norm = Math.max(6, teamSize);
        var gkNote = '';
        if (modeKey === 'story_single') {
            gymBattle = true;
            th = REC_WIN_THRESHOLDS.single; thLabel = '通关参考线 ≥88%';
        } else if (modeKey === 'story_gauntlet') {
            if (gk === 'league_healed' || gk === 'league_unhealed') {
                rooms = 5; bias = gk === 'league_healed' ? -0.12 : -0.2;
                gymBattle = true; leagueRoomsMode = true;
                th = REC_WIN_THRESHOLDS.league; thLabel = '通关参考线 ≥89%';
            } else {
                rooms = 3; bias = -0.05;
                th = REC_WIN_THRESHOLDS.gauntlet; thLabel = '通关参考线 ≥84%';
            }
        } else if (modeKey === 'league_elite') {
            rank = recClampInt(o.leagueTier, 1, 5, 1);
            rooms = 5; bias = -0.12;
            gymBattle = true; leagueRoomsMode = true;
            th = REC_WIN_THRESHOLDS.league; thLabel = '通关参考线 ≥89%';
        } else if (modeKey === 'legend_capture') {
            bias = 0.05; th = REC_WIN_THRESHOLDS.single; thLabel = '通关参考线 ≥88%';
        } else if (modeKey === 'legend_elite') {
            // ✦ 异色阶在游戏内按 5 阶等阶 + 异色面板计算（不是第 6 阶）
            var leTierNow = recClampInt(o.legendEliteTier, 1, 6, 1);
            rank = leTierNow === 6 ? 5 : leTierNow;
            th = REC_WIN_THRESHOLDS.single; thLabel = '通关参考线 ≥88%';
        } else if (modeKey === 'raid') {
            bias = 0.12; th = REC_WIN_THRESHOLDS.single; thLabel = '通关参考线 ≥88%';
            norm = 1; // 团战为单个 Boss
        } else if (modeKey === 'mega_raid') {
            if (o.megaSub === 'mega_chapter') { bias = 0.08; }
            else { rank = (setup.megaResolved && setup.megaResolved.tier) || 1; bias = 0; }
            th = REC_WIN_THRESHOLDS.single; thLabel = '通关参考线 ≥88%';
        } else if (modeKey === 'candy') {
            var cF = recClampInt(o.candyMaxFloor, 20, 500, 500);
            level = Math.min(100, Math.round(cF >= 56 ? 100 : 80 + (cF - 1) * 20 / 55));
            rank = cF < 60 ? 0 : Math.min(5, 1 + Math.floor((cF - 60) / 5));
            synthBst = 500; rooms = 1;
            var rfC = recCandyFloorFor(cF, setup, 0);
            if (rfC && rfC.kind === 'battle') {
                level = rfC.level; rank = rfC.rank || 0; enemyStatMult = rfC.statMult || 1;
                norm = (rfC.team || []).length || 6;
            } else {
                bias = -0.55 * Math.log(1 + cF / 80);
            }
        } else if (modeKey === 'tower') {
            var tSub = o.towerSub === 'climb' ? 'climb' : 'single';
            var tF = tSub === 'single' ? recClampInt(o.towerFloor, 1, 500, 250) : recClampInt(o.towerMaxFloor, 50, 500, 500);
            var tBoss = tSub === 'single' && tF % 10 === 0;
            level = Math.min(100, Math.floor(50 + 1.5 * (tF - 1)) + (tBoss ? 3 : 0));
            var rfT = recTowerFloorFor(tF, setup, null);
            if (rfT) {
                level = rfT.level; tBoss = !!rfT.boss; enemyStatMult = rfT.statMult || 1;
                norm = (rfT.team || []).length || 3;
                rank = (rfT.team || []).reduce(function (m, e) { return Math.max(m, e[2] || 0); }, 0);
            } else {
                rank = Math.min(5, Math.floor(tF / 50));
                bias = -0.45 * Math.log(1 + tF / 100) - (tBoss ? 0.12 : 0);
            }
        } else if (modeKey === 'underground') {
            var uF = recClampInt(o.ugMax, 50, 1000, 1000);
            level = Math.min(100, Math.round(30 + 0.7 * (uF - 1)));
            rank = uF >= 100 ? Math.min(5, 1 + Math.floor((uF - 100) / 50)) : 0;
            synthBst = 460; rooms = 1;
            bias = -0.4 * Math.log(1 + uF / 100);
        } else if (modeKey === 'bloc') {
            level = 100; rooms = 1; norm = teamSize; bias = -0.1;
        } else if (modeKey === 'progression') {
            rooms = 4; bias = -0.1;
            th = REC_WIN_THRESHOLDS.gauntlet; thLabel = '通关参考线 ≥84%';
        }
        if (rooms > 1) bias -= 0.08 * (rooms - 1);
        // 团战 Boss 倍率（由 recModeSetup 写入，原实现只写进说明文字）
        if (modeKey === 'raid' && setup.raidBossMods) {
            enemyHpMul = num(setup.raidBossMods.hp, 1) || 1;
            enemyAtkMul = num(setup.raidBossMods.atk, 1) || 1;
            realEngineOk = false;
            gkNote = '团战倍率 HP×' + enemyHpMul.toFixed(2) + ' · 强度×' + enemyAtkMul.toFixed(2);
        }
        // 传说 / 精英 / 超级团体战：读取游戏 LegendZones knobs（hpPower / power）
        if (modeKey === 'legend_capture' || modeKey === 'legend_elite' || modeKey === 'mega_raid') {
            var kn = recLegendKnobs(modeKey, setup);
            if (kn.hp !== 1 || kn.power !== 1 || kn.chroma || kn.source === 'LegendZones.eliteKnobs' || kn.source === 'LegendZones.knobs') {
                enemyHpMul = kn.hp; enemyAtkMul = kn.power;
                gkNote = 'Boss 节点倍率 HP×' + kn.hp.toFixed(2) + ' · 强度×' + kn.power.toFixed(2);
                if (modeKey === 'legend_elite' || modeKey === 'legend_capture') {
                    // 静态区域 Boss 战 slots=6：HP 还乘 1+ENEMY_HP_PER_ALLY×(6-1)（当前 4.5×）
                    var staticHpBonus = recStaticBossHpBonus();
                    enemyHpMul = kn.hp * staticHpBonus;
                    gkNote = '静态 Boss 倍率 HP×' + enemyHpMul.toFixed(2) + '（' + (modeKey === 'legend_elite' ? '精英节点' : '节点') + ' ×' + kn.hp.toFixed(2) +
                        ' × 6 格 ×' + staticHpBonus.toFixed(1) + '） · 强度×' + kn.power.toFixed(2);
                }
                if (modeKey === 'legend_elite' && kn.chroma) {
                    var chromaShiny = recCfgNum('SHINY_STAT_BONUS', 0.1);
                    chromaShiny = Math.max(0, Math.min(0.2, isFinite(chromaShiny) ? chromaShiny : 0.1));
                    enemyStatMult *= (1 + chromaShiny);
                    gkNote += ' · 异色面板 +' + Math.round(chromaShiny * 100) + '%';
                }
                if (kn.source) realEngineOk = false;
            }
        }
        if (modeKey === 'bloc') realEngineOk = false;

        // 敌方物种 / 真实队伍
        var enemySpecies = [], enemyTypesList = [], enemyTypeIdx = [], enemyNote = '';
        ids.forEach(function (id) {
            var sp = recSpecies(id);
            if (!sp) return;
            enemySpecies.push(sp); enemyTypesList.push(sp.types);
            sp.types.forEach(function (t) { if (enemyTypeIdx.indexOf(t) < 0) enemyTypeIdx.push(t); });
        });
        if (!enemySpecies.length) {
            var syn = recWinSynthSp(baseTypes.length ? baseTypes : [0], synthBst);
            enemySpecies.push(syn); enemyTypesList.push(syn.types);
            syn.types.forEach(function (t) { if (enemyTypeIdx.indexOf(t) < 0) enemyTypeIdx.push(t); });
            enemyNote = '按同属性终阶估算（BST ' + syn.bst + '）';
        } else {
            enemyNote = '图鉴物种 #' + ids.slice(0, 4).join(' / #') + (ids.length > 4 ? ' 等 ' + ids.length + ' 只' : '');
        }
        // 真实层生成器关卡（糖果 / 对战塔单层）→ 用真实 6/3 只敌方队伍
        var foeSpecs = [];
        if (modeKey === 'candy') {
            var rfC2 = recCandyFloorFor(recClampInt(o.candyMaxFloor, 20, 500, 500), setup, 0);
            if (rfC2 && rfC2.kind === 'battle') {
                recLayerSpecsFromTeam(rfC2).forEach(function (s) {
                    foeSpecs.push({ sp: s.sp, level: s.level, rank: s.rank, statMult: s.statMult || 1 });
                });
                if (foeSpecs.length) {
                    enemySpecies = foeSpecs.map(function (x) { return x.sp; });
                    enemyTypesList = foeSpecs.map(function (x) { return x.sp.types; });
                    enemyTypeIdx = [];
                    foeSpecs.forEach(function (x) { x.sp.types.forEach(function (t) { if (enemyTypeIdx.indexOf(t) < 0) enemyTypeIdx.push(t); }); });
                    enemyNote = (rfC2.approx ? '按所选进度池 / 属性生成对手（本地近似） · ' : '真实层生成器 CandyRun.floorOf(F' + recClampInt(o.candyMaxFloor, 20, 500, 500) + ') · ') + foeSpecs.length + ' 只';
                }
            }
        } else if (modeKey === 'tower') {
            var rfT2 = recTowerFloorFor(recClampInt(o.towerFloor, 1, 500, 250), setup, null);
            if (rfT2) {
                recLayerSpecsFromTeam(rfT2).forEach(function (s) {
                    foeSpecs.push({ sp: s.sp, level: s.level, rank: s.rank, statMult: s.statMult || 1 });
                });
                if (foeSpecs.length) {
                    enemySpecies = foeSpecs.map(function (x) { return x.sp; });
                    enemyTypesList = foeSpecs.map(function (x) { return x.sp.types; });
                    enemyTypeIdx = [];
                    foeSpecs.forEach(function (x) { x.sp.types.forEach(function (t) { if (enemyTypeIdx.indexOf(t) < 0) enemyTypeIdx.push(t); }); });
                    enemyNote = (o.towerWeek === 'random'
                        ? '跨周随机均值：按所选主题属性生成对手（本地近似） · '
                        : '真实层生成器 Tower.floorOf(F' + recClampInt(o.towerFloor, 1, 500, 250) + ') · ') + foeSpecs.length + ' 只';
                }
            }
        }
        if (!foeSpecs.length) {
            var totalFoes = Math.max(rooms, Math.round(norm));
            if (enemySpecies.length) {
                if (modeKey === 'legend_capture' || modeKey === 'legend_elite' || modeKey === 'mega_raid' || modeKey === 'raid') {
                    totalFoes = 1; // 传说 / 超级团体战 / 团战为单个 Boss，不再复制 6 份
                } else if (modeKey === 'story_single') {
                    totalFoes = enemySpecies.length; // 章节 / 道馆对手按真实队伍物种数，不再循环填满 6 只
                } else {
                    totalFoes = Math.max(rooms, enemySpecies.length);
                }
            }
            norm = totalFoes;
            for (var fi = 0; fi < totalFoes; fi++) {
                var sp2 = enemySpecies[fi % enemySpecies.length];
                foeSpecs.push({ sp: sp2, level: level, rank: rank, statMult: enemyStatMult, hpMul: enemyHpMul, atkMul: enemyAtkMul });
            }
        } else {
            // 真实队伍：覆盖 Boss 倍率到各成员
            foeSpecs.forEach(function (s) {
                if (enemyHpMul !== 1) s.hpMul = enemyHpMul;
                if (enemyAtkMul !== 1) s.atkMul = enemyAtkMul;
                if (s.statMult == null) s.statMult = enemyStatMult;
            });
        }
        // 拆分为 rooms 个房间（foeSpecs 已按真实队伍时 rooms=1）
        var waves = [], off = 0, totalSpeclen = foeSpecs.length;
        if (modeKey === 'candy' || (modeKey === 'tower' && o.towerSub !== 'climb')) rooms = 1;
        var roomN = Math.max(1, rooms);
        // 联盟连战：按 CONFIG.LEAGUE_TRAINERS.below 逐房间设置对手等级（前 4 间低于冠军，最后一间为冠军满级）
        var roomLevels = [];
        if (leagueRoomsMode && roomN > 1) {
            var ltCfg = (recCfgSrc() && recCfgSrc().LEAGUE_TRAINERS) || REC_GAME_DEF.LEAGUE_TRAINERS;
            var belowArr = (ltCfg && Array.isArray(ltCfg.below) && ltCfg.below.length) ? ltCfg.below : REC_GAME_DEF.LEAGUE_TRAINERS.below;
            for (var rl = 0; rl < roomN; rl++) {
                roomLevels.push(rl < belowArr.length ? Math.max(1, Math.min(100, level - (+belowArr[rl] || 0))) : level);
            }
        }
        var gymHpCfg = recCfgNum('GYM_HP_MULT', 1.3), gymDmgCfg = recCfgNum('GYM_DAMAGE', 1.3), gymExpCfg = recCfgNum('GYM_TEAM_EXP', 0.7);
        var gymTeamSize = recCfgNum('TEAM_SIZE', 6);
        var gymHpMin = 1, gymHpMax = 1;
        for (var r0 = 0; r0 < roomN; r0++) {
            var sz = Math.floor(totalSpeclen / roomN) + (r0 < (totalSpeclen % roomN) ? 1 : 0);
            var waveSpecs = foeSpecs.slice(off, off + sz).map(function (s) {
                return (roomLevels.length && roomLevels[r0] != null) ? Object.assign({}, s, { level: roomLevels[r0] }) : s;
            });
            off += sz;
            if (gymBattle && waveSpecs.length) {
                var gymHp = gymHpCfg * Math.pow(Math.max(1, gymTeamSize / waveSpecs.length), gymExpCfg);
                gymHpMin = Math.min(gymHpMin === 1 ? gymHp : gymHpMin, gymHp);
                gymHpMax = Math.max(gymHpMax, gymHp);
                waveSpecs = waveSpecs.map(function (s) {
                    return Object.assign({}, s, {
                        hpMul: (num(s.hpMul, 1) || 1) * gymHp,
                        atkMul: (num(s.atkMul, 1) || 1) * gymDmgCfg
                    });
                });
            }
            var units = waveSpecs.map(function (s) { return recBuildFoeUnit(s.sp, s.level, s); });
            waves.push({ specs: waveSpecs, units: units });
        }
        if (gymBattle && gymHpMax > 0) {
            enemyHpMul *= gymHpMax;
            enemyAtkMul *= gymDmgCfg;
            gkNote = '道馆/联盟倍率 HP×' + (gymHpMin === gymHpMax ? gymHpMax.toFixed(2) : gymHpMin.toFixed(2) + '–' + gymHpMax.toFixed(2)) +
                '（GYM_HP_MULT×(' + gymTeamSize + '/敌数)^' + gymExpCfg + '）· 伤害×' + gymDmgCfg.toFixed(2) +
                (roomLevels.length ? ' · 逐房间等级 Lv.' + roomLevels.join('/') : '');
        }
        // 保留旧字段供显示/评分兼容：展平所有房间
        var foeUnitsFlat = [];
        var wavesUnits = waves.map(function (w) {
            w.units.forEach(function (u) { foeUnitsFlat.push(u); });
            return w.units;
        });
        var enemyRankMul = Math.pow(recRankStat(), rank) * enemyStatMult * enemyAtkMul;
        var rankPanelMul = Math.pow(recRankStat(), rank) * enemyStatMult;
        return {
            modeKey: modeKey, mode: mode, T: T, o: o, teamSize: teamSize, level: level, rank: rank,
            rooms: roomN, bias: bias, th: th, thLabel: thLabel, norm: norm,
            enemySpecies: enemySpecies, enemyTypesList: enemyTypesList, enemyTypeIdx: enemyTypeIdx,
            enemyNote: enemyNote, enemyRankMul: enemyRankMul, rankPanelMul: rankPanelMul,
            enemyHpMul: enemyHpMul, enemyAtkMul: enemyAtkMul, enemyStatMult: enemyStatMult, gymBattle: gymBattle,
            gkNote: gkNote, realEngineOk: realEngineOk && roomN >= 1,
            waves: wavesUnits, wavesSpecs: waves.map(function (w) { return w.specs; }), foeUnits: foeUnitsFlat,
            foeSpecs: foeSpecs
        };
    }

    // 世界首领护盾 / 当日 boost / 浮动口径
    function recWorldBossCtx(save, setup) {
        var c = recCfgSrc();
        var W = c && c.WORLDBOSS ? c.WORLDBOSS : {};
        var part = num(W.PART, 0.35) || 0.35;
        var perDay = num(W.PER_DAY, 3) || 3;
        var fallDays = num(W.FALL_DAYS, 2) || 2;
        var ref = num(W.REF, 1300) || 1300;
        var dps = num(W.DPS, 1) || 1;
        var runS = num(W.RUN_S, 60) || 60;
        var minHp = num(W.MIN_HP, 500000) || 500000;
        var spread = num(W.SPREAD, 0.1);
        var refDmg = Math.round(ref * dps * runS);
        var edition = 1, boost = 1, source = '', stateHp = 0;
        try {
            var WB = sealMod && sealMod.WorldBoss;
            if (WB && typeof WB.state === 'function') {
                var st = WB.state();
                if (st && st.phase === 'shield') {
                    if (st.n > 0) edition = st.n;
                    if (st.hp > 0) { stateHp = Math.floor(+st.hp); source = 'WorldBoss.state'; }
                    if (st.boost && isFinite(+st.boost)) boost = Math.max(1, +st.boost);
                }
            }
            if (source !== 'WorldBoss.state' && save && save.wb) {
                var sw = save.wb;
                var ed = sw.ed || sw.n || (sw.fight && sw.fight.n) || (sw.last && sw.last.ed);
                if (ed != null && isFinite(+ed) && +ed >= 1) edition = Math.floor(+ed);
                var day = (setup && setup.opts && setup.opts.wbDay != null) ? setup.opts.wbDay : (sw.day);
                if (sw.boost && typeof sw.boost === 'object' && day != null && sw.boost[day] != null) boost = Math.max(1, num(sw.boost[day], 1));
            }
        } catch (e) { /* ignore */ }
        var formulaHp = Math.max(minHp, Math.round(edition * part * perDay * fallDays * refDmg));
        var hp = stateHp > 0 ? stateHp : formulaHp;
        if (stateHp > 0) source = 'WorldBoss.state';
        return {
            edition: edition, hp: hp, formulaHp: formulaHp, boost: boost, spread: spread,
            refDmg: refDmg, source: source || '公式 max(MIN_HP, edition×PART×PER_DAY×FALL_DAYS×REF×DPS×RUN_S)'
        };
    }

    // 宝可方块真实引擎适配（BlocBoss.plan 150 秒实时得分模拟）
    function recBlocRealPlan(setup, picked) {
        try {
            var B = sealMod && sealMod.BlocBoss;
            var G = recGameRef();
            if (!B || typeof B.plan !== 'function' || !G) return null;
            var br = setup.blocResolved || {};
            var boss = br.bossId || (setup.target && setup.target.bossIds && setup.target.bossIds[0]) || 143;
            var taste = br.taste || 'atk';
            if (!G.DEX || !G.DEX[boss]) return null;
            var team = [];
            for (var i = 0; i < picked.length; i++) {
                var r = picked[i];
                var m = recGameAllyClone(r, setup, setup.tier || 'luxury', i);
                if (!m) return null;
                if (m.taste == null && r.mon && r.mon.taste) m.taste = r.mon.taste;
                team.push(m);
            }
            if (!team.length) return null;
            var day = { day: 'pred', boss: boss, taste: taste };
            var plan = B.plan(team, day);
            if (!plan || typeof plan !== 'object') return null;
            // 输出占比：按 plan.events 里的己方攻击伤害累计
            var shares = [];
            var dmgBy = [];
            for (var z = 0; z < team.length; z++) { dmgBy.push(0); shares.push(0); }
            var evs = plan.events || [];
            var hitTotal = 0;
            for (var e = 0; e < evs.length; e++) {
                var ev = evs[e];
                if (!Array.isArray(ev)) continue;
                if (ev[1] === 'hit' || ev[1] === 'sp') {
                    var idx = ev[2], d = ev[1] === 'hit' ? num(ev[4], 0) : num(ev[3], 0);
                    if (idx >= 0 && idx < dmgBy.length) { dmgBy[idx] += Math.max(0, d); hitTotal += Math.max(0, d); }
                }
            }
            for (var z2 = 0; z2 < shares.length; z2++) shares[z2] = hitTotal > 0 ? dmgBy[z2] / hitTotal : 0;
            return { plan: plan, shares: shares, step: num(plan.step, 0), pct: Math.max(0, Math.min(1, num(plan.pct, 0))),
                dmg: num(plan.dmg, 0), dur: num(plan.dur, 0), allKo: !!plan.allKo, boss: boss, taste: taste };
        } catch (e) { return null; }
    }

    function recWinPredict(setup, plan, tier, save) {
        if (!setup || !plan) return { ok: false, msg: '暂无可评估数据' };
        var modeKey = setup.modeKey, mode = setup.mode || REC_MODES[modeKey] || {};
        var T = setup.target || {};
        var picked = plan.picked || [];
        // 世界首领没有胜负：给三日总伤对当期护盾的破盾完成度（护盾随版本动态计算）
        if (mode.metric === 'worldboss') {
            if (!plan.wb) return { ok: false, msg: '世界首领三队战力不足（BOX 可选成员不足 18 只或未能成队）' };
            var wbCtx = plan.wb.ctx || recWorldBossCtx(save, setup);
            var shield = wbCtx.hp;
            var pct = Math.max(0, num(plan.wb.minShieldPct, 0));
            var pctLo = pct * Math.max(0, 1 - wbCtx.spread);
            var pctHi = pct * (1 + wbCtx.spread);
            var cls = pct >= 100 ? 'great' : pct >= 70 ? 'good' : pct >= 40 ? 'fair' : pct >= 20 ? 'weak' : 'bad';
            var bandTxt = pct >= 100 ? '三日总伤已达护盾（可破盾）' : pct >= 70 ? '接近破盾（还差 ' + (100 - pct).toFixed(1) + '%）'
                : pct >= 40 ? '破盾约四成，需继续提升总伤' : '破盾不足，建议提高战力 / 等阶';
            return { ok: true, special: 'worldboss', pct: pct, pctLo: pctLo, pctHi: pctHi,
                shield: shield, edition: wbCtx.edition, boost: wbCtx.boost, spread: wbCtx.spread,
                band: { cls: cls, text: bandTxt } };
        }
        if (!picked.length) return { ok: false, msg: '暂无可评估的推荐阵容（BOX 为空或可选成员不足以成队）' };
        var c = recWinCtx(setup, tier, save);
        // ---- 先测算：通用模式优先调用游戏真实胜率引擎；层数模式用真实关卡生成器 / 真实引擎
        var layer = null;
        if (modeKey === 'candy' || modeKey === 'tower' || modeKey === 'underground') {
            try { layer = recLayerPredict(setup, picked, tier, save, modeKey, null); } catch (eL) { layer = null; }
            if (layer && layer.pending) {
                // 真实引擎异步模拟中：不要回退到与当前目标无关的通用本地模拟（否则会先闪出一个不会随参数变化的胜率）
                return { ok: true, pending: true, layer: layer, engine: 'game', p: 0, rawWin: 0,
                    runs: layer.runs || REC_UG_SIM_RUNS, pendingDone: layer.done || 0, pendingRuns: layer.runs || REC_UG_SIM_RUNS,
                    band: { cls: 'fair', text: '正在用游戏引擎重新模拟…' },
                    allyPower: 0, enemyPower: 0, ratio: 0, typeEdge: 1,
                    level: c.level, rank: c.rank, rooms: c.rooms, threshold: c.th, thLabel: c.thLabel,
                    notes: ['目标：' + (T.name || '—'), '正在按当前参数用游戏引擎模拟：' + (layer.done || 0) + '/' + (layer.runs || REC_UG_SIM_RUNS) + ' 局（完成后自动更新）'] };
            }
        }
        var blocPlan = null;
        if (modeKey === 'bloc') {
            try { blocPlan = recBlocRealPlan(setup, picked); } catch (eB) { blocPlan = null; }
        }
        var sim = null, realWin = null, engine = 'local';
        if (layer) {
            sim = { ok: true, p: layer.p, rawWin: layer.rawWin, runs: layer.runs, avgHpPct: layer.avgHpPct,
                avgTurns: layer.avgTurns, shares: layer.shares, ctx: c };
            engine = layer.source || 'layer';
        } else if (blocPlan) {
            var stepsTotal = 1;
            try {
                var B = sealMod && sealMod.BlocBoss;
                if (B && typeof B.stepsOf === 'function') stepsTotal = Math.max(1, (B.stepsOf(blocPlan.taste) || []).length - 1);
            } catch (eS) { /* ignore */ }
            var advP = Math.max(0, Math.min(1, (blocPlan.step + (blocPlan.allKo ? 0 : (1 - blocPlan.pct))) / stepsTotal));
            sim = { ok: true, p: (advP * 32 + 0.5) / 33, rawWin: advP, runs: 1,
                avgHpPct: Math.max(0, Math.min(1, 1 - blocPlan.pct)), avgTurns: blocPlan.dur ? blocPlan.dur / 1.1 : 0,
                shares: blocPlan.shares, ctx: c };
            engine = 'blocPlan';
        } else {
            realWin = recRealWinChance(setup, picked, tier, c);
            sim = recSimEvaluate(setup, picked, tier, save, { runs: REC_SIM_RUNS, ctx: c });
            if (realWin) { sim.p = (realWin.p * realWin.runs + 0.5) / (realWin.runs + 1); sim.rawWin = realWin.p; sim.runs = realWin.runs; engine = 'game'; }
        }
        // ---- 展示用因子：我方综合战力 / 敌方等效战力 / 属性对位
        var allyPower = 0, typeLogSum = 0, megaN = 0, megaFormN = 0, megaMiss = 0, lowLvN = 0;
        var capLv = setup.capLevel || 100;
        picked.forEach(function (r) {
            var st = recCalcStats(r.sp, r.mon, {
                capLevel: capLv, tier: tier,
                assumeRank: !!setup.allowRankUp, assumeLevel: !!setup.allowLvUp
            });
            var pw = recWinPower(st);
            var isMega = tier === 'luxury' && r.megaPick && r.mega && r.mega.owned && !r.isMegaForm;
            if (isMega) { pw *= REC_WIN_MEGA_MULT; megaN++; }
            else if (tier === 'luxury' && r.isMegaForm) megaFormN++;
            else if (tier === 'luxury' && r.megaPick && r.mega && !r.mega.owned) megaMiss++;
            if (num(r.mon.level, 1) < capLv) lowLvN++;
            var tr = recWinTypeRating(r.types, c.enemyTypesList);
            typeLogSum += Math.log(Math.max(0.2, tr.factor));
            allyPower += pw * tr.factor;
        });
        var typeEdge = Math.exp(typeLogSum / picked.length);
        if (modeKey === 'raid') allyPower *= REC_WIN_RAID_ALLY;
        var enemySum = 0;
        c.enemySpecies.forEach(function (sp) { enemySum += recWinPower(recWinStats(sp, c.level, c.enemyRankMul)); });
        var enemyPower = c.enemySpecies.length ? (enemySum * c.norm / c.enemySpecies.length) : 1;
        if (c.enemyHpMul !== 1) enemyPower *= Math.sqrt(c.enemyHpMul);
        var ratio = allyPower / Math.max(1, enemyPower);
        var p = sim.p;
        var effRuns = sim.runs;
        var exactLayer = !!(layer && layer.exact);
        var ci, w, lo, hi;
        if (exactLayer) {
            // 真实种子 1 局是确定结果：不做置信区间平滑，避免 0%/100% 被折成 25%/75% 或宽区间
            ci = { lo: p, hi: p }; w = 0; lo = p; hi = p;
        } else {
            ci = recWilson(effRuns > 1 ? sim.rawWin : p, effRuns > 1 ? effRuns : 32);
            // 小样本时给区间至少保留平滑项，避免 1 局/路模式区间过窄
            w = Math.max(0.03, (ci.hi - ci.lo) / 2 + 0.02 * p * (1 - p));
            lo = Math.max(0.005, Math.min(p, p - w)); hi = Math.min(0.995, Math.max(p, p + w));
        }
        var band = recWinBand(p);
        var notes = [];
        notes.push('目标：' + (T.name || '—'));
        notes.push('敌方：' + c.enemyNote + ' · Lv.' + c.level + (c.rank ? ' · 阶数 +' + c.rank + '（面板 ×' + (c.rankPanelMul != null ? c.rankPanelMul : c.enemyRankMul).toFixed(2) + '）' : '') +
            (c.rooms > 1 ? ' · ' + c.rooms + ' 连战（不回血修正）' : '') + (c.gkNote ? ' · ' + c.gkNote : ''));
        notes.push('我方：' + picked.length + '/' + c.teamSize + ' 只 · 综合战力 ' + Math.round(allyPower) +
            '（属性对位 ×' + typeEdge.toFixed(2) + (megaN ? ' · 超级进化 ' + megaN + ' 只 ×' + REC_WIN_MEGA_MULT : '') +
            (megaFormN ? ' · 已 Mega 形态 ' + megaFormN + ' 只（按 Mega 面板计）' : '') +
            (modeKey === 'raid' ? ' · 4 只助战折算 ×' + REC_WIN_RAID_ALLY : '') + '）');
        notes.push('敌方等效满编战力 ' + Math.round(enemyPower) + ' · 战力比 ×' + ratio.toFixed(2) +
            (c.bias && engine === 'local' ? ' · 模式修正 ' + (c.bias > 0 ? '+' : '') + c.bias.toFixed(2) : ''));
        if (engine === 'game' && !layer) notes.push('胜率来源：游戏内胜率（' + effRuns + ' 局 · 原始胜率 ' + (num(sim.rawWin, 0) * 100).toFixed(2) + '%）');
        else if (engine === 'blocPlan') notes.push('宝可方块：150 秒实时模拟（推进 ' + blocPlan.step + ' 阶 / 剩余 HP ' + Math.round(blocPlan.pct * 100) + '%）');
        else if (layer) {
            notes.push('测算来源：' + (layer.source === 'game' ? '游戏引擎' : '本地模拟') + '（' + layer.runs + ' 局）');
            if (layer.exact) notes.push('按本次游戏真实种子精确模拟（1 局即确定结果）');
            notes.push('达成率 = 达到目标层数 F' + layer.targetFloor + ' 的局数占比');
            if (layer.startAdjusted) notes.push('所选起始层 F' + layer.requestedStart + ' 未解锁：已改按最高已解锁起点 F' + layer.startFloor + ' 测算');
            if (layer.fallbackNote) notes.push('⚠ ' + layer.fallbackNote);
        } else notes.push('模拟 ' + sim.runs + ' 局（胜 ' + Math.round(num(sim.rawWin, 0) * sim.runs) + ' 局）：胜率 ' + (p * 100).toFixed(1) + '% · 平均剩余 HP ' +
            Math.round(sim.avgHpPct * 100) + '% · 平均 ' + sim.avgTurns.toFixed(1) + ' 回合');
        if (modeKey === 'legend_elite' || modeKey === 'legend_capture') {
            // 游戏内区域 Boss 战：MAX_ROUNDS 回合上限 + STALL_ROUNDS 无伤害中断 + 怒气反击/爆发（wr()）
            var maxR = Math.max(1, Math.floor(recCfgNum('MAX_ROUNDS', 200) || 200));
            var stallR = Math.max(1, Math.floor(recCfgNum('STALL_ROUNDS', 8) || 8));
            var lzNote = recLegendZoneCfg();
            var teamNNow = Math.max(1, Math.floor(recCfgNum('TEAM_SIZE', 6) || 6));
            var rageStep = lzNote.RAGE_TEAM ? (teamNNow / Math.max(1, Math.min(teamNNow, picked.length))) : 1;
            notes.push('Boss 战规则：6 只同时上场（每回合全员按速度出手）· ' + maxR + ' 回合上限（连续 ' + stallR + ' 回合无伤害也会中断）' +
                (modeKey === 'legend_elite' ? '，精英战超时/中断直接判负' : '，超时/中断时我方剩余 HP 占比更高才判胜') +
                ' · 怒气：每次有效命中 +' + (Math.round(rageStep * 100) / 100) + ' 格，未满 Boss 反击 ' + lzNote.COUNTER + '×（随机存活成员），满 ' +
                lzNote.RAGE + ' 格对全体存活成员爆发 ' + lzNote.BURST + '×');
            if (engine === 'local' && sim.zoneBoss) {
                if (sim.limitN > 0) {
                    notes.push('⚠ 本次 ' + sim.runs + ' 局中有 ' + sim.limitN + ' 局达到回合上限 / 中断（按未获胜计入，平均 ' + sim.avgTurns.toFixed(1) + ' 回合）');
                } else if (sim.avgTurns >= maxR * 0.6) {
                    notes.push('⚠ 平均 ' + sim.avgTurns.toFixed(1) + ' 回合已接近 ' + maxR + ' 回合上限：实战中随机波动容易触发超时判负/脱战');
                }
            }
        }
        if (picked.length < c.teamSize) notes.push('队伍未满编（差 ' + (c.teamSize - picked.length) + ' 只），胜率按现有成员估算');
        if (megaMiss) notes.push(megaMiss + ' 只入选成员标注可 Mega 但未持有对应超级石：按普通形态计入');
        if (lowLvN) notes.push(lowLvN + ' 只未达等级上限 Lv.' + capLv + '：按实际等级计入' +
            (setup.allowLvUp ? '（允许提升等级：测算时已按上限折算）' : ''));
        if (c.mode.metric !== 'wr' && modeKey !== 'candy' && modeKey !== 'tower' && modeKey !== 'underground') {
            notes.push('该模式以层数 / 伤害为目标，胜率仅表示对当前所选目标的对位估算');
        }
        return {
            ok: true, p: p, lo: lo, hi: hi, band: band, ratio: ratio,
            logit: REC_WIN_K * Math.log(Math.max(0.0001, ratio)) + c.bias, bias: c.bias,
            allyPower: allyPower, enemyPower: enemyPower, typeEdge: typeEdge,
            level: c.level, rank: c.rank, rooms: c.rooms,
            threshold: c.th, thLabel: c.thLabel, notes: notes, modeName: mode.name || modeKey,
            winRate: p, rawWin: sim.rawWin, avgHpPct: sim.avgHpPct, avgTurns: sim.avgTurns, shares: sim.shares,
            runs: sim.runs, engine: engine, layer: layer, bloc: blocPlan, exact: exactLayer,
            ciRuns: effRuns, limitRate: sim.limitRate != null ? sim.limitRate : 0, limitN: sim.limitN || 0,
            zoneBoss: !!sim.zoneBoss
        };
    }
    // 胜率 / 达成率显示：保留 1 位小数（整数百分比会把 99.5% 与 99.8%、0.2% 与 1.5% 都显示成 100%/0%，看起来像没有重新模拟）
    function recWinPctTxt(p) {
        var v = Math.max(0, Math.min(1, num(p, 0))) * 100;
        return String(Math.round(v * 10) / 10);
    }
    function recWinBoxHtml(w) {
        if (!w) return '';
        if (!w.ok) {
            return '<div class="rec-formula">' + hEsc(w.msg || '暂无可评估数据') + '</div>';
        }
        if (w.pending) {
            var pdN = w.pendingDone != null ? w.pendingDone : ((w.layer && w.layer.done) || 0);
            var prN = w.pendingRuns || (w.layer && w.layer.runs) || REC_UG_SIM_RUNS;
            return '<div class="rec-win-top">' +
                '<div class="rec-win-num fair">…<span>%</span></div>' +
                '<div class="rec-win-info">' +
                  '<div class="rec-win-band">正在按当前参数用游戏引擎重新模拟<span class="rec-win-range">' + pdN + '/' + prN + ' 局</span></div>' +
                  '<div class="rec-win-bar"><i class="fair" style="width:' + Math.round(Math.max(0, Math.min(1, pdN / Math.max(1, prN))) * 100) + '%"></i></div>' +
                '</div></div>' +
                '<div class="rec-formula">模拟完成后自动更新胜率 / 目标达成率…</div>';
        }
        if (w.special === 'worldboss') {
            var pctT = w.pct.toFixed(1);
            return '<div class="rec-win-top">' +
                '<div class="rec-win-num ' + w.band.cls + '">' + pctT + '<span>%</span></div>' +
                '<div class="rec-win-info"><div class="rec-win-band">破盾完成度 · ' + hEsc(w.band.text) + '</div>' +
                '<div class="rec-win-bar"><i class="' + w.band.cls + '" style="width:' + Math.max(0, Math.min(100, w.pct)).toFixed(1) + '%"></i></div></div></div>' +
                '<div class="rec-formula">护盾 ' + Math.round(num(w.shield, REC_WORLD_BOSS_HP)) + '（第 ' + num(w.edition, 1) + ' 期 · boost ×' +
                num(w.boost, 1).toFixed(1) + '）· 区间 ' + w.pctLo.toFixed(1) + '%–' + w.pctHi.toFixed(1) + '%</div>';
        }
        var pctNum = Math.round(Math.max(0, Math.min(1, w.p)) * 1000) / 10;
        var pctTxt = recWinPctTxt(w.p);
        var pct1 = (w.p * 100).toFixed(1);
        var loTxt = recWinPctTxt(w.lo), hiTxt = recWinPctTxt(w.hi);
        var hpPct = Math.round((w.avgHpPct || 0) * 100);
        var turns = (w.avgTurns || 0).toFixed(1);
        var runs = w.runs || REC_SIM_RUNS;
        var isExactBox = !!(w.layer && w.layer.exact);
        var rangeTxt = isExactBox ? ('真实种子 1 局 · 确定结果') : ('95% 置信区间 ' + loTxt + '–' + hiTxt + '% · ' + runs + ' 局');
        var thHtml = '';
        if (w.threshold != null) {
            var pass = w.p >= w.threshold;
            thHtml = '<div class="rec-win-th">' + hEsc(w.thLabel || '') + ' → <b class="' + (pass ? 'ok' : 'warn') + '">' + (pass ? '达标' : '未达标') + '</b></div>';
        }
        var notesHtml = (w.notes || []).map(function (t) { return '<li>' + hEsc(t) + '</li>'; }).join('');
        var engineTxt = w.layer ? (w.layer.source === 'game' ? '游戏引擎' : '本地模拟')
            : w.engine === 'game' ? 'Adventure.winChance'
            : w.engine === 'blocPlan' ? 'BlocBoss.plan'
            : '本地模拟';
        var rateLbl = w.layer ? '目标达成率' : (w.engine === 'game' ? '游戏胜率' : '模拟胜率');
        return '<div class="rec-win-top">' +
            '<div class="rec-win-num ' + w.band.cls + '">' + pctTxt + '<span>%</span></div>' +
            '<div class="rec-win-info">' +
              '<div class="rec-win-band">' + hEsc(w.band.text) + '<span class="rec-win-range">' + hEsc(rangeTxt) + '</span></div>' +
              thHtml +
              '<div class="rec-win-bar"><i class="' + w.band.cls + '" style="width:' + pctNum + '%"></i></div>' +
            '</div></div>' +
            '<div class="rec-win-stats">' +
              '<span class="rec-win-stat"><em>' + rateLbl + '</em><b>' + pct1 + '%</b></span>' +
              '<span class="rec-win-stat"><em>剩余 HP</em><b>' + hpPct + '%</b></span>' +
              '<span class="rec-win-stat"><em>平均回合</em><b>' + turns + '</b></span>' +
            '</div>' +
            '<div class="rec-formula">战力 ' + Math.round(w.allyPower) + ' / ' + Math.round(w.enemyPower) + ' · ×' + w.ratio.toFixed(2) +
            ' · 属性 ×' + w.typeEdge.toFixed(2) + ' · ' + hEsc(engineTxt) + '</div>' +
            (notesHtml ? '<ul class="rec-notes">' + notesHtml + '</ul>' : '');
    }

    // 评分：世界首领 → 战力；速杀 → 偏攻击与速度；层数 / 方块 → 偏攻击；稳定 → 偏耐久
    function recMonScore(sp, mon, ctx) {
        var mode = ctx.mode;
        if (mode.metric === 'worldboss') {
            var p = recWorldBossPower(sp, mon, ctx.tier, ctx);
            return { score: p, power: p, stats: null, total: 0, eff: 1 };
        }
        var stats = recCalcStats(sp, mon, ctx);
        var total = stats.hp + stats.atk + stats.def + stats.spa + stats.spd + stats.spe;
        var off = Math.max(stats.atk, stats.spa);
        var bulk = stats.hp + 0.5 * (stats.def + stats.spd);
        var w;
        if (ctx.strategy === 'speed' && mode.speed) w = { off: 1.6, bulk: 0.5, spd: 1.1 };
        else if (mode.metric === 'floor' || mode.metric === 'bloc') w = { off: 1.35, bulk: 0.7, spd: 0.6 };
        else w = { off: 1.0, bulk: 1.2, spd: 0.3 };
        var score = off * w.off + bulk * w.bulk + stats.spe * w.spd;
        var eff;
        if (ctx.ugPool && ctx.ugPool.length) eff = recUgEffBonus(sp, ctx.ugPool);
        else eff = (ctx.targetTypes && ctx.targetTypes.length) ? recEffBonus(sp, ctx.targetTypes) : 1;
        score *= eff;
        return { score: score, power: off, stats: stats, total: total, eff: eff };
    }

    // 参考站 reachability.js：传说上限（f2p 恒 0；'ELITE' 读 CONFIG.ELITE.LEGENDS ?? 1）
    function recLegendCap(mode, tier) {
        if (tier === 'f2p') return 0;
        if (mode.maxLegends === 'ELITE') {
            var n = cfg && cfg.ELITE && typeof cfg.ELITE.LEGENDS === 'number' ? cfg.ELITE.LEGENDS : 1;
            return Math.max(0, Math.floor(n));
        }
        return mode.maxLegends;
    }
    function recMegaCap(mode, tier) {
        if (tier === 'f2p') return 0;
        return mode.maxMegas;
    }
    function recCapText(cap) {
        if (cap < 0) return '不限';
        if (cap === 0) return '禁用';
        return '最多 ' + cap + ' 只';
    }

    // 参考站 areMonsTeamApart
    function recTeamApart(a, b) {
        var rules = (cfg && Array.isArray(cfg.TEAM_APART)) ? cfg.TEAM_APART : REC_TEAM_APART;
        for (var i = 0; i < rules.length; i++) {
            var e = rules[i];
            if (!Array.isArray(e) || e.length < 2) continue;
            if (Array.isArray(e[1])) {
                var primary = Number(e[0]);
                var blocked = e[1].map(Number);
                if (a === primary && blocked.indexOf(b) >= 0) return true;
                if (b === primary && blocked.indexOf(a) >= 0) return true;
            } else {
                var flat = e.map(Number);
                if (a !== b && flat.indexOf(a) >= 0 && flat.indexOf(b) >= 0) return true;
            }
        }
        return false;
    }

    // 存档里的 mons 可能是对象数组（v2 直存）或压缩稀疏数组 [uid,id,level,xp,reg,where,caughtOffset,{shiny,rank,taste,ban}]
    function recDecodeMon(row) {
        if (!row) return null;
        if (Array.isArray(row)) {
            var ex = (row[7] && typeof row[7] === 'object') ? row[7] : {};
            if (!(+row[1] >= 1)) return null;
            return {
                uid: row[0], id: +row[1], level: +row[2] || 1, xp: +row[3] || 0,
                shiny: !!ex.shiny, rank: Math.max(0, Math.floor(num(ex.rank, 0))),
                taste: (ex.taste && typeof ex.taste === 'object') ? ex.taste : null,
                ban: Array.isArray(ex.ban) ? ex.ban : []
            };
        }
        if (typeof row === 'object') {
            var e2 = (row.extra && typeof row.extra === 'object') ? row.extra : row;
            if (!(+row.id >= 1)) return null;
            var taste = (row.taste && typeof row.taste === 'object') ? row.taste
                : (e2.taste && typeof e2.taste === 'object') ? e2.taste : null;
            return {
                uid: row.uid, id: +row.id, level: +row.level || 1, xp: +row.xp || 0,
                shiny: !!(row.shiny || e2.shiny),
                rank: Math.max(0, Math.floor(num(row.rank != null ? row.rank : e2.rank, 0))),
                taste: taste,
                ban: Array.isArray(row.ban) ? row.ban : (Array.isArray(e2.ban) ? e2.ban : [])
            };
        }
        return null;
    }
    function recReadBox(save) {
        var list = [], seen = {}, bad = 0;
        var raw = (save && Array.isArray(save.mons)) ? save.mons : [];
        raw.forEach(function (row, i) {
            var m = recDecodeMon(row);
            if (!m) { bad++; return; }
            var key = m.uid != null ? ('u' + m.uid) : (m.id + '@' + m.level + '#' + i);
            if (seen[key]) return;
            seen[key] = 1;
            list.push(m);
        });
        return { list: list, bad: bad };
    }
    function recMonName(id) {
        var n = +id;
        if (recMegaBaseId(n) > 0) return recMegaName(n);
        if (REC_FORM_NAME_CN[n]) return REC_FORM_NAME_CN[n];
        if (n >= 1 && n <= MON_CN.length) return MON_CN[n - 1];
        var fb = recFormBaseId(n);
        if (fb > 0 && fb <= MON_CN.length) return MON_CN[fb - 1] + '·形态' + (n % 100);
        return '#' + n;
    }

    // 按参考站规则对 BOX 做规则化配队：
    //   候选评估 → 档位过滤（传说 / 超级进化）→ 贪心选优（人数 / 传说上限 / 同种不重复 / 同队互斥 / 属性覆盖 +4%）
    // 按参考站规则 + 逐回合模拟对 BOX 做配队：
    //   候选评估 → 档位过滤（传说 / 超级进化）→ 贪心初选（人数 / 传说上限 / 同种不重复 / 同队互斥 / 属性覆盖 +4%）
    //   → 先测算再推荐：固定种子快速逐回合模拟初选阵容，逐个位置与高分替补对比，模拟更优才替换
    //   → 最终超级进化分配 / 世界首领三队 / 招式不一致检测（推荐招式 vs 当前实战招式）
    function recBuildPlan(box, modeKey, tier, strategy, save) {
        var setup = recModeSetup(modeKey, tier, strategy, save);
        var mode = setup.mode;
        modeKey = setup.modeKey;
        tier = setup.tier;
        var ugExBuild = (modeKey === 'underground') ? recUgExcluded(save) : null;
        // 世界首领：今日已攻击（休息中）的成员本日不能再上阵；若推荐里混入，游戏会自动回退成 autoTeam 并把队伍换掉
        var wbUsedMap = null;
        if (modeKey === 'world_boss') {
            try {
                var WBex = sealMod && sealMod.WorldBoss;
                var stEx = (WBex && typeof WBex.state === 'function') ? WBex.state() : null;
                var mnEx = (WBex && typeof WBex.mine === 'function') ? WBex.mine(stEx) : null;
                var uEx = (mnEx && mnEx.used) || (save && save.wb && save.wb.used) || null;
                if (uEx && typeof uEx === 'object') wbUsedMap = uEx;
            } catch (eWbEx) { wbUsedMap = null; }
        }
        var cap = setup.maxLegends;
        var megaCap = setup.maxMegas;
        // 地下通道：按主题真实野生池计算属性克制（不是把 3 个主题属性连乘）
        var ugPoolScore = null;
        if (modeKey === 'underground') {
            try {
                var ugThKey0 = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo(setup.opts && setup.opts.ugTheme) || REC_UG_THEMES[0])[0];
                ugPoolScore = recUgWildSpecies(ugThKey0, save);
                if (!ugPoolScore || !ugPoolScore.length) ugPoolScore = null;
            } catch (ePool) { ugPoolScore = null; }
        }
        var ctx = {
            mode: mode, modeKey: modeKey, tier: tier, strategy: setup.strategy,
            targetTypes: setup.target.types, capLevel: setup.capLevel, setup: setup,
            assumeRank: !!setup.allowRankUp, assumeLevel: !!setup.allowLvUp,
            ugPool: ugPoolScore
        };
        function megaOff(mon) {
            return !!(mon && mon.uid != null && state && state.recMegaOff && state.recMegaOff[String(mon.uid)]);
        }
        var rows = box.list.map(function (mon) {
            var sp = recSpecies(mon.id);
            var nm = recMonName(mon.id);
            if (!sp) {
                return { mon: mon, id: mon.id, name: nm, sp: null, bst: 0, eligible: false, inTeam: false, megaPick: false, score: 0, power: 0, reason: '无基础数据' };
            }
            var isLegend = sp.legendary || sp.mythical;
            var megaBaseId = recMegaBaseId(mon.id);
            var isMegaForm = megaBaseId > 0;
            var mega = recMegaState(save, mon.id);
            var ev = recMonScore(sp, mon, ctx);
            var rowMegaSp = null, rowMegaEv = null;
            // 地下通道：未进化形态且持有「未消耗」超级石的成员，按真实 Mega 形态面板参与评分（仅超级进化上限 >0 的成型档）
            if (modeKey === 'underground' && tier === 'luxury' && megaCap !== 0 && !isMegaForm && mega && mega.ready && !megaOff(mon)) {
                try {
                    var mspScore = recUgMegaSpFor(mon.id, mega);
                    if (mspScore) {
                        var evMega = recMonScore(mspScore, mon, ctx);
                        rowMegaSp = mspScore; rowMegaEv = evMega;
                        if (evMega.score > ev.score) ev = evMega;
                    }
                } catch (eMegaScore) { /* ignore */ }
            }
            var preferSpd = setup.preferSpdGhost && sp.types.indexOf(recTypeIdx('ghost')) >= 0;
            var row = {
                mon: mon, id: mon.id, name: nm, sp: sp, bst: sp.bst,
                types: sp.types.slice(), typeNames: recTypeNames(sp.types),
                isLegend: isLegend, isMegaForm: isMegaForm, megaBaseId: megaBaseId, mega: mega, megaOff: megaOff(mon), tasteRule: recTasteRule(sp, preferSpd),
                score: ev.score, power: ev.power, total: ev.total, stats: ev.stats, eff: ev.eff || 1,
                megaSp: rowMegaSp, megaScore: rowMegaEv ? rowMegaEv.score : null,
                eligible: true, reason: '', inTeam: false, megaPick: false, pickScore: 0, moveChk: null
            };
            if (tier === 'f2p' && isLegend) { row.eligible = false; row.reason = '入门档禁用传说'; }
            else if (tier === 'luxury' && cap === 0 && isLegend) { row.eligible = false; row.reason = modeKey === 'progression' ? '开荒禁用传说' : '本模式禁用传说'; }
            if (tier === 'f2p' && mega.stones.length) row.reason = '入门档按普通形态（不 Mega）';
            if (isMegaForm && tier === 'f2p') { row.eligible = false; row.reason = '入门档不进行超级进化（Mega 形态）'; }
            else if (isMegaForm && megaCap === 0) { row.eligible = false; row.reason = modeKey === 'progression' ? '开荒期禁用超级进化（Mega 形态）' : '本模式禁用超级进化（Mega 形态）'; }
            var dexCheckId = isMegaForm ? megaBaseId : mon.id;
            if (row.eligible && setup.candyCapDex > 0 && dexCheckId > setup.candyCapDex) { row.eligible = false; row.reason = '超出进度敌方池上限 #' + setup.candyCapDex; }
            if (row.eligible && ugExBuild && mon.uid != null && ugExBuild.uidSet[String(mon.uid)]) { row.eligible = false; row.reason = '今日已出战 / 远征中（地下通道自动排除）'; }
            if (row.eligible && wbUsedMap && mon.uid != null && wbUsedMap[String(mon.uid)]) { row.eligible = false; row.reason = '今日已攻击（休息中，明日恢复）'; }
            return row;
        });
        var sorted = rows.filter(function (r) { return r.eligible; }).sort(function (a, b) {
            return (b.score - a.score) || (b.bst - a.bst) || (a.id - b.id);
        });
        var picked = [], pickedIds = {}, legendN = 0, megaFormN = 0, covered = {}, target = mode.teamSize;
        while (picked.length < target) {
            var best = null, bestVal = -1;
            for (var i = 0; i < sorted.length; i++) {
                var r = sorted[i];
                if (r.inTeam || pickedIds[r.id]) continue;
                if (r.isLegend && cap >= 0 && legendN >= cap) continue;
                // 游戏规则：同一队最多 1 只 Mega 形态（EventTeam 的 keepOne 会阻挡第二只）
                if (r.isMegaForm && megaCap >= 0 && megaFormN >= megaCap) continue;
                var apart = false;
                for (var j = 0; j < picked.length; j++) {
                    if (recTeamApart(r.id, picked[j].id)) { apart = true; break; }
                }
                if (apart) continue;
                var newTypes = 0;
                r.types.forEach(function (t) { if (!covered[t]) newTypes++; });
                var val = r.score * (1 + 0.04 * newTypes);
                if (val > bestVal) { bestVal = val; best = r; }
            }
            if (!best) break;
            best.inTeam = true;
            best.pickScore = bestVal;
            picked.push(best);
            pickedIds[best.id] = 1;
            if (best.isLegend) legendN++;
            if (best.isMegaForm) megaFormN++;
            best.types.forEach(function (t) { covered[t] = 1; });
        }
        // 超级进化建议：成型档按模式上限从入选中挑（优先已持有对应石头的成员；已「卸下超级石」的成员跳过）
        // 已是 Mega 形态的成员本身占 1 个超级进化名额；未进化形态仅在还有名额且持有未消耗超级石时安排
        function applyMega(list) {
            list.forEach(function (r) { r.megaPick = false; });
            var n = 0;
            if (megaCap === 0) return n;
            list.forEach(function (r) {
                if (r.isMegaForm) { r.megaPick = true; n++; }
            });
            var cand = list.filter(function (r) {
                return !r.isMegaForm && r.mega && r.mega.stones.length > 0 && r.mega.ready && !megaOff(r.mon);
            }).sort(function (a, b) {
                return (Number(b.mega.owned) - Number(a.mega.owned)) || ((b.megaScore || b.score) - (a.megaScore || a.score));
            });
            for (var mi = 0; mi < cand.length; mi++) {
                if (megaCap >= 0 && n >= megaCap) break;
                cand[mi].megaPick = true;
                n++;
            }
            return n;
        }
        // ---- 先测算，再推荐：固定种子快速逐回合模拟；只有模拟结果更优才替换初选成员
        // 层数模式（糖果 / 对战塔 / 地下）与宝可方块目标不是通用单场胜负，套用通用模拟会选错队：改用模式真实规则评分（贪心初选），不做通用模拟替换
        var simRefined = 0, simEvals = 0;
        var simSkipped = (mode.metric === 'floor' || mode.metric === 'bloc');
        if (mode.metric !== 'worldboss' && !simSkipped && picked.length) {
            var simCtx = null;
            try { simCtx = recWinCtx(setup, tier, save); } catch (e) { simCtx = null; }
            if (simCtx) {
                var fixedSeed = recSimSeed(setup, [], tier, REC_SIM_FAST) || 1;
                var evalTrial = function (list) {
                    var ev = null;
                    try { ev = recSimEvaluate(setup, list, tier, save, { runs: REC_SIM_FAST, ctx: simCtx, seed: fixedSeed }); } catch (e) { ev = null; }
                    simEvals++;
                    if (!ev) return { p: -1, turns: 0, hp: 0 };
                    return { p: ev.p, turns: ev.avgTurns, hp: ev.avgHpPct };
                };
                var isBetter = function (ev, cur) {
                    if (ev.p > cur.p + 1e-9) return true;
                    if (Math.abs(ev.p - cur.p) > 1e-9) return false;
                    if (setup.strategy === 'speed') return ev.turns < cur.turns - 1e-9;
                    return ev.hp > cur.hp + 1e-9;
                };
                applyMega(picked);
                var curEv = evalTrial(picked);
                var pool = sorted.slice(0, Math.min(sorted.length, 8));
                var maxEvals = 36;
                // 先补齐空位（若初选未满员）
                for (var slot = 0; slot < picked.length && simEvals < maxEvals; slot++) {
                    var oldRow = picked[slot], bestRow = null, bestEv = curEv;
                    for (var ci = 0; ci < pool.length && simEvals < maxEvals; ci++) {
                        var cand = pool[ci];
                        if (cand === oldRow || picked.indexOf(cand) >= 0) continue;
                        var trial = picked.slice();
                        trial[slot] = cand;
                        if (cand.isLegend && cap >= 0) {
                            var ln = 0;
                            trial.forEach(function (x) { if (x.isLegend) ln++; });
                            if (ln > cap) continue;
                        }
                        if (cand.isMegaForm && megaCap >= 0) {
                            var lmg = 0;
                            trial.forEach(function (x) { if (x.isMegaForm) lmg++; });
                            if (lmg > megaCap) continue;
                        }
                        var apartOk = true, dupId = false;
                        for (var tj = 0; tj < trial.length; tj++) {
                            if (tj === slot) continue;
                            if (trial[tj].id === cand.id) { dupId = true; break; }
                            if (recTeamApart(cand.id, trial[tj].id)) { apartOk = false; break; }
                        }
                        if (dupId || !apartOk) continue;
                        applyMega(trial);
                        var ev = evalTrial(trial);
                        if (isBetter(ev, bestEv)) { bestEv = ev; bestRow = cand; }
                    }
                    if (bestRow) {
                        picked[slot] = bestRow;
                        curEv = bestEv;
                        simRefined++;
                        applyMega(picked);
                    }
                }
            }
        }
        // ---- 地下通道：实测择优（基于游戏真实 Underground.simulate，按稳定强度异步择优、同强度再挑当前种子手气；命中缓存则直接替换初选）
        var ugPickRefined = 0;
        if (modeKey === 'underground' && picked.length && !(setup.ugResolved && setup.ugResolved.occupied)) {
            try {
                var ugPickRes = recUgPickHandle(setup, rows, picked, tier, save);
                if (ugPickRes && ugPickRes.picked && ugPickRes.picked.length) {
                    picked = ugPickRes.picked;
                    ugPickRefined = 1;
                }
            } catch (eUgPick) { /* ignore */ }
        }
        // ---- 最终选中状态 / 覆盖属性 / 超级进化 / 传说计数（清掉试算临时标记）
        rows.forEach(function (r) { r.inTeam = false; r.megaPick = false; r.pickScore = 0; r.wbTeam = 0; r.wbDur = 0; r.wbDmg = 0; });
        legendN = 0;
        covered = {};
        picked.forEach(function (r) {
            r.inTeam = true;
            if (r.isLegend) legendN++;
            r.types.forEach(function (t) { covered[t] = 1; });
        });
        var megaN = applyMega(picked);
        // 世界首领：将 18 只分 3 队（每队 6 只），在若干分组方案里选 Σ伤害 最大者（不是无条件蛇形）
        var wb = null;
        if (mode.metric === 'worldboss') {
            var sortedWb = picked.slice().sort(function (a, b) { return b.power - a.power; });
            // 方案1：蛇形平衡分组（参考站默认）
            var snakeTeams = [[], [], []];
            sortedWb.forEach(function (r, idx) {
                var round = Math.floor(idx / 3), pos = idx % 3;
                var ti = round % 2 === 0 ? pos : 2 - pos;
                snakeTeams[ti].push(r);
            });
            // 方案2：按战力降序 6 只一队（目标 Σg(队伍战力) 为凸函数，集中强队总伤更高）
            var chunkTeams = [[], [], []];
            sortedWb.forEach(function (r, idx) { chunkTeams[Math.floor(idx / 6) % 3].push(r); });
            function wbTeamEval(tm) {
                var ev = recEvalWorldBossTeam(tm);
                return { ev: ev, dmg: ev.expectedDamage };
            }
            function wbScoreGroups(gs) {
                var total = 0, evs = [];
                gs.forEach(function (tm) { var e = wbTeamEval(tm); evs.push(e.ev); total += e.ev.expectedDamage; });
                return { total: total, evs: evs };
            }
            var candGroups = [];
            if (snakeTeams[0].length || snakeTeams[1].length || snakeTeams[2].length) candGroups.push(snakeTeams);
            if (chunkTeams[0].length || chunkTeams[1].length || chunkTeams[2].length) candGroups.push(chunkTeams);
            // 方案3：逐只贪心放入当前 Σg 增量最大的队伍（每队 ≤6）
            var greedyTeams = [[], [], []];
            sortedWb.forEach(function (r) {
                var bestTi = -1, bestInc = -1;
                for (var gi = 0; gi < 3; gi++) {
                    if (greedyTeams[gi].length >= 6) continue;
                    var before = recEvalWorldBossTeam(greedyTeams[gi]).expectedDamage;
                    var after = recEvalWorldBossTeam(greedyTeams[gi].concat([r])).expectedDamage;
                    if (after - before > bestInc) { bestInc = after - before; bestTi = gi; }
                }
                if (bestTi >= 0) greedyTeams[bestTi].push(r);
            });
            if (greedyTeams[0].length || greedyTeams[1].length || greedyTeams[2].length) {
                var gFull = true;
                greedyTeams.forEach(function (tm) { if (tm.length > 6) gFull = false; });
                if (gFull) candGroups.push(greedyTeams);
            }
            var bestGroups = null, bestTotal = -1, bestEvs = null;
            candGroups.forEach(function (gs) {
                var sc = wbScoreGroups(gs);
                if (sc.total > bestTotal) { bestTotal = sc.total; bestGroups = gs; bestEvs = sc.evs; }
            });
            var teams = bestGroups || snakeTeams;
            var dailyBase = 0, teamEvals = [];
            teams.forEach(function (tm, ti) {
                var ev = (bestEvs && bestEvs[ti]) || recEvalWorldBossTeam(tm);
                teamEvals.push(ev);
                tm.forEach(function (r) { r.wbTeam = ti + 1; r.wbDur = ev.durationS; r.wbDmg = Math.round(r.power * ev.durationS); });
                dailyBase += ev.expectedDamage;
            });
            var wbCtx = null;
            try { wbCtx = recWorldBossCtx(save, setup); } catch (eWb) { wbCtx = null; }
            if (!wbCtx) wbCtx = { edition: 1, hp: REC_WORLD_BOSS_HP, boost: 1, spread: 0.1, source: '默认' };
            var wbBoost = Math.max(1, num(wbCtx.boost, 1));
            var daily = dailyBase * wbBoost;
            wb = {
                teams: teams, evals: teamEvals, daily: daily, dailyBase: dailyBase, boost: wbBoost,
                threeDay: daily * 3,
                minShieldPct: daily * 3 / Math.max(1, wbCtx.hp) * 100,
                ctx: wbCtx, shield: wbCtx.hp,
                spread: wbCtx.spread, pctLo: daily * 3 * (1 - num(wbCtx.spread, 0.1)) / Math.max(1, wbCtx.hp) * 100,
                pctHi: daily * 3 * (1 + num(wbCtx.spread, 0.1)) / Math.max(1, wbCtx.hp) * 100
            };
        }
        // ---- 招式不一致检测：推荐最优招式 vs 排除禁用后的当前实战招式
        picked.forEach(function (r) {
            try { r.moveChk = recMoveCheck(r, setup, tier); } catch (e) { r.moveChk = null; }
        });
        // 覆盖属性（进攻端）
        var coveredList = [];
        Object.keys(covered).forEach(function (k) { coveredList.push(+k); });
        return {
            modeKey: modeKey, mode: mode, tier: tier, strategy: ctx.strategy,
            legendCap: cap, megaCap: megaCap, rows: rows, sorted: sorted, picked: picked,
            legendUsed: legendN, megaUsed: megaN, wb: wb, setup: setup,
            coveredTypes: coveredList, coveredList: coveredList,
            simRefined: simRefined, simEvals: simEvals, simSkipped: simSkipped,
            ugPickRefined: ugPickRefined,
            teamPending: Math.max(0, target - picked.length),
            eligibleCount: sorted.length
        };
    }

    // ---------------------------------------------------------------- 配队推荐 / BOX 渲染

    function recFmtChapters(save) {
        var curCh = save && save.adv && save.adv.chapter != null ? Math.max(0, Math.floor(num(save.adv.chapter, 0))) : -1;
        var curTxt = curCh >= 0 && REC_CHAPTERS[curCh] ? ('第 ' + (curCh + 1) + ' 章 · ' + REC_CHAPTERS[curCh].t) : (curCh >= 0 ? '第 ' + (curCh + 1) + ' 章' : '');
        var opts = '<option value="">跟随存档' + (curTxt ? '（' + hEsc(curTxt) + '）' : '') + '</option>';
        REC_CHAPTERS.forEach(function (c, i) {
            var lb = c.t + (c.sd ? ' · ' + c.sd : '') + ' · Lv.' + c.lv + (c.lg ? ' · 联盟' : '');
            opts += '<option value="' + i + '">' + hEsc(lb) + '</option>';
        });
        var sel = (typeof state.recChapter === 'number' && state.recChapter >= 0 && state.recChapter < REC_CHAPTERS.length) ? state.recChapter : -1;
        return { html: opts, cur: curCh, selected: sel };
    }

    function recTypeOptList() {
        var out = [];
        for (var i = 0; i < REC_TYPES.length; i++) out.push([REC_TYPES_EN[i], REC_TYPES[i]]);
        return out;
    }
    function recRegionOptList() {
        return REC_REGION_LIST.map(function (r) { return [r.k, r.zh]; });
    }
    function recOptHtml(list, sel) {
        var s = String(sel == null ? '' : sel), html = '';
        for (var i = 0; i < list.length; i++) {
            var v = String(list[i][0]);
            html += '<option value="' + hEsc(v) + '"' + (v === s ? ' selected' : '') + ' title="' + hEsc(list[i][1]) + '">' + hEsc(list[i][1]) + '</option>';
        }
        return html;
    }
    // 传说据点描述压缩为下拉显示文本：「蒂安希 (Lv.100) @ 镜穴」→「蒂安希 Lv.100 @ 镜穴」，避免窄下拉框截断
    function recCompactLegendDesc(desc) {
        return String(desc == null ? '' : desc)
            .replace(/\s*[（(]\s*Lv\.?\s*(\d+)\s*[）)]/gi, ' Lv.$1')
            .replace(/\s+/g, ' ').trim();
    }
    function recSubControlsHtml(setup) {
        var o = setup.opts, mk = setup.modeKey;
        var au = setup.auto || {};
        var rows = [];
        function row(id, label, hint, ctrl) {
            rows.push('<div class="row"><span class="k">' + hEsc(label) + '</span>' + ctrl + '</div>');
        }
        function sel(id, label, hint, list, val) {
            var curTxt = '';
            for (var ci = 0; ci < list.length; ci++) if (String(list[ci][0]) === String(val)) { curTxt = String(list[ci][1]); break; }
            row(id, label, hint, '<select id="recSub_' + id + '" data-rec="' + id + '"' +
                (curTxt ? ' title="' + hEsc(curTxt) + '"' : '') + '>' + recOptHtml(list, val) + '</select>');
        }
        function number(id, label, hint, val, lo, hi) {
            row(id, label, hint, '<input type="number" id="recSub_' + id + '" data-rec="' + id + '" min="' + lo + '" max="' + hi + '" step="1" value="' + hEsc(val) + '">');
        }
        function check(id, label, hint, val, onTxt, offTxt) {
            row(id, label, hint, '<label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#c9d8f5;white-space:nowrap"><input type="checkbox" id="recSub_' + id + '" data-rec="' + id + '" style="width:auto;flex:none;margin:0" ' + (val ? 'checked' : '') + '>' + hEsc(val ? onTxt : offTxt) + '</label>');
        }

        if (mk === 'story_single') {
            rows.push('<div class="rec-formula">由上方「章节参考」选择章节：关底对手（馆主 / 四天王 / 冠军 / 定点）与等级上限随章节改变。</div>');
        } else if (mk === 'story_gauntlet') {
            sel('gauntletKind', '连战形态', '参考站 gauntletKind（5 种连战段）', REC_GAUNTLET_KINDS, o.gauntletKind);
            var gResZh = ((recRegionInfo(setup.gauntletRegionResolved || (setup.chapter && setup.chapter.r) || 'sinnoh') || {}).zh) || '神奥';
            sel('gauntletRegion', '联盟地区', '自动读取存档当前地区 / 6 地区手动', [['auto', '自动（存档当前地区 → ' + gResZh + '）']].concat(recRegionOptList()), o.gauntletRegion);
            rows.push('<div class="rec-formula">由上方「章节参考」选择章节：馆前 / 道路 / 联合连战使用所选章节；联盟连战使用所选地区联盟终章（末位四天王 + 冠军）。</div>');
        } else if (mk === 'league_elite') {
            var lResZh = ((recRegionInfo(setup.leagueRegionResolved || (au.region || 'kanto')) || {}).zh) || '关都';
            sel('leagueRegion', '联盟地区', '自动读取存档当前地区 / 6 地区手动', [['auto', '自动（存档当前地区 → ' + lResZh + '）']].concat(recRegionOptList()), o.leagueRegion);
            sel('leagueTier', '精英阶数', 'I–V 阶（对手精英等阶）', [[1, 'I 阶'], [2, 'II 阶'], [3, 'III 阶'], [4, 'IV 阶'], [5, 'V 阶']], o.leagueTier);
        } else if (mk === 'legend_capture') {
            var legList = REC_LEGENDS.map(function (r) {
                var lg = recLegendRow(r);
                return [lg.key, recCompactLegendDesc(lg.desc) + (lg.isRoam ? ' [游走]' : lg.hasAura ? ' [光环]' : '') + (lg.hasChroma ? ' ✦' : '')];
            });
            sel('legendKey', '传说目标', '68 个传说战点 · ✦ = 可异色✦', legList, o.legendKey);
        } else if (mk === 'legend_elite') {
            var leList = [];
            REC_LEGENDS.forEach(function (r) {
                var lg = recLegendRow(r);
                if (lg.hasElite) leList.push([lg.key, recCompactLegendDesc(lg.desc) + (lg.hasChroma ? ' ✦' : '')]);
            });
            sel('legendEliteKey', '精英传说', '仅列有精英模板的传说战点（' + leList.length + ' 条）· ✦ = 可异色阶', leList, o.legendEliteKey);
            var curLe = recLegendInfo(o.legendEliteKey);
            var leTierOpts = [];
            for (var li = 1; li <= (curLe && curLe.hasChroma ? 6 : 5); li++) {
                leTierOpts.push([li, li === 6 ? '✦ 异色阶' : REC_ROMAN[li - 1] + ' 阶']);
            }
            sel('legendEliteTier', '精英阶数', (curLe && curLe.hasChroma) ? 'I–V 或 ✦ 异色阶（1–6）' : 'I–V（该目标没有 ✦ 阶）', leTierOpts, o.legendEliteTier);
        } else if (mk === 'raid') {
            var rSub = o.raidSub === 'fete15' ? 'fete15' : 'shiny';
            var rType = recTypeKeyOk(o.raidType) ? o.raidType : 'water';
            sel('raidSub', '团战类型', '异色团体战 / 庆典御三家团战', [['shiny', '异色团体战'], ['fete15', '庆典御三家团战']], rSub);
            var typeList = recTypeOptList().map(function (it) {
                return [it[0], it[1] + '（敌方池 ' + recRaidBossList(rSub, it[0]).length + ' 只）'];
            });
            sel('raidType', '敌方属性', '敌方池随属性变化（同属性非传说终阶）', typeList, rType);
            var bossList = recRaidBossList(rSub, rType).map(function (id) {
                var bsp = recSpecies(id);
                return [id, '#' + id + ' ' + recMonName(id) + (bsp ? '（BST ' + bsp.bst + '）' : '')];
            });
            if (!bossList.length) bossList.push([0, '（该属性无可用敌方）']);
            var actualBoss = (setup.target.bossIds && setup.target.bossIds[0]) ? setup.target.bossIds[0] : 0;
            sel('raidBoss', '团战 BOSS', '默认取 BST 降序 35% 分位；HP / 强度随 BOSS 变化', bossList, actualBoss);
        } else if (mk === 'mega_raid') {
            var mSub = o.megaSub === 'mega_chapter' ? 'mega_chapter' : 'mega_zone';
            sel('megaSub', '超级战类型', '周二传说超级团体战 / 道路天气超级战', [['mega_zone', '周二传说超级团体战'], ['mega_chapter', '道路天气超级战']], mSub);
            if (mSub === 'mega_chapter') {
                var mcList = REC_MEGA_CHAPTERS.map(function (r) {
                    var mc = recMegaChapterInfo(r[0]);
                    var rgZh = (recRegionInfo(mc.region) || {}).zh || mc.region;
                    return [mc.key, mc.name + ' · ' + rgZh + ' ' + mc.chapterZh + (mc.at ? ' ' + mc.at : '') +
                        ' · ' + (REC_WEATHER_LABEL[mc.when] || mc.when || '无天气') + (mc.shiny ? ' [异色✦]' : '')];
                });
                sel('megaChapterKey', '超级战目标', '道路 / 天气条件出现的章节 Mega', mcList, o.megaChapterKey);
            } else {
                var auM = au.mega || {};
                var combo = setup.megaResolved || {};
                var autoMzInfo = recMegaZoneInfo(combo.key || auM.key || '71501:71501') || recMegaZoneInfo('71501:71501');
                var autoWhenTxt = auM.when === 'next' ? ('下周二 ' + (auM.targetWeek || '') + ' 预告')
                    : auM.when === 'today' ? ('今日周二 · 本周 ' + (auM.week || ''))
                    : auM.when === 'last' ? ('本周 ' + (auM.week || '') + ' 已结束') : '';
                var autoBossTxt = auM.bossId
                    ? ('自动（' + (autoWhenTxt ? autoWhenTxt + ' → ' : '') + autoMzInfo.desc + (auM.fallback ? ' · 未读取到每日数据回退默认' : '') + '）')
                    : ('自动（未读取到今日 / 下周超级团体战数据 → ' + autoMzInfo.desc + '）');
                var mzList = [['auto', autoBossTxt]].concat(REC_MEGA_ZONES.map(function (r) {
                    var mz = recMegaZoneInfo(r[0]);
                    return [mz.key, recCompactLegendDesc(mz.desc) + (mz.hasChroma ? ' ✦' : '')];
                }));
                sel('megaZoneKey', '传说目标', '自动：周二取本周 Boss / 非周二取 DayFile megaNext · MegaRaid.next() 的下周二预告；也可手动选 8 只区域超级 Boss · ✦ = 可异色阶', mzList, o.megaZoneKey);
                var curMzInfo = recMegaZoneInfo(o.megaZoneKey);
                if (!curMzInfo) curMzInfo = autoMzInfo;
                var mzTierOpts = [['auto', '自动（' + (auM.tierHow || '按存档该区域精英进度推算下一阶') + '）']];
                for (var mi = 1; mi <= (curMzInfo && curMzInfo.hasChroma ? 6 : 5); mi++) {
                    mzTierOpts.push([mi, mi === 6 ? '✦ 异色阶' : REC_ROMAN[mi - 1] + ' 阶']);
                }
                sel('megaTier', '精英阶数', '自动：按存档该区域精英进度（MegaRaid.best / nextStep / save.elite）推算下一阶；' + ((curMzInfo && curMzInfo.hasChroma) ? 'I–V 或 ✦ 异色阶（1–6）' : 'I–V（该目标没有 ✦ 阶）'), mzTierOpts, o.megaTier);
            }
        } else if (mk === 'candy') {
            var detC = au.candy || {};
            var todayTxt = detC.todayType
                ? (' · 今日实时：' + REC_TYPES[recTypeIdx(detC.todayType)] + '（' + (detC.todaySrc || '每日数据') + '）')
                : ' · 未读取到今日数据';
            var candyTypeOpts = [['auto', '自动（' + (detC.todayType ? '今日实时：' + REC_TYPES[recTypeIdx(detC.todayType)] : '未读取到今日，回退龙') + '）']].concat(
                recTypeOptList().map(function (it) { return [it[0], it[1] + ' 属性日']; }));
            sel('candyType', '当日属性', '每日轮换单属性（18 选 1）· 自动跟随今日真实属性' + todayTxt, candyTypeOpts, o.candyType);
            var autoProg = detC.progress ? recCandyProgInfo(detC.progress) : null;
            var autoProgLbl = '自动（按存档已通关地区' + (autoProg ? ' → ' + autoProg[1] : ' · 未检测到则多池混合') + '）';
            sel('candyProgress', '进度池', '自动读取存档通关地区 / 手动指定敌方图鉴上限', [['auto', autoProgLbl]].concat(REC_CANDY_PROG.map(function (r) {
                return [r[0], r[1] + (r[2] ? ' · 敌方池 #' + r[2] : ' · 多池混合均值')];
            })), o.candyProgress);
            sel('candyDay', '日期口径', '当日固定阵容时采用每日数据的今日真实属性（DayFile / 游戏接口 / 存档今日记录）', [['current', '当日固定阵容'], ['random', '随机日均值']], o.candyDay);
            var cSaveTxt = (detC.best || detC.runFloor) ? (' · 存档最高 F' + (detC.best || 0) + (detC.runFloor ? ' / 今日 F' + detC.runFloor : '')) : '';
            number('candyMaxFloor', '层数上限', 'F20–F500（评分按最高层数与里程碑）' + cSaveTxt, o.candyMaxFloor, 20, 500);
        } else if (mk === 'tower') {
            var detT = au.tower || {};
            var twSaveTxt = (detT.runFloor || detT.best) ? (' · 存档本周 F' + (detT.runFloor || 0) + ' / 最高 F' + (detT.best || 0)) : '';
            sel('towerSub', '对战塔玩法', '单层配队 / 全盒自动接力冲层', [['single', '单层配队（选层数与主题）'], ['climb', '全盒接力冲层（选上限）']], o.towerSub);
            if (o.towerSub === 'climb') {
                number('towerMaxFloor', '冲层上限', 'F50–F500（按最高到达层数与里程碑评分）' + twSaveTxt, o.towerMaxFloor, 50, 500);
                sel('towerWeek', '对手周期', '本周对手（按日期自动推算）/ 跨周随机均值', [['current', '本周对手'], ['random', '跨周随机均值']], o.towerWeek);
            } else {
                var brain = (+o.towerFloor % 10 === 0) ? recTowerBrain(o.towerFloor) : '';
                number('towerFloor', '挑战层数', 'F1–F500' + (brain ? ' · 该层为开拓头脑 ' + brain : ' · 每 10 层为开拓头脑 Boss') + twSaveTxt, o.towerFloor, 1, 500);
                sel('towerWeek', '对手周期', '本周对手（按日期自动推算真实双属性）/ 跨周随机均值', [['current', '本周对手（自动推算）'], ['random', '跨周随机均值（自选属性）']], o.towerWeek);
                if (o.towerWeek === 'random') {
                    sel('towerTheme1', '主题属性 1', '跨周随机均值时自选双属性之一（默认 龙）', recTypeOptList(), o.towerTheme1);
                    sel('towerTheme2', '主题属性 2', '跨周随机均值时自选双属性之二（默认 冰）', recTypeOptList(), o.towerTheme2);
                } else {
                    var thRes = setup.towerThemesResolved || [];
                    rows.push('<div class="rec-formula"><b>本周主题（自动推算 ' + hEsc(setup.towerWeekResolved || detT.weekKey || '') + '）：</b>' +
                        hEsc(thRes.map(function (k) { return REC_TYPES[recTypeIdx(k)] || k; }).join(' / ')) + ' · 每 10 层换一对属性</div>');
                }
            }
        } else if (mk === 'underground') {
            var detU2 = au.under;
            var zhN = ['第一队', '第二队', '第三队', '第四队'];
            var teamOpts = [];
            for (var ti = 1; ti <= 4; ti++) {
                var tm = detU2 && detU2.teams ? detU2.teams[ti - 1] : null;
                var lbl = zhN[ti - 1];
                var lcked = !!(detU2 && detU2.bays && ti > detU2.bays);
                if (lcked) lbl += ' · 未解锁';
                else if (tm && tm.theme) lbl += ' · ' + tm.label + '（' + recTypeNamesByKeys(tm.types) + '）' + (tm.occupied ? ' · 远征中' : ' · 待出发');
                else lbl += detU2 ? ' · 未设置主题' : ' · 未读取到存档';
                teamOpts.push([ti, lbl]);
            }
            sel('ugSlot', '坑道队伍', detU2 ? ('已解锁编队位 ' + (detU2.bays || 1) + '/4；其余未解锁队伍会自动回退到已解锁队伍；主题自动读取存档（under.slots / next）') : '未读到存档 under：第一队–第四队回退默认主题', teamOpts, o.ugSlot);
            if (detU2) {
                var allTeamsTxt = zhN.map(function (zn, zi) {
                    var tt = detU2.teams[zi];
                    return zn + '：' + (tt && tt.theme ? tt.label + '(' + recTypeNamesByKeys(tt.types) + ')' : '未设置');
                }).join(' ｜ ');
                rows.push('<div class="rec-formula"><b>存档识别：</b>最高 F' + detU2.best + ' · 已解锁起点 ' + detU2.starts.join(' / ') + ' · 已解锁编队位 ' + (detU2.bays || 1) + '/4 · ' + hEsc(allTeamsTxt) + '</div>');
            }
            var ugStarts = (detU2 && detU2.starts && detU2.starts.length) ? detU2.starts.slice() : [1];
            // ugStart 为 auto 或不在已解锁列表时取最高已解锁起点（与 recUgResolveStart 同口径）
            var ugStartSel = (o.ugStart === 'auto' || o.ugStart == null) ? ugStarts[ugStarts.length - 1]
                : (ugStarts.indexOf(+o.ugStart) >= 0 ? +o.ugStart : ugStarts[ugStarts.length - 1]);
            var ugStartOpts = [['auto', '自动（最高已解锁 F' + ugStarts[ugStarts.length - 1] + '）']];
            ugStarts.forEach(function (f) { ugStartOpts.push([String(f), 'F' + f + (f === 1 ? '（默认起点）' : '')]); });
            var ugStartHint = '仅可选游戏 Underground.starts 已解锁起点：' + ugStarts.map(function (f) { return 'F' + f; }).join(' / ') +
                (detU2 && detU2.best ? ' · 存档最高 F' + detU2.best : '');
            sel('ugStart', '起始层', ugStartHint, ugStartOpts, String(ugStartSel));
            if (o.ugStart !== 'auto' && ugStarts.indexOf(+o.ugStart) < 0) {
                rows.push('<div class="rec-formula">⚠ 已选起始层 F' + hEsc(o.ugStart) + ' 尚未在游戏中解锁（需存档最高层达标）：测算将按最高已解锁起点 <b>F' + ugStartSel + '</b>。</div>');
            }
            number('ugMax', '目标层', 'F50–F1000（评分上限 / 预测目标层；不再截断）', o.ugMax, 50, 1000);
            check('ugNight', '夜间模式', '夜间守卫与掉落变化（仅说明，不影响预测）', o.ugNight, '开启', '关闭');
            check('ugArceus', '阿尔宙斯事件', '深层可触发阿尔宙斯事件（仅说明，不影响预测）', o.ugArceus, '已解锁', '未解锁');
            rows.push('<div class="rec-formula">说明：「夜间模式 / 阿尔宙斯事件」仅作展示记录，游戏内胜率引擎不读取这两项，切换它们不会改变预测结果。</div>');
        } else if (mk === 'world_boss') {
            var wbInfo = setup.wbCtx || null;
            rows.push('<div class="rec-formula">对手固定：世界首领 #493 阿尔宙斯（3 队 × 6 只共 18 只，不重复且同队互斥）；当期护盾 ' +
                (wbInfo ? wbInfo.hp + '（第 ' + wbInfo.edition + ' 期 · ' + hEsc(wbInfo.source) + ' · 当日 boost ×' + num(wbInfo.boost, 1).toFixed(1) + '）' : '按版本动态计算（max(MIN_HP, 期数×PART×PER_DAY×FALL_DAYS×REF×DPS×RUN_S)）') +
                '，不再写死 500,000。</div>');
        } else if (mk === 'bloc') {
            var detB2 = au.bloc || {};
            var autoBossId = detB2.bossId ? detB2.bossId : 143;
            var autoBossSrc = detB2.bossId ? ('今日 · ' + (detB2.src || '每日数据')) : '未读取到今日数据 · 默认';
            var blocOpts = [['auto', '自动（' + autoBossSrc + ' → #' + autoBossId + ' ' + recMonName(autoBossId) + '）']];
            REC_BLOC_BOSSES.forEach(function (id) {
                var bsp = recSpecies(id);
                blocOpts.push([id, '#' + id + ' ' + recMonName(id) + (bsp ? ' · ' + recTypeNames(bsp.types) : '')]);
            });
            sel('blocBoss', '轮换首领', '自动：读取今日 DayFile / 游戏接口 BlocBoss.today() / 存档今日记录；也可手动选 16 只轮换池', blocOpts, o.blocBoss);
            var curTaste = detB2.taste || '';
            var tasteSrc = curTaste ? ('今日 · ' + (detB2.src || '每日数据')) : '未读取到今日数据，默认 攻击';
            sel('blocTaste', '口味', '自动：读取今日 DayFile / 游戏接口 BlocBoss.today() / 存档今日记录（周末多彩日为全能力）', [
                ['auto', '自动（当前：' + (curTaste ? (REC_BLOC_TASTE_LABEL[curTaste] || curTaste) : '未读取到') + ' · ' + tasteSrc + '）'],
                ['all', REC_BLOC_TASTE_LABEL.all], ['atk', REC_BLOC_TASTE_LABEL.atk], ['def', REC_BLOC_TASTE_LABEL.def],
                ['spa', REC_BLOC_TASTE_LABEL.spa], ['spd', REC_BLOC_TASTE_LABEL.spd], ['spe', REC_BLOC_TASTE_LABEL.spe]
            ], o.blocTaste);
            if (!detB2.bossId || !detB2.taste) {
                rows.push('<div class="rec-formula"><b>今日数据：</b>尚未读取到今日首领 / 口味，可刷新游戏或在上面手动选择。</div>');
            }
        } else if (mk === 'progression') {
            var prg = recRegionInfo(setup.progRegionResolved || o.progRegion) || REC_REGION_LIST[0];
            sel('progRegion', '开荒地区', '自动读取存档当前地区 / 6 地区（首章 → 联盟末章 → 解锁章）',
                [['auto', '自动（存档当前地区 → ' + prg.zh + '）']].concat(recRegionOptList()), o.progRegion);
            var starterOpts = [[0, '不锁定']];
            prg.starters.forEach(function (id) { starterOpts.push([id, '#' + id + ' ' + recMonName(id)]); });
            sel('progStarter', '起手御三家', '该地区御三家 / 不锁定', starterOpts, setup.progStarter || o.progStarter);
            sel('progStyle', '开荒风格', 'f2p 稳定速通 / full 自定义开荒（仅说明，不影响胜率模拟）', [['f2p', 'f2p 稳定速通'], ['full', 'full 自定义开荒']], o.progStyle);
            sel('progDepth', '搜索深度', 'standard / deep（仅说明，不影响胜率模拟）', [['standard', '标准（standard）'], ['deep', '深度（deep）']], o.progDepth);
            check('progPost', '含联盟后章节', '含解锁下一地区的联盟后章节', o.progPost, '包含', '不包含');
            rows.push('<div class="rec-formula">说明：开荒风格 / 搜索深度仅作展示记录，不参与胜率模拟；「含联盟后章节」决定目标里程碑是否计入联盟后章节。</div>');
        }

        var tgt = setup.target || {};
        var tTypes = (tgt.types || []).map(function (i) { return REC_TYPES[i] || i; }).join(' / ');
        var tInfo = '';
        if (tTypes) {
            tInfo += '<div class="rec-formula"><b>对手属性：</b>' + hEsc(tTypes) + (tgt.level != null ? ' · 对手等级 Lv.' + tgt.level : '') + '</div>';
            if (tgt.effText) tInfo += '<div class="rec-formula"><b>克制关系：</b>' + hEsc(tgt.effText) + '</div>';
        } else if (tgt.level != null) {
            tInfo += '<div class="rec-formula"><b>对手等级：</b>Lv.' + tgt.level + '</div>';
        }
        return '<div class="card" style="margin-top:8px">' +
            '<div class="rec-h"><span>目标 / 对手参数</span><small>' + hEsc(setup.mode.name) + '</small></div>' +
            rows.join('') +
            '<div class="rec-formula"><b>当前目标：</b>' + hEsc(tgt.name || '—') + '</div>' + tInfo +
            '</div>';
    }

    // 三级菜单：阵容推荐下的 13 种玩法模式页签
    function recModeTabsHtml(activeKey) {
        return REC_MODE_ORDER.map(function (k) {
            var nm = (REC_MODES[k] && REC_MODES[k].name) || k;
            return '<button type="button" class="tab3' + (k === activeKey ? ' active' : '') +
                '" data-rec-mode="' + k + '" title="' + hEsc(nm) + '">' + hEsc(nm) + '</button>';
        }).join('');
    }
    function recModeFromTarget(t) {
        for (var d = 0; d < 4 && t; d++) {
            if (t.getAttribute) {
                var k = t.getAttribute('data-rec-mode');
                if (k) return k;
            }
            t = t.parentNode;
        }
        return '';
    }
    function recBindModeTabs() {
        if (!ui || !ui.sub3Team || ui.sub3Team.__recModeBound) return;
        var boundUi = ui;
        ui.sub3Team.__recModeBound = true;
        ui.sub3Team.addEventListener('click', function (e) {
            recWithUi(boundUi, function () {
                var k = recModeFromTarget(e && e.target);
                if (!k || !REC_MODES[k] || state.recMode === k) return;
                state.recMode = k;
                saveState();
                renderTeam();
            });
        });
    }

    function recBindSubs() {
        if (!ui || !ui.recSubs || ui.recSubs.__recBound) return;
        var boundUi = ui;
        ui.recSubs.__recBound = true;
        ui.recSubs.addEventListener('change', function (e) {
            recWithUi(boundUi, function () {
                var t = e && e.target;
                if (!t) return;
                var id = String(t.id || '');
                if (id.indexOf('recSub_') !== 0) return;
                recApplySub(id.slice(7), t);
            });
        });
    }

    function recApplySub(key, el) {
        if (!REC_OPT_DEFAULT || !Object.prototype.hasOwnProperty.call(REC_OPT_DEFAULT, key)) return;
        var o = recSanitizeOpts(state.rec);
        var isChk = key === 'ugNight' || key === 'ugArceus' || key === 'progPost';
        o[key] = isChk ? !!(el && el.checked) : (el ? el.value : '');
        if (key === 'progRegion') {
            var rg = recRegionInfo(o.progRegion);
            if (rg && +o.progStarter !== 0 && rg.starters.indexOf(+o.progStarter) < 0) o.progStarter = 0;
        }
        if (key === 'raidType' || key === 'raidSub') o.raidBoss = 0;
        state.rec = recSanitizeOpts(o);
        recMoveNotice = '';
        recDetailOpen = null;
        saveState();
        renderTeam();
    }

    // 一键上阵：把推荐阵容写入该玩法自己的挑战队伍容器（与游戏内编队一致），并保存（Game.save）
    // 与参考脚本思路一致：战斗中使用的是开局时的 S.road 快照，改队伍只影响下一场，因此战斗中也可以安全上阵
    function recRaidRegionForApply(sub, bossId, save) {
        var reg = '';
        if (sub === 'fete15') {
            try {
                var scr = sealMod && sealMod.Screens;
                if (scr && scr.fete15 && typeof scr.fete15.key === 'function') reg = String(scr.fete15.key() || '');
            } catch (e) { reg = ''; }
        }
        if (!reg) {
            try {
                var ev = save && save.adv && save.adv.event;
                if (ev && ev.raid && ev.reg) reg = String(ev.reg);
            } catch (e) { reg = ''; }
        }
        // 今日 DayFile raids.days[今日] 直接给出各地区今日团战 Boss（与游戏同源）
        if (!reg && sub !== 'fete15') {
            try {
                var daily = recDailyInfo(save);
                var map = daily && daily.raidsToday;
                if (map) {
                    var rkeys = Object.keys(map);
                    for (var mi = 0; mi < rkeys.length; mi++) {
                        if (+map[rkeys[mi]] === +bossId) { reg = String(rkeys[mi]); break; }
                    }
                }
            } catch (e) { reg = ''; }
        }
        if (!reg && sub !== 'fete15') {
            try {
                var R = sealMod && sealMod.Raids;
                if (R && typeof R.REGIONS === 'function' && typeof R.bossOn === 'function') {
                    var list = R.REGIONS() || [];
                    for (var i = 0; i < list.length; i++) {
                        var rk = list[i] && list[i].key;
                        if (!rk) continue;
                        var b = R.bossOn(rk);
                        if (b != null && +b === +bossId) { reg = String(rk); break; }
                    }
                }
            } catch (e) { reg = ''; }
        }
        return reg;
    }
    function recZoneExists(zid) {
        try {
            var lz = sealMod && sealMod.LegendZones;
            if (lz && typeof lz.get === 'function') return !!lz.get(zid);
        } catch (e) { /* ignore */ }
        return false;
    }
    // 游戏队伍编辑弹窗（#evt-pick）用的标题 / 选项：与游戏内各玩法打开的编队界面一致
    // 标题原文为法语（游戏内 i18n key），必须走游戏的翻译函数 _t / I18n.t，否则会被原样显示成法语
    var REC_HEAD_ZH = {
        'Équipe': '队伍',
        'Raid': '团体战',
        'Zone légendaire': '传说区域',
        'Raid Méga légendaire': '传说超级团体战',
        'Fête des 10 000': '一万人庆典',
        'Équipe · Fabrique de Bonbons': '队伍 · 糖果工厂',
        'Équipe · Boss des Pokéblocs': '队伍 · 宝可方块首领',
        'Équipe {n} · Souterrain': '队伍{n} · 地下通道',
        'Équipe · Ligue Élite': '队伍 · 精英联盟',
        "Équipe de l'attaque": '攻击队伍',
        'Équipe · Zone légendaire': '队伍 · 传说区域',
        'Équipe · Raid Méga légendaire': '队伍 · 传说超级团体战',
        'Équipe · Fête des 10 000': '队伍 · 一万人庆典',
        'Équipe · Raid': '队伍 · 团体战'
    };
    function recTrFn() {
        try {
            if (sealMod) {
                if (typeof sealMod._t === 'function') return sealMod._t;
                if (sealMod.I18n && typeof sealMod.I18n.t === 'function') return sealMod.I18n.t;
            }
        } catch (e) { /* ignore */ }
        return null;
    }
    function recTrOne(src) {
        var tr = recTrFn();
        if (tr) {
            try {
                var out = tr(src);
                if (out != null && String(out) !== '' && String(out) !== src) return String(out);
            } catch (e) { /* ignore */ }
        }
        // 游戏词典未收录（或 _t 不可用）：当前是中文环境 / 无语言信息时用内置中文兜底；其它语言保留原文
        var lang = '';
        try {
            lang = String((sealMod && sealMod.I18n && sealMod.I18n.lang) || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || '');
        } catch (e) { lang = ''; }
        if (!tr || !lang || /^zh/i.test(lang)) return REC_HEAD_ZH[src] || src;
        return src;
    }
    function recTrText(text, vars) {
        var src = String(text == null ? '' : text);
        var out = recTrOne(src);
        // 组合标题（如「Équipe · Zone légendaire」）游戏词典里可能只有分段词条：分段翻译后再拼回
        if (out === src && src.indexOf(' · ') >= 0) {
            var parts = src.split(' · '), mapped = [];
            for (var i = 0; i < parts.length; i++) mapped.push(recTrOne(parts[i]));
            var joined = mapped.join(' · ');
            if (joined !== src) out = joined;
        }
        if (vars) {
            Object.keys(vars).forEach(function (k) { out = out.split('{' + k + '}').join(String(vars[k])); });
        }
        return out;
    }
    function recEditHead(text, vars) { return function () { return '<h2>' + hEsc(recTrText(text, vars)) + '</h2>'; }; }
    function recEditOpts(key, size, extra) {
        var headText = extra && extra.head ? extra.head : 'Équipe';
        var o = { key: key, size: size, cap: 100, noBoss: true, head: recEditHead(headText, extra && extra.headVars) };
        if (extra) {
            if (typeof extra.allow === 'function') o.allow = extra.allow;
        }
        return o;
    }
    function recEvtFn(mod, fn) {
        try {
            var m = sealMod && sealMod[mod];
            if (m && typeof m[fn] === 'function') return m[fn];
        } catch (e) { /* ignore */ }
        return undefined;
    }
    function recApplyTarget(modeKey, setup, o, live, save) {
        var game = sealMod && sealMod.Game;
        function evtArr(key) {
            try {
                if (game && typeof game.eventTeam === 'function') {
                    var a = game.eventTeam(key);
                    if (Array.isArray(a)) return a;
                }
            } catch (e) { /* ignore */ }
            if (!live.eventTeams || typeof live.eventTeams !== 'object') live.eventTeams = {};
            if (!Array.isArray(live.eventTeams[key])) live.eventTeams[key] = [];
            return live.eventTeams[key];
        }
        function mainArr() {
            if (!Array.isArray(live.team)) live.team = [];
            return live.team;
        }
        var slotNames = ['第一队', '第二队', '第三队', '第四队'];
        if (modeKey === 'candy') {
            return { arr: evtArr('candy'), key: 'candy', label: '糖果工厂挑战队伍', size: 6,
                edit: { openKey: 'candy', opts: recEditOpts('candy', 6, { head: 'Équipe · Fabrique de Bonbons', allow: recEvtFn('CandyRun', 'allowed') }) } };
        }
        if (modeKey === 'bloc') {
            return { arr: evtArr('bloc'), key: 'bloc', label: '宝可方块首领挑战队伍', size: 10,
                edit: { openKey: 'bloc', opts: recEditOpts('bloc', 10, { head: 'Équipe · Boss des Pokéblocs', allow: recEvtFn('BlocBoss', 'allowed') }) } };
        }
        if (modeKey === 'underground') {
            var slot = recClampInt(setup.ugResolved && setup.ugResolved.slot, 1, 4, 1);
            var bay = slot - 1, ukey = 'under:' + bay;
            return { arr: evtArr(ukey), key: ukey, label: '地下通道' + slotNames[bay], size: 3,
                edit: { openKey: ukey, opts: recEditOpts(ukey, 3, { head: 'Équipe {n} · Souterrain', headVars: { n: slot } }) } };
        }
        if (modeKey === 'league_elite') {
            var reg = setup.leagueRegionResolved || 'kanto';
            var lkey = 'league:' + reg;
            return { arr: evtArr(lkey), key: lkey,
                label: '精英联盟挑战队伍（' + ((recRegionInfo(reg) || {}).zh || reg) + '）', size: 6,
                edit: { openKey: lkey, opts: recEditOpts(lkey, 6, { head: 'Équipe · Ligue Élite' }) } };
        }
        if (modeKey === 'world_boss') {
            // 世界首领每次攻击只上 1 队 6 只（游戏 WorldBoss.TEAM=6，每日 PER_DAY 次）；推荐面板分 3 队逐队一键上场
            return { arr: evtArr('wb'), key: 'wb', label: '世界首领本轮攻击队伍（6 只）', size: 6,
                edit: { openKey: 'wb', opts: recEditOpts('wb', 6, { head: "Équipe de l'attaque" }) } };
        }
        if (modeKey === 'legend_elite') {
            var lelf = recLegendInfo(o.legendEliteKey);
            if (!lelf || !lelf.hasElite) {
                for (var i = 0; i < REC_LEGENDS.length; i++) {
                    var cand = recLegendRow(REC_LEGENDS[i]);
                    if (cand.hasElite) { lelf = cand; break; }
                }
            }
            if (lelf && lelf.zoneId && recZoneExists(lelf.zoneId)) {
                var zkey = 'zone:' + lelf.zoneId;
                return { arr: evtArr(zkey), key: zkey, label: '传说精英区域队伍', size: 6,
                    edit: { openKey: zkey, opts: recEditOpts(zkey, 6, { head: 'Équipe · Zone légendaire' }) } };
            }
            return { arr: mainArr(), key: 'team', label: '常规队伍', size: 6 };
        }
        if (modeKey === 'legend_capture') {
            var lf = recLegendInfo(o.legendKey);
            if (lf && !lf.isRoam && lf.zoneId && recZoneExists(lf.zoneId)) {
                var zkey2 = 'zone:' + lf.zoneId;
                return { arr: evtArr(zkey2), key: zkey2, label: '传说区域队伍', size: 6,
                    edit: { openKey: zkey2, opts: recEditOpts(zkey2, 6, { head: 'Équipe · Zone légendaire' }) } };
            }
            return { arr: mainArr(), key: 'team', label: '常规队伍', size: 6 };
        }
        if (modeKey === 'mega_raid') {
            if (o.megaSub === 'mega_chapter') {
                var mcApply = recMegaChapterInfo(o.megaChapterKey);
                if (!mcApply) {
                    for (var mci = 0; mci < REC_MEGA_CHAPTERS.length; mci++) { mcApply = recMegaChapterInfo(REC_MEGA_CHAPTERS[mci][0]); if (mcApply) break; }
                }
                if (mcApply && mcApply.megaId) {
                    // 游戏 MegaChapters 区域 id = 9000000 + megaId（LegendZones.get 可查到该章节区域）
                    var mcZid = 9000000 + mcApply.megaId;
                    try {
                        var lzg = sealMod && sealMod.LegendZones;
                        var zobj = lzg && typeof lzg.get === 'function' ? lzg.get(mcZid) : null;
                        if (zobj && zobj.id && +zobj.id > 0) mcZid = +zobj.id;
                    } catch (eMcZ) { /* ignore */ }
                    var mcKey = 'zone:' + mcZid;
                    return { arr: evtArr(mcKey), key: mcKey, label: '超级团体战章节区域队伍（' + mcApply.name + '）', size: 6,
                        edit: { openKey: mcKey, opts: recEditOpts(mcKey, 6, { head: 'Équipe · Raid Méga légendaire' }) } };
                }
            }
            if (o.megaSub === 'mega_zone') {
                var mz = recMegaZoneInfo(o.megaZoneKey);
                if (!mz && String(o.megaZoneKey) === 'auto') mz = recMegaZoneInfo(setup.megaResolved && setup.megaResolved.key);
                if (mz && mz.zoneId && recZoneExists(mz.zoneId)) {
                    var mkey = 'zone:' + mz.zoneId;
                    return { arr: evtArr(mkey), key: mkey, label: '周二传说超级团体战区域队伍', size: 6,
                        edit: { openKey: mkey, opts: recEditOpts(mkey, 6, { head: 'Équipe · Raid Méga légendaire' }) } };
                }
            }
            return { arr: mainArr(), key: 'team', label: '常规队伍', size: 6 };
        }
        if (modeKey === 'raid') {
            var bossId = (setup.target.bossIds && setup.target.bossIds[0]) || 0;
            var rr = recRaidRegionForApply(o.raidSub, bossId, save);
            if (rr) {
                var key = (o.raidSub === 'fete15' ? 'fete15:' : 'raid:') + rr;
                return { arr: evtArr(key), key: key,
                    label: (o.raidSub === 'fete15' ? '庆典团战' : '异色团体战') + '挑战队伍（' + ((recRegionInfo(rr) || {}).zh || rr) + '）', size: 2,
                    edit: { openKey: key, opts: recEditOpts(key, 2, { head: o.raidSub === 'fete15' ? 'Équipe · Fête des 10 000' : 'Équipe · Raid' }) } };
            }
            return { unsupported: '未读取到今日团战地区，请刷新游戏后重试，或到游戏内手动编队。' };
        }
        if (modeKey === 'tower') {
            return { unsupported: '对战塔无预设队伍，推荐阵容仅供选层 / 培养参考。' };
        }
        return { arr: mainArr(), key: 'team', label: '常规队伍', size: 6 };
    }
    var recApplyState = { busy: false };
    var recApplyMsgSig = '';   // 上阵提示对应的模式/参数签名：切换队伍或玩法后旧提示自动隐藏，避免把别队的上阵结果当成当前队伍
    function recApplyCtxSig() {
        try {
            return [state.recMode, state.recTier || '', state.recStrategy || '', JSON.stringify(recSanitizeOpts(state.rec || {}))].join('|');
        } catch (e) { return ''; }
    }
    function recApplyShow(okFlag, text, forUi) {
        var tui = forUi || ui;
        if (tui && tui.recApplyMsg) {
            tui.recApplyMsg.style.display = '';
            tui.recApplyMsg.textContent = text;
            if (okFlag) tui.recApplyMsg.classList.add('ok'); else tui.recApplyMsg.classList.remove('ok');
            recApplyMsgSig = recApplyCtxSig();
        }
    }
    function recApplyMsgClearIfStale(tui) {
        if (!recApplyMsgSig) return;
        if (recApplyMsgSig === recApplyCtxSig()) return;
        if (tui && tui.recApplyMsg) {
            tui.recApplyMsg.style.display = 'none';
            tui.recApplyMsg.textContent = '';
        }
        recApplyMsgSig = '';
    }
    function recUiWait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
    function recUiQs(sel, root) {
        try { return (root || document).querySelector(sel); } catch (e) { return null; }
    }
    function recUiQsa(sel, root) {
        try { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); } catch (e) { return []; }
    }
    // 模拟一次轻点：与游戏 EventTeam 的 pointerdown（PC 宝可梦 / 槽位）→ document pointerup 点击逻辑一致
    function recUiTap(el) {
        if (!el) return;
        var x = 0, y = 0;
        try { var r = el.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; } catch (e) { /* ignore */ }
        var base = { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'mouse', isPrimary: true, button: 0, clientX: x, clientY: y };
        function mk(type, buttons) {
            var det = Object.assign({}, base, { buttons: buttons });
            try {
                if (typeof PointerEvent !== 'undefined') return new PointerEvent(type, det);
                if (typeof MouseEvent !== 'undefined') return new MouseEvent(type, det);
            } catch (e) { /* ignore */ }
            return null;
        }
        try {
            var dn = mk('pointerdown', 1), up = mk('pointerup', 0);
            if (dn && el.dispatchEvent) el.dispatchEvent(dn);
            if (up && el.dispatchEvent) el.dispatchEvent(up);
            if (!dn && el.click) el.click();
        } catch (e) { try { if (el.click) el.click(); } catch (e2) { /* ignore */ } }
    }
    function recUiSetField(el, val) {
        try {
            el.value = val;
            var ev = null;
            try {
                if (typeof Event !== 'undefined') ev = new Event('input', { bubbles: true });
            } catch (e) { ev = null; }
            if (!ev && document.createEvent) {
                try { ev = document.createEvent('Event'); ev.initEvent('input', true, true); } catch (e2) { ev = null; }
            }
            if (ev && el.dispatchEvent) el.dispatchEvent(ev);
            else if (typeof el.oninput === 'function') el.oninput({ target: el });
        } catch (e) { /* ignore */ }
    }
    function recUiWaitFor(fn, ms) {
        var t0 = Date.now();
        return new Promise(function (res) {
            (function poll() {
                var v = false;
                try { v = !!fn(); } catch (e) { v = false; }
                if (v) { res(true); return; }
                if (Date.now() - t0 >= ms) { res(false); return; }
                setTimeout(poll, 35);
            })();
        });
    }
    // 通过游戏自己的队伍编辑界面（#evt-pick）逐个点击上阵：由游戏的 EventTeam 写入存档并播放 180ms 槽位动画
    async function recApplyViaGameUi(game, tgt, uids, namesById, idsByUid) {
        var ET = sealMod && sealMod.EventTeam;
        if (!ET || typeof ET.open !== 'function' || !tgt.edit) return { fallback: true, reason: '游戏未提供队伍编辑界面' };
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return { fallback: true, reason: '页面不可用' };
        try { ET.open(tgt.edit.openKey, tgt.edit.opts || {}); } catch (e) { return { fallback: true, reason: '打开队伍编辑界面失败：' + String(e && e.message || e) }; }
        await recUiWait(80);
        if (!recUiQs('#evt-pick.open')) return { fallback: true, reason: '队伍编辑界面未打开' };
        // 先写好自动补队标记，避免游戏在编辑过程中渲染 WorldBossView 时用 autoTeam 覆盖队伍
        if (tgt.key === 'wb') recWbMarkPick(game, game && game.S);
        function teamNow() {
            try {
                if (game && typeof game.eventTeam === 'function') {
                    var a = game.eventTeam(tgt.key);
                    if (Array.isArray(a)) return a.slice();
                }
            } catch (e) { /* ignore */ }
            return tgt.arr.slice();
        }
        function hasUid(list, uid) {
            for (var i = 0; i < list.length; i++) if (String(list[i]) === String(uid)) return true;
            return false;
        }
        function slotEl(uid) {
            var list = recUiQsa('#evt-team .slot');
            for (var i = 0; i < list.length; i++) if (list[i].getAttribute && String(list[i].getAttribute('data-uid')) === String(uid)) return list[i];
            return null;
        }
        function cellEl(uid) {
            var list = recUiQsa('#evt-pc .pc-cell');
            for (var i = 0; i < list.length; i++) if (list[i].getAttribute && String(list[i].getAttribute('data-uid')) === String(uid)) return list[i];
            return null;
        }
        async function closeFilters() {
            try {
                var sh = recUiQs('#evt-shiny.on');
                if (sh) { if (sh.click) sh.click(); await recUiWait(40); }
                for (var i = 0; i < 12; i++) {
                    var all = recUiQs('#evt-active [data-clear="all"]');
                    if (all) { if (all.click) all.click(); await recUiWait(40); continue; }
                    var pills = recUiQsa('#evt-active [data-clear]');
                    if (pills.length) { if (pills[0].click) pills[0].click(); await recUiWait(40); continue; }
                    break;
                }
                var s = recUiQs('#evt-search');
                if (s) { recUiSetField(s, ''); await recUiWait(40); }
            } catch (e) { /* ignore */ }
        }
        async function findCell(uid) {
            var cell = cellEl(uid);
            if (cell) return cell;
            var s = recUiQs('#evt-search');
            if (!s) return null;
            var tries = [];
            var monId = idsByUid && idsByUid[String(uid)];
            if (monId != null) tries.push(String(monId)); // 游戏搜索支持图鉴编号精确匹配
            try {
                var gdx = sealMod && sealMod.Game && sealMod.Game.DEX;
                var row = gdx && gdx[monId];
                if (row && row.name && tries.indexOf(String(row.name)) < 0) tries.push(String(row.name));
            } catch (e) { /* ignore */ }
            for (var ti = 0; ti < tries.length; ti++) {
                recUiSetField(s, tries[ti]);
                var got = await recUiWaitFor(function () { return !!cellEl(uid); }, 1300);
                if (got) return cellEl(uid);
            }
            recUiSetField(s, '');
            await recUiWait(40);
            return cellEl(uid);
        }
        async function takeOut(uid) {
            var el = slotEl(uid);
            if (!el) throw new Error((namesById[String(uid)] || uid) + ' 不在当前队伍槽位里');
            try { if (el.scrollIntoView) el.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
            await recUiWait(35);
            recUiTap(el);
            var gone = await recUiWaitFor(function () { return !hasUid(teamNow(), uid); }, 2400);
            await recUiWait(50);
            if (!gone) throw new Error((namesById[String(uid)] || uid) + ' 从队伍里移出失败');
        }
        async function putIn(uid) {
            var cell = await findCell(uid);
            if (!cell) throw new Error((namesById[String(uid)] || uid) + ' 在队伍编辑界面的电脑箱中找不到（可能不满足该玩法的上阵条件）');
            try { if (cell.scrollIntoView) cell.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
            await recUiWait(55);
            cell = cellEl(uid) || cell;
            recUiTap(cell);
            var added = await recUiWaitFor(function () { return hasUid(teamNow(), uid); }, 2800);
            await recUiWait(50);
            if (!added) throw new Error((namesById[String(uid)] || uid) + ' 没有进入队伍');
        }
        async function clearTeam() {
            var guard = 0;
            while (teamNow().length && guard++ < 24) await takeOut(teamNow()[0]);
            if (teamNow().length) throw new Error('清空当前队伍失败');
        }
        async function setOrder(list) {
            await clearTeam();
            for (var i = 0; i < list.length; i++) await putIn(list[i]);
            var now = teamNow();
            var same = now.length === list.length;
            if (same) {
                for (var j = 0; j < list.length; j++) if (String(now[j]) !== String(list[j])) { same = false; break; }
            }
            if (!same) throw new Error('队伍编辑界面设置的顺序与推荐不一致');
        }
        var prev = teamNow();
        var want = uids.slice();
        var already = prev.length === want.length;
        if (already) {
            for (var ai = 0; ai < want.length; ai++) if (String(prev[ai]) !== String(want[ai])) { already = false; break; }
        }
        if (already) return { already: true };
        await closeFilters();
        try {
            await setOrder(want);
            if (tgt.key === 'wb') {
                recWbMarkPick(game, game && game.S);
                try { if (typeof game.save === 'function') game.save(); } catch (eWbSave) { /* ignore */ }
            }
        } catch (e) {
            var restored = false;
            try { await closeFilters(); await setOrder(prev); restored = true; } catch (e2) { /* ignore */ }
            var err = new Error(String(e && e.message ? e.message : e));
            err.restored = restored;
            throw err;
        }
        return { ok: true };
    }
    // 世界首领：写入队伍后同步 S.wb.pick = "期数:天"（与游戏 WorldBossView 的自动补队标记一致）。
    // 游戏在 WorldBossView 渲染/攻击后会检查 S.wb.pick，不一致或队伍含休息成员就用 autoTeam（最强 6 只）覆盖 eventTeams.wb；
    // 不写这个标记，一键上阵的推荐队会被游戏自动队顶掉（实测伤害就对不上预测了）。
    function recWbMarkPick(game, save) {
        try {
            var WB = sealMod && sealMod.WorldBoss;
            var st = (WB && typeof WB.state === 'function') ? WB.state() : null;
            var S = (game && game.S) || save;
            if (!S || !st || st.phase !== 'shield' || st.n == null) return;
            S.wb = S.wb || {};
            S.wb.pick = String(st.n) + ':' + String(st.day == null ? 0 : st.day);
        } catch (e) { /* ignore */ }
    }
    // 直接写入对应队伍容器（无法打开游戏队伍编辑界面 / 常规队伍时的后备路径）
    function recApplyDirectWrite(game, tgt, uids, names, setup, inBattle, note, ownerUi) {
        var ctxUi = ownerUi || ui;
        try {
            tgt.arr.splice(0, tgt.arr.length);
            for (var k = 0; k < uids.length; k++) tgt.arr.push(uids[k]);
            if (tgt && tgt.key === 'wb') recWbMarkPick(game, game && game.S);
            if (typeof game.save === 'function') game.save();
            var app = sealMod && sealMod.App;
            if (app && typeof app.refresh === 'function') app.refresh();
            try {
                var scr = sealMod && sealMod.Screens;
                if (scr) {
                    if (scr.adventure && typeof scr.adventure.refreshTeam === 'function') scr.adventure.refreshTeam();
                    if (scr.team && typeof scr.team.render === 'function') scr.team.render();
                    if (scr.raid && typeof scr.raid.render === 'function') scr.raid.render();
                }
            } catch (e2) { /* UI 刷新失败不影响已写入队伍 */ }
            var writeCap = Math.max(1, num(tgt.size, 0) || num(setup.teamSize, 0) || uids.length);
            var msg = '已一键上阵 ' + uids.length + '/' + writeCap + ' 只 → ' + tgt.label + '：' + names.join('、') +
                (uids.length < writeCap ? '（可选成员不足，已上阵可用推荐）' : '') + ' · 已写入游戏存档' +
                (note ? '（' + note + '）' : '');
            if (inBattle) msg += ' · 当前战斗中，新队伍将在下一场战斗生效';
            recApplyShow(true, msg, ctxUi);
            try { renderTeam(); } catch (e3) { /* ignore */ }
            return true;
        } catch (e) {
            recApplyShow(false, '一键上阵失败：' + (e && e.message ? e.message : e), ctxUi);
            return false;
        }
    }
    function recApplyTeam(ownerUi) {
        if (recApplyState.busy) return false;
        var ctxUi = ownerUi || ui;
        var game = sealMod && sealMod.Game;
        if (!game || !game.S) {
            recApplyShow(false, '未读取到存档，请进入游戏并保存后重试。', ctxUi);
            return false;
        }
        var modeKey = REC_MODES[state.recMode] ? state.recMode : 'story_single';
        var tier = state.recTier === 'f2p' ? 'f2p' : 'luxury';
        var strategy = state.recStrategy === 'speed' ? 'speed' : 'stable';
        var live = game.S;
        var save = readGameSave();
        var boxSave = (live && Array.isArray(live.mons) && live.mons.length) ? live : save;
        var plan = recBuildPlan(recReadBox(boxSave), modeKey, tier, strategy, boxSave);
        var setup = plan.setup;
        var o = recSanitizeOpts(state.rec);
        var tgt = recApplyTarget(modeKey, setup, o, live, boxSave);
        if (!tgt || tgt.unsupported) {
            recApplyShow(false, (tgt && tgt.unsupported) || '当前模式不支持一键上阵。', ctxUi);
            return false;
        }
        // 地下通道：该编队位正在远征 / 奖励待领取时，游戏里无法编队，写了也不会生效（bay 与 save.under.slots 对应）
        if (typeof tgt.key === 'string' && tgt.key.indexOf('under:') === 0) {
            var ugBayN = parseInt(tgt.key.slice(6), 10);
            var ugSlotsLive = (live && live.under && Array.isArray(live.under.slots)) ? live.under.slots : [];
            var ugBusySlot = null;
            ugSlotsLive.forEach(function (sl) {
                if (!sl || typeof sl !== 'object') return;
                var sb = sl.bay == null ? 0 : +sl.bay;
                if (sb === ugBayN) ugBusySlot = sl;
            });
            if (ugBusySlot) {
                recApplyShow(false, (tgt.label || '地下通道该队') + '正在远征或奖励待领取，请先在游戏里领取奖励后再一键上阵。', ctxUi);
                return false;
            }
        }
        var advSt = null;
        try { advSt = sealMod && sealMod.Adventure && sealMod.Adventure.state; } catch (e) { advSt = null; }
        var inBattle = !!(advSt && advSt.battle);
        var liveMons = Array.isArray(live.mons) ? live.mons : [];
        var byUid = {}, idsByUid = {}, namesById = {};
        liveMons.forEach(function (row) {
            var m = recDecodeMon(row);
            if (m && m.uid != null) { byUid[String(m.uid)] = row; if (m.id != null) idsByUid[String(m.uid)] = m.id; }
        });
        var uids = [], names = [];
        var applyRows = plan.picked;
        if (modeKey === 'world_boss' && plan.wb && Array.isArray(plan.wb.teams) && plan.wb.teams.length) {
            var wbTi = Math.max(1, Math.min(plan.wb.teams.length, Math.floor(num(recWbTab, 1)) || 1)) - 1;
            applyRows = plan.wb.teams[wbTi] || [];
        }
        applyRows.forEach(function (r) {
            var uid = r.mon && r.mon.uid;
            if (uid == null || !Object.prototype.hasOwnProperty.call(byUid, String(uid))) return;
            if (uids.map(String).indexOf(String(uid)) >= 0) return;
            uids.push(uid); names.push(r.name);
            namesById[String(uid)] = r.name;
            if (idsByUid[String(uid)] == null && r.id != null) idsByUid[String(uid)] = r.id;
        });
        if (!uids.length) {
            recApplyShow(false, '没有可上阵的推荐成员（BOX 为空或未读到存档）。', ctxUi);
            return false;
        }
        // 优先走游戏自己的队伍编辑界面（带槽位动画，由游戏保存）；无对应界面（常规队伍）或界面不可用时直接写入
        var canUi = !!(tgt.edit && sealMod.EventTeam && typeof sealMod.EventTeam.open === 'function'
            && typeof document !== 'undefined' && typeof document.querySelector === 'function' && typeof Promise !== 'undefined');
        if (!canUi) return recApplyDirectWrite(game, tgt, uids, names, setup, inBattle, '', ctxUi);
        recApplyState.busy = true;
        var btn = ctxUi && ctxUi.recApply ? ctxUi.recApply : null;
        var prevTxt = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = '上阵中'; }
        recApplyShow(true, '正在打开游戏队伍编辑界面并逐个点击上阵', ctxUi);
        var hostEl = null;
        if (!recPanelUi || ctxUi === recPanelUi) {
            try { hostEl = document.getElementById('pc-capture-tamper-host'); } catch (e) { hostEl = null; }
        }
        var prevHostDisp = hostEl ? hostEl.style.display : '';
        if (hostEl) hostEl.style.display = 'none';
        function finishUi() {
            recApplyState.busy = false;
            if (hostEl) hostEl.style.display = prevHostDisp || '';
            if (btn) { btn.disabled = false; btn.textContent = prevTxt || '⚡ 一键应用推荐阵容'; }
        }
        var applyCap = Math.max(1, num(tgt.size, 0) || num(setup.teamSize, 0) || uids.length);
        var wantList = uids.slice(0, applyCap);
        var wantNames = names.slice(0, wantList.length);
        return recApplyViaGameUi(game, tgt, wantList, namesById, idsByUid).then(function (res) {
            if (!res || res.fallback) {
                finishUi();
                return recApplyDirectWrite(game, tgt, uids, names, setup, inBattle, res && res.reason ? ('队伍界面不可用：' + res.reason) : '', ctxUi);
            }
            if (res.already) {
                finishUi();
                recApplyShow(true, '当前队伍已经是推荐阵容（' + tgt.label + '），无需重复上阵。', ctxUi);
                return true;
            }
            finishUi();
            var msg = '已一键上阵 ' + wantList.length + '/' + applyCap + ' 只 → ' + tgt.label + '：' + wantNames.join('、') +
                (wantList.length < applyCap ? '（可选成员不足，已上阵可用推荐）' : '') +
                ' · 已通过游戏队伍编辑界面逐个点击上阵并由游戏保存（关闭编辑弹窗后生效）';
            if (inBattle) msg += ' · 当前战斗中，新队伍将在下一场战斗生效';
            recApplyShow(true, msg, ctxUi);
            try { renderTeam(); } catch (e) { /* ignore */ }
            return true;
        }, function (err) {
            finishUi();
            var em = String(err && err.message ? err.message : err);
            recApplyShow(false, '一键上阵失败：' + em + (err && err.restored ? '；已恢复原队伍。' : '；请在游戏队伍编辑界面检查队伍。'), ctxUi);
            return false;
        });
    }

    // ----------------------------------------------------------------
    // 推荐页交互辅助：当前队伍 / 成员详情 / 招式不一致 / 单只入队 / 卸下超级石 / 推荐宝可梦网格
    // ----------------------------------------------------------------
    var recDetailOpen = null;
    var recWbTab = 1; // 世界首领：当前展示 / 待上阵的队（1–3，游戏每轮攻击只能上 1 队 6 只，故逐队一键上场）
    function recFmtWan(v) {
        var n = Math.max(0, num(v, 0));
        if (n >= 10000) return (Math.round(n / 1000) / 10).toFixed(1) + ' 万';
        return String(Math.round(n));
    }
    var recPoolQ = '', recPoolType = 'all', recPoolSort = 'score';
    function recTargetAttr(e, attr) {
        var t = e && e.target, guard = 0;
        while (t && guard++ < 32) {
            if (t.getAttribute) {
                var v = t.getAttribute(attr);
                if (v != null && v !== '') return String(v);
            }
            if (t.dataset && t.dataset[attr] != null) return String(t.dataset[attr]);
            t = t.parentNode || t.parentElement || null;
        }
        return '';
    }
    // 当前待上阵的队伍 uid 列表：优先按玩法读取游戏运行时目标队伍（eventTeams / Game.S.team），无运行时回退存档 team
    function recCurrentTeamUids(setup, modeKey, o, save) {
        try {
            var game = sealMod && sealMod.Game;
            if (game && game.S) {
                var tgt = recApplyTarget(modeKey, setup, o || {}, game.S, save || game.S);
                if (tgt && Array.isArray(tgt.arr)) {
                    return tgt.arr.map(function (u) { return (u && typeof u === 'object') ? String(u.uid) : String(u); });
                }
            }
        } catch (e) { /* ignore */ }
        if (save && Array.isArray(save.team)) {
            return save.team.map(function (u) { return (u && typeof u === 'object') ? String(u.uid) : String(u); });
        }
        return [];
    }
    function recMoveBrief(mv) {
        if (!mv) return '—';
        var cat = String(mv.cat) === 'spec' ? '特殊' : '物理';
        return mv.name + '（' + cat + ' · 威力 ' + Math.round(num(mv.power, 0)) + ' · 命中 ' + Math.round(num(mv.acc, 100)) +
            (mv.stab && mv.stab > 1 ? ' · 本系' : '') + (mv.eff && Math.abs(mv.eff - 1) > 1e-9 ? ' · 克制×' + mv.eff.toFixed(2) : '') + '）';
    }
    function recMemberDetailHtml(r, idx, uid, inCur) {
        var chk = r.moveChk;
        var moveHtml;
        if (chk) {
            var fixBtn = (chk.mismatch && uid !== '')
                ? ' <button type="button" class="rec-mini rec-add" data-rec-act="fix" data-uid="' + hEsc(uid) + '">对齐招式</button>'
                : '';
            moveHtml = '<div class="rec-detail-row"><span>实战招式</span><b>' + hEsc(recMoveBrief(chk.cur)) + '</b></div>' +
                '<div class="rec-detail-row"><span>推荐招式</span><b>' + hEsc(recMoveBrief(chk.rec)) + '</b></div>' +
                (chk.mismatch
                    ? '<div class="rec-detail-warn">⚠ 招式不一致（已禁用 ' + chk.ban.length + ' 个招式）' + fixBtn + '</div>'
                    : '<div class="rec-detail-ok">✓ 招式一致' + fixBtn + '</div>');
        } else {
            moveHtml = '<div class="rec-detail-row"><span>招式</span><b>未读取到招式表</b></div>';
        }
        var megaHtml = '';
        if (r.isMegaForm) {
            megaHtml = '<div class="rec-detail-row"><span>超级进化</span><b>已是 Mega 形态（' + hEsc(recMegaName(r.id)) + '，无需超级石）</b></div>';
        } else if (r.mega && r.mega.stones.length) {
            var ownedTxt = r.mega.owned ? ('已持有 ' + r.mega.keys.join(' / ')) : '未持有';
            var tgBtn = '';
            if (uid !== '') {
                if (state.recMegaOff && state.recMegaOff[uid]) tgBtn = ' <button type="button" class="rec-mini" data-rec-act="mega" data-uid="' + hEsc(uid) + '">装回超级石</button>';
                else if (r.megaPick) tgBtn = ' <button type="button" class="rec-mini" data-rec-act="mega" data-uid="' + hEsc(uid) + '">卸下超级石</button>';
            }
            megaHtml = '<div class="rec-detail-row"><span>超级石</span><b>' + hEsc(ownedTxt) +
                ((state.recMegaOff && state.recMegaOff[uid]) ? ' · 本次卸下' : (r.megaPick ? ' · 本次超级进化' : ' · 未安排')) +
                '</b>' + tgBtn + '</div>';
        }
        return '<div class="rec-detail" data-sp="' + r.id + '">' +
            '<div class="rec-detail-h">' + hEsc(r.name) + ' <em>#' + r.id + '</em> · ' + hEsc(r.typeNames || '') +
            ' · Lv.' + Math.floor(num(r.mon && r.mon.level, 1)) + ' · 阶' + Math.floor(num(r.mon && r.mon.rank, 0)) + '</div>' +
            moveHtml + megaHtml +
            '<div class="rec-detail-row"><span>队伍</span><b>' + (inCur ? '已在当前队伍' : '未入队') + '</b></div>' +
            '</div>';
    }
    function recMoveBoxHtml(plan) {
        var picked = (plan && plan.picked) || [];
        var tbl = recMoveTable();
        var mism = [], noData = 0;
        picked.forEach(function (r) {
            if (!r.moveChk) noData++;
            else if (r.moveChk.mismatch) mism.push(r);
        });
        var html = '<div class="rec-h"><span>招式检测</span><small>推荐 vs 实战</small></div>';
        if (recMoveNotice) html += '<div class="rec-move-notice">' + hEsc(recMoveNotice) + '</div>';
        if (!tbl) {
            html += '<div class="rec-formula">未读取到招式表，无法检测。</div>';
        } else if (!picked.length) {
            html += '<div class="rec-formula">暂无推荐成员。</div>';
        } else if (!mism.length) {
            html += '<div class="rec-move-ok">✓ 招式均一致' + (noData ? '（' + noData + ' 只暂不可检测）' : '') + '</div>';
        } else {
            html += '<div class="rec-formula">' + mism.length + ' 只招式不一致（推荐招式被禁用）：</div>';
            mism.forEach(function (r) {
                var chk = r.moveChk, uid = (r.mon && r.mon.uid != null) ? String(r.mon.uid) : '';
                html += '<div class="rec-move-item">' +
                    '<img class="mini-sp" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                    '<span class="rec-move-main"><b>' + hEsc(r.name) + ' <em>#' + r.id + '</em></b>' +
                    '<span class="rec-move-diff">当前：' + hEsc(chk.cur.name) + '（威力 ' + Math.round(num(chk.cur.power, 0)) + '） → 推荐：' +
                    hEsc(chk.rec.name) + '（威力 ' + Math.round(num(chk.rec.power, 0)) + '）' +
                    (chk.ban.length ? ' · 已禁用 ' + chk.ban.length + ' 个' : '') + '</span></span>' +
                    (uid !== '' ? '<button type="button" class="rec-mini rec-add" data-rec-act="fix" data-uid="' + hEsc(uid) + '">对齐招式</button>' : '') +
                    '</div>';
            });
            if (mism.length > 1) html += '<div class="rec-move-all"><button type="button" class="rec-mini rec-add" data-rec-act="fixall">全部对齐（' + mism.length + ' 只）</button></div>';
        }
        return html;
    }
    // 点击入队：把单只宝可梦加入该玩法自己的挑战队伍（不破坏已有成员；队伍满员时提示）
    function recAddOneToTeam(uid) {
        var key = String(uid == null ? '' : uid);
        if (!key) return false;
        var game = sealMod && sealMod.Game;
        if (!game || !game.S) {
            recApplyShow(false, '未读取到存档，请进入游戏并保存后重试。');
            return false;
        }
        var modeKey = REC_MODES[state.recMode] ? state.recMode : 'story_single';
        var tier = state.recTier === 'f2p' ? 'f2p' : 'luxury';
        var strategy = state.recStrategy === 'speed' ? 'speed' : 'stable';
        var save = readGameSave();
        var live = game.S;
        var boxSave = (live && Array.isArray(live.mons) && live.mons.length) ? live : save;
        var view = recLastView;
        var setup = (view && view.setup) ? view.setup : recModeSetup(modeKey, tier, strategy, save);
        var o = recSanitizeOpts(state.rec);
        var tgt = recApplyTarget(modeKey, setup, o, live, boxSave);
        if (!tgt || tgt.unsupported) {
            recApplyShow(false, (tgt && tgt.unsupported) || '当前模式不支持点击入队。');
            return false;
        }
        if (!Array.isArray(tgt.arr)) {
            recApplyShow(false, '未能定位该模式的队伍容器，无法点击入队。');
            return false;
        }
        var rawUid = uid, name = '';
        if (view && view.plan && Array.isArray(view.plan.rows)) {
            view.plan.rows.forEach(function (r) {
                if (r.mon && String(r.mon.uid) === key) { rawUid = r.mon.uid; name = r.name; }
            });
        }
        if (!name) {
            var liveMons = Array.isArray(live.mons) ? live.mons : [];
            liveMons.forEach(function (row) {
                var d = recDecodeMon(row);
                if (d && String(d.uid) === key) { rawUid = d.uid; name = recMonName(d.id); }
            });
        }
        if (!name) name = '#' + key;
        var listNow = tgt.arr.map(function (x) { return String(x && typeof x === 'object' ? x.uid : x); });
        if (listNow.indexOf(key) >= 0) {
            recApplyShow(true, name + ' 已在 ' + tgt.label + ' 中，无需重复入队。');
            renderTeam();
            return true;
        }
        var size = Math.max(1, tgt.size || setup.teamSize || 6);
        if (tgt.arr.length >= size) {
            recApplyShow(false, name + ' 未能入队：' + tgt.label + ' 已满（' + tgt.arr.length + '/' + size + '），请先移出成员或点「一键应用推荐阵容」。');
            return false;
        }
        var advSt = null;
        try { advSt = sealMod && sealMod.Adventure && sealMod.Adventure.state; } catch (e) { advSt = null; }
        var inBattle = !!(advSt && advSt.battle);
        tgt.arr.push(rawUid);
        try { if (typeof game.save === 'function') game.save(); } catch (e2) { /* ignore */ }
        try { var app = sealMod && sealMod.App; if (app && typeof app.refresh === 'function') app.refresh(); } catch (e3) { /* ignore */ }
        try {
            var scr = sealMod && sealMod.Screens;
            if (scr) {
                if (scr.adventure && typeof scr.adventure.refreshTeam === 'function') scr.adventure.refreshTeam();
                if (scr.team && typeof scr.team.render === 'function') scr.team.render();
                if (scr.raid && typeof scr.raid.render === 'function') scr.raid.render();
            }
        } catch (e4) { /* ignore */ }
        recApplyShow(true, '已将 ' + name + ' 加入 ' + tgt.label + '（' + tgt.arr.length + '/' + size + '）' + (inBattle ? ' · 当前战斗中，新队伍下一场战斗生效' : ''));
        renderTeam();
        return true;
    }
    function recToggleMegaOff(uid) {
        var key = String(uid == null ? '' : uid);
        if (!key) return false;
        if (!state.recMegaOff || typeof state.recMegaOff !== 'object') state.recMegaOff = {};
        if (state.recMegaOff[key]) delete state.recMegaOff[key];
        else state.recMegaOff[key] = 1;
        saveState();
        recMoveNotice = '';
        renderTeam();
        return true;
    }
    function recBindTeamActions() {
        var boundUi = ui;
        if (boundUi.recTeamList && !boundUi.recTeamList.__recBound) {
            boundUi.recTeamList.__recBound = true;
            boundUi.recTeamList.addEventListener('click', function (e) {
                recWithUi(boundUi, function () {
                    var act = recTargetAttr(e, 'data-rec-act');
                    if (!act) return;
                    var uid = recTargetAttr(e, 'data-uid');
                    if (act === 'wbtab') {
                        var wbT = parseInt(recTargetAttr(e, 'data-wbtab'), 10) || 1;
                        if (wbT >= 1 && wbT <= 3 && recWbTab !== wbT) {
                            recWbTab = wbT;
                            recDetailOpen = null;
                            renderTeam();
                        }
                    } else if (act === 'wbapply') {
                        recApplyTeam(boundUi);
                    } else if (act === 'detail') {
                        var idx = recTargetAttr(e, 'data-idx');
                        recDetailOpen = recDetailOpen === String(idx) ? null : String(idx);
                        renderTeam();
                    } else if (act === 'add') recAddOneToTeam(uid);
                    else if (act === 'fix') recFixMoves(uid);
                    else if (act === 'mega') recToggleMegaOff(uid);
                });
            });
        }
        if (boundUi.recBoxList && !boundUi.recBoxList.__recBound) {
            boundUi.recBoxList.__recBound = true;
            boundUi.recBoxList.addEventListener('click', function (e) {
                recWithUi(boundUi, function () {
                    if (recTargetAttr(e, 'data-rec-act') === 'add') recAddOneToTeam(recTargetAttr(e, 'data-uid'));
                });
            });
        }
        if (boundUi.recMoveBox && !boundUi.recMoveBox.__recBound) {
            boundUi.recMoveBox.__recBound = true;
            boundUi.recMoveBox.addEventListener('click', function (e) {
                recWithUi(boundUi, function () {
                    var act = recTargetAttr(e, 'data-rec-act');
                    if (act === 'fix') recFixMoves(recTargetAttr(e, 'data-uid'));
                    else if (act === 'fixall') recFixMoves(null);
                });
            });
        }
        if (boundUi.recPoolSearch && !boundUi.recPoolSearch.__recBound) {
            boundUi.recPoolSearch.__recBound = true;
            var onQ = function () { recPoolQ = String(boundUi.recPoolSearch.value || ''); renderRecPool(); };
            boundUi.recPoolSearch.addEventListener('input', onQ);
            boundUi.recPoolSearch.addEventListener('change', onQ);
        }
        if (boundUi.recPoolType && !boundUi.recPoolType.__recBound) {
            boundUi.recPoolType.__recBound = true;
            boundUi.recPoolType.addEventListener('change', function () {
                recPoolType = String(boundUi.recPoolType.value || 'all');
                renderRecPool();
            });
        }
        if (boundUi.recPoolSort && !boundUi.recPoolSort.__recBound) {
            boundUi.recPoolSort.__recBound = true;
            boundUi.recPoolSort.addEventListener('change', function () {
                recPoolSort = String(boundUi.recPoolSort.value || 'score');
                renderRecPool();
            });
        }
    }
    // 推荐宝可梦网格：搜索 / 属性筛选 / 等级排序 / 点击单只入队
    function renderRecPool() {
        if (!ui || !ui.recBoxList) return;
        var view = recLastView;
        if (!view || !view.plan) {
            ui.recBoxList.innerHTML = '<div class="pred-empty">BOX 为空</div>';
            return;
        }
        if (ui.recPoolSearch && String(ui.recPoolSearch.value || '') !== recPoolQ) ui.recPoolSearch.value = recPoolQ;
        if (ui.recPoolType) ui.recPoolType.value = recPoolType;
        if (ui.recPoolSort) ui.recPoolSort.value = recPoolSort;
        var plan = view.plan;
        var q = String(recPoolQ || '').trim().toLowerCase();
        var typeIdx = recPoolType && recPoolType !== 'all' ? recTypeIdx(recPoolType) : -1;
        var rows = plan.rows.slice();
        if (q) {
            rows = rows.filter(function (r) {
                return String(r.name || '').toLowerCase().indexOf(q) >= 0 ||
                    ('#' + r.id).indexOf(q) >= 0 || String(r.id) === q;
            });
        }
        if (typeIdx >= 0) rows = rows.filter(function (r) { return r.types && r.types.indexOf(typeIdx) >= 0; });
        rows.sort(function (a, b) {
            if (recPoolSort === 'level') {
                var dl = num(b.mon && b.mon.level, 1) - num(a.mon && a.mon.level, 1);
                if (dl) return dl;
            } else if (recPoolSort === 'bst') {
                var db = (b.bst || 0) - (a.bst || 0);
                if (db) return db;
            } else if (recPoolSort === 'output') {
                var ua = a.mon && a.mon.uid != null ? String(a.mon.uid) : '';
                var ub = b.mon && b.mon.uid != null ? String(b.mon.uid) : '';
                var da = num(view.shareByUid[ua], 0), dbb = num(view.shareByUid[ub], 0);
                if (dbb !== da) return dbb - da;
            }
            return (b.score - a.score) || (b.bst - a.bst) || (a.id - b.id);
        });
        if (!rows.length) {
            ui.recBoxList.innerHTML = '<div class="pred-empty">' + (plan.rows.length ? '没有符合条件的宝可梦' : 'BOX 为空') + '</div>';
            return;
        }
        var html = '<div class="rec-pool-count">' + rows.length + ' / ' + plan.rows.length + ' 只</div>';
        var shown = 0;
        rows.forEach(function (r) {
            if (shown >= 60) return;
            shown++;
            var uid = r.mon && r.mon.uid != null ? String(r.mon.uid) : '';
            var inCur = !!uid && !!view.teamUidSet[uid];
            var share = num(view.shareByUid[uid], 0);
            var tag, tagCls = '';
            if (inCur) { tag = '已在队'; tagCls = ' ok'; }
            else if (r.inTeam) { tag = '推荐 · 点击入队'; tagCls = ' warn'; }
            else if (r.eligible) { tag = '替补 · 点击入队'; }
            else { tag = r.reason || '不可用'; tagCls = ' warn'; }
            var canAdd = r.eligible && !inCur && uid !== '';
            html += '<div class="rec-poke' + (r.inTeam ? ' pick' : '') + (inCur ? ' in' : '') + (canAdd ? ' can' : '') + '"' +
                (canAdd ? ' data-rec-act="add" data-uid="' + hEsc(uid) + '"' : '') + ' data-sp="' + r.id + '">' +
                '<img class="rec-ico" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                '<span class="rec-poke-nm">' + hEsc(r.name) + ' <em>#' + r.id + '</em></span>' +
                '<span class="rec-poke-meta">' + (r.sp
                    ? ('Lv.' + Math.floor(num(r.mon.level, 1)) + ' · 阶' + Math.floor(num(r.mon.rank, 0)) +
                        (share > 0 ? ' · 输出 ' + Math.round(share * 100) + '%' : ''))
                    : '') + '</span>' +
                '<span class="rec-tag' + tagCls + '">' + hEsc(tag) + '</span>' +
                '</div>';
        });
        if (rows.length > 60) html += '<div class="rec-formula">仅列前 60 只（当前筛选 ' + rows.length + ' 只）</div>';
        ui.recBoxList.innerHTML = html;
    }

    // 渲染配队推荐到当前 ui 上下文（浮动面板 / 内嵌面板共用；由 renderTeam() 统一调度）
    function renderTeamFor() {
        // 注意：内嵌面板不含 #recMode（模式改为 EventTeam 钩子/标题识别后写入 state），
        // 这里只能用 !ui 判空；曾因要求 ui.recMode 导致内嵌面板整块不渲染、预测显示「—」
        if (!ui) return;
        recApplyMsgClearIfStale(ui);
        recBindSubs();
        recBindModeTabs();
        recBindTeamActions();
        var modeKey = REC_MODES[state.recMode] ? state.recMode : 'story_single';
        var tier = state.recTier === 'f2p' ? 'f2p' : 'luxury';
        var strategy = state.recStrategy === 'speed' ? 'speed' : 'stable';
        var save = readGameSave();
        var box = recReadBox(save);
        var setup = recModeSetup(modeKey, tier, strategy, save);
        strategy = setup.strategy;
        var mode = setup.mode;
        if (recDailyModeNeedsFile[modeKey]) recMaybeFetchDaily();
        if (ui.recApply) {
            var canApply = modeKey !== 'tower';
            ui.recApply.disabled = !canApply;
            ui.recApply.title = canApply
                ? (modeKey === 'world_boss'
                    ? ('将世界首领第 ' + recWbTab + ' 队（6 只）写入本轮攻击队伍；切换第2/3队可逐队上场')
                    : '写入当前玩法的挑战队伍；战斗中也可用，新队伍下一场生效')
                : '对战塔无预设队伍，无需一键上阵';
        }
        if (ui.recMode) ui.recMode.value = modeKey;
        if (ui.sub3Team) ui.sub3Team.innerHTML = recModeTabsHtml(modeKey);
        if (ui.recTier) ui.recTier.value = tier;
        if (ui.recStrategy) {
            ui.recStrategy.value = strategy;
            ui.recStrategy.disabled = !setup.supportsSpeed;
        }
        if (ui.recAllowRank) ui.recAllowRank.checked = !!state.recAllowRankUp;
        if (ui.recAllowLv) ui.recAllowLv.checked = !!state.recAllowLvUp;
        // 章节参考下拉（全部 102 章；首项跟随存档）
        var chInfo = recFmtChapters(save);
        if (ui.recChapter) {
            ui.recChapter.innerHTML = chInfo.html;
            ui.recChapter.value = setup.chapterFollow ? '' : String(setup.chapterIdx);
        }
        // 章节参考仅主线单战 / 非联盟连战使用；其余模式由目标子参数决定对手
        var usesChapter = modeKey === 'story_single' ||
            (modeKey === 'story_gauntlet' && setup.opts.gauntletKind !== 'league_healed' && setup.opts.gauntletKind !== 'league_unhealed');
        if (ui.recChapter) ui.recChapter.disabled = !usesChapter;
        if (ui.recChapterRow) {
            if (usesChapter) ui.recChapterRow.classList.remove('dis'); else ui.recChapterRow.classList.add('dis');
        }
        if (ui.recChapterHint) {
            ui.recChapterHint.textContent = usesChapter ? '可选 · 不选跟随存档' : '当前模式不适用（由下方目标参数决定）';
        }
        // 各模式对手 / 目标子控件
        if (ui.recSubs) ui.recSubs.innerHTML = recSubControlsHtml(setup);
        var chapterTxt = usesChapter
            ? ('第 ' + (setup.chapterIdx + 1) + ' 章' + (setup.chapterFollow ? '（跟随存档）' : '') +
                (setup.chapter && setup.chapter.t ? ' · ' + setup.chapter.t : ''))
            : '不适用（当前模式由目标参数决定对手）';

        // 先测算再推荐：recBuildPlan 内已完成快速模拟择优，这里对最终阵容做完整展示测算
        var plan = recBuildPlan(box, modeKey, tier, strategy, save);
        var capTxt = recCapText(plan.legendCap), megaTxt = recCapText(plan.megaCap);
        var win = recWinPredict(setup, plan, tier, save);
        var teamUidsNow = recCurrentTeamUids(setup, modeKey, setup.opts, save);
        var teamSetNow = {};
        teamUidsNow.forEach(function (u) { if (u != null && u !== '') teamSetNow[String(u)] = 1; });
        var shareByUid = {};
        if (win && win.ok && win.shares) {
            plan.picked.forEach(function (r, si) {
                if (r.mon && r.mon.uid != null) shareByUid[String(r.mon.uid)] = num(win.shares[si], 0);
            });
        }
        recLastView = { setup: setup, plan: plan, tier: tier, save: save, win: win, teamUidSet: teamSetNow, shareByUid: shareByUid, boxCount: box.list.length };

        // ---- 提示行
        var msg;
        if (!save || !save.trainer && !box.list.length) {
            msg = '未读到存档：请进入游戏并保存进度后重试。';
        } else if (!box.list.length) {
            msg = 'BOX 为空，无法给出推荐。';
        } else {
            msg = 'BOX ' + box.list.length + ' 只 · 可选 ' + plan.eligibleCount + ' 只 · 推荐 ' +
                plan.picked.length + '/' + mode.teamSize + ' 只 · 传说 ' + plan.legendUsed + '（' + capTxt + '）· 超级进化 ' +
                plan.megaUsed + '（' + megaTxt + '）· 参考章节 ' + chapterTxt;
            if (win && win.ok && win.pending) msg += ' · 目标达成测算中…';
            else if (win && win.ok && !win.special && win.layer) msg += ' · 目标达成率 ' + recWinPctTxt(win.p) + '%';
            else if (win && win.ok && win.special === 'worldboss') msg += ' · 三日破盾 ' + win.pct.toFixed(1) + '%';
            else if (win && win.ok) msg += ' · 胜率 ' + recWinPctTxt(win.p) + '%';
        }
        if (ui.recMsg) ui.recMsg.textContent = msg;
        if (ui.recSum) ui.recSum.textContent = mode.name + ' · ' + REC_TIER_LABEL[tier] + ' · ' + REC_STRATEGY_LABEL[strategy];

        // ---- 模式规则卡
        function kv(k, v) { return '<div class="rec-kv"><span>' + hEsc(k) + '</span><b>' + hEsc(v) + '</b></div>'; }
        var tgt = setup.target || {};
        var tgtTypeNames = (tgt.types || []).map(function (i) { return REC_TYPES[i] || i; }).join(' / ');
        var lvCap = mode.levelCap || 100;
        var lvCapTxt = 'Lv.' + lvCap + (setup.capLevel && setup.capLevel < lvCap ? '（章节折算 Lv.' + setup.capLevel + '）' : '');
        var rule = '<div class="rec-h"><span>规则 · ' + hEsc(mode.name) + '</span></div>' +
            '<div class="rec-grid">' +
            kv('队伍人数', mode.teamSize + (modeKey === 'world_boss' ? '（3 队 × 6）' : '')) +
            kv('等级上限', lvCapTxt) +
            kv('传说上限', capTxt) +
            kv('超级进化', megaTxt) +
            kv('策略', setup.supportsSpeed ? (strategy === 'speed' ? '速杀' : '稳定') : '不适用') +
            kv('评分', REC_METRIC_LABEL[mode.metric] || mode.metric) +
            kv('档位', REC_TIER_LABEL[tier]) +
            kv('目标', tgt.name || '—') +
            kv('对手属性', tgtTypeNames || '—') +
            (tgt.level != null ? kv('对手等级', 'Lv.' + tgt.level) : '') +
            '</div>' +
            '<div class="rec-formula">' + hEsc(mode.desc) + '</div>' +
            (tgt.effText ? '<div class="rec-formula"><b>属性克制：</b>' + hEsc(tgt.effText) + '</div>' : '') +
            (tgt.extra ? '<div class="rec-formula">' + hEsc(tgt.extra) + '</div>' : '') +
            ((tgt.notes && tgt.notes.length) ? '<ul class="rec-notes">' +
                tgt.notes.map(function (t) { return '<li>' + hEsc(t) + '</li>'; }).join('') + '</ul>' : '') +
            '<div class="rec-formula"><b>要点：</b></div><ul class="rec-notes">' +
            mode.notes.map(function (t) { return '<li>' + hEsc(t) + '</li>'; }).join('') + '</ul>';
        if (ui.recRule) ui.recRule.innerHTML = rule;

        // ---- 推荐阵容（先测算后的模拟结果：输出占比 / 点击入队 / 已在队 / 详情）
        // 世界首领：按 3 队 × 6 只分队展示（第 1/2/3 队），逐队一键上场（游戏每轮攻击只上 1 队 6 只）
        var wbTeams = (modeKey === 'world_boss' && plan.wb && Array.isArray(plan.wb.teams) && plan.wb.teams.length) ? plan.wb.teams : null;
        if (wbTeams && !(recWbTab >= 1 && recWbTab <= wbTeams.length)) recWbTab = 1;
        var wbBoostShow = wbTeams ? Math.max(1, num(plan.wb.boost, 1)) : 1;
        var wbEvsShow = (wbTeams && Array.isArray(plan.wb.evals)) ? plan.wb.evals : null;
        var renderRows = [];
        var teamHtml = '';
        if (wbTeams) {
            teamHtml += '<div class="wb-teams" role="tablist">';
            wbTeams.forEach(function (tm, ti) {
                var evT = (wbEvsShow && wbEvsShow[ti]) || recEvalWorldBossTeam(tm || []);
                teamHtml += '<button type="button" role="tab" aria-selected="' + (ti + 1 === recWbTab ? 'true' : 'false') + '"' +
                    ' class="wb-team-tab' + (ti + 1 === recWbTab ? ' active' : '') + '" data-rec-act="wbtab" data-wbtab="' + (ti + 1) + '">' +
                    '第' + (ti + 1) + '队 (' + recFmtWan(num(evT.expectedDamage, 0) * wbBoostShow) + ')</button>';
            });
            teamHtml += '</div>';
            var curWbRows = wbTeams[recWbTab - 1] || [];
            var curWbEv = (wbEvsShow && wbEvsShow[recWbTab - 1]) || recEvalWorldBossTeam(curWbRows);
            teamHtml += '<div class="wb-bar">' +
                '<span class="wb-bar-info">第' + recWbTab + '队 · 预计伤害 <b>' + recFmtWan(num(curWbEv.expectedDamage, 0) * wbBoostShow) + '</b> · 本队耗时 <b>' + num(curWbEv.durationS, 0).toFixed(1) + 's</b> · ' + curWbRows.length + ' 只</span>' +
                '<button type="button" class="wb-apply-one" data-rec-act="wbapply" data-wbtab="' + recWbTab + '" title="将第' + recWbTab + '队 ' + curWbRows.length + ' 只写入世界首领本轮攻击队伍">⚡ 一键上场本队</button>' +
                '</div>';
            teamHtml += '<div class="wb-cards">';
            curWbRows.forEach(function (r, j) {
                var gi = plan.picked.indexOf(r);
                renderRows.push({ r: r, idx: gi >= 0 ? gi : j, num: j + 1 });
            });
            if (!curWbRows.length) teamHtml += '<div class="pred-empty">第' + recWbTab + '队暂无可推荐成员（BOX 可选不足 18 只）</div>';
        } else {
            plan.picked.forEach(function (r, idx) { renderRows.push({ r: r, idx: idx, num: idx + 1 }); });
        }
        renderRows.forEach(function (it) {
            var r = it.r, idx = it.idx;
            var tags = '';
            if (r.mon.shiny && tier === 'luxury') tags += '<img class="rec-shiny" src="' + ASSET_BASE + 'ui/sparkle.svg" alt="异色" title="异色">';
            if (r.megaPick && tier === 'luxury') tags += '<span class="rec-tag warn">Mega</span>';
            if (r.wbTeam && !wbTeams) tags += '<span class="rec-tag">第' + r.wbTeam + '队</span>';
            var tasteTxt = recTasteText(r.mon.taste);
            var wantTxt = recTasteText(r.tasteRule);
            var tasteFlag = tasteTxt && recMonTasteSame(r.mon.taste, r.tasteRule) ? '（最优）' : '';
            var meta = 'Lv.' + Math.floor(num(r.mon.level, 1)) + ' · ' + r.typeNames +
                (tier === 'luxury' ? ' · 阶' + Math.floor(num(r.mon.rank, 0)) : '') +
                (tier !== 'luxury' ? '' : tasteTxt ? ' · ' + tasteTxt + tasteFlag : (wantTxt ? ' · 建议 ' + wantTxt : ''));
            var uid = (r.mon && r.mon.uid != null) ? String(r.mon.uid) : '';
            var inCur = !!uid && !!teamSetNow[uid];
            var share = uid ? num(shareByUid[uid], 0) : 0;
            var valMain = mode.metric === 'worldboss'
                ? ('战力 ' + Math.round(r.power) + (!wbTeams && r.wbDmg ? ' <small>伤 ' + r.wbDmg + '</small>' : ''))
                : ('输出 ' + Math.round((share || 0) * 100) + '%' +
                    ' <small>评分 ' + Math.round(r.score) + (r.eff && Math.abs(r.eff - 1) > 1e-9 ? ' · 克制×' + r.eff.toFixed(2) : '') + '</small>');
            var detailBtn = '<button type="button" class="rec-mini rec-card-detail" data-rec-act="detail" data-idx="' + idx + '" data-uid="' + hEsc(uid) + '">详情</button>';
            var joinHtml = inCur ? '<span class="rec-inteam rec-card-join">已在队</span>'
                : (uid !== '' ? '<button type="button" class="rec-mini rec-add rec-card-join" data-rec-act="add" data-uid="' + hEsc(uid) + '">点击入队</button>'
                    : '<span class="rec-inteam rec-card-join">无 UID</span>');
            var mismatchMark = (r.moveChk && r.moveChk.mismatch) ? '<span class="rec-tag warn">招式不一致</span>' : '';
            if (wbTeams) {
                teamHtml += '<div class="rec-card wb-card' + (r.megaPick ? ' mega' : '') + (inCur ? ' in' : '') + '" data-sp="' + r.id + '">' +
                    '<img class="rec-ico" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                    '<span class="rec-nm">' + hEsc(r.name) + ' <em>#' + r.id + '</em>' + tags + mismatchMark + '</span>' +
                    '<span class="rec-meta">' + hEsc(meta) + '</span>' +
                    '<span class="rec-val">' + valMain + '</span>' +
                    detailBtn + joinHtml +
                    '</div>';
            } else {
                teamHtml += '<div class="rec-card' + (r.megaPick ? ' mega' : '') + (inCur ? ' in' : '') + '" data-sp="' + r.id + '">' +
                    '<span class="rec-idx">' + (idx + 1) + '</span>' +
                    '<img class="rec-ico" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                    '<span class="rec-nm">' + hEsc(r.name) + ' <em>#' + r.id + '</em>' + tags + mismatchMark + '</span>' +
                    detailBtn +
                    '<span class="rec-meta">' + hEsc(meta) + '</span>' +
                    '<span class="rec-val">' + valMain + '</span>' +
                    joinHtml +
                    '</div>';
            }
            if (recDetailOpen === String(idx)) teamHtml += recMemberDetailHtml(r, idx, uid, inCur);
        });
        if (wbTeams) teamHtml += '</div>';
        if (!teamHtml) teamHtml = '<div class="pred-empty">暂无可推荐成员</div>';
        if (ui.recTeamList) ui.recTeamList.innerHTML = teamHtml;

        // ---- 模拟测算结果（先测算再推荐）
        if (ui.recWinBox) ui.recWinBox.innerHTML = recWinBoxHtml(win);

        // ---- 提升优先级
        var up = [];
        function upItem(ok, txt) {
            up.push('<li class="' + (ok ? 'done' : 'todo') + '">' + (ok ? '✓ ' : '• ') + hEsc(txt) + '</li>');
        }
        upItem(plan.teamPending === 0, plan.teamPending === 0
            ? ('队伍 ' + plan.picked.length + '/' + mode.teamSize)
            : ('队伍缺 ' + plan.teamPending + ' 只（可选 ' + plan.eligibleCount + ' 只）'));
        var lvNeed = setup.capLevel || mode.levelCap || 100;
        var lowLv = 0;
        plan.picked.forEach(function (r) { if (num(r.mon.level, 1) < lvNeed) lowLv++; });
        upItem(lowLv === 0 && plan.picked.length > 0, lowLv === 0
            ? ('等级均达 Lv.' + lvNeed + (setup.capLevel && setup.capLevel < (mode.levelCap || 100) ? '（章节上限）' : ''))
            : (lowLv + ' 只低于 Lv.' + lvNeed + (state.recAllowLvUp ? '（已按提升折算）' : '')));
        if (tier === 'luxury') {
            var lowRank = 0;
            plan.picked.forEach(function (r) { if (num(r.mon.rank, 0) < 3) lowRank++; });
            upItem(lowRank === 0 && plan.picked.length > 0, lowRank === 0
                ? '等阶均 ≥3'
                : (lowRank + ' 只等阶 <3（可用宝可方块升阶）' + (state.recAllowRankUp ? '（已按提升折算）' : '')));
            var noStone = 0;
            plan.picked.forEach(function (r) { if (r.mega.stones.length && !r.mega.owned && !r.megaPick) noStone++; });
            upItem(noStone === 0, noStone === 0
                ? '超级石齐全'
                : (noStone + ' 只缺超级石'));
            var tasteOk = 0;
            plan.picked.forEach(function (r) { if (recMonTasteSame(r.mon.taste, r.tasteRule)) tasteOk++; });
            upItem(plan.picked.length > 0 && tasteOk === plan.picked.length, plan.picked.length > 0 && tasteOk === plan.picked.length
                ? '口味均最优'
                : ('口味未达标 ' + Math.max(0, plan.picked.length - tasteOk) + ' 只（例：' + (recTasteText(plan.picked[0] && plan.picked[0].tasteRule) || '—') + '）'));
        } else {
            upItem(true, '入门档：不计等阶 / 异色 / 口味 / 超进化');
        }
        upItem(true, '属性覆盖：' + (plan.coveredTypes.length
            ? plan.coveredTypes.map(function (i) { return REC_TYPES[i]; }).join('/') : '—') + '（' + plan.coveredTypes.length + ' 种）');
        upItem(true, '传说 ' + plan.legendUsed + '（' + capTxt + '）· 超进化 ' + plan.megaUsed + '（' + megaTxt + '）');
        if (tgt.name) upItem(true, '目标：' + tgt.name);
        if (ui.recUpgrade) ui.recUpgrade.innerHTML = up.join('');

        // ---- 招式不一致检测与调整（底部）
        if (ui.recMoveBox) ui.recMoveBox.innerHTML = recMoveBoxHtml(plan);

        // ---- 推荐宝可梦网格（搜索 / 属性筛选 / 等级排序 / 点击单只入队）
        renderRecPool();

        // ---- 自动配队优先级规则
        if (ui.recNotes) {
            ui.recNotes.innerHTML = '<div class="rec-h"><span>配队优先级</span></div>' +
                '<ul class="rec-notes">' + REC_AUTO_RULES.map(function (t) { return '<li>' + hEsc(t) + '</li>'; }).join('') + '</ul>';
        }
    }
    // 参考站 custom_box.js parseUserscriptBoxMarkdown 可识别的导出格式（## BOX / ### 超级石）
    function recBoxMarkdown(save, box) {
        var lines = [];
        lines.push('# 练度信息');
        lines.push('');
        lines.push('## BOX');
        lines.push('');
        lines.push('| 编号 | 名称 | 等级 | 等阶 | 异色 | 宝可方块 | 增益属性 | 减益属性 |');
        lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
        box.list.forEach(function (m) {
            var code = (m.id > 999) ? String(m.id) : ('00' + m.id).slice(-3);
            var nm = recMonName(m.id);
            var taste = (m.taste && typeof m.taste === 'object') ? m.taste : null;
            var hasTaste = '否', upTxt = '', decTxt = '';
            if (taste && taste.h && taste.up) {
                var ups = Object.keys(taste.up).filter(function (k) { return num(taste.up[k], 0) > 0 && k !== taste.h; });
                if (ups.length && REC_STAT_CN[taste.h]) {
                    hasTaste = '是';
                    upTxt = ups.map(function (k) { return REC_STAT_CN[k] || k; }).join('/');
                    decTxt = REC_STAT_CN[taste.h] || taste.h;
                }
            }
            lines.push('| ' + code + ' | ' + nm + ' | ' + Math.floor(num(m.level, 1)) + ' | ' + Math.floor(num(m.rank, 0)) + ' | ' +
                (m.shiny ? '是' : '否') + ' | ' + hasTaste + ' | ' + upTxt + ' | ' + decTxt + ' |');
        });
        lines.push('');
        lines.push('### 超级石');
        lines.push('');
        lines.push('| 编号 | 超级宝可梦 | 超级石 | 普通石 | 异色石 |');
        lines.push('| --- | --- | --- | --- | --- |');
        Object.keys(REC_MEGA_SPECIES).forEach(function (stone) {
            var sp = REC_MEGA_SPECIES[stone];
            var code = ('00' + sp).slice(-3);
            var mon = code + ' 超级' + recMonName(sp);
            lines.push('| ' + code + ' | ' + mon + ' | ' + stone + ' | ' +
                (recStoneSlot(save, 'g', stone) ? '已持有' : '未持有') + ' | ' +
                (recStoneSlot(save, 's', stone) ? '已持有' : '未持有') + ' |');
        });
        lines.push('');
        return lines.join('\n');
    }

    function renderBox() {
        if (!ui || !ui.boxSum) return;
        var save = readGameSave();
        var box = recReadBox(save);
        if (!save || !box.list.length) {
            ui.boxSum.textContent = save
                ? '已读取存档，BOX 为空'
                : '未读到存档';
            if (ui.boxList) ui.boxList.innerHTML = '<div class="pred-empty">' + (save ? 'BOX 为空' : '请先进入游戏并保存进度') + '</div>';
            if (ui.boxMd) ui.boxMd.value = '';
            return;
        }
        var stones = Object.keys(REC_MEGA_SPECIES);
        var ownG = 0, ownS = 0, megaSp = {};
        stones.forEach(function (stone) {
            var sp = REC_MEGA_SPECIES[stone];
            if (recStoneSlot(save, 'g', stone)) { ownG++; megaSp[sp] = 1; }
            if (recStoneSlot(save, 's', stone)) { ownS++; megaSp[sp] = 1; }
        });
        var byUid = {};
        box.list.forEach(function (m) { if (m.uid != null) byUid[String(m.uid)] = m; });
        var teamUids = Array.isArray(save.team) ? save.team : [];
        var teamSet = {}, teamMons = [];
        teamUids.forEach(function (u) {
            var uid = (u && typeof u === 'object') ? u.uid : u;
            var m = byUid[String(uid)];
            if (m && !teamSet[m.id + '@' + uid]) { teamSet[m.id + '@' + uid] = 1; teamMons.push(m); }
        });
        var shinyN = 0, legendN = 0, megaN = 0;
        box.list.forEach(function (m) {
            var sp = recSpecies(m.id);
            if (m.shiny) shinyN++;
            if (sp && (sp.legendary || sp.mythical)) legendN++;
            if (recStonesForSpecies(m.id).length || recMegaBaseId(m.id) > 0) megaN++;
        });
        var curCh = save.adv && save.adv.chapter != null ? Math.floor(num(save.adv.chapter, 0)) : -1;
        ui.boxSum.textContent = '队伍 ' + teamMons.length + '/6 只 · BOX 共 ' + box.list.length + ' 只（异色 ' + shinyN + ' · 传说 ' + legendN +
            ' · 可超级进化 ' + megaN + '）· 超级石：普通 ' + ownG + ' / 异色 ' + ownS + '（共 ' + stones.length + ' 种）' +
            (curCh >= 0 ? ' · 存档第 ' + (curCh + 1) + ' 章' : '');

        var html = '';
        teamMons.forEach(function (m, i) {
            var sp = recSpecies(m.id);
            html += '<div class="rec-card" data-uid="' + hEsc(m.uid == null ? '' : m.uid) + '">' +
                '<span class="rec-idx">' + (i + 1) + '</span>' +
                '<img class="rec-ico" src="' + ASSET_BASE + 'pokemon/' + m.id + '.png" alt="">' +
                '<span class="rec-main"><span class="rec-nm">' + hEsc(recMonName(m.id)) + ' <em>#' + m.id + '</em>' +
                (m.shiny ? '<span class="rec-tag warn">异色</span>' : '') +
                (sp && (sp.legendary || sp.mythical) ? '<span class="rec-tag warn">传说</span>' : '') +
                (recMegaBaseId(m.id) > 0 ? '<span class="rec-tag ok">Mega</span>' : (recStonesForSpecies(m.id).length ? '<span class="rec-tag ok">可 Mega</span>' : '')) + '</span>' +
                '<span class="rec-meta">Lv.' + Math.floor(num(m.level, 1)) + ' · 阶' + Math.floor(num(m.rank, 0)) +
                (sp ? ' · ' + recTypeNames(sp.types) : '') + (m.taste ? ' · ' + recTasteText(m.taste) : '') + '</span></span>' +
                '<span class="rec-val">' + (sp ? 'BST ' + sp.bst : '') + '</span></div>';
        });
        if (!teamMons.length) {
            html += '<div class="pred-empty">存档 team 为空或未匹配到队伍成员（BOX 共 ' + box.list.length + ' 只）</div>';
        }
        var rest = Math.min(40, box.list.length);
        html += '<div class="rec-formula" style="margin-top:6px"><b>BOX 成员（前 ' + rest + ' / ' + box.list.length + ' 只）：</b>' +
            box.list.slice(0, rest).map(function (m) {
                return hEsc(recMonName(m.id)) + ' #' + m.id + ' Lv.' + Math.floor(num(m.level, 1)) + ' 阶' + Math.floor(num(m.rank, 0)) +
                    (m.shiny ? ' 异色' : '') + (m.taste ? ' · ' + recTasteText(m.taste) : '');
            }).join(' ｜ ') + '</div>';
        if (ui.boxList) ui.boxList.innerHTML = html;
        if (ui.boxMd) ui.boxMd.value = recBoxMarkdown(save, box);
    }


    var CAP_KEYS = ['CAPTURE_BONUS', 'CAPTURE_MAX', 'LEGENDARY_CAPTURE_RATE'];
    var XP_KEYS = ['XP_WINS_PER_LEVEL', 'XP_SCALE', 'XP_ACTIVE_BONUS', 'BUDDY_XP_MULT', 'OFFLINE_XP_MULT'];
    var DROP_INPUT_KEYS = ['wildMult', 'geodePct', 'chapterPct', 'chapterShinyPct', 'ugLootMult', 'ugWallRolls', 'ugGuardRolls'];
    var STATE_KEYS = ['bonus', 'max', 'legend'].concat(EXTRA_CAP_KEYS, ['wins', 'scale', 'activeBonus', 'buddyMult', 'offlineMult', 'tasteBoostGain'], DROP_INPUT_KEYS, ['shinyDen']);
    // 放在 STATE_KEYS 等初始化之后，loadState 才能读到已保存的设置
    var state = loadState();
    PRED_FOLD = state.predFold || PRED_FOLD;

    // ============ 预测数据（来自 pokecatch-guanxing v2.6.2，与游戏当前数据一致） ============
      var DROP_ENCOUNTERS = {
        houndoominite: [
          { region: 'sinnoh', chapter: 52, label: '神奥·湿地徽章' }
        ],
        tyranitarite: [
          { region: 'johto', chapter: 30, label: '城都·白银山' },
          { region: 'unova', chapter: 83, label: '合众·15号道路' },
          { region: 'kalos', chapter: 94, label: '卡洛斯·18号道路' }
        ],
        mawilite: [
          { region: 'hoenn', chapter: 42, label: '丰缘·冠军之路' },
          { region: 'hoenn', chapter: 32, label: '丰缘·石之洞窟' },
          { region: 'hoenn', chapter: 41, label: '丰缘·觉醒祠堂' }
        ]
      };
      var MEGA_KEYS = ['venusaurite', 'charizardite-x', 'charizardite-y', 'blastoisinite',
        'beedrillite', 'pidgeotite', 'alakazite', 'slowbronite', 'gengarite', 'kangaskhanite',
        'pinsirite', 'gyaradosite', 'aerodactylite', 'ampharosite', 'steelixite', 'scizorite',
        'heracronite', 'houndoominite', 'tyranitarite', 'sceptilite', 'blazikenite', 'swampertite',
        'gardevoirite', 'sablenite', 'mawilite', 'aggronite', 'medichamite', 'manectite',
        'sharpedonite', 'cameruptite', 'altarianite', 'banettite', 'absolite', 'glalitite',
        'salamencite', 'metagrossite', 'lopunnite', 'garchompite', 'lucarionite', 'abomasite',
        'galladite', 'audinite'];
      // 注意：when 是「实际可刷」的时段/天气。游戏 Mega.DROPS 里没写 when 的条目，
      // 还要再受 HABITATS 里该家族的出现层限制（如妙蛙种子在常磐森林 night 层为 0、
      // 木守宫在 101/119 号道路 night 层为 0，都只在白天出现，所以两条都要写 when: "day"）。
      var DROPS = [
        { gem: "venusaurite", fam: [1, 2, 3], rate: .01, when: "day", at: ["kanto:Forêt de Jade"] },
        { gem: ["charizardite-x", "charizardite-y"], tag: "charizardite", fam: [4, 5, 6], rate: .01, when: "night", at: ["kanto:Route 3", "kanto:Route 9"] },
        { gem: "blastoisinite", fam: [7, 8, 9], rate: .01, when: "rain", at: ["kanto:Route 1", "kanto:Pont Pépite"] },
        { gem: "beedrillite", fam: [13, 14, 15], rate: .01, when: "day", at: ["kanto:Forêt de Jade"] },
        { gem: "pinsirite", fam: [127], rate: .03, when: "day", at: ["johto:Parc Naturel", "Parc Safari"] },
        { gem: "scizorite", fam: [123, 212], rate: .03, when: "day", at: ["johto:Parc Naturel"] },
        { gem: "heracronite", fam: [214], rate: .03, when: "day", at: ["johto:Route 33", "johto:Route 42"] },
        { gem: "houndoominite", fam: [228, 229], rate: .015, when: "night" },
        { gem: "tyranitarite", fam: [246, 247, 248], rate: .03 },
        { gem: "sceptilite", fam: [252, 253, 254], rate: .01, when: "day", at: ["hoenn:Route 101", "hoenn:Route 119"] },
        { gem: "blazikenite", fam: [255, 256, 257], rate: .01, when: "night", at: ["hoenn:Routes 102-103"] },
        { gem: "swampertite", fam: [258, 259, 260], rate: .01, when: "rain", at: ["hoenn:Route 104"] },
        { gem: "mawilite", fam: [303], rate: .03 },
        { gem: "aggronite", fam: [304, 305, 306], rate: .01, at: ["hoenn:Grotte Granite"] },
        { gem: "lopunnite", fam: [427, 428], rate: .01, at: ["sinnoh:Square Paisible", "sinnoh:Pré de Floraville"] }
      ];
      var SPOTS = [
        { gem: "gengarite", at: "kanto:Tour Pokémon", team: [94] },
        { gem: "ampharosite", at: "johto:Phare d'Oliville", team: [181] },
        { gem: "medichamite", at: "hoenn:Sommet du Mont Mémoria", when: "fog", team: [308] },
        { gem: "cameruptite", at: "hoenn:Route 112", when: "sun", team: [323] },
        { gem: "banettite", at: "hoenn:Sommet du Mont Mémoria", when: "night", team: [354] },
        { gem: "galladite", at: "sinnoh:Route 209", team: [475, 282] }
      ];
      var BOSSES = [
        { key: "slowbronite", reg: "kanto", chapter: "Badge Âme", at: ["Route 12-13"], when: "rain" },
        { key: "gyaradosite", reg: "johto", chapter: "Lac Colère", at: ["Lac Colère"], when: "storm" },
        { key: "absolite", reg: "hoenn", chapter: "Badge Plume", at: ["Route 120"], when: "storm" },
        { key: "abomasite", reg: "sinnoh", chapter: "Badge Glaçon", at: ["Route 216", "Route 217"], when: "blizzard" },
        { key: "pidgeotite", reg: "kanto", chapter: "Badge Roche", at: ["Route 1", "Route 2"], when: "gale" },
        { key: "manectite", reg: "hoenn", chapter: "Badge Dynamo", at: ["Route 110"], when: "storm" },
        { key: "altarianite", reg: "hoenn", chapter: "Mont Chimnée", at: ["Route 114"], when: "gale" },
        { key: "glalitite", reg: "hoenn", chapter: "Mont Mémoria", at: ["Sommet du Mont Mémoria"], when: "snow" },
        { key: "sharpedonite", reg: "hoenn", chapter: "Badge Esprit", at: ["Route 124"], when: "rain" },
        { key: "lucarionite", reg: "kalos", chapter: "Badge Végétal", at: ["Tour Maîtrise"], shiny: true, gem: 1 }
      ];
      var SPECIALS = [
        { key: 'aerodactylite', short: '至高晶洞 10%', cond: '地下探险挖到「至高晶洞」时 10% 开出' },
        { key: 'steelixite', short: '至高晶洞 10%', cond: '地下探险挖到「至高晶洞」时 10% 开出' },
        { key: 'sablenite', short: '至高晶洞 10%', cond: '地下探险挖到「至高晶洞」时 10% 开出' },
        { key: 'gardevoirite', short: '沙奈朵 阶5', cond: '沙奈朵 阶5（Rank 5）达标奖励' },
        { key: 'salamencite', short: '暴飞龙 阶5', cond: '暴飞龙 阶5（Rank 5）达标奖励' },
        { key: 'garchompite', short: '烈咬陆鲨 阶5', cond: '烈咬陆鲨 阶5（Rank 5）达标奖励' },
        { key: 'metagrossite', short: '对战塔 165 层', cond: '对战塔 165 层（异色版 200 层）' },
        { key: 'kangaskhanite', short: '孵化袋兽蛋', cond: '寄养屋孵出袋兽蛋：普通袋兽给普通石，异色袋兽给异色石' },
        { key: 'audinite', short: '差不多娃娃寄养', cond: '寄养屋放「差不多娃娃」，每孵 1 颗蛋 +1（普通/异色分开计，各上限 25）' },
        { key: 'alakazite', short: '推币机', cond: '推币机超级槽：约每 3300 次投放出现一枚；首枚 10% 直接出异色，已有普通版则下一枚必出异色' }
      ];
      var NAMES = {
        venusaurite: "妙蛙花", "charizardite-x": "喷火龙X", "charizardite-y": "喷火龙Y",
        blastoisinite: "水箭龟", beedrillite: "大针蜂", pinsirite: "凯罗斯",
        scizorite: "巨钳螳螂", heracronite: "赫拉克罗斯", houndoominite: "黑鲁加",
        tyranitarite: "班基拉斯", sceptilite: "蜥蜴王", blazikenite: "火焰鸡",
        swampertite: "巨沼怪", mawilite: "大嘴娃", aggronite: "波士可多拉",
        lopunnite: "长耳兔", gengarite: "耿鬼", ampharosite: "电龙",
        medichamite: "恰雷姆", cameruptite: "喷火驼", banettite: "诅咒娃娃",
        galladite: "艾路雷朵", slowbronite: "呆壳兽", gyaradosite: "暴鲤龙",
        absolite: "阿勃梭鲁", abomasite: "暴雪王", pidgeotite: "大比鸟",
        manectite: "雷电兽", altarianite: "七夕青鸟", glalitite: "冰鬼护",
        sharpedonite: "巨牙鲨", lucarionite: "路卡利欧",
        alakazite: "胡地", kangaskhanite: "袋兽", gardevoirite: "沙奈朵",
        salamencite: "暴飞龙", garchompite: "烈咬陆鲨", metagrossite: "巨金怪",
        audinite: "差不多娃娃", aerodactylite: "化石翼龙", steelixite: "大钢蛇",
        sablenite: "勾魂眼"
      };
      var WEATHER_CN = { night: "夜晚", day: "白天", rain: "下雨", storm: "暴风雨", sun: "晴天", fog: "雾", snow: "雪", blizzard: "暴风雪", gale: "强风" };
      var PLACE_CN = {
        "Forêt de Jade": "常磐森林", "Route 1": "1号道路", "Route 2": "2号道路",
        "Route 3": "3号道路", "Route 9": "9号道路", "Route 12-13": "12/13号道路",
        "Pont Pépite": "金黄大桥", "Tour Pokémon": "宝可梦塔",
        "Parc Naturel": "自然公园", "Parc Safari": "狩猎区", "Route 33": "33号道路",
        "Route 42": "42号道路", "Lac Colère": "愤怒之湖", "Phare d'Oliville": "浅葱灯塔",
        "Route 101": "101号道路", "Route 104": "104号道路", "Route 110": "110号道路",
        "Route 112": "112号道路", "Route 114": "114号道路", "Route 119": "119号道路",
        "Route 120": "120号道路", "Route 124": "124号道路", "Routes 102-103": "102/103号道路",
        "Grotte Granite": "岩石洞窟", "Sommet du Mont Mémoria": "送神山顶",
        "Square Paisible": "静谧广场", "Pré de Floraville": "花苑花田",
        "Route 209": "209号道路", "Route 216": "216号道路", "Route 217": "217号道路",
        "Tour Maîtrise": "精炼塔", "Parc Safari": "狩猎地带"
      };
      var POKE_CN = { 94: "耿鬼", 181: "电龙", 308: "恰雷姆", 323: "喷火驼", 354: "诅咒娃娃", 475: "艾路雷朵", 282: "沙奈朵" };
      var CH_PLACE = {
        "kanto|Forêt de Jade": 0, "kanto|Route 3": 1, "kanto|Route 9": 3, "kanto|Route 1": 0,
        "kanto|Pont Pépite": 1, "johto|Parc Naturel": 17, "johto|Route 33": 15, "johto|Route 42": 20,
        "hoenn|Route 101": 31, "hoenn|Route 119": 37, "hoenn|Routes 102-103": 31, "hoenn|Route 104": 31,
        "hoenn|Grotte Granite": 32, "sinnoh|Square Paisible": 50, "sinnoh|Pré de Floraville": 49,
        "kanto|Tour Pokémon": 4, "johto|Phare d'Oliville": 19, "hoenn|Sommet du Mont Mémoria": 38,
        "hoenn|Route 112": 34, "sinnoh|Route 209": 51
      };
      var CH_NAME = {
        "kanto|Badge Âme": 4, "johto|Lac Colère": 20, "hoenn|Badge Plume": 37,
        "sinnoh|Badge Glaçon": 55, "kanto|Badge Roche": 0, "hoenn|Badge Dynamo": 33,
        "hoenn|Mont Chimnée": 35, "hoenn|Mont Mémoria": 38, "hoenn|Badge Esprit": 39,
        "kalos|Badge Végétal": 89
      };
      var REGION_CN = { kanto: '关都', johto: '城都', hoenn: '丰缘', sinnoh: '神奥', unova: '合众', kalos: '卡洛斯' };
      var WX_PLACES = {"Lac Colère":{"ch":20,"name":"Lac Colère","bg":"lake","indoor":false,"forced":["storm"],"V":{"rain":3.0,"storm":1.0},"B":{"rain":7.0,"snow":1.0,"storm":2.0}},"Parc Safari":{"ch":4,"name":"Parc Safari","bg":"forest","indoor":false,"forced":null,"V":{"rain":3.0,"storm":0.5},"B":{"rain":8.0,"storm":2.0}},"Route 1":{"ch":0,"name":"Route 1","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"storm":0.5},"B":{"rain":7.0,"storm":1.5}},"Route 110":{"ch":33,"name":"Route 110","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"sun":2.0,"storm":0.5},"B":{"rain":6.0,"sun":6.0,"storm":2.0}},"Route 114":{"ch":35,"name":"Route 114","bg":"mountain","indoor":false,"forced":null,"V":{"sun":1.0,"rain":2.0,"storm":0.5},"B":{"sun":3.0,"rain":5.0,"storm":1.5}},"Route 12-13":{"ch":4,"name":"Route 12-13","bg":"lake","indoor":false,"forced":null,"V":{"rain":3.0,"storm":1.0},"B":{"rain":8.0,"storm":2.0}},"Route 120":{"ch":37,"name":"Route 120","bg":"forest","indoor":false,"forced":null,"V":{"rain":3.0,"sun":1.0,"storm":0.5},"B":{"rain":15.0,"sun":5.0,"storm":4.5}},"Route 124":{"ch":39,"name":"Route 124","bg":"pier","indoor":false,"forced":null,"V":{"rain":3.0,"sun":1.0,"storm":1.0},"B":{"rain":6.0,"sun":5.0,"storm":1.5}},"Route 2":{"ch":0,"name":"Route 2","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"storm":0.5},"B":{"rain":7.0,"storm":1.5}},"Route 216":{"ch":55,"name":"Route 216","bg":"mountain","indoor":false,"forced":null,"V":{"snow":8.0,"blizzard":1.0},"B":{"snow":16.0,"blizzard":17.0}},"Route 217":{"ch":55,"name":"Route 217","bg":"mountain","indoor":false,"forced":null,"V":{"blizzard":6.0,"snow":2.0},"B":{"snow":16.0,"blizzard":17.0}},"Sommet du Mont Mémoria":{"ch":38,"name":"Sommet du Mont Mémoria","bg":"mountain","indoor":false,"forced":null,"V":{"fog":3.0,"rain":1.0,"snow":1.0},"B":{"rain":8.0,"sun":5.0,"storm":2.0,"fog":3.0,"snow":1.0}},"Tour Maîtrise":{"ch":89,"name":"Tour Maîtrise","bg":"town","indoor":false,"forced":null,"V":{"rain":2.0,"sun":1.0},"B":{"sun":7.0,"rain":4.0,"storm":1.0}},"hoenn:Grotte Granite":{"ch":32,"name":"Grotte Granite","bg":"cave","indoor":false,"forced":null,"V":null,"B":{"rain":5.0,"sun":3.0,"storm":1.5}},"hoenn:Route 101":{"ch":31,"name":"Route 101","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"sun":2.0,"storm":0.5},"B":{"rain":8.0,"sun":8.0,"storm":2.0}},"hoenn:Route 104":{"ch":31,"name":"Route 104","bg":"beach","indoor":false,"forced":null,"V":{"sun":3.0,"rain":1.0,"storm":0.5},"B":{"rain":8.0,"sun":8.0,"storm":2.0}},"hoenn:Route 112":{"ch":34,"name":"Route 112","bg":"mountain","indoor":false,"forced":null,"V":{"sun":2.0,"rain":1.0,"storm":0.5},"B":{"rain":4.0,"sun":7.0,"storm":1.5,"ash":4.0}},"hoenn:Route 119":{"ch":37,"name":"Route 119","bg":"forest","indoor":false,"forced":null,"V":{"rain":4.0,"storm":1.5,"sun":0.5},"B":{"rain":15.0,"sun":5.0,"storm":4.5}},"hoenn:Routes 102-103":{"ch":31,"name":"Routes 102-103","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"sun":2.0,"storm":0.5},"B":{"rain":8.0,"sun":8.0,"storm":2.0}},"hoenn:Sommet du Mont Mémoria":{"ch":38,"name":"Sommet du Mont Mémoria","bg":"mountain","indoor":false,"forced":null,"V":{"fog":3.0,"rain":1.0,"snow":1.0},"B":{"rain":8.0,"sun":5.0,"storm":2.0,"fog":3.0,"snow":1.0}},"johto:Parc Naturel":{"ch":17,"name":"Parc Naturel","bg":"forest","indoor":false,"forced":null,"V":{"rain":3.0,"storm":0.5},"B":{"rain":7.0,"storm":1.5}},"johto:Phare d'Oliville":{"ch":19,"name":"Phare d'Oliville","bg":"town","indoor":true,"forced":null,"V":{"rain":2.0},"B":{"rain":2.0,"storm":0.5}},"johto:Route 33":{"ch":15,"name":"Route 33","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"storm":0.5},"B":{"rain":4.0,"storm":1.0}},"johto:Route 42":{"ch":20,"name":"Route 42","bg":"mountain","indoor":false,"forced":["storm"],"V":{"rain":2.0,"snow":1.0,"storm":0.5},"B":{"rain":7.0,"snow":1.0,"storm":2.0}},"kanto:Forêt de Jade":{"ch":0,"name":"Forêt de Jade","bg":"forest","indoor":false,"forced":null,"V":{"rain":3.0,"storm":0.5},"B":{"rain":7.0,"storm":1.5}},"kanto:Pont Pépite":{"ch":1,"name":"Pont Pépite","bg":"lake","indoor":false,"forced":null,"V":{"rain":3.0,"storm":1.0},"B":{"rain":7.0,"snow":1.0,"storm":2.0}},"kanto:Route 1":{"ch":0,"name":"Route 1","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"storm":0.5},"B":{"rain":7.0,"storm":1.5}},"kanto:Route 3":{"ch":1,"name":"Route 3","bg":"mountain","indoor":false,"forced":null,"V":{"rain":2.0,"snow":1.0,"storm":0.5},"B":{"rain":7.0,"snow":1.0,"storm":2.0}},"kanto:Route 9":{"ch":3,"name":"Route 9","bg":"mountain","indoor":false,"forced":null,"V":{"rain":2.0,"snow":1.0,"storm":0.5},"B":{"rain":8.0,"snow":2.0,"storm":2.0}},"kanto:Tour Pokémon":{"ch":4,"name":"Tour Pokémon","bg":"cave","indoor":false,"forced":null,"V":null,"B":{"rain":8.0,"storm":2.0}},"sinnoh:Pré de Floraville":{"ch":49,"name":"Pré de Floraville","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"sun":1.0,"storm":0.5},"B":{"rain":16.0,"sun":4.75,"storm":5.0}},"sinnoh:Route 209":{"ch":51,"name":"Route 209","bg":"prairie","indoor":false,"forced":null,"V":{"rain":2.0,"sun":1.0,"storm":0.5},"B":{"rain":10.0,"sun":2.0,"storm":1.0,"fog":1.0}},"sinnoh:Square Paisible":{"ch":50,"name":"Square Paisible","bg":"town","indoor":false,"forced":null,"V":{"rain":2.0,"sun":0.5},"B":{"rain":8.0,"sun":2.5,"snow":4.0,"storm":1.5}}};
      var WX_TRANSLATE = {"rain":["snow"],"storm":["rain","snow"],"snow":["rain","blizzard"],"sun":[],"sand":[],"ash":[],"fog":[],"blizzard":["snow","rain"],"breeze":[],"gale":[]};
      var WX_TYPES = {"rain":{"daylight":false},"storm":{"daylight":false},"sun":{"daylight":true},"sand":{"daylight":false},"snow":{"daylight":false},"ash":{"daylight":false},"fog":{"daylight":false},"blizzard":{"daylight":false},"breeze":{"daylight":false},"gale":{"daylight":false}};

    var GEODE_KEYS = ['aerodactylite', 'steelixite', 'sablenite'];

    // 宝可梦中文名（1~1025，id-1 下标；来自观星脚本，用于遭遇页显示）
    var MON_CN = ["妙蛙种子","妙蛙草","妙蛙花","小火龙","火恐龙","喷火龙","杰尼龟","卡咪龟","水箭龟","绿毛虫","铁甲蛹","巴大蝶","独角虫","铁壳蛹","大针蜂","波波","比比鸟","大比鸟","小拉达","拉达","烈雀","大嘴雀","阿柏蛇","阿柏怪","皮卡丘","雷丘","穿山鼠","穿山王","尼多兰","尼多娜","尼多后","尼多朗","尼多力诺","尼多王","皮皮","皮可西","六尾","九尾","胖丁","胖可丁","超音蝠","大嘴蝠","走路草","臭臭花","霸王花","派拉斯","派拉斯特","毛球","摩鲁蛾","地鼠","三地鼠","喵喵","猫老大","可达鸭","哥达鸭","猴怪","火暴猴","卡蒂狗","风速狗","蚊香蝌蚪","蚊香君","蚊香泳士","凯西","勇基拉","胡地","腕力","豪力","怪力","喇叭芽","口呆花","大食花","玛瑙水母","毒刺水母","小拳石","隆隆石","隆隆岩","小火马","烈焰马","呆呆兽","呆壳兽","小磁怪","三合一磁怪","大葱鸭","嘟嘟","嘟嘟利","小海狮","白海狮","臭泥","臭臭泥","大舌贝","刺甲贝","鬼斯","鬼斯通","耿鬼","大岩蛇","催眠貘","引梦貘人","大钳蟹","巨钳蟹","霹雳电球","顽皮雷弹","蛋蛋","椰蛋树","卡拉卡拉","嘎啦嘎啦","飞腿郎","快拳郎","大舌头","瓦斯弹","双弹瓦斯","独角犀牛","钻角犀兽","吉利蛋","蔓藤怪","袋兽","墨海马","海刺龙","角金鱼","金鱼王","海星星","宝石海星","魔墙人偶","飞天螳螂","迷唇姐","电击兽","鸭嘴火兽","凯罗斯","肯泰罗","鲤鱼王","暴鲤龙","拉普拉斯","百变怪","伊布","水伊布","雷伊布","火伊布","多边兽","菊石兽","多刺菊石兽","化石盔","镰刀盔","化石翼龙","卡比兽","急冻鸟","闪电鸟","火焰鸟","迷你龙","哈克龙","快龙","超梦","梦幻","菊草叶","月桂叶","大竺葵","火球鼠","火岩鼠","火暴兽","小锯鳄","蓝鳄","大力鳄","尾立","大尾立","咕咕","猫头夜鹰","芭瓢虫","安瓢虫","圆丝蛛","阿利多斯","叉字蝠","灯笼鱼","电灯怪","皮丘","皮宝宝","宝宝丁","波克比","波克基古","天然雀","天然鸟","咩利羊","茸茸羊","电龙","美丽花","玛力露","玛力露丽","树才怪","蚊香蛙皇","毽子草","毽子花","毽子棉","长尾怪手","向日种子","向日花怪","蜻蜻蜓","乌波","沼王","太阳伊布","月亮伊布","黑暗鸦","呆呆王","梦妖","未知图腾","果然翁","麒麟奇","榛果球","佛烈托斯","土龙弟弟","天蝎","大钢蛇","布鲁","布鲁皇","千针鱼","巨钳螳螂","壶壶","赫拉克罗斯","狃拉","熊宝宝","圈圈熊","熔岩虫","熔岩蜗牛","小山猪","长毛猪","太阳珊瑚","铁炮鱼","章鱼桶","信使鸟","巨翅飞鱼","盔甲鸟","戴鲁比","黑鲁加","刺龙王","小小象","顿甲","多边兽２型","惊角鹿","图图犬","无畏小子","战舞郎","迷唇娃","电击怪","鸭嘴宝宝","大奶罐","幸福蛋","雷公","炎帝","水君","幼基拉斯","沙基拉斯","班基拉斯","洛奇亚","凤王","时拉比","木守宫","森林蜥蜴","蜥蜴王","火稚鸡","力壮鸡","火焰鸡","水跃鱼","沼跃鱼","巨沼怪","土狼犬","大狼犬","蛇纹熊","直冲熊","刺尾虫","甲壳茧","狩猎凤蝶","盾甲茧","毒粉蛾","莲叶童子","莲帽小童","乐天河童","橡实果","长鼻叶","狡猾天狗","傲骨燕","大王燕","长翅鸥","大嘴鸥","拉鲁拉丝","奇鲁莉安","沙奈朵","溜溜糖球","雨翅蛾","蘑蘑菇","斗笠菇","懒人獭","过动猿","请假王","土居忍士","铁面忍者","脱壳忍者","咕妞妞","吼爆弹","爆音怪","幕下力士","铁掌力士","露力丽","朝北鼻","向尾喵","优雅猫","勾魂眼","大嘴娃","可可多拉","可多拉","波士可多拉","玛沙那","恰雷姆","落雷兽","雷电兽","正电拍拍","负电拍拍","电萤虫","甜甜萤","毒蔷薇","溶食兽","吞食兽","利牙鱼","巨牙鲨","吼吼鲸","吼鲸王","呆火驼","喷火驼","煤炭龟","跳跳猪","噗噗猪","晃晃斑","大颚蚁","超音波幼虫","沙漠蜻蜓","刺球仙人掌","梦歌仙人掌","青绵鸟","七夕青鸟","猫鼬斩","饭匙蛇","月石","太阳岩","泥泥鳅","鲶鱼王","龙虾小兵","铁螯龙虾","天秤偶","念力土偶","触手百合","摇篮百合","太古羽虫","太古盔甲","丑丑鱼","美纳斯","飘浮泡泡","变隐龙","怨影娃娃","诅咒娃娃","夜巡灵","彷徨夜灵","热带龙","风铃铃","阿勃梭鲁","小果然","雪童子","冰鬼护","海豹球","海魔狮","帝牙海狮","珍珠贝","猎斑鱼","樱花鱼","古空棘鱼","爱心鱼","宝贝龙","甲壳龙","暴飞龙","铁哑铃","金属怪","巨金怪","雷吉洛克","雷吉艾斯","雷吉斯奇鲁","拉帝亚斯","拉帝欧斯","盖欧卡","固拉多","烈空坐","基拉祈","代欧奇希斯","草苗龟","树林龟","土台龟","小火焰猴","猛火猴","烈焰猴","波加曼","波皇子","帝王拿波","姆克儿","姆克鸟","姆克鹰","大牙狸","大尾狸","圆法师","音箱蟀","小猫怪","勒克猫","伦琴猫","含羞苞","罗丝雷朵","头盖龙","战槌龙","盾甲龙","护城龙","结草儿","结草贵妇","绅士蛾","三蜜蜂","蜂女王","帕奇利兹","泳圈鼬","浮潜鼬","樱花宝","樱花儿","无壳海兔","海兔兽","双尾怪手","飘飘球","随风球","卷卷耳","长耳兔","梦妖魔","乌鸦头头","魅力喵","东施喵","铃铛响","臭鼬噗","坦克臭鼬","铜镜怪","青铜钟","盆才怪","魔尼尼","小福蛋","聒噪鸟","花岩怪","圆陆鲨","尖牙陆鲨","烈咬陆鲨","小卡比兽","利欧路","路卡利欧","沙河马","河马兽","钳尾蝎","龙王蝎","不良蛙","毒骷蛙","尖牙笼","荧光鱼","霓虹鱼","小球飞鱼","雪笠怪","暴雪王","玛狃拉","自爆磁怪","大舌舔","超甲狂犀","巨蔓藤","电击魔兽","鸭嘴炎兽","波克基斯","远古巨蜓","叶伊布","冰伊布","天蝎王","象牙猪","多边兽乙型","艾路雷朵","大朝北鼻","黑夜魔灵","雪妖女","洛托姆","由克希","艾姆利多","亚克诺姆","帝牙卢卡","帕路奇亚","席多蓝恩","雷吉奇卡斯","骑拉帝纳","克雷色利亚","霏欧纳","玛纳霏","达克莱伊","谢米","阿尔宙斯","比克提尼","藤藤蛇","青藤蛇","君主蛇","暖暖猪","炒炒猪","炎武王","水水獭","双刃丸","大剑鬼","探探鼠","步哨鼠","小约克","哈约克","长毛狗","扒手猫","酷豹","花椰猴","花椰猿","爆香猴","爆香猿","冷水猴","冷水猿","食梦梦","梦梦蚀","豆豆鸽","咕咕鸽","高傲雉鸡","斑斑马","雷电斑马","石丸子","地幔岩","庞岩怪","滚滚蝙蝠","心蝙蝠","螺钉地鼠","龙头地鼠","差不多娃娃","搬运小匠","铁骨土人","修建老匠","圆蝌蚪","蓝蟾蜍","蟾蜍王","投摔鬼","打击鬼","虫宝包","宝包茧","保姆虫","百足蜈蚣","车轮球","蜈蚣王","木棉球","风妖精","百合根娃娃","裙儿小姐","野蛮鲈鱼","黑眼鳄","混混鳄","流氓鳄","火红不倒翁","达摩狒狒","沙铃仙人掌","石居蟹","岩殿居蟹","滑滑小子","头巾混混","象征鸟","哭哭面具","迭失棺","原盖海龟","肋骨海龟","始祖小鸟","始祖大鸟","破破袋","灰尘山","索罗亚","索罗亚克","泡沫栗鼠","奇诺栗鼠","哥德宝宝","哥德小童","哥德小姐","单卵细胞球","双卵细胞球","人造细胞卵","鸭宝宝","舞天鹅","迷你冰","多多冰","双倍多多冰","四季鹿","萌芽鹿","电飞鼠","盖盖虫","骑士蜗牛","哎呀球菇","败露球菇","轻飘飘","胖嘟嘟","保姆曼波","电电虫","电蜘蛛","种子铁球","坚果哑铃","齿轮儿","齿轮组","齿轮怪","麻麻小鱼","麻麻鳗","麻麻鳗鱼王","小灰怪","大宇怪","烛光灵","灯火幽灵","水晶灯火灵","牙牙","斧牙龙","双斧战龙","喷嚏熊","冻原熊","几何雪花","小嘴蜗","敏捷虫","泥巴鱼","功夫鼬","师父鼬","赤面龙","泥偶小人","泥偶巨人","驹刀小兵","劈斩司令","爆炸头水牛","毛头小鹰","勇士雄鹰","秃鹰丫头","秃鹰娜","熔蚁兽","铁蚁","单首龙","双首暴龙","三首恶龙","燃烧虫","火神蛾","勾帕路翁","代拉基翁","毕力吉翁","龙卷云","雷电云","莱希拉姆","捷克罗姆","土地云","酋雷姆","凯路迪欧","美洛耶塔","盖诺赛克特","哈力栗","胖胖哈力","布里卡隆","火狐狸","长尾火狐","妖火红狐","呱呱泡蛙","呱头蛙","甲贺忍蛙","掘掘兔","掘地兔","小箭雀","火箭雀","烈箭鹰","粉蝶虫","粉蝶蛹","彩粉蝶","小狮狮","火炎狮","花蓓蓓","花叶蒂","花洁夫人","坐骑小羊","坐骑山羊","顽皮熊猫","霸道熊猫","多丽米亚","妙喵","超能妙喵","独剑鞘","双剑鞘","坚盾剑怪","粉香香","芳香精","绵绵泡芙","胖甜妮","好啦鱿","乌贼王","龟脚脚","龟足巨铠","垃垃藻","毒藻龙","铁臂枪虾","钢炮臂虾","伞电蜥","光电伞蜥","宝宝暴龙","怪颚龙","冰雪龙","冰雪巨龙","仙子伊布","摔角鹰人","咚咚鼠","小碎钻","黏黏宝","黏美儿","黏美龙","钥圈儿","小木灵","朽木妖","南瓜精","南瓜怪人","冰宝","冰岩怪","嗡蝠","音波龙","哲尔尼亚斯","伊裴尔塔尔","基格尔德","蒂安希","胡帕","波尔凯尼恩","木木枭","投羽枭","狙射树枭","火斑喵","炎热喵","炽焰咆哮虎","球球海狮","花漾海狮","西狮海壬","小笃儿","喇叭啄鸟","铳嘴大鸟","猫鼬少","猫鼬探长","强颚鸡母虫","虫电宝","锹农炮虫","好胜蟹","好胜毛蟹","花舞鸟","萌虻","蝶结萌虻","岩狗狗","鬃岩狼人","弱丁鱼","好坏星","超坏星","泥驴仔","重泥挽马","滴蛛","滴蛛霸","伪螳草","兰螳花","睡睡菇","灯罩夜菇","夜盗火蜥","焰后蜥","童偶熊","穿着熊","甜竹竹","甜舞妮","甜冷美后","花疗环环","智挥猩","投掷猴","胆小虫","具甲武者","沙丘娃","噬沙堡爷","拳海参","属性：空","银伴战兽","小陨星","树枕尾熊","爆焰龟兽","托戈德玛尔","谜拟丘","磨牙彩皮鱼","老翁龙","破破舵轮","心鳞宝","鳞甲龙","杖尾鳞甲龙","卡璞・鸣鸣","卡璞・蝶蝶","卡璞・哞哞","卡璞・鳍鳍","科斯莫古","科斯莫姆","索尔迦雷欧","露奈雅拉","虚吾伊德","爆肌蚊","费洛美螂","电束木","铁火辉夜","纸御剑","恶食大王","奈克洛兹玛","玛机雅娜","玛夏多","毒贝比","四颚针龙","垒磊石","砰头小丑","捷拉奥拉","美录坦","美录梅塔","敲音猴","啪咚猴","轰擂金刚猩","炎兔儿","腾蹴小将","闪焰王牌","泪眼蜥","变涩蜥","千面避役","贪心栗鼠","藏饱栗鼠","稚山雀","蓝鸦","钢铠鸦","索侦虫","天罩虫","以欧路普","狡小狐","猾大狐","幼棉棉","白蓬蓬","毛辫羊","毛毛角羊","咬咬龟","暴噬龟","来电汪","逐电犬","小炭仔","大炭车","巨炭山","啃果虫","苹裹龙","丰蜜龙","沙包蛇","沙螺蟒","古月鸟","刺梭鱼","戽斗尖梭","电音婴","颤弦蝾螈","烧火蚣","焚焰蚣","拳拳蛸","八爪武师","来悲茶","怖思壶","迷布莉姆","提布莉姆","布莉姆温","捣蛋小妖","诈唬魔","长毛巨魔","堵拦熊","喵头目","魔灵珊瑚","葱游兵","踏冰人偶","迭失板","小仙奶","霜奶仙","列阵兵","啪嚓海胆","雪吞虫","雪绒蛾","巨石丁","冰砌鹅","爱管侍","莫鲁贝可","铜象","大王铜象","雷鸟龙","雷鸟海兽","鳃鱼龙","鳃鱼海兽","铝钢龙","多龙梅西亚","多龙奇","多龙巴鲁托","苍响","藏玛然特","无极汰那","熊徒弟","武道熊师","萨戮德","雷吉艾勒奇","雷吉铎拉戈","雪暴马","灵幽马","蕾冠王","诡角鹿","劈斧螳螂","月月熊","幽尾玄鱼","大狃拉","万针鱼","眷恋云","新叶喵","蒂蕾喵","魔幻假面喵","呆火鳄","炙烫鳄","骨纹巨声鳄","润水鸭","涌跃鸭","狂欢浪舞鸭","爱吃豚","飘香豚","团珠蛛","操陷蛛","豆蟋蟀","烈腿蝗","布拨","布土拨","巴布土拨","一对鼠","一家鼠","狗仔包","麻花犬","迷你芙","奥利纽","奥利瓦","怒鹦哥","盐石宝","盐石垒","盐石巨灵","炭小侍","红莲铠骑","苍炎刃鬼","光蚪仔","电肚蛙","电海燕","大电海燕","偶叫獒","獒教父","滋汁鼹","涂标客","纳噬草","怖纳噬草","原野水母","陆地水母","毛崖蟹","热辣娃","狠辣椒","虫滚泥","虫甲圣","飘飘雏","超能艳鸵","小锻匠","巧锻匠","巨锻匠","海地鼠","三海地鼠","下石鸟","波普海豚","海豚侠","噗隆隆","普隆隆姆","摩托蜥","拖拖蚓","晶光芽","晶光花","墓仔狗","墓扬犬","缠红鹤","走鲸","浩大鲸","轻身鳕","吃吼霸","米立龙","弃世猴","土王","奇麒麟","土龙节节","仆刀将军","雄伟牙","吼叫尾","猛恶菇","振翼发","爬地翅","沙铁皮","铁辙迹","铁包袱","铁臂膀","铁脖颈","铁毒蛾","铁荆棘","凉脊龙","冻脊龙","戟脊龙","索财灵","赛富豪","古简蜗","古剑豹","古鼎鹿","古玉鱼","轰鸣月","铁武者","故勒顿","密勒顿","波荡水","铁斑叶","裹蜜虫","斯魔茶","来悲粗茶","够赞狗","愿增猿","吉雉鸡","厄诡椪","铝钢桥龙","蜜集大蛇","破空焰","猛雷鼓","铁磐岩","铁头壳","太乐巴戈斯","桃歹郎"];
    // 遭遇层键 → 显示名
    var ENC_LAYER_CN = {
        base: '基础（全天）', morning: '早晨', day: '白天', night: '夜晚',
        rain: '下雨', storm: '暴风雨', sun: '晴天', fog: '雾', snow: '雪', blizzard: '暴风雪',
        gale: '强风', sand: '沙暴', ash: '火山灰',
        spring: '春', summer: '夏', autumn: '秋', winter: '冬'
    };

    // ---------------------------------------------------------------- 状态存取

    function loadState() {
        var out = {};
        for (var k in DEFAULTS) out[k] = DEFAULTS[k];
        out.ugRaw = makeUgRaw();
        out.bossGem = {};
        out.encOv = {};
        out.encSpOv = {};
        out.encOn = false;
        out.encLoc = '';
        out.encLayer = 'base';
        out.slotOn = false;
        out.slotTarget = SLOT_DEFAULT_TARGET.slice();
        out.predFold = { main: true, boss: true, wild: true, spot: true, special: true };
        try {
            var raw = localStorage.getItem(STORE_KEY);
            if (raw) {
                var o = JSON.parse(raw) || {};
                if (typeof o.capOn === 'boolean') out.capOn = o.capOn;
                else if (typeof o.on === 'boolean') out.capOn = o.on; // 兼容旧版
                if (typeof o.xpOn === 'boolean') out.xpOn = o.xpOn;
                if (typeof o.dropOn === 'boolean') out.dropOn = o.dropOn;
                if (typeof o.fixedOn === 'boolean') out.fixedOn = o.fixedOn;
                STATE_KEYS.forEach(function (k) { out[k] = num(o[k], DEFAULTS[k]); });
                out.shinyDen = out.shinyDen >= 1 ? Math.min(1e9, out.shinyDen) : DEFAULTS.shinyDen;
                out.ugBand = ugBandOf(o.ugBand == null ? DEFAULTS.ugBand : o.ugBand);
                if (o.predFold && typeof o.predFold === 'object') {
                    ['main', 'boss', 'wild', 'spot', 'special'].forEach(function (k) {
                        if (typeof o.predFold[k] === 'boolean') out.predFold[k] = o.predFold[k];
                    });
                }

                // 地下通道权重：新版 ugRaw 直接存各层绝对权重覆盖；旧版保存的是倍率，先暂存待换算
                if (Array.isArray(o.ugRaw)) {
                    for (var rb = 0; rb < UG_BAND_COUNT; rb++) {
                        var srcR = o.ugRaw[rb];
                        if (!srcR || typeof srcR !== 'object') continue;
                        UG_ITEMS.forEach(function (it) {
                            if (!Object.prototype.hasOwnProperty.call(srcR, it.id)) return;
                            var rv = srcR[it.id];
                            if (typeof rv === 'number' && isFinite(rv) && rv >= 0) {
                                out.ugRaw[rb][it.id] = Math.min(1e9, rv);
                            }
                        });
                    }
                } else {
                    // 旧版单倍率（ugW）或 geodeWMult → 各层倍率；ugWB 为按层倍率
                    var legacy = null;
                    if (o.ugW && typeof o.ugW === 'object') {
                        legacy = {};
                        UG_ITEMS.forEach(function (it) {
                            if (o.ugW[it.id] != null) legacy[it.id] = Math.max(0, num(o.ugW[it.id], 1));
                        });
                    } else if (typeof o.geodeWMult === 'number' && o.geodeWMult >= 0) {
                        legacy = {};
                        ['geode0', 'geode1', 'geode2', 'geode3', 'geode4'].forEach(function (id) { legacy[id] = o.geodeWMult; });
                    }
                    var oldRows = null;
                    for (var b = 0; b < UG_BAND_COUNT; b++) {
                        var src = (Array.isArray(o.ugWB) && o.ugWB[b] && typeof o.ugWB[b] === 'object') ? o.ugWB[b] : legacy;
                        if (!src) continue;
                        var row = {};
                        UG_ITEMS.forEach(function (it) {
                            if (src[it.id] != null) row[it.id] = Math.max(0, num(src[it.id], 1));
                        });
                        if (Object.keys(row).length) {
                            if (!oldRows) oldRows = [];
                            oldRows[b] = row;
                        }
                    }
                    if (oldRows) out.ugOldMult = oldRows;
                }
                // 章节 Boss 单独 gem 覆盖：number(0~100%) / null(跟随全局) / 缺省(保持原版)
                if (o.bossGem && typeof o.bossGem === 'object') {
                    BOSS_GEMS.forEach(function (bg) {
                        if (!Object.prototype.hasOwnProperty.call(o.bossGem, bg.key)) return;
                        var v = o.bossGem[bg.key];
                        if (v === null) out.bossGem[bg.key] = null;
                        else if (typeof v === 'number' && isFinite(v)) out.bossGem[bg.key] = Math.max(0, Math.min(100, v));
                    });
                }
                // 游戏城 · 老虎机指定结果
                if (typeof o.slotOn === 'boolean') out.slotOn = o.slotOn;
                if (o.slotTarget) out.slotTarget = slotNormTarget(o.slotTarget);
                // 游戏城 · 弹珠台奖池进度直接达标
                if (typeof o.pachiFillOn === 'boolean') out.pachiFillOn = o.pachiFillOn;
                // 游戏城 · 推币机天空奖概率（每个参数 0–100，越界夹紧，非法值回退默认）
                if (typeof o.pushOn === 'boolean') out.pushOn = o.pushOn;
                PUSH_PCT_KEYS.forEach(function (k) {
                    if (!Object.prototype.hasOwnProperty.call(o, k)) return;
                    var pv = typeof o[k] === 'number' ? o[k] : parseFloat(o[k]);
                    if (!isFinite(pv)) return;
                    out[k] = Math.max(0, Math.min(100, pv));
                });
                if (typeof o.pushMegaPityOn === 'boolean') out.pushMegaPityOn = o.pushMegaPityOn;
                // 野生遭遇（HABITATS）状态与覆盖值
                if (typeof o.encOn === 'boolean') out.encOn = o.encOn;
                if (typeof o.shinyOn === 'boolean') out.shinyOn = o.shinyOn;
                if (typeof o.tradeDupOn === 'boolean') out.tradeDupOn = o.tradeDupOn;
                if (typeof o.encLoc === 'string') out.encLoc = o.encLoc;
                if (typeof o.encLayer === 'string' && o.encLayer) out.encLayer = o.encLayer;
                // 定点循环
                if (typeof o.farmOn === 'boolean') out.farmOn = o.farmOn;
                if (typeof o.farmCh === 'number' && isFinite(o.farmCh)) out.farmCh = Math.max(-1, Math.min(9999, Math.floor(o.farmCh)));
                if (typeof o.farmLoc === 'string') out.farmLoc = o.farmLoc;
                if (typeof o.farmHeal === 'boolean') out.farmHeal = o.farmHeal;
                if (typeof o.farmSpotForce === 'boolean') out.farmSpotForce = o.farmSpotForce;
                if (typeof o.farmStaticForce === 'boolean') out.farmStaticForce = o.farmStaticForce;
                // 口味
                if (typeof o.tasteOn === 'boolean') out.tasteOn = o.tasteOn;
                if (TASTE_STATS.indexOf(o.tasteLike) >= 0) out.tasteLike = o.tasteLike;
                if (o.tasteHate === '' || TASTE_STATS.indexOf(o.tasteHate) >= 0) out.tasteHate = o.tasteHate;
                if (typeof o.tasteBoostOn === 'boolean') out.tasteBoostOn = o.tasteBoostOn;
                if (!(num(out.tasteBoostGain, 0) > 0)) out.tasteBoostGain = DEFAULTS.tasteBoostGain;
                // 孵蛋
                if (typeof o.hatchOn === 'boolean') out.hatchOn = o.hatchOn;
                // 配队推荐：模式 / 档位 / 策略 / 参考章节
                if (typeof o.recMode === 'string' && REC_MODES && Object.prototype.hasOwnProperty.call(REC_MODES, o.recMode)) out.recMode = o.recMode;
                if (o.recTier === 'f2p' || o.recTier === 'luxury') out.recTier = o.recTier;
                if (o.recStrategy === 'stable' || o.recStrategy === 'speed') out.recStrategy = o.recStrategy;
                if (typeof o.recChapter === 'number' && isFinite(o.recChapter)) out.recChapter = o.recChapter >= 0 ? Math.floor(o.recChapter) : -1;
                if (typeof o.recAllowRankUp === 'boolean') out.recAllowRankUp = o.recAllowRankUp;
                if (typeof o.recAllowLvUp === 'boolean') out.recAllowLvUp = o.recAllowLvUp;
                if (o.recMegaOff && typeof o.recMegaOff === 'object') {
                    var recMo = {};
                    Object.keys(o.recMegaOff).forEach(function (k) {
                        if (o.recMegaOff[k]) recMo[String(k)] = 1;
                    });
                    out.recMegaOff = recMo;
                }
                if (o.rec && typeof o.rec === 'object') {
                    var recPrev = Object.assign({}, o.rec);
                    // v1.25 一次性迁移：旧版默认把目标/属性写死（超级超梦X / 龙 / 多池混合 / 随机日均值 / 卡比兽 #143 / 攻击口味），
                    // 导致即使已读到今日真实数据，界面仍按旧手动值计算；迁移后默认全部改为「自动」。
                    if (!(o.recVer >= REC_OPT_MIGRATE)) {
                        if (recPrev.candyType === 'dragon') recPrev.candyType = 'auto';
                        if (recPrev.candyDay === 'random') recPrev.candyDay = 'current';
                        if (recPrev.candyProgress === 'mixed') recPrev.candyProgress = 'auto';
                        if (recPrev.blocBoss == null || String(recPrev.blocBoss) === '143') recPrev.blocBoss = 'auto';
                        if (recPrev.blocTaste === 'atk' || recPrev.blocTaste === 'spe') recPrev.blocTaste = 'auto';
                        if (recPrev.megaZoneKey == null || recPrev.megaZoneKey === '71501:71501' || recPrev.megaZoneKey === '71501') {
                            recPrev.megaZoneKey = 'auto';
                            recPrev.megaTier = 'auto';
                        } else if (recPrev.megaTier == null || recPrev.megaTier === 1 || recPrev.megaTier === '1') {
                            recPrev.megaTier = 'auto';
                        }
                    }
                    out.rec = recSanitizeOpts(recPrev);
                }
                out.recVer = REC_OPT_MIGRATE;
                CASTFORM_FLAGS.forEach(function (cf) {
                    if (typeof o[cf.key] === 'boolean') out[cf.key] = o[cf.key];
                });
                if (typeof o.farmHealEvery === 'number' && isFinite(o.farmHealEvery)) {
                    out.farmHealEvery = Math.max(1, Math.min(9999, Math.round(o.farmHealEvery)));
                }
                if (o.encOv && typeof o.encOv === 'object') {
                    Object.keys(o.encOv).forEach(function (loc) {
                        var srcLoc = o.encOv[loc];
                        if (!srcLoc || typeof srcLoc !== 'object') return;
                        Object.keys(srcLoc).forEach(function (lk) {
                            var srcL = srcLoc[lk];
                            if (!srcL || typeof srcL !== 'object') return;
                            var dst = null;
                            Object.keys(srcL).forEach(function (sp) {
                                if (!/^\d+$/.test(sp)) return;
                                var v = srcL[sp];
                                if (typeof v !== 'number' || !isFinite(v) || v < 0) return;
                                if (!dst) dst = {};
                                dst[sp] = Math.min(1e9, v);
                            });
                            if (dst) {
                                if (!out.encOv[loc]) out.encOv[loc] = {};
                                out.encOv[loc][lk] = dst;
                            }
                        });
                    });
                }
                if (o.encSpOv && typeof o.encSpOv === 'object') {
                    Object.keys(o.encSpOv).forEach(function (k) {
                        var v = o.encSpOv[k];
                        if (typeof v === 'number' && isFinite(v) && v >= 0 && v < 1) out.encSpOv[k] = v;
                    });
                }
            }
        } catch (e) { /* ignore */ }
        return out;
    }

    function saveState() {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(state));
        } catch (e) { /* ignore */ }
    }

    function num(v, fallback) {
        var n = typeof v === 'number' ? v : parseFloat(v);
        return isFinite(n) ? n : fallback;
    }

    // 必须为正数（XP_WINS_PER_LEVEL / XP_SCALE）
    function positive(v, fallback) {
        var n = num(v, fallback);
        return n > 0 ? n : fallback;
    }

    function clamp01(v) {
        return Math.max(0, Math.min(1, v));
    }

    function hasAll(obj, keys) {
        for (var i = 0; i < keys.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(obj, keys[i])) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------- 冻结钩子

    var origFreeze = Object.freeze;
    Object.freeze = function freeze(obj) {
        try {
            if (obj && typeof obj === 'object') {
                // CONFIG 及其子对象：跳过冻结，保留可写
                if (cfg && cfgTree && cfgTree.has(obj)) return obj;
                // HABITATS 及其所有层对象：跳过冻结，保留可写
                if (habTree && habTree.has(obj)) return obj;

                if (!cfg && !Array.isArray(obj) && hasAll(obj, CAP_KEYS)) {
                    captureConfig(obj);
                    return obj;
                }

                // 按结构识别 HABITATS（键含 "|" 且值是含 base 的对象）
                if (!habMod && isHabitatMap(obj)) {
                    captureHabitats(obj);
                    return obj;
                }

                // __seal() 的模块表：{ CONFIG, Mega, Underground, ... }
                if (!megaMod && obj.CONFIG && obj.Mega && obj.Mega.DROPS && obj.Mega.spot && obj.Underground) {
                    captureSeal(obj);
                }
            }
        } catch (e) { /* ignore */ }
        return origFreeze(obj);
    };

    // 游戏 __seal 内用 Nu() 把模块的每个方法都改成只读 getter（configurable:false, 赋值只会打印 locked），
    // Adventure.step 也会被锁死，导致无法包装。钩住 Object.defineProperty：识别 Adventure 模块后
    // 跳过对 step 的锁定，保留原始可写函数，farmInstall() 才能接管。
    var origDefineProperty = Object.defineProperty;
    function isAdventureModule(o) {
        try {
            return !!(o && typeof o === 'object' && typeof o.step === 'function' &&
                typeof o.setChapter === 'function' && ('state' in o) &&
                (typeof o.buildChapter === 'function' || typeof o.build === 'function'));
        } catch (e) { return false; }
    }
    function isTastesModule(o) {
        try {
            return !!(o && typeof o === 'object' && Array.isArray(o.ORDER) && o.FLAVOR &&
                typeof o.FLAVOR === 'object' && o.ITEM && typeof o.draw === 'function' &&
                typeof o.feed === 'function' && typeof o.valid === 'function');
        } catch (e) { return false; }
    }
    // EventTeam 模块（open / bind / strip / mini）：跳过 Nu() 对 open 的只读锁定，捕获后包装 open 以拿到当前队伍 key
    function isEventTeamModule(o) {
        try {
            return !!(o && typeof o === 'object' && typeof o.open === 'function' && typeof o.bind === 'function' &&
                typeof o.strip === 'function' && typeof o.mini === 'function');
        } catch (e) { return false; }
    }
    // Game 模块（固定随机源 fixedRoll 所在；老虎机结果 ks() 通过 Z.fixedRoll("slot", key, reel) 取停轮下标）
    function isGameModule(o) {
        try {
            return !!(o && typeof o === 'object' && typeof o.fixedRoll === 'function' &&
                typeof o.coinIn === 'function' && typeof o.spend === 'function' &&
                typeof o.itemCount === 'function' && typeof o.shopRegion === 'function');
        } catch (e) { return false; }
    }
    // Mega 模块（found / give / dropChance / DROPS 所在；推币机超级石异色判定经 Mega.give）
    function isMegaModule(o) {
        try {
            return !!(o && typeof o === 'object' && typeof o.give === 'function' &&
                typeof o.found === 'function' && typeof o.dropChance === 'function' &&
                Array.isArray(o.DROPS));
        } catch (e) { return false; }
    }
    Object.defineProperty = function defineProperty(obj, prop, desc) {
        try {
            // 游戏锁定函数有两种写法：
            //   旧版：{ get: fn, set: fn, configurable: false }（只读 getter）
            //   2026-12-27 新版：{ writable: false, configurable: false }（改写原属性为只读）
            // 对下列需要包装的方法，跳过锁定，保留可写以供接管。
            var lockDesc = !!(desc && typeof desc === 'object' && !('value' in desc) &&
                ((typeof desc.get === 'function' && typeof desc.set === 'function') ||
                    (!('get' in desc) && !('set' in desc) && desc.writable === false && desc.configurable === false)));
            if (lockDesc &&
                ((prop === 'step' && isAdventureModule(obj)) ||
                 (prop === 'draw' && isTastesModule(obj)) ||
                 (prop === 'feed' && isTastesModule(obj)) ||
                 (prop === 'open' && isEventTeamModule(obj)) || (prop === 'fixedRoll' && isGameModule(obj)) ||
                 (prop === 'coinOut' && isGameModule(obj)) || (prop === 'give' && isMegaModule(obj)) ||
                 (prop === 'found' && isMegaModule(obj)))) {
                return obj;
            }
        } catch (e) { /* ignore */ }
        return origDefineProperty(obj, prop, desc);
    };

    function collectTree(root, set) {
        try {
            var stack = [root];
            while (stack.length) {
                var o = stack.pop();
                if (!o || typeof o !== 'object' || set.has(o)) continue;
                set.add(o);
                var keys = Object.keys(o);
                for (var i = 0; i < keys.length; i++) {
                    var v = o[keys[i]];
                    if (v && typeof v === 'object') stack.push(v);
                }
            }
        } catch (e) { /* ignore */ }
    }

    function captureConfig(obj) {
        cfg = obj;
        base = {};
        CAP_KEYS.concat(XP_KEYS).forEach(function (k) { base[k] = obj[k]; });

        // 其它捕捉渠道原始值
        if (obj.ROAMING && typeof obj.ROAMING.CATCH === 'number') base.roamCatch = obj.ROAMING.CATCH;
        if (obj.WORLDBOSS && typeof obj.WORLDBOSS.CATCH === 'number') base.worldCatch = obj.WORLDBOSS.CATCH;
        if (obj.RAID) {
            if (typeof obj.RAID.CATCH === 'number') base.raidCatch = obj.RAID.CATCH;
            if (typeof obj.RAID.PITY === 'number') base.raidPity = obj.RAID.PITY;
        }
        if (obj.ELITE && obj.ELITE.CHROMA && typeof obj.ELITE.CHROMA.CATCH === 'number') base.chromaCatch = obj.ELITE.CHROMA.CATCH;
        // 野生异色（闪光）基础概率
        if (typeof obj.SHINY_RATE === 'number') base.shinyRate = obj.SHINY_RATE;

        // 掉落相关原始值
        if (obj.MEGA_STONES && typeof obj.MEGA_STONES.RATE === 'number') {
            base.megaStonesRate = obj.MEGA_STONES.RATE;
        }
        if (obj.MEGA_CHAPTER) {
            if (typeof obj.MEGA_CHAPTER.GEM === 'number') base.megaChapterGem = obj.MEGA_CHAPTER.GEM;
            if (typeof obj.MEGA_CHAPTER.SHINY === 'number') base.megaChapterShiny = obj.MEGA_CHAPTER.SHINY;
        }
        // 地下通道掉落原始值（UNDERGROUND.LOOT）
        base.lootItems = [];
        var loot = obj.UNDERGROUND && obj.UNDERGROUND.LOOT;
        if (loot) {
            if (typeof loot.LOOT_MULT === 'number') base.ugLootMult = loot.LOOT_MULT;
            if (typeof loot.WALL_ROLLS === 'number') base.ugWallRolls = loot.WALL_ROLLS;
            if (typeof loot.GUARD_ROLLS === 'number') base.ugGuardRolls = loot.GUARD_ROLLS;
            if (Array.isArray(loot.ITEMS)) {
                loot.ITEMS.forEach(function (it) {
                    if (it && typeof it.id === 'string' && Array.isArray(it.w)) {
                        base.lootItems.push({ id: it.id, item: it, orig: it.w.slice() });
                    }
                });
            }
        }

        cfgTree = new WeakSet();
        collectTree(obj, cfgTree);
        setTimeout(onCaptured, 0);
    }

    // 结构识别 HABITATS：含多个 "xxx|xxx" 键，且对应值是带 base 普通对象的对象
    function isHabitatMap(obj) {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.isFrozen(obj)) return false;
        var keys;
        try { keys = Object.keys(obj); } catch (e) { return false; }
        if (keys.length < 3) return false;
        var hits = 0;
        for (var i = 0; i < keys.length; i++) {
            if (String(keys[i]).indexOf('|') < 0) continue;
            var v = obj[keys[i]];
            if (v && typeof v === 'object' && !Array.isArray(v) && v.base &&
                typeof v.base === 'object' && !Array.isArray(v.base)) {
                hits++;
                if (hits >= 3) return true;
            }
        }
        return false;
    }

    function captureHabitats(obj) {
        habMod = obj;
        habOrig = {};
        try {
            Object.keys(obj).forEach(function (locKey) {
                var loc = obj[locKey];
                if (!loc || typeof loc !== 'object' || Array.isArray(loc)) return;
                var layers = {};
                Object.keys(loc).forEach(function (lk) {
                    if (lk === 'lv' || lk === 'allow') return; // lv 为等级偏移，不是权重表
                    var lv = loc[lk];
                    if (!lv || typeof lv !== 'object' || Array.isArray(lv)) return;
                    var copy = {}, ok = true;
                    Object.keys(lv).forEach(function (sp) {
                        if (!/^\d+$/.test(sp) || typeof lv[sp] !== 'number' || !isFinite(lv[sp])) { ok = false; return; }
                        copy[sp] = lv[sp];
                    });
                    if (ok) layers[lk] = copy;
                });
                habOrig[locKey] = layers;
            });
        } catch (e) { /* ignore */ }
        habTree = new WeakSet();
        collectTree(obj, habTree);
        setTimeout(function () {
            syncInputs(); apply();
        }, 0);
    }

    function captureSeal(obj) {
        try {
            sealMod = obj;
            try { recEmbedHookEventTeam(obj); } catch (eHk) { /* ignore */ }
            try { recEmbedStartWatch(); } catch (eWt) { /* ignore */ }
            try { tradeDupInstall(); } catch (eTd) { /* ignore */ }
            megaMod = obj.Mega;
            tasteMod = obj.TASTES || null;
            if (Array.isArray(megaMod.DROPS)) {
                baseDropRates = megaMod.DROPS.map(function (d) {
                    return Number(d && d.rate);
                });
            }
            // 章节 Boss 列表：记录每项原始 gem 字段（缺省 = 跟随全局 MEGA_CHAPTER.GEM）
            megaChaptersMod = obj.MegaChapters || null;
            if (megaChaptersMod && Array.isArray(megaChaptersMod.RAIDS)) {
                bossOrig = {};
                megaChaptersMod.RAIDS.forEach(function (b) {
                    if (b && typeof b.key === 'string') {
                        bossOrig[b.key] = {
                            has: Object.prototype.hasOwnProperty.call(b, 'gem'),
                            gem: b.gem
                        };
                    }
                });
            }
        } catch (e) { /* ignore */ }
        try { farmInstall(); } catch (e) { /* ignore */ }
        try { tasteInstall(); } catch (e) { /* ignore */ }
        try { slotInstall(); } catch (e) { /* ignore */ }
        try { pachiInstall(); } catch (e) { /* ignore */ }
        try { pushInstall(); } catch (e) { /* ignore */ }
        try { pushMegaInstall(); } catch (e) { /* ignore */ }
        try { pushMegaFoundInstall(); } catch (e) { /* ignore */ }
        setTimeout(function () { syncInputs(); apply(); }, 0);
    }

    // ---------------------------------------------------------------- 应用修改

    function encValidWeight(v) {
        return typeof v === 'number' && isFinite(v) && v >= 0;
    }

    // ---- 稀有出现：每日稀有 / 甜甜蜜树 / 区域额外（CONFIG.DAILY_SPOTS / ZONE_EXTRAS）----
    // 丑丑鱼等不写入普通分布表 HABITATS，而由游戏合成野怪池时按条目额外注入：
    //   extra = 基础总权重 × share / (1 - share)，整组最终占＜总池＞的 share；组内按 pool 权重分摊。
    // 这里以「每只稀有宝可梦在遭遇池中的最终占比」为独立配置：
    //   share = 组内各物种目标占比之和；pool 权重按各自目标占比归一化。
    //   因此调整某一只只改它自己的占比，组内其他稀有宝可梦占比不变，普通宝可梦按比例缩放剩余部分。
    //   条件形态（when 层，如晴天樱花儿）按 p = S*q/(1+S*q) 反推 q = p/(S*(1-p)) 写入对应层权重。
    var encSpecialOrig = {};

    function encSpecialKey(e, i) {
        if (e.honey) return 'd' + i + ':honey';
        if (e.id != null) return 'd' + i + ':' + e.id;
        if (e.pool && typeof e.pool === 'object') {
            return 'd' + i + ':' + Object.keys(e.pool).map(Number).sort(function (a, b) { return a - b; }).join('-');
        }
        return '';
    }

    function encSpecialSnapshot(key, e) {
        if (Object.prototype.hasOwnProperty.call(encSpecialOrig, key)) return encSpecialOrig[key];
        var pool = {}, poolW = 0, hasPool = false, singleId = 0;
        if (e.pool && typeof e.pool === 'object' && !Array.isArray(e.pool)) {
            hasPool = true;
            Object.keys(e.pool).forEach(function (k) {
                var id = Number(k), w = Number(e.pool[k]);
                if (!(id > 0) || !isFinite(id)) return;
                if (!(w >= 0) || !isFinite(w)) w = 0;
                pool[String(id)] = (pool[String(id)] || 0) + w;
                poolW += w;
            });
        } else if (e.id != null && Number(e.id) > 0) {
            singleId = Number(e.id);
            pool[String(singleId)] = 1;
            poolW = 1;
        }
        var when = {};
        if (e.when && typeof e.when === 'object' && !Array.isArray(e.when)) {
            Object.keys(e.when).forEach(function (layer) {
                var obj = e.when[layer];
                if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
                var cp = {};
                Object.keys(obj).forEach(function (k) {
                    var id = Number(k), w = Number(obj[k]);
                    if (id > 0 && isFinite(id) && isFinite(w) && w >= 0) cp[String(id)] = w;
                });
                if (Object.keys(cp).length) when[layer] = cp;
            });
        }
        var sh = Number(e.share);
        if (!isFinite(sh) || sh < 0 || sh >= 1) sh = 0;
        var orig = { share: sh, pool: pool, poolW: poolW, hasPool: hasPool, singleId: singleId, when: when };
        encSpecialOrig[key] = orig;
        return orig;
    }

    function encSpecialMembers(key, orig) {
        var out = [];
        Object.keys(orig.pool).forEach(function (sp) {
            var id = Number(sp), w = orig.pool[sp];
            var p = orig.poolW > 0 ? orig.share * w / orig.poolW : 0;
            out.push({ id: id, kind: 'pool', layer: '', weight: w, origP: p, key: key + '|p:' + id });
        });
        Object.keys(orig.when).forEach(function (layer) {
            Object.keys(orig.when[layer]).forEach(function (sp) {
                var id = Number(sp), k = orig.when[layer][sp];
                var q = orig.poolW > 0 ? k / orig.poolW : 0;
                var x = orig.share * q;
                var p = x > 0 ? x / (1 + x) : 0;
                out.push({ id: id, kind: 'when', layer: layer, weight: k, origP: p, key: key + '|w:' + layer + ':' + id });
            });
        });
        return out;
    }

    function encSpecialEntries() {
        var config = cfg || (sealMod && sealMod.CONFIG) || null;
        if (!config) return [];
        var out = [];
        function add(kind, key, entry, zones, label) {
            if (!entry || typeof entry !== 'object' || !key) return;
            var orig = encSpecialSnapshot(key, entry);
            var members = encSpecialMembers(key, orig);
            if (!members.length) return;
            var ids = [];
            members.forEach(function (m) { if (ids.indexOf(m.id) < 0) ids.push(m.id); });
            out.push({
                kind: kind, key: key, entry: entry, zones: zones.slice(),
                ids: ids, members: members, orig: orig, label: label
            });
        }
        if (Array.isArray(config.DAILY_SPOTS)) {
            config.DAILY_SPOTS.forEach(function (e, i) {
                if (!e || typeof e !== 'object') return;
                add(e.honey ? 'honey' : 'daily', encSpecialKey(e, i), e,
                    Array.isArray(e.zones) ? e.zones : [], e.honey ? '甜甜蜜树' : '每日稀有');
            });
        }
        if (config.ZONE_EXTRAS && typeof config.ZONE_EXTRAS === 'object') {
            Object.keys(config.ZONE_EXTRAS).forEach(function (z) {
                add('extra', 'z:' + z, config.ZONE_EXTRAS[z], [z], '区域额外');
            });
        }
        return out;
    }

    function encLegacyShare(it) {
        var map = state.encSpOv;
        if (!map || typeof map !== 'object' || !Object.prototype.hasOwnProperty.call(map, it.key)) return null;
        var v = map[it.key];
        return (typeof v === 'number' && isFinite(v) && v >= 0 && v < 1) ? v : null;
    }

    function encLegacyProb(it, m, share) {
        if (m.kind === 'pool') return it.orig.poolW > 0 ? share * m.weight / it.orig.poolW : 0;
        var q = it.orig.poolW > 0 ? m.weight / it.orig.poolW : 0;
        var x = share * q;
        return x > 0 ? x / (1 + x) : 0;
    }

    function encMemberHasOv(m) {
        var map = state.encSpOv;
        if (!map || typeof map !== 'object') return false;
        if (!Object.prototype.hasOwnProperty.call(map, m.key)) return false;
        var v = map[m.key];
        return typeof v === 'number' && isFinite(v) && v >= 0 && v < 1;
    }

    // 当前生效目标（仅开关启用时读覆盖；关闭时返回原版占比）
    function encMemberEffP(it, m) {
        var map = state.encSpOv;
        if (map && typeof map === 'object' && Object.prototype.hasOwnProperty.call(map, m.key)) {
            var v = map[m.key];
            if (typeof v === 'number' && isFinite(v) && v >= 0 && v < 1) return v;
        }
        var lg = encLegacyShare(it);
        if (lg != null) return encLegacyProb(it, m, lg);
        return m.origP;
    }

    function encRoundNum(v) {
        return Math.round(v * 1e9) / 1e9;
    }

    function encRestoreSpecial(it) {
        var e = it.entry, o = it.orig;
        try { e.share = o.share; } catch (err) { /* ignore */ }
        if (o.hasPool && e.pool && typeof e.pool === 'object') {
            Object.keys(o.pool).forEach(function (k) {
                try { e.pool[k] = o.pool[k]; } catch (err) { /* ignore */ }
            });
        }
        if (e.when && typeof e.when === 'object') {
            Object.keys(o.when).forEach(function (layer) {
                if (!e.when[layer] || typeof e.when[layer] !== 'object') return;
                Object.keys(o.when[layer]).forEach(function (k) {
                    try { e.when[layer][k] = o.when[layer][k]; } catch (err) { /* ignore */ }
                });
            });
        }
    }

    function encApplySpecialOne(it, on) {
        var e = it.entry, o = it.orig;
        if (!on) { encRestoreSpecial(it); return; }
        var hasOv = encLegacyShare(it) != null;
        if (!hasOv) {
            for (var i = 0; i < it.members.length; i++) {
                if (encMemberHasOv(it.members[i])) { hasOv = true; break; }
            }
        }
        if (!hasOv) { encRestoreSpecial(it); return; }

        var poolP = {}, poolTotal = 0;
        it.members.forEach(function (m) {
            if (m.kind !== 'pool') return;
            var p = encMemberEffP(it, m);
            if (!(p >= 0) || !isFinite(p)) p = 0;
            poolP[m.id] = p;
            poolTotal += p;
        });
        if (poolTotal > 0.9999) {
            var sc = 0.9999 / poolTotal;
            Object.keys(poolP).forEach(function (id) { poolP[id] *= sc; });
            poolTotal = 0.9999;
        }
        if (o.hasPool && e.pool && typeof e.pool === 'object') {
            var baseW = o.poolW > 0 ? o.poolW : 1;
            Object.keys(o.pool).forEach(function (sp) {
                var p = poolP[sp] || 0;
                var w = poolTotal > 0 ? encRoundNum(p / poolTotal * baseW) : o.pool[sp];
                try { e.pool[sp] = w; } catch (err) { /* ignore */ }
            });
        }
        try { e.share = encRoundNum(poolTotal); } catch (err) { /* ignore */ }

        it.members.forEach(function (m) {
            if (m.kind !== 'when') return;
            var p = encMemberEffP(it, m);
            if (!(p >= 0) || !(p < 1) || !isFinite(p)) p = 0;
            var q = 0;
            if (poolTotal > 0 && p > 0) q = p / (poolTotal * (1 - p));
            var baseW2 = o.poolW > 0 ? o.poolW : 1;
            if (e.when && e.when[m.layer] && typeof e.when[m.layer] === 'object') {
                try { e.when[m.layer][m.id] = encRoundNum(q * baseW2); } catch (err) { /* ignore */ }
            }
        });
    }

    // 把 state.encSpOv 的占比覆盖套到 CONFIG.DAILY_SPOTS / ZONE_EXTRAS；关闭开关 / 无覆盖时恢复原版
    function applyEncSpecial() {
        var list = encSpecialEntries();
        if (!list.length) return;
        var on = !!state.encOn;
        list.forEach(function (it) { encApplySpecialOne(it, on); });
    }

    // 旧版（整组 share）覆盖 → 逐物种占比覆盖，保持当时各物种的实际占比
    function encMigrateSpecial(it) {
        var map = state.encSpOv;
        if (!map || typeof map !== 'object') return;
        var lg = encLegacyShare(it);
        if (lg == null) { delete map[it.key]; return; }
        it.members.forEach(function (m) {
            var p = encRoundNum(encLegacyProb(it, m, lg));
            if (Math.abs(p - m.origP) < 1e-9) delete map[m.key];
            else map[m.key] = p;
        });
        delete map[it.key];
    }

    function encSetSpecial(rowKey, pct) {
        if (!isFinite(pct) || pct < 0 || pct >= 100) return false;
        var p = Math.round(pct * 100) / 10000;
        if (!(p >= 0) || p >= 1) return false;
        var list = encSpecialEntries();
        var it = null, m = null;
        list.forEach(function (item) {
            item.members.forEach(function (itemM) {
                if (itemM.key === rowKey) { it = item; m = itemM; }
            });
        });
        if (!it || !m) return false;
        encMigrateSpecial(it);
        if (!state.encSpOv || typeof state.encSpOv !== 'object') state.encSpOv = {};
        if (m.kind === 'pool') {
            var total = 0;
            it.members.forEach(function (x) {
                if (x.kind !== 'pool') return;
                total += x === m ? p : encMemberEffP(it, x);
            });
            if (!(total >= 0) || total > 0.9999 + 1e-9) return false;
            if (total <= 0) {
                for (var wi = 0; wi < it.members.length; wi++) {
                    if (it.members[wi].kind === 'when' && encMemberEffP(it, it.members[wi]) > 0) return false;
                }
            }
        } else {
            var poolTotal = 0;
            it.members.forEach(function (x) {
                if (x.kind === 'pool') poolTotal += encMemberEffP(it, x);
            });
            if (p > 0 && !(poolTotal > 0)) return false;
        }
        if (Math.abs(p - m.origP) < 1e-9) delete state.encSpOv[rowKey];
        else state.encSpOv[rowKey] = p;
        saveState();
        apply();
        return true;
    }

    function encPctNum(sh) {
        var n = Number(sh) * 100;
        if (!isFinite(n)) return '0';
        return String(Math.round(n * 10000) / 10000);
    }

    // 把 state.encOv（只存覆盖值）套到 HABITATS 各层；关闭开关 / 取消覆盖时恢复原值并清掉追加键
    function applyEncounters() {
        applyEncSpecial();
        if (!habMod || !habOrig) return;
        var on = !!state.encOn;
        var ovAll = (state.encOv && typeof state.encOv === 'object') ? state.encOv : {};
        Object.keys(habOrig).forEach(function (locKey) {
            var tgt = habMod[locKey];
            if (!tgt || typeof tgt !== 'object') return;
            var locOv = on && ovAll[locKey] && typeof ovAll[locKey] === 'object' ? ovAll[locKey] : null;
            var layers = habOrig[locKey];
            Object.keys(layers).forEach(function (lk) {
                var layerObj = tgt[lk];
                if (!layerObj || typeof layerObj !== 'object' || Array.isArray(layerObj)) return;
                var orig = layers[lk];
                var ov = locOv && locOv[lk] && typeof locOv[lk] === 'object' ? locOv[lk] : null;
                // 1) 原版键：有覆盖用覆盖值，否则恢复原值
                Object.keys(orig).forEach(function (sp) {
                    layerObj[sp] = (ov && Object.prototype.hasOwnProperty.call(ov, sp) && encValidWeight(ov[sp]))
                        ? ov[sp] : orig[sp];
                });
                // 2) 清掉以前追加的「本层原本没有」的物种键
                Object.keys(layerObj).forEach(function (sp) {
                    if (!Object.prototype.hasOwnProperty.call(orig, sp)) delete layerObj[sp];
                });
                // 3) 重新写入追加键（覆盖里、本层原本没有的物种）
                if (ov) {
                    Object.keys(ov).forEach(function (sp) {
                        if (Object.prototype.hasOwnProperty.call(orig, sp)) return;
                        if (!/^\d+$/.test(sp) || !encValidWeight(ov[sp])) return;
                        layerObj[sp] = ov[sp];
                    });
                }
            });
        });
    }

    // ---------------------------------------------------------------- 定点循环刷野生

    // 章节 / 野生地点的简体中文译名（官方译名，取自游戏内置简体中文语言包 I18N，与 52poke 百科一致）
    // 打包格式：条目以 | 分隔，每条为「原名=中文名」，首次使用时解析为 FARM_ZH。
    var FARM_ZH_PACK = [
        "Antre du Dragon=龙之洞|Après la Ligue=打败联盟后|Badge Balance=平衡徽章|Badge Basique=基础徽章|Badge Brume=雾徽章|Badge Cascade=蓝色徽章|Badge Chaleur=热量徽章|Badge Charbon=煤炭徽章|Badge Choc=冲击徽章|Badge Coléoptère=虫虫徽章|Badge Dynamo=发电徽章",
        "Badge Esprit=心灵徽章|Badge Essaim=昆虫徽章|Badge Fantôme=遗迹徽章|Badge Forêt=森林徽章|Badge Foudre=橙色徽章|Badge Glacier=冰河徽章|Badge Glaçon=冰河徽章|Badge Iceberg=冰山徽章|Badge Jet=喷射徽章|Badge Lever=升龙徽章|Badge Lutte=战斗徽章|Badge Marais=金色徽章",
        "Badge Mine=矿山徽章|Badge Minéral=钢铁徽章|Badge Mur=岩壁徽章|Badge Mythe=传说徽章|Badge Nymphe=妖精徽章|Badge Palustre=湿地徽章|Badge Pavé=铺石徽章|Badge Phare=灯塔徽章|Badge Plaine=平原徽章|Badge Pluie=雨滴徽章|Badge Plume=羽毛徽章|Badge Poing=拳头徽章",
        "Badge Prisme=彩虹徽章|Badge Psychisme=超能徽章|Badge Roche (Hoenn)=原石徽章|Badge Roche=灰色徽章|Badge Sismique=震动徽章|Badge Stalactite=冰柱徽章|Badge Tension=电压徽章|Badge Terre=绿色徽章|Badge Triple=三元徽章|Badge Volcan=深红徽章|Badge Volt=伏特徽章",
        "Badge Végétal=植物徽章|Badge Zéphyr=飞翼徽章|Badge Âme=粉红徽章|Badge Élytre=甲虫徽章|Baie Azur=蔚蓝湾|Baie Vaguelone=涟漪湾|Bois Clémenti=橙华森林|Bois aux Chênes=桐树林|Bois des Illusions=迷幻森林|Cave Connecterre=串连地洞|Caverne Fondmer=海底洞窟",
        "Caverne Gelée=冰结洞窟|Caves Jumelles=连接洞窟|Centrale=无人发电厂|Chemin Ardent=火焰小径|Chenal 220=220号水路|Chenal 223=223号水路|Chenal 226=226号水路|Chutes Météore=流星瀑布|Château Enfoui=古代城|Conseil 4 : Aaron=四天王：阿柳|Conseil 4 : Adrien=四天王：大叶",
        "Conseil 4 : Agatha=四天王：菊子|Conseil 4 : Aldo=四天王：希巴|Conseil 4 : Anis=四天王：婉龙|Conseil 4 : Aragon=四天王：源治|Conseil 4 : Clément=四天王：一树|Conseil 4 : Damien=四天王：花月|Conseil 4 : Dracéna=四天王：朵拉塞娜|Conseil 4 : Glacia=四天王：波妮",
        "Conseil 4 : Koga=四天王：阿桔|Conseil 4 : Kunz=四天王：连武|Conseil 4 : Lucio=四天王：悟松|Conseil 4 : Malva=四天王：帕琦拉|Conseil 4 : Marion=四天王：梨花|Conseil 4 : Narcisse=四天王：志米|Conseil 4 : Olga=四天王：科拿|Conseil 4 : Percila=四天王：嘉德丽雅",
        "Conseil 4 : Peter=四天王：阿渡|Conseil 4 : Pieris=四天王：越橘|Conseil 4 : Spectra=四天王：芙蓉|Conseil 4 : Terry=四天王：菊野|Conseil 4 : Thyméo=四天王：雁铠|Doublonville=满金市|Désert Délassant=荒野名胜区|Désert de la Route 111=111号道路沙漠",
        "Entrée de Charbourg=黑金闸口|Fonds marins=海底|Forêt Blanche=白森林|Forêt Vestigion=百代森林|Forêt d'Empoigne (est)=矢车森林（东）|Forêt d'Empoigne=矢车森林|Forêt de Jade=常青森林|Forêt de Neuvartault=白檀森林|Ghetis=魁奇思|Grand Marais=大湿地",
        "Grotte Coda (fond)=终结洞窟（深处）|Grotte Coda=终结洞窟|Grotte Cyclopéenne=巨人洞窟|Grotte Granite=石之洞窟|Grotte Miroitante=镜穴|Grotte Origine=觉醒祠堂|Grotte Parsemille=吹寄洞穴|Grotte Revêche=迷幻洞窟|Grotte Taupiqueur=地鼠洞穴|Grotte Tréfonds=浅滩洞穴",
        "Grotte Électrolithe=电气石洞穴|Grotte Étincelante=闪耀洞窟|Grotte=洞窟|Hangar Frigorifique=冷冻仓库|Hôtel Désolation=荒废酒店|Illumis=密阿雷市|Jardin Trophée=自豪的后院|La crise=危机|Lac Colère=愤怒之湖|Lac Courage asséché=干涸的立志湖|Lac Savoir=睿智湖",
        "Lac Vérité=心齐湖|Les Lacs=三座湖|Les Éoliennes=山谷发电厂|Manoir Pokémon=宝可梦屋|Maître de la Ligue=联盟冠军|Mine de Charbourg=黑金炭坑|Monde Distorsion=毁坏的世界|Mont Abrupt=严酷山|Mont Argenté=白银山|Mont Chimnée=烟囱山",
        "Mont Couronné (Route 211)=天冠山（211号道路）|Mont Couronné (Route 216)=天冠山（216号道路）|Mont Couronné enneigé=积雪的天冠山|Mont Couronné=天冠山|Mont Creuset=擂钵山|Mont Foré=罗斯山|Mont Mémoria=送神山|Mont Sélénite=月见山|Mozheim=风絮镇|New Lavandia=新紫堇",
        "Palais Chaydeuvre=巴尔法姆香殿|Palais de N=N的城堡|Parc Naturel=自然公园|Parc Safari=狩猎地带|Phare d'Oliville=浅葱灯塔|Piste Cyclable=自行车道|Planque Aqua=海洋队基地|Planque Magma=熔岩队基地|Pont Pépite=金球大桥|Pont Yoneuve=帆巴吊桥|Pont du Hameau=村庄桥",
        "Pré de Floraville=花苑花田|Puits Ramoloss=呆呆兽之井|QG Galaxie=银河队基地|Relifac-le-Haut=遥香市|Repaire Rocket B2=火箭队基地B2|Repaire Rocket=火箭队基地|Rivage de l'Île de Fer=钢铁岛海岸|Rive du Lac Courage=立志湖畔|Rive du Lac Savoir=睿智湖畔",
        "Roche-sur-Gliffe=古香镇|Romant-sous-Bois=香薰市|Route 101=101号道路|Route 104=104号道路|Route 109=109号道路|Route 10=10号道路|Route 110=110号道路|Route 112=112号道路|Route 113=113号道路|Route 114=114号道路|Route 116=116号道路|Route 117=117号道路",
        "Route 118=118号道路|Route 119=119号道路|Route 11=11号道路|Route 12-13=12-13号道路|Route 120=120号道路|Route 121=121号道路|Route 122=122号道路|Route 123=123号道路|Route 124=124号道路|Route 125=125号道路|Route 126=126号道路|Route 127=127号道路",
        "Route 128=128号道路|Route 12=12号道路|Route 13 (nord)=13号道路（北）|Route 13=13号道路|Route 14-15=14-15号道路|Route 14=14号道路|Route 15=15号道路|Route 16=16号道路|Route 17=17号道路|Route 18=18号道路|Route 19 (ouest)=19号道路（西）|Route 19=19号道路",
        "Route 1=1号道路|Route 201=201号道路|Route 202=202号道路|Route 203=203号道路|Route 204=204号道路|Route 205 (est)=205号道路（东）|Route 205 (sud)=205号道路（南）|Route 206=206号道路|Route 207=207号道路|Route 208=208号道路|Route 209=209号道路|Route 20=20号道路",
        "Route 210 (nord)=210号道路（北）|Route 210 (sud)=210号道路（南）|Route 211=211号道路|Route 212 (nord)=212号道路（北）|Route 212 (sud)=212号道路（南）|Route 213=213号道路|Route 214=214号道路|Route 215=215号道路|Route 216=216号道路|Route 217=217号道路",
        "Route 218=218号道路|Route 219=219号道路|Route 21=21号道路|Route 221=221号道路|Route 222=222号道路|Route 225=225号道路|Route 227=227号道路|Route 228=228号道路|Route 22=22号道路|Route 23=23号道路|Route 26=26号道路|Route 27=27号道路|Route 28=28号道路",
        "Route 29=29号道路|Route 2=2号道路|Route 3 (est)=3号道路（东）|Route 32=32号道路|Route 33=33号道路|Route 34=34号道路|Route 35=35号道路|Route 36=36号道路|Route 37=37号道路|Route 38=38号道路|Route 39=39号道路|Route 3=3号道路|Route 4 (nord)=4号道路（北）|Route 42=42号道路",
        "Route 43=43号道路|Route 44=44号道路|Route 4=4号道路|Route 5=5号道路|Route 6 (nord)=6号道路（北）|Route 6=6号道路|Route 7 (nord)=7号道路（北）|Route 7=7号道路|Route 8=8号道路|Route 9 (est)=9号道路（东）|Route 9=9号道路|Route Victoire (sommet)=冠军之路（山顶）",
        "Route Victoire=冠军之路|Route de Glace=冰之小径|Routes 102-103=102-103号道路|Routes 105-106=105-106号道路|Routes 107-108=107-108号道路|Routes 129-131=129-131号道路|Routes 132-134=132-134号道路|Routes 19-20=19-20号道路|Routes 30-31=30-31号道路",
        "Routes 40-41=40-41号道路|Routes 45-46=45-46号道路|Routes 7-8=7-8号道路|Ruines d'Alpha=阿露福遗迹|Ruines de Bonville=随意遗迹|Safari des Amis=朋友狩猎|Salle de glace=冰之间|Sentier Sinuroc=凹凸山道|Sommet du Mont Mémoria=送神山山顶|Sommet=山顶",
        "Source Adieu=送行之泉|Sous-sol=地下室|Square Paisible=互动广场|Team Flare=闪焰队|Tour Cendrée=烧焦塔|Tour Chétiflor=喇叭芽之塔|Tour Dragospire=龙螺旋之塔|Tour Mirage=幻影之塔|Tour Perdue=迷失塔|Tour Pokémon=宝可梦塔|Tour Radio=广播塔|Tour des Cieux=天堂之塔",
        "Tourbière Flocombe=雪花湿地|Tunnel Mérazon=卡绿隧道|Tunnel du Ruinemaniac=遗迹迷隧道|Veine Souterraine=泉源洞穴|Vestiges du Rêve=梦的遗址|Vieux Château=森之洋馆|Village Pokémon=宝可梦村|Yantreizh=娑罗市|Épave=弃船|Éternara=彩幽市|Île de Fer=钢铁岛",
        "Îles Tourbillon=漩涡列岛|Îles Écume=双子岛"
    ].join('|');
    var FARM_ZH = null;

    // 取地点 / 章节的中文名：优先内置表，其次运行时读取游戏自带简体中文词典，最后回退原名
    function farmZh(name) {
        if (name == null) return '';
        var n = String(name);
        if (!FARM_ZH) {
            FARM_ZH = {};
            FARM_ZH_PACK.split('|').forEach(function (kv) {
                var i = kv.indexOf('=');
                if (i > 0) FARM_ZH[kv.slice(0, i)] = kv.slice(i + 1);
            });
        }
        if (FARM_ZH[n]) return FARM_ZH[n];
        try {
            var i18n = (typeof window !== 'undefined' && window.I18N) ? window.I18N['zh-Hans'] : null;
            if (i18n && typeof i18n[n] === 'string' && i18n[n]) return i18n[n];
        } catch (e) { /* ignore */ }
        return n;
    }

    // 双语标签：中文（原名），原名与中文一致时只显示一次
    function farmZhLabel(name) {
        var raw = name == null ? '' : String(name);
        var zh = farmZh(raw);
        return zh && zh !== raw ? zh + '（' + raw + '）' : raw;
    }

    // 目标章节是否含有名为 loc 的野生路线步骤（STORY.CHAPTERS[ch].steps，kind==='route' 且 wild>0）
    function farmChapterHasLoc(ch, loc) {
        var story = sealMod && sealMod.STORY;
        if (!loc || !story || !Array.isArray(story.CHAPTERS)) return false;
        var chp = story.CHAPTERS[ch];
        if (!chp || chp.league || !Array.isArray(chp.steps)) return false;
        for (var i = 0; i < chp.steps.length; i++) {
            var s = chp.steps[i];
            if (s && s.kind === 'route' && s.name === loc && (s.wild | 0) > 0) return true;
        }
        return false;
    }

    // 可选章节列表：只列有野生路线步骤的非联盟章节
    function farmChapterList() {
        var out = [];
        var story = sealMod && sealMod.STORY;
        if (!story || !Array.isArray(story.CHAPTERS)) return out;
        for (var i = 0; i < story.CHAPTERS.length; i++) {
            var chp = story.CHAPTERS[i];
            if (!chp || chp.league || !Array.isArray(chp.steps)) continue;
            var locs = [], seen = {};
            for (var j = 0; j < chp.steps.length; j++) {
                var s = chp.steps[j];
                if (!s || s.kind !== 'route' || !s.name || !((s.wild | 0) > 0)) continue;
                if (seen[s.name]) continue;
                seen[s.name] = 1;
                locs.push({ name: s.name, wild: s.wild | 0, trainers: s.trainers | 0 });
            }
            if (locs.length) out.push({ idx: i, name: String(chp.name || ('第 ' + (i + 1) + ' 章')), locs: locs });
        }
        return out;
    }

    function farmChapterLocs(ch) {
        var list = farmChapterList();
        for (var i = 0; i < list.length; i++) if (list[i].idx === ch) return list[i].locs;
        return [];
    }

    function farmIsWildOf(n, loc) {
        return !!(n && n.type === 'wild' && n.name === loc);
    }

    // 定点 Mega 石（SPOTS）：buildChapter 在满足条件时插入 {type:'item', name:地点, find:{gem}}，
    // 踩到该节点由 Mega.take(gem) 发石并产生 {type:'megaGem', spot:true, node} 事件。
    // 循环裁剪时必须保留这类节点，否则会被当成非野生节点裁掉、永远拿不到石头。
    function farmIsGemNode(n, loc) {
        return !!(n && n.type === 'item' && n.name === loc && n.find &&
            typeof n.find.gem === 'string' && n.find.gem);
    }

    // 循环裁剪时保留的定点特殊遭遇节点（开启「定点特殊遭遇必出」时，目标地点的 static 节点不裁掉）
    function farmIsStaticOf(n, loc) {
        return !!(n && n.type === 'static' && n.name === loc);
    }

    function farmIsLoopNode(n, loc) {
        return farmIsWildOf(n, loc) || farmIsGemNode(n, loc) || (state.farmStaticForce && farmIsStaticOf(n, loc));
    }

    function farmOnlyWild(nodes, loc) {
        if (!Array.isArray(nodes) || !nodes.length) return false;
        var wild = 0;
        for (var i = 0; i < nodes.length; i++) {
            if (!farmIsLoopNode(nodes[i], loc)) return false;
            if (farmIsWildOf(nodes[i], loc)) wild++;
        }
        return wild > 0;
    }

    function farmKeepNodes(nodes, loc) {
        var out = [];
        for (var i = 0; i < nodes.length; i++) if (farmIsLoopNode(nodes[i], loc)) out.push(nodes[i]);
        return out;
    }

    function farmKeepHasWild(keep, loc) {
        for (var i = 0; i < keep.length; i++) if (farmIsWildOf(keep[i], loc)) return true;
        return false;
    }

    function farmHasGemNode(nodes, loc) {
        if (!Array.isArray(nodes)) return false;
        for (var i = 0; i < nodes.length; i++) if (farmIsGemNode(nodes[i], loc)) return true;
        return false;
    }

    // 当前地点对应的全部定点 Mega 石条目（脚本内置 SPOTS 表，与游戏 Mega.SPOTS 一致；
    // 同一地点可能有多个定点石，如丰缘「Sommet du Mont Mémoria」的恰雷姆石与诅咒娃娃石）
    function farmSpotsAt(loc) {
        var out = [];
        for (var i = 0; i < SPOTS.length; i++) {
            var e = SPOTS[i];
            if (e && typeof e.at === 'string' && e.at.split(':').pop() === loc) out.push(e);
        }
        return out;
    }
    function farmSpotOwnedBoth(key) {
        try {
            if (megaMod && typeof megaMod.found === 'function') {
                return !!(megaMod.found(key, false) && megaMod.found(key, true));
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    // 与游戏 Mega.spot 判定一致：先把队伍成员 id 按 FORMS.baseOf 归一化（Mega 形态归回基础物种）
    function farmBaseOf(id) {
        try {
            var forms = sealMod && sealMod.FORMS;
            if (forms && typeof forms.baseOf === 'function') {
                var b = forms.baseOf(id);
                if (b != null) return b;
            }
        } catch (e) { /* ignore */ }
        return id;
    }

    // 读取游戏 Mega 模块的定点石常量（原版当前版本：SPOT_RATE=0.01，每 15 场判定一次，
    // 连续 30 次未中后每次 +0.5%，SHINY_FIRST=0.1）。不同版本可能不同，所以实时读取。
    function farmSpotMeta() {
        var meta = { rate: 0.01, gap: 15, hard: 30, step: 0.005, shinyFirst: 0.1, hasRate: false };
        try {
            var mega = sealMod && sealMod.Mega;
            if (mega) {
                if (isFinite(+mega.SPOT_RATE)) { meta.rate = Math.max(0, Math.min(1, +mega.SPOT_RATE)); meta.hasRate = true; }
                if (isFinite(+mega.SPOT_GAP)) meta.gap = Math.max(0, Math.floor(+mega.SPOT_GAP));
                if (isFinite(+mega.SHINY_FIRST)) meta.shinyFirst = Math.max(0, Math.min(1, +mega.SHINY_FIRST));
            }
        } catch (e) { /* ignore */ }
        return meta;
    }

    // 当前章节对应的地区 key（如 sinnoh）
    function farmSpotRegion(ch) {
        try {
            var story = sealMod && sealMod.STORY;
            if (story && typeof story.regionOf === 'function') {
                var r = story.regionOf(ch);
                if (r && r.key) return String(r.key);
            }
        } catch (e) { /* ignore */ }
        return '';
    }

    // 游戏 state.mega.wait（待拾取表）；不主动创建对象，避免诊断产生副作用
    function farmSpotWait() {
        try {
            var s = sealMod && sealMod.Game && sealMod.Game.S;
            var m = s && s.mega;
            if (m && m.wait && typeof m.wait === 'object' && !Array.isArray(m.wait)) return m.wait;
        } catch (e) { /* ignore */ }
        return null;
    }

    // 与游戏 Mega.spot 相同的前置条件判断：卡洛斯通关（Mega.open + regionDone）、SPOTS 地点/地区匹配、
    // 队伍同时携带指定宝可梦、普通与异色未双持有。必出直给会跳过原版概率、15 场冷却与天气/时段要求
    // （等待表里已有该石也视为满足，由重开本章把待拾取道具节点补回）。
    function farmForceEligible(spot, ch, loc) {
        try {
            var mega = sealMod && sealMod.Mega, game = sealMod && sealMod.Game;
            if (!mega || !game || typeof mega.spot !== 'function') return { ok: false, why: 'Mega 模块未就绪' };
            if (typeof mega.open === 'function' && !mega.open()) return { ok: false, why: '卡洛斯地区未开放（Mega.open 为 false）' };
            if (typeof game.regionDone === 'function' && !game.regionDone('kalos')) return { ok: false, why: '卡洛斯尚未通关' };
            var region = farmSpotRegion(ch);
            if (!spot || !spot.at || spot.at !== region + ':' + loc) {
                return { ok: false, why: 'SPOTS 地点不匹配（' + (region || '?') + ':' + loc + '）' };
            }
            var ownN = false, ownS = false;
            if (typeof mega.found === 'function') {
                ownN = !!mega.found(spot.gem, false);
                ownS = !!mega.found(spot.gem, true);
            }
            if (ownN && ownS) return { ok: false, why: '普通与异色均已持有' };
            var team = (typeof game.teamMons === 'function' ? game.teamMons() : []) || [];
            var norm = [];
            for (var i = 0; i < team.length; i++) {
                if (team[i] && team[i].id != null) norm.push(Number(farmBaseOf(team[i].id)));
            }
            var need = spot.team || [], miss = [];
            for (var j = 0; j < need.length; j++) {
                if (norm.indexOf(need[j]) < 0) miss.push((POKE_CN[need[j]] || ('#' + need[j])) + '(' + need[j] + ')');
            }
            if (miss.length) return { ok: false, why: '队伍缺少 ' + miss.join(' + ') };
            return { ok: true, why: '满足全部条件' };
        } catch (e) {
            return { ok: false, why: '异常：' + (e && e.message ? e.message : e) };
        }
    }

    // 必出直给时决定普通/异色：与游戏一致（只缺异色→异色；只缺普通→普通；都没有→按 SHINY_FIRST 概率）
    function farmForceShiny(spot) {
        var ownN = false, ownS = false;
        try {
            if (megaMod && typeof megaMod.found === 'function') {
                ownN = !!megaMod.found(spot.gem, false);
                ownS = !!megaMod.found(spot.gem, true);
            }
        } catch (e) { /* ignore */ }
        if (ownN && !ownS) return true;
        if (!ownN && ownS) return false;
        if (ownN && ownS) return false;
        var meta = farmSpotMeta();
        return Math.random() < meta.shinyFirst;
    }

    // 跳过原版 1% 概率：把石头直接写到 state.mega.wait（与游戏 Mega.spot 成功后写入的值完全一致），
    // 随后重开本章时 buildChapter 的 waitingAt() 就会生成道具节点，踩到由 Mega.take() 正常入包。
    function farmWriteWait(spot) {
        try {
            var game = sealMod && sealMod.Game, mega = sealMod && sealMod.Mega;
            if (!game || !mega || typeof mega.spot !== 'function') return false;
            var st = game.S;
            if (!st) return false;
            var m = st.mega || (st.mega = { g: {}, s: {} });
            if (!m.wait || typeof m.wait !== 'object' || Array.isArray(m.wait)) m.wait = {};
            if (m.wait[spot.gem] != null) return false;
            m.wait[spot.gem] = farmForceShiny(spot) ? 1 : 0;
            return true;
        } catch (e) { return false; }
    }

    // 包装游戏的 Mega.spot / waitingAt 记录最近调用，诊断用（不影响返回值）
    function farmInstallSpotProbe() {
        try {
            var mod = sealMod && sealMod.Mega;
            if (!mod || typeof mod.spot !== 'function') return false;
            if (farmSpotPatch && farmSpotPatch.mod === mod) return true;
            var origSpot = mod.spot, origWait = mod.waitingAt;
            var wrapSpot = function (loc, region, when, team) {
                var ret = null;
                try { ret = origSpot.apply(this, arguments); } catch (e) { ret = null; }
                try {
                    var wh = [];
                    if (when && typeof when.forEach === 'function') when.forEach(function (w) { wh.push(String(w)); });
                    farmSpotLog.push({
                        fn: 'spot', loc: String(loc), region: String(region), when: wh,
                        team: Array.isArray(team) ? team.slice() : [],
                        ret: ret ? { key: ret.key, shiny: !!ret.shiny } : null
                    });
                    if (farmSpotLog.length > 4) farmSpotLog.shift();
                } catch (e) { /* ignore */ }
                return ret;
            };
            try { mod.spot = wrapSpot; } catch (e) { /* ignore */ }
            if (mod.spot !== wrapSpot) {
                try { Object.defineProperty(mod, 'spot', { value: wrapSpot, writable: true, configurable: true }); } catch (e) { /* ignore */ }
            }
            if (mod.spot === wrapSpot) {
                if (typeof origWait === 'function') {
                    var wrapWait = function (loc, region) {
                        var ret = origWait.apply(this, arguments);
                        try {
                            farmSpotLog.push({
                                fn: 'waitingAt', loc: String(loc), region: String(region),
                                found: Array.isArray(ret) ? ret.slice() : []
                            });
                            if (farmSpotLog.length > 4) farmSpotLog.shift();
                        } catch (e) { /* ignore */ }
                        return ret;
                    };
                    try { mod.waitingAt = wrapWait; } catch (e) { /* ignore */ }
                    if (mod.waitingAt !== wrapWait) {
                        try { Object.defineProperty(mod, 'waitingAt', { value: wrapWait, writable: true, configurable: true }); } catch (e) { /* ignore */ }
                    }
                }
                farmSpotPatch = { mod: mod, orig: origSpot };
                return true;
            }
            return false;
        } catch (e) { return false; }
    }

    // ---- 定点特殊遭遇（kind:"static"）：结冰罗托姆等一次性定点 ----
    // 从章节步骤里找目标地点的 static 条目
    function farmStaticSteps(ch, loc) {
        var out = [];
        try {
            var story = sealMod && sealMod.STORY;
            var chp = story && Array.isArray(story.CHAPTERS) ? story.CHAPTERS[ch] : null;
            var steps = chp && Array.isArray(chp.steps) ? chp.steps : [];
            for (var i = 0; i < steps.length; i++) {
                var s = steps[i];
                if (s && s.kind === 'static' && s.name === loc) out.push(s);
            }
        } catch (e) { /* ignore */ }
        return out;
    }
    function farmStaticName(id) {
        for (var i = 0; i < ROTOM_FORMS.length; i++) {
            if (String(ROTOM_FORMS[i].sp) === String(id)) return ROTOM_FORMS[i].name;
        }
        return POKE_CN[id] || ('#' + id);
    }
    // 与游戏 buildChapter 相同的 static 前置条件（不含 25% 概率 / 夜晚 / 天气：必出开关会跳过这三项）
    function farmStaticState(step, ch, advSt) {
        try {
            var st = advSt;
            if (!st) {
                try { st = sealMod && sealMod.Adventure && sealMod.Adventure.state; } catch (e0) { st = null; }
            }
            var gifts = (st && st.gifts && typeof st.gifts === 'object') ? st.gifts : {};
            if (step.once && gifts[step.once]) return { ok: false, done: true, why: '已获得（一次性）' };
            var game = sealMod && sealMod.Game;
            if (step.needs) {
                var needN = step.needN == null ? 1 : step.needN;
                var have = 0;
                try { have = game && typeof game.itemCount === 'function' ? num(game.itemCount(step.needs), 0) : 0; } catch (e1) { have = 0; }
                if (have < needN) return { ok: false, why: '需先持有 ' + step.needs + ' ' + have + '/' + needN };
            }
            if (step.after && !gifts[step.after]) return { ok: false, why: '需先完成前置事件' };
            if (step.caught && step.caught.length) {
                var dex = (game && game.S && game.S.dex) || {};
                var miss = [];
                for (var i = 0; i < step.caught.length; i++) {
                    if (!dex[step.caught[i]]) miss.push(farmStaticName(step.caught[i]));
                }
                if (miss.length) return { ok: false, why: '需先捕获 ' + miss.join(' / ') };
            }
            return { ok: true, why: '' };
        } catch (e) { return { ok: false, why: '条件读取失败' }; }
    }
    function farmStaticCond(step) {
        var bits = [];
        if (step.night) bits.push('夜晚');
        if (step.day) bits.push('白天');
        if (step.skies && step.skies.length) {
            bits.push(step.skies.map(function (w) { return WEATHER_CN[w] || w; }).join(' / '));
        }
        if (step.chance) bits.push('原版重开 ' + Math.round(num(step.chance, 0) * 100) + '% 出现');
        if (step.rate) bits.push('捕获率 ' + step.rate + '/255');
        return bits.join(' · ');
    }
    // 构造与游戏 buildChapter 一致的 static 节点（字段同 pt.kind === "static" 分支）
    function farmBuildStaticNode(ch, step) {
        try {
            var story = sealMod && sealMod.STORY;
            var level = 1;
            if (story && typeof story.staticLevel === 'function') {
                var lv = +story.staticLevel(ch, step);
                if (isFinite(lv) && lv > 0) level = Math.floor(lv);
            }
            if (!(level > 1) && step.level != null && story && typeof story.levelAt === 'function') {
                var lv2 = +story.levelAt(ch, step.level);
                if (isFinite(lv2) && lv2 > 0) level = Math.floor(lv2);
            }
            var node = {
                name: step.name, bg: step.bg, fallback: step.fallback, scene: step.scene,
                indoor: step.indoor, climate: step.climate, habitat: step.habitat, loot: step.loot,
                ch: ch, type: 'static', id: step.id, level: level
            };
            if (step.tides || step.tide) node.tides = true;
            if (step.shiny) node.shiny = true;
            if (step.once) node.once = step.once;
            if (step.rate != null) node.rate = step.rate;
            if (step.text != null) node.text = step.text;
            if (step.power != null) node.power = step.power;
            if (step.spirit) node.spirit = true;
            if (step.nocatch) node.nocatch = true;
            if (step.reward) node.reward = step.reward;
            if (step.chapterBoss) node.chapterBoss = true;
            if (step.needN != null) node.pay = [step.needs, step.needN];
            if (Object.prototype.hasOwnProperty.call(step, 'weather')) {
                var w = step.weather;
                if (step.once === 'red-gyarados') {
                    try {
                        var mc = sealMod.MegaChapters;
                        if (mc && typeof mc.open === 'function' && mc.open()) w = 'rain';
                    } catch (e1) { /* ignore */ }
                }
                node.weather = w;
            }
            return node;
        } catch (e) { return null; }
    }
    // 必出开关开启时，把目标地点满足前置条件但缺失的 static 节点补进当前章节节点列表
    function farmStaticInject(adv, ch, loc) {
        if (!state.farmStaticForce) return 0;
        try {
            var st = adv && adv.state;
            if (!st || st.chapter !== ch || !Array.isArray(st.nodes)) return 0;
            loc = loc || (typeof state.farmLoc === 'string' ? state.farmLoc : '');
            if (!loc) return 0;
            var steps = farmStaticSteps(ch, loc), added = 0;
            for (var i = 0; i < steps.length; i++) {
                var s = steps[i];
                if (!s || s.id == null) continue;
                if (!farmStaticState(s, ch, st).ok) continue;
                var exists = false;
                for (var j = 0; j < st.nodes.length; j++) {
                    var n = st.nodes[j];
                    if (n && n.type === 'static' && n.name === loc && +n.id === +s.id) { exists = true; break; }
                }
                if (exists) continue;
                var node = farmBuildStaticNode(ch, s);
                if (!node) continue;
                st.nodes.push(node);
                added++;
            }
            return added;
        } catch (e) { return 0; }
    }
    // 是否还有「满足前置条件但节点列表里没有」的 static 需要重开本章补入
    function farmStaticMissing(st, ch, loc) {
        if (!state.farmStaticForce || !st || !Array.isArray(st.nodes)) return false;
        var steps = farmStaticSteps(ch, loc);
        for (var i = 0; i < steps.length; i++) {
            var s = steps[i];
            if (!s || s.id == null) continue;
            if (!farmStaticState(s, ch, st).ok) continue;
            var has = false;
            for (var j = 0; j < st.nodes.length; j++) {
                var n = st.nodes[j];
                if (n && n.type === 'static' && n.name === loc && +n.id === +s.id) { has = true; break; }
            }
            if (!has) return true;
        }
        return false;
    }
    // 捕获后（gifts[once] 已写入）从节点列表移除该 static 节点，避免循环重复触发已到手的一次性遭遇
    function farmPurgeDoneStatics(adv) {
        if (!state.farmStaticForce) return 0;
        try {
            var st = adv && adv.state;
            if (!st || !Array.isArray(st.nodes)) return 0;
            var gifts = (st.gifts && typeof st.gifts === 'object') ? st.gifts : {};
            var removed = 0;
            for (var i = st.nodes.length - 1; i >= 0; i--) {
                var n = st.nodes[i];
                if (!n || n.type !== 'static' || !n.once || !gifts[n.once]) continue;
                st.nodes.splice(i, 1);
                if ((st.node | 0) > i) st.node = (st.node | 0) - 1;
                removed++;
            }
            return removed;
        } catch (e) { return 0; }
    }
    // 调用游戏 setChapter 并在必出开关开启时补入目标地点的 static 节点
    function farmSetChapter(adv, ch) {
        var ok = false;
        try { ok = !!adv.setChapter(ch); } catch (e) { ok = false; }
        if (ok) {
            try { farmStaticInject(adv, ch); } catch (e2) { /* ignore */ }
        }
        return ok;
    }
    // 循环页显示的定点特殊遭遇条件说明 + 实时状态
    function farmStaticText(loc) {
        try {
            var ch = state.farmCh | 0;
            if (!loc) return '';
            var steps = farmStaticSteps(ch, loc);
            if (!steps.length) return '';
            var parts = [];
            for (var i = 0; i < steps.length; i++) {
                var s = steps[i];
                var stt = farmStaticState(s, ch);
                var nm = farmStaticName(s.id);
                var cond = farmStaticCond(s);
                var stateTxt;
                if (stt.done) stateTxt = stt.why;
                else if (!stt.ok) stateTxt = '不可：' + stt.why;
                else if (state.farmStaticForce) stateTxt = '必出已开（跳过概率/时段/天气，重开本章必出现）';
                else stateTxt = '必出未开';
                parts.push('定点特殊遭遇：' + nm + (cond ? '（' + cond + '）' : '') + ' · ' + stateTxt);
            }
            return parts.join('；');
        } catch (e) { return ''; }
    }
    // 循环页显示的定点 Mega 石条件说明 + 游戏内实时诊断
    function farmSpotText(loc, ch) {
        var spots = farmSpotsAt(loc);
        if (!spots.length) return '';
        var useCh = ch == null ? (state.farmCh | 0) : (ch | 0);
        var meta = farmSpotMeta();
        var rateTxt = (meta.rate * 100).toFixed(meta.rate < 0.1 ? 1 : 0) + '%';
        var waitNow = farmSpotWait();
        var parts = [];
        for (var i = 0; i < spots.length; i++) {
            var e = spots[i];
            var names = (e.team || []).map(function (id) { return POKE_CN[id] || ('#' + id); }).join(' + ');
            var when = e.when ? (WEATHER_CN[e.when] || e.when) : '';
            var owned = farmSpotOwnedBoth(e.gem);
            var txt = '定点 Mega 石：' + (NAMES[e.gem] || e.gem) + '石 · 需带 ' + names +
                ' · ' + (when || '无天气 / 时段限制') +
                ' · 每 ' + meta.gap + ' 场判定，基础 ' + rateTxt +
                '（连续 ' + meta.hard + ' 次未中后每次 +' + (meta.step * 100).toFixed(1) + '%）';
            if (owned) {
                txt += ' · 已毕业（普通+异色均已持有）';
            } else if (!state.farmSpotForce) {
                txt += ' · 必出未开';
            } else if (!state.farmOn) {
                txt += ' · 必出已开（开启循环后生效）';
            } else if (waitNow && Object.prototype.hasOwnProperty.call(waitNow, e.gem)) {
                txt += ' · 必出已开 · 待拾取已生成 ✓（踩到道具节点即得）';
            } else {
                var elig = farmForceEligible(e, useCh, loc);
                if (elig.ok) txt += ' · 必出已开（跳过概率/15 场冷却/天气时段，重开本章必出现）';
                else txt += ' · 必出已开 · 当前不可：' + elig.why;
            }
            parts.push(txt);
        }
        return parts.join('；');
    }
    // 定点遭遇只在 buildChapter（setChapter / 重开本章）时判定并生成道具节点。
    // 必出开关开启且满足全部前置条件时：直接写入 state.mega.wait（跳过原版 1% 概率、15 场冷却、
    // 以及原版的天气/时段要求），再重开本章生成道具节点；未开必出或不满足条件时走原版判定。
    // 拾取后每 16 场目标野生（> 游戏 SPOT_GAP 15）自动重开一次；
    // 该地点没有 SPOTS 条目、已同时拥有普通+异色，或节点里已有待拾取道具节点时不重开。
    var FARM_SPOT_GAP = 16;

    // 运行中且处于安全状态时立即重新判定一次（开启循环 / 切换目标 / 刷新按钮 / 打开必出开关）
    function farmForceRebuildNow() {
        if (!state.farmOn) return false;
        var adv = farmGetAdv();
        var st = adv && adv.state;
        if (!adv || !st) return false;
        var ch = state.farmCh | 0, loc = typeof state.farmLoc === 'string' ? state.farmLoc : '';
        if (!loc || !farmChapterHasLoc(ch, loc)) return false;
        if (st.battle || st.pending || st.event || st.zone || st.tower || st.league || ch > (st.unlocked | 0)) return false;
        var needStatic = state.farmStaticForce && farmStaticMissing(st, ch, loc);
        if (Array.isArray(st.nodes) && farmHasGemNode(st.nodes, loc) && !needStatic) { farmForceNow = false; return false; }
        var spots = farmSpotsAt(loc);
        if (state.farmSpotForce) {
            for (var i = 0; i < spots.length; i++) {
                var sp = spots[i];
                if (farmSpotOwnedBoth(sp.gem)) continue;
                if (farmForceEligible(sp, ch, loc).ok) farmWriteWait(sp);
            }
        }
        if (!farmSetChapter(adv, ch)) return false;
        farmSinceRespot = 0;
        farmForceNow = false;
        return true;
    }

    function farmMaybeRespot(adv, ch, loc, st, immediate) {
        if (!state.farmOn) return false;
        var spots = farmSpotsAt(loc);
        var spotActive = false;
        for (var si = 0; si < spots.length; si++) {
            if (!farmSpotOwnedBoth(spots[si].gem)) { spotActive = true; break; }
        }
        var needStatic = state.farmStaticForce && farmStaticMissing(st, ch, loc);
        if (!spotActive && !needStatic) {
            farmSinceRespot = 0;
            farmForceNow = false;
            return false;
        }
        if (st && Array.isArray(st.nodes) && farmHasGemNode(st.nodes, loc) && !needStatic) {
            farmForceNow = false;
            return false;
        }
        var forceGo = false;
        if (spotActive && state.farmSpotForce) {
            var allowWrite = !!(immediate || farmSinceRespot >= FARM_SPOT_GAP);
            for (var sj = 0; sj < spots.length; sj++) {
                var sp2 = spots[sj];
                if (farmSpotOwnedBoth(sp2.gem)) continue;
                if (!farmForceEligible(sp2, ch, loc).ok) continue;
                var wait = farmSpotWait();
                if (wait && Object.prototype.hasOwnProperty.call(wait, sp2.gem)) {
                    forceGo = true; // 已有待拾取但节点不在：立即重开让 buildChapter 补回道具节点
                } else if (allowWrite && farmWriteWait(sp2)) {
                    forceGo = true;
                }
            }
        }
        if (needStatic && (immediate || farmSinceRespot >= FARM_SPOT_GAP)) forceGo = true;
        if (!forceGo && farmSinceRespot < FARM_SPOT_GAP) return false;
        if (!farmSetChapter(adv, ch)) return false;
        farmSinceRespot = 0;
        farmForceNow = false;
        return true;
    }

    // 游戏引擎的模拟沙盒：Underground.simulate / 离线推演等通过 Game.sandbox(freshState, ...) 临时切换 S 并逐回合调用
    // Adventure.step。此时绝不能执行循环裁剪 / 切章 / 统计，否则会替换沙盒里的 nodes 导致模拟误判为离场（直接 1000 层）。
    function farmInGameSandbox() {
        try {
            if (sealMod && sealMod.Game && typeof sealMod.Game.inSandbox === 'function' && sealMod.Game.inSandbox()) return true;
        } catch (e) { /* ignore */ }
        try {
            if (sealMod && sealMod.Adventure && sealMod.Adventure.simulating === true) return true;
        } catch (e2) { /* ignore */ }
        return false;
    }

    // 只做能力探测，不在这里读 adv.state（避免在游戏启动早期触发 ensure()）
    function farmGetAdv() {
        try {
            var adv = sealMod && sealMod.Adventure;
            if (!adv || typeof adv.step !== 'function' || typeof adv.setChapter !== 'function') return null;
            return adv;
        } catch (e) { return null; }
    }

    // 包装 Adventure.step：每回合开始前整理节点 / 回绕指针，回合结束后统计遭遇次数
    function farmInstall() {
        try { farmInstallSpotProbe(); } catch (e) { /* ignore */ }
        var adv = farmGetAdv();
        if (!adv) return false;
        if (farmPatch && farmPatch.adv === adv) return true;
        var orig = adv.step;
        if (typeof orig !== 'function') return false;
        var wrapped = function () {
            if (farmInGameSandbox()) return orig.apply(this, arguments);
            try { farmPreStep(adv); } catch (e) { /* ignore */ }
            try { capSyncFixedRate(); } catch (e) { /* ignore */ }
            var out = orig.apply(this, arguments);
            try { farmPostStep(adv, out); } catch (e) { /* ignore */ }
            try { capSyncFixedRate(); } catch (e) { /* ignore */ }
            return out;
        };
        try { adv.step = wrapped; } catch (e) { /* ignore */ }
        if (adv.step !== wrapped) {
            try { Object.defineProperty(adv, 'step', { value: wrapped, writable: true, configurable: true }); } catch (e) { /* ignore */ }
        }
        if (adv.step !== wrapped) return false;
        farmPatch = { adv: adv, orig: orig };
        return true;
    }

    // 一回合开始前：确保在目标章节、节点裁剪为仅目标地点的野生节点、指针在合理范围
    function farmPreStep(adv) {
        if (!state.farmOn || farmInGameSandbox()) return;
        var ch = state.farmCh | 0, loc = typeof state.farmLoc === 'string' ? state.farmLoc : '';
        if (ch < 0 || !loc || !farmChapterHasLoc(ch, loc)) return;
        var st = adv.state;
        if (!st || !Array.isArray(st.nodes)) return;
        // 活动 / 区域 / 对战塔 / 联盟进行中：不干预
        if (st.event || st.zone || st.tower || st.league) return;
        // 在别的章节：自动切到目标章节（需已解锁）
        if (st.chapter !== ch) {
            if (ch > (st.unlocked | 0)) return;
            if (!farmSetChapter(adv, ch)) return;
            st = adv.state;
            if (!st || st.chapter !== ch) return;
        }
        // 战斗或等待确认中：不动节点
        if (st.battle || st.pending) return;
        try { farmPurgeDoneStatics(adv); } catch (e0) { /* ignore */ }
        var nodes = st.nodes;
        if (!Array.isArray(nodes) || !nodes.length) return;
        if (farmOnlyWild(nodes, loc)) {
            // 达到设定遭遇次数后自动治疗（此刻不在战斗 / 等待确认中）
            try { farmMaybeHeal(); } catch (e) { /* ignore */ }
            // 定点 Mega 石：每 16 场重开本章一次，重新判定/生成 SPOTS 道具节点；
            // 必出开关开启时由 farmMaybeRespot 直接写入待拾取，开启/换目标后也会立即触发
            var didRespot = false;
            try { didRespot = farmMaybeRespot(adv, ch, loc, st, farmForceNow); } catch (e) { didRespot = false; }
            if (!didRespot) {
                // 打完一轮（node 越界）时绕回开头，避免触发 chapterEnd
                if (!(st.node >= 0 && st.node < nodes.length)) st.node = 0;
                return;
            }
            st = adv.state;
            if (!st || st.chapter !== ch || st.battle || st.pending) return;
            nodes = st.nodes;
            if (!Array.isArray(nodes) || !nodes.length) return;
        }
        // 完整章节节点：若已在章节中途，先重开该章节把指针归零
        if (st.node !== 0) {
            if (!farmSetChapter(adv, ch)) return;
            st = adv.state;
            if (!st || st.chapter !== ch || st.battle || st.pending) return;
            nodes = st.nodes;
        }
        var keep = farmKeepNodes(nodes, loc);
        if (!keep.length || !farmKeepHasWild(keep, loc)) return;
        st.nodes = keep;
        st.node = 0;
    }

    // 自动治疗间隔（每 N 次野生遭遇）：整数 1~9999
    function farmHealEveryVal() {
        return Math.max(1, Math.min(9999, Math.round(num(state.farmHealEvery, DEFAULTS.farmHealEvery))));
    }

    // 自动治疗：调用游戏自身的宝可梦中心治疗函数 sealMod.Game.healTeam()
    // （回满全队 HP、清除异常状态、把当前编队同步为出战队伍；setChapter / 战败 / heal 节点用的都是它），
    // 随后 Game.save() 写入存档。由 farmPreStep 在非战斗状态调用，不经过 heal 节点、不切换场景。
    function farmMaybeHeal() {
        if (!state.farmHeal) return false;
        if (farmSinceHeal < farmHealEveryVal()) return false;
        var game = sealMod && sealMod.Game;
        if (!game || typeof game.healTeam !== 'function') return false;
        try {
            game.healTeam();
            if (typeof game.save === 'function') game.save();
        } catch (e) { return false; }
        farmSinceHeal = 0;
        farmHealCount++;
        farmKickRender();
        return true;
    }

    // 从节点列表移除已拾取的定点石道具节点（保持指针指向下一个节点 / 越界后由 preStep 绕回）
    function farmDropGemNode(adv, node) {
        try {
            var st = adv && adv.state;
            if (!st || !Array.isArray(st.nodes) || !node) return false;
            var idx = st.nodes.indexOf(node);
            if (idx < 0) return false;
            st.nodes.splice(idx, 1);
            if ((st.node | 0) > idx) st.node = (st.node | 0) - 1;
            return true;
        } catch (e) { return false; }
    }

    function farmPostStep(adv, out) {
        if (!state.farmOn || farmInGameSandbox()) return;
        try { farmPurgeDoneStatics(adv); } catch (e0) { /* ignore */ }
        if (!Array.isArray(out)) return;
        var loc = typeof state.farmLoc === 'string' ? state.farmLoc : '';
        var n = 0, gems = 0;
        for (var i = 0; i < out.length; i++) {
            var e = out[i];
            if (!e) continue;
            if (e.type === 'battleStart' && (e.kind === 'wild' || e.kind === 'static') && e.node && e.node.name === loc) {
                n++;
            } else if (e.type === 'megaGem' && e.node && e.node.name === loc) {
                gems++;
                farmDropGemNode(adv, e.node);
                farmGemCount++;
                farmGemLast = (NAMES[e.key] || e.key) + '石' + (e.shiny ? '（异色）' : '');
            }
        }
        if (!n && !gems) return;
        if (n) {
            farmCount += n;
            farmSinceHeal += n;
            farmSinceRespot += n;
        }
        farmKickRender();
    }

    function farmKickRender() {
        if (farmRenderTimer) return;
        farmRenderTimer = setTimeout(function () {
            farmRenderTimer = null;
            renderFarm();
        }, 200);
    }

    // 读取当前存档位置（章节 + 最近的野生节点名），供「取当前地点」使用
    function farmCurrentTarget() {
        var cur = encCurrentInfo();
        if (!cur || cur.hint) return { hint: cur && cur.hint ? cur.hint : '尚未读取到冒险进度' };
        var ch = cur.chapter | 0;
        var loc = cur.name || '';
        if (loc && farmChapterHasLoc(ch, loc)) return { ch: ch, loc: loc };
        var locs = farmChapterLocs(ch);
        if (locs.length) return { ch: ch, loc: locs[0].name };
        return { hint: '当前章节没有可定点刷的野生地点' };
    }

    // 关闭开关 / 更换目标前：若当前章节节点仍是被裁剪过的，重开该章节恢复完整流程
    function farmRestoreIfPruned() {
        var adv = farmGetAdv();
        if (!adv) return false;
        try {
            var st = adv.state;
            if (!st || !Array.isArray(st.nodes)) return false;
            if (st.event || st.zone || st.tower || st.league) return false;
            var ch = state.farmCh | 0, loc = typeof state.farmLoc === 'string' ? state.farmLoc : '';
            if (ch < 0 || !loc) return false;
            if (st.chapter !== ch || !farmOnlyWild(st.nodes, loc)) return false;
            return !!adv.setChapter(ch);
        } catch (e) { return false; }
    }

    function farmChName(ch) {
        var story = sealMod && sealMod.STORY;
        var chp = story && Array.isArray(story.CHAPTERS) ? story.CHAPTERS[ch] : null;
        return chp && chp.name ? String(chp.name) : '';
    }

    function farmStatusInfo() {
        if (!sealMod || !sealMod.STORY) return { code: 'wait', text: '等待游戏加载' };
        var adv = farmGetAdv();
        if (!adv) return { code: 'wait', text: '等待 Adventure 模块' };
        if (!state.farmOn) return { code: 'off', text: '未启用' };
        var ch = state.farmCh | 0, loc = typeof state.farmLoc === 'string' ? state.farmLoc : '';
        if (ch < 0 || !loc || !farmChapterHasLoc(ch, loc)) return { code: 'warn', text: '请先选择章节与野生地点' };
        var st = null;
        try { st = adv.state; } catch (e) { st = null; }
        if (!st || !Array.isArray(st.nodes)) return { code: 'wait', text: '等待冒险存档' };
        if (st.event || st.zone || st.tower || st.league) {
            return { code: 'warn', text: '等待空闲（活动 / 区域 / 对战塔 / 联盟中）' };
        }
        if (!farmPatch || farmPatch.adv !== adv) return { code: 'warn', text: '未接管 Adventure · 请刷新重试' };
        if (st.chapter !== ch) {
            if (ch > (st.unlocked | 0)) return { code: 'warn', text: '第 ' + (ch + 1) + ' 章未解锁（已解锁至第 ' + ((st.unlocked | 0) + 1) + ' 章）' };
            return { code: 'run', text: '切换至第 ' + (ch + 1) + ' 章「' + farmZh(farmChName(ch)) + '」' };
        }
        if (!farmOnlyWild(st.nodes, loc)) {
            return { code: 'run', text: '筛选「' + farmZhLabel(loc) + '」野生节点' };
        }
        var total = st.nodes.length;
        var idx = st.node | 0;
        var battle = st.battle ? (st.battle.kind === 'wild' ? '野生战斗中' : '战斗中') : (st.pending ? '等待确认' : (st.paused ? '已暂停' : '移动中'));
        var healTxt = state.farmHeal
            ? ' · 治疗 ' + farmHealCount + '（每 ' + farmHealEveryVal() + ' 次）'
            : '';
        var gemTxt = ' · 定点石 ' + farmGemCount + (farmGemLast ? '（' + farmGemLast + '）' : '');
        return {
            code: 'run',
            text: '运行中 · 第 ' + (ch + 1) + ' 章 ' + farmZhLabel(loc) +
                ' · ' + (Math.max(0, Math.min(total - 1, idx)) + 1) + '/' + total +
                ' · ' + battle + ' · 遭遇 ' + farmCount + ' 次' + healTxt + gemTxt
        };
    }
    function renderFarm() {
        if (!ui || !ui.farmOn) return;
        ui.farmOn.checked = !!state.farmOn;
        if (ui.swrowFarm) ui.swrowFarm.classList.toggle('dis', !state.farmOn);
        if (ui.farmHeal) ui.farmHeal.checked = !!state.farmHeal;
        if (ui.farmHealEvery) ui.farmHealEvery.value = String(farmHealEveryVal());
        if (ui.swrowFarmHeal) ui.swrowFarmHeal.classList.toggle('dis', !state.farmOn);
        if (ui.farmHealRow) ui.farmHealRow.classList.toggle('dis', !state.farmOn || !state.farmHeal);
        if (ui.farmSpotForce) ui.farmSpotForce.checked = !!state.farmSpotForce;
        if (ui.swrowFarmSpot) ui.swrowFarmSpot.classList.toggle('dis', !state.farmOn);
        if (ui.farmStaticForce) ui.farmStaticForce.checked = !!state.farmStaticForce;
        if (ui.swrowFarmStatic) ui.swrowFarmStatic.classList.toggle('dis', !state.farmOn);

        var list = farmChapterList();
        var effectiveCh = state.farmCh | 0;
        var hasCh = false;
        for (var i = 0; i < list.length; i++) if (list[i].idx === effectiveCh) { hasCh = true; break; }
        if (!hasCh && list.length) {
            // 未选或失效：优先取当前所在章节，其次第一个可选章节
            var curCh = -1;
            try {
                var adv0 = farmGetAdv();
                if (adv0) curCh = adv0.state.chapter | 0;
            } catch (e) { curCh = -1; }
            effectiveCh = list[0].idx;
            for (var c = 0; c < list.length; c++) if (list[c].idx === curCh) { effectiveCh = curCh; break; }
        }
        var locs = farmChapterLocs(effectiveCh);
        var loc = typeof state.farmLoc === 'string' ? state.farmLoc : '';
        var hasLoc = false;
        for (var j = 0; j < locs.length; j++) if (locs[j].name === loc) { hasLoc = true; break; }
        if (!hasLoc) loc = locs.length ? locs[0].name : '';

        if (ui.farmCh) {
            ui.farmCh.innerHTML = list.map(function (c) {
                return '<option value="' + c.idx + '"' + (c.idx === effectiveCh ? ' selected' : '') + ' title="' + hEsc(c.name) + '">第 ' +
                    (c.idx + 1) + ' 章 · ' + hEsc(farmZhLabel(c.name)) + '</option>';
            }).join('');
            ui.farmCh.value = String(effectiveCh);
        }
        if (ui.farmLoc) {
            ui.farmLoc.innerHTML = locs.map(function (l) {
                return '<option value="' + hEsc(l.name) + '"' + (l.name === loc ? ' selected' : '') + ' title="' + hEsc(l.name) + '">' +
                    hEsc(farmZhLabel(l.name)) + '（野生 ' + l.wild + '）</option>';
            }).join('');
            ui.farmLoc.value = loc;
        }
        if (ui.farmStat) {
            var info = farmStatusInfo();
            ui.farmStat.textContent = info.text;
            ui.farmStat.className = 'enc-spinfo farm-stat' + (info.code === 'run' ? ' ok' : (info.code === 'warn' ? ' warn' : ''));
        }
        if (ui.farmSpotInfo) {
            var spotTxt = farmSpotText(loc, effectiveCh);
            ui.farmSpotInfo.textContent = spotTxt;
            if (ui.farmSpotInfo.style) {
                ui.farmSpotInfo.style.display = spotTxt ? '' : 'none';
                ui.farmSpotInfo.style.whiteSpace = 'pre-line';
                if (spotTxt) {
                    ui.farmSpotInfo.style.maxHeight = '300px';
                    ui.farmSpotInfo.style.overflowY = 'auto';
                    ui.farmSpotInfo.style.userSelect = 'text';
                }
            }
        }
        if (ui.farmStaticInfo) {
            var staticTxt = farmStaticText(loc);
            ui.farmStaticInfo.textContent = staticTxt;
            if (ui.farmStaticInfo.style) {
                ui.farmStaticInfo.style.display = staticTxt ? '' : 'none';
                ui.farmStaticInfo.style.whiteSpace = 'pre-line';
                if (staticTxt) {
                    ui.farmStaticInfo.style.maxHeight = '300px';
                    ui.farmStaticInfo.style.overflowY = 'auto';
                    ui.farmStaticInfo.style.userSelect = 'text';
                }
            }
        }
    }

    // ---------------------------------------------------------------- 固定捕获率战斗（battle.rate）
    // 静态特殊遭遇（洛托姆本体与 5 种形态 13/255、红色暴鲤龙 3/255、花岩怪 13/255、卡比兽/暴雪王 25/255）
    // 开战时把节点上的 rate 写进 state.battle.rate，捕捉公式变为 p = min(CAPTURE_MAX, rate/255) × buff，
    // 不再读取 CAPTURE_BONUS。这里按「固定捕获率战斗捕捉 %」改写 battle.rate；关闭小开关 / 总开关时还原原始 rate。
    var fixedRatePatch = null; // { battle, orig }

    function capFixedOrigRate(st, b) {
        try {
            if (st && Array.isArray(st.nodes)) {
                var nd = st.nodes[st.node | 0];
                if (nd && typeof nd.rate === 'number' && isFinite(nd.rate)) return nd.rate;
            }
        } catch (e) { /* ignore */ }
        if (fixedRatePatch && fixedRatePatch.battle === b) return fixedRatePatch.orig;
        return b.rate;
    }

    function capSyncFixedRate() {
        if (!sealMod || farmInGameSandbox()) return;
        var adv = sealMod.Adventure, st;
        if (!adv) return;
        try { st = adv.state; } catch (e) { return; }
        if (!st) return;
        var b = st.battle;
        if (!b || typeof b !== 'object' || typeof b.rate !== 'number' || !isFinite(b.rate)) {
            if (fixedRatePatch && fixedRatePatch.battle !== b) fixedRatePatch = null;
            return;
        }
        // 团队战 Boss 的 rate 来自 RAID.CATCH（由「团队战捕捉 %」控制）；区域/世界 Boss 走各自配置，均不接管
        if (b.raid || b.zone) return;
        var orig;
        if (fixedRatePatch && fixedRatePatch.battle === b) {
            orig = fixedRatePatch.orig;
        } else {
            orig = capFixedOrigRate(st, b);
            fixedRatePatch = { battle: b, orig: orig };
        }
        var want;
        if (state.capOn && state.fixedOn) {
            var pct = Math.max(0, Math.min(100, num(state.fixedPct, DEFAULTS.fixedPct)));
            want = pct / 100 * 255;
        } else {
            want = orig;
        }
        try { if (b.rate !== want) b.rate = want; } catch (e) { /* ignore */ }
    }

    // ---------------------------------------------------------------- 口味（TASTES.draw）

    // 按当前选择生成与原版 draw() 结构一致的口味对象：
    // { h: 不喜欢属性, up: { 喜欢属性: BASE() }, sw: {}, n: 0 }
    function tasteBuildTaste(prev) {
        var tm = tasteMod || (sealMod && sealMod.TASTES);
        if (!tm) return null;
        var like = TASTE_STATS.indexOf(state.tasteLike) >= 0 ? state.tasteLike : DEFAULTS.tasteLike;
        var hate = TASTE_STATS.indexOf(state.tasteHate) >= 0 ? state.tasteHate : '';
        if (hate === like) hate = ''; // 喜欢与不喜欢不能相同 → 自动随机避开喜欢
        if (!hate) {
            var pool = TASTE_STATS.filter(function (st) {
                return st !== like && !(prev && prev.h === st);
            });
            if (!pool.length) pool = TASTE_STATS.filter(function (st) { return st !== like; });
            hate = pool[Math.floor(Math.random() * pool.length)] || (like === 'atk' ? 'def' : 'atk');
        }
        var baseVal = TASTE_BASE_FALLBACK;
        try {
            if (typeof tm.BASE === 'function') {
                var b = +tm.BASE();
                if (b > 0 && isFinite(b)) baseVal = b;
            }
        } catch (e) { /* ignore */ }
        var up = {};
        up[like] = Math.round(baseVal * 1e6) / 1e6;
        return { h: hate, up: up, sw: {}, n: 0 };
    }

    function tasteInstalled() {
        return !!(tasteMod && tastePatch && tastePatch.mod === tasteMod && tasteMod.draw === tastePatch.wrapped);
    }
    function tasteFeedInstalled() {
        return !!(tasteMod && tasteFeedPatch && tasteFeedPatch.mod === tasteMod && tasteMod.feed === tasteFeedPatch.wrapped);
    }
    function tasteBoostGainVal() {
        var g = num(state.tasteBoostGain, DEFAULTS.tasteBoostGain);
        return g > 0 ? g : DEFAULTS.tasteBoostGain;
    }

    // 彩色方块增强：原版 TASTES.feed 每次只给 up[属性] +1；开启后额外补到每次 +gain 点。
    // 仍遵守游戏上限：单属性 up ≤ MAX(25) 且各属性加成总和 ≤ CAP(0.2)，保证存档通过 TASTES.valid 且可重载。
    function tasteBoostFeedResult(tm, flavor, res) {
        if (!res || res.no || !res.t || !res.t.up) return res;
        if (TASTE_STATS.indexOf(flavor) < 0) return res;
        var gain = tasteBoostGainVal();
        if (!(gain > 1.000001)) return res;
        var cur = num(res.t.up[flavor], 0);
        if (!(cur > 0)) return res;
        var effFn = tm.eff, finvFn = tm.finv;
        if (typeof effFn !== 'function' || typeof finvFn !== 'function') return res;
        var capTotal = +effFn(1e9);      // 满档总加成（原版 CONFIG.TASTES.CAP = 0.2）
        var maxRaw = +finvFn(capTotal);  // 单一属性满档所需点数（原版 MAX = 25）
        if (!(capTotal > 0) || !(maxRaw > 0)) return res;
        var otherEff = 0;
        for (var i = 0; i < TASTE_STATS.length; i++) {
            var st = TASTE_STATS[i];
            if (st === flavor) continue;
            var ov = num(res.t.up[st], 0);
            if (ov > 0) otherEff += +effFn(ov) || 0;
        }
        var room = capTotal - otherEff;
        var capRaw = room > 0 ? +finvFn(room) : 0;
        var want = Math.min(maxRaw, capRaw, cur + (gain - 1));
        want = Math.round(want * 1e6) / 1e6;
        if (want > cur + 1e-9) res.t.up[flavor] = want;
        return res;
    }

    // 包装 TASTES.feed（__seal 锁定时跳过 feed 锁定）：仅开关开启时追加点数，关闭 / 异常原样返回
    function tasteFeedInstall() {
        var tm = (sealMod && sealMod.TASTES) || tasteMod;
        if (!tm) return false;
        tasteMod = tm;
        if (typeof tm.feed !== 'function') return false;
        if (tm.feed.__pcTasteFeedWrap && tm.feed.__pcTasteFeedWrap.mod === tm) {
            tasteFeedPatch = tm.feed.__pcTasteFeedWrap;
            return true;
        }
        var orig = tm.feed;
        var wrapped = function (taste, flavor) {
            var res = orig.apply(this, arguments);
            if (!state.tasteBoostOn) return res;
            try { return tasteBoostFeedResult(tm, flavor, res); } catch (e) { return res; }
        };
        var patch = { mod: tm, orig: orig, wrapped: wrapped };
        wrapped.__pcTasteFeedWrap = patch;
        try { tm.feed = wrapped; } catch (e) { /* ignore */ }
        if (tm.feed !== wrapped) {
            try {
                origDefineProperty(tm, 'feed', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (tm.feed === wrapped) {
            tasteFeedPatch = patch;
            return true;
        }
        return false;
    }

    // 包装 TASTES.draw：开关开启时强制返回设定口味，关闭 / 异常时回退原版随机
    function tasteInstall() {
        var tm = sealMod && sealMod.TASTES;
        if (!tm) return false;
        tasteMod = tm;
        try { tasteFeedInstall(); } catch (e) { /* ignore */ }
        if (typeof tm.draw !== 'function') return false;
        if (tm.draw.__pcTasteWrap && tm.draw.__pcTasteWrap.mod === tm) {
            tastePatch = tm.draw.__pcTasteWrap;
            return true;
        }
        var orig = tm.draw;
        var wrapped = function (prev, rng) {
            if (state.tasteOn) {
                try {
                    var forced = tasteBuildTaste(prev);
                    if (forced) return forced;
                } catch (e) { /* ignore */ }
            }
            return orig.call(this, prev, rng);
        };
        var patch = { mod: tm, orig: orig, wrapped: wrapped };
        wrapped.__pcTasteWrap = patch;
        try { tm.draw = wrapped; } catch (e) { /* ignore */ }
        if (tm.draw !== wrapped) {
            try {
                origDefineProperty(tm, 'draw', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (tm.draw === wrapped) {
            tastePatch = patch;
            return true;
        }
        return false;
    }

    function tasteInfoText() {
        var base;
        if (!state.tasteOn) base = '未启用 · 按原版随机';
        else if (!sealMod || !sealMod.TASTES) base = '等待口味模块';
        else if (!tasteInstalled()) base = '未接管 TASTES.draw · 请刷新重试';
        else {
            var like = TASTE_STATS.indexOf(state.tasteLike) >= 0 ? state.tasteLike : DEFAULTS.tasteLike;
            var hate = state.tasteHate;
            var hateTxt = (TASTE_STATS.indexOf(hate) >= 0 && hate !== like) ? TASTE_NAMES[hate] : '随机（避开喜欢）';
            base = '已启用 · 喜欢 ' + TASTE_NAMES[like] + '（×1.1）· 不喜欢 ' + hateTxt + '（×0.8）';
        }
        var boost;
        if (!state.tasteBoostOn) boost = '彩色方块增强：关闭（原版每次 +1 点）';
        else if (!sealMod || !sealMod.TASTES) boost = '彩色方块增强：等待口味模块';
        else if (!tasteFeedInstalled()) boost = '彩色方块增强：未接管 TASTES.feed · 请刷新重试';
        else {
            var g = tasteBoostGainVal();
            var gTxt = String(Math.round(g * 1e6) / 1e6);
            boost = g >= 25 - 1e-9
                ? '彩色方块增强：每次 +' + gTxt + ' 点（一次满档 +20%）'
                : '彩色方块增强：每次 +' + gTxt + ' 点（原版 +1，满 25 点 = +20%）';
        }
        return base + ' · ' + boost;
    }
    function renderTaste() {
        if (!ui) return;
        if (ui.tasteOn) ui.tasteOn.checked = !!state.tasteOn;
        if (ui.tasteLike) {
            ui.tasteLike.value = TASTE_STATS.indexOf(state.tasteLike) >= 0 ? state.tasteLike : DEFAULTS.tasteLike;
        }
        if (ui.tasteHate) {
            ui.tasteHate.value = TASTE_STATS.indexOf(state.tasteHate) >= 0 ? state.tasteHate : '';
        }
        if (ui.swrowTaste) ui.swrowTaste.classList.toggle('dis', !state.tasteOn);
        if (ui.tasteLikeRow) ui.tasteLikeRow.classList.toggle('dis', !state.tasteOn);
        if (ui.tasteHateRow) ui.tasteHateRow.classList.toggle('dis', !state.tasteOn);
        if (ui.tasteBoostOn) ui.tasteBoostOn.checked = !!state.tasteBoostOn;
        var bg = tasteBoostGainVal();
        if (ui.tasteBoostGain) setCtrlValue(ui.tasteBoostGain, bg);
        if (ui.xpPicks && ui.xpPicks.tasteBoostGain) setCtrlValue(ui.xpPicks.tasteBoostGain, bg);
        if (ui.tasteBoostRow) ui.tasteBoostRow.classList.toggle('dis', !state.tasteBoostOn);
        if (ui.tasteInfo) ui.tasteInfo.textContent = tasteInfoText();
    }

    // ---------------------------------------------------------------- 自动孵蛋（PENSION / 孵化器）

    var HATCH_POLL_MS = 1000;        // 自动检查间隔（毫秒）
    var HATCH_RETRY_NET = 6000;      // openEgg 网络失败后的重试间隔
    var HATCH_RETRY_SOON = 15000;    // openEgg 返回 soon 后的重试间隔
    var HATCH_RETRY_LOGIN = 20000;   // 未登录 / 云服务等待时的重试间隔
    var HATCH_MAX_LOG = 6;           // 保留最近几条孵出记录

    var hatchTimer = null;           // 轮询定时器
    var hatchBusy = false;           // 正在等待 openEgg（异步）返回
    var hatchCool = {};              // 蛋 uid → 该颗蛋下次可重试的时间
    var hatchRetryAt = 0;            // 整体退避截止时间（服务器 / 登录等待）
    var hatchWait = '';              // 最近 openEgg 失败原因：off / auth / soon / net
    var hatchLastErr = '';           // 最近一次错误信息
    var hatchCount = 0;              // 本次页面会话自动孵出数量
    var hatchShinyN = 0;             // 其中异色数量
    var hatchDupN = 0;               // 其中重复（自动换糖果 / 经验）数量
    var hatchLog = [];               // 最近孵出记录

    function hatchGame() {
        return (sealMod && sealMod.Game) ? sealMod.Game : null;
    }

    // 与游戏一致的当前时间（优先游戏时钟 Game.time()，离线回退系统时间）
    function hatchNow() {
        var g = hatchGame();
        try {
            if (g && typeof g.time === 'function') {
                var t = +g.time();
                if (isFinite(t) && t > 0) return t;
            }
        } catch (e) { /* ignore */ }
        return Date.now();
    }

    function hatchPension() {
        var g = hatchGame();
        if (!g) return null;
        try {
            if (typeof g.pension === 'function') return g.pension();
            if (g.S && g.S.pension) return g.S.pension;
        } catch (e) { /* ignore */ }
        return null;
    }

    function hatchEggList() {
        var p = hatchPension();
        return (p && Array.isArray(p.eggs)) ? p.eggs : [];
    }

    // 单颗蛋是否已到孵化时间（优先用游戏的 eggReady(egg, now)，与游戏时钟一致）
    function hatchEggReady(egg) {
        if (!egg) return false;
        var g = hatchGame();
        try {
            if (g && typeof g.eggReady === 'function') return !!g.eggReady(egg);
        } catch (e) { /* ignore */ }
        var t = +egg.hatchAt;
        return isFinite(t) && hatchNow() >= t;
    }

    // ---- 蛋闪 / 刺刺耳皮卡丘预测（与游戏 PENSION 固定随机同一公式） ----
    var HATCH_SPIKY_FORM = 17201;            // 刺刺耳皮卡丘形态 id（PENSION.SPIKY_PICHU.form）
    var HATCH_HASH_FO = [24348, 41597, 15337, 49222];
    var hatchRevEvoCache = { src: null, map: null };

    // 与游戏内部 Oo(str) 相同的 53 位哈希（Game.fixedRoll 不可用时本地回退）
    function hatchHashStr(str) {
        var a = 1779033703 ^ ((HATCH_HASH_FO[0] << 16) | HATCH_HASH_FO[1]);
        var b = 3144134277 ^ ((HATCH_HASH_FO[2] << 16) | HATCH_HASH_FO[3]);
        var str2 = String(str);
        for (var i = 0; i < str2.length; i++) {
            var c = str2.charCodeAt(i);
            a = Math.imul(a ^ c, 2654435761);
            b = Math.imul(b ^ c, 1597334677);
        }
        a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
        b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
        return (4294967296 * (2097151 & b) + (a >>> 0)) / 9007199254740992;
    }
    // 与游戏 vo() 一致的训练家身份串 `${trainer.since}:${trainer.id}`
    function hatchIdentity(save) {
        var tr = (save && save.trainer) || null;
        var g = hatchGame();
        try { if (g && g.S && g.S.trainer) tr = g.S.trainer; } catch (e) { /* ignore */ }
        if (!tr) return ':';
        return (tr.since == null ? '' : tr.since) + ':' + (tr.id == null ? '' : tr.id);
    }
    // 游戏固定随机 Eo(kind, seed, variant)：优先直接调用 Game.fixedRoll，失败时用同公式本地复算
    function hatchFixedRoll(kind, seed, variant, save) {
        var g = hatchGame();
        if (g && typeof g.fixedRoll === 'function') {
            try {
                var r = +g.fixedRoll(kind, seed, variant || 0);
                if (r >= 0 && r <= 1) return r;
            } catch (e) { /* ignore */ }
        }
        return hatchHashStr(hatchIdentity(save) + '|' + kind + '|' + seed + '|' + (variant || 0));
    }
    function hatchPensionCfg() {
        try {
            var C = sealMod && sealMod.CONFIG;
            if (C && C.PENSION) return C.PENSION;
        } catch (e) { /* ignore */ }
        return null;
    }
    function hatchSpikyCfg() {
        var P = hatchPensionCfg() || {};
        var sp = P.SPIKY_PICHU || {};
        var parents = Array.isArray(sp.parents) && sp.parents.length ? sp.parents : [25, 26];
        return {
            egg: sp.egg != null ? +sp.egg : 172,
            form: sp.form != null ? +sp.form : HATCH_SPIKY_FORM,
            parents: parents,
            rate: (isFinite(+sp.rate) && +sp.rate > 0) ? +sp.rate : 0.01
        };
    }
    // 蛋闪阈值：优先 Game.eggRate(egg)（与游戏开蛋同一函数），否则按 PENSION 字段复算
    function hatchEggRate(egg) {
        var g = hatchGame();
        if (g && typeof g.eggRate === 'function') {
            try {
                var r = +g.eggRate(egg);
                if (r > 0 && isFinite(r)) return Math.min(1, r);
            } catch (e) { /* ignore */ }
        }
        var P = hatchPensionCfg() || {};
        var base = +P.SHINY_RATE;
        if (!(base > 0)) base = 1 / 512;
        if (g && typeof g.pensionShinyRate === 'function') {
            try {
                var b2 = +g.pensionShinyRate(egg && egg.reg);
                if (b2 > 0) base = b2;
            } catch (e2) { /* ignore */ }
        }
        var rate = base;
        var sp = egg && egg.sp != null ? +egg.sp : 0;
        if (sp) {
            var pr = sp === 2 ? +P.SHINY_PARENT_RATE : +P.SHINY_PARENT_RATE_OLD;
            if (!(pr > 0)) pr = sp === 2 ? 1 / 16 : 0.1;
            rate = Math.max(pr, base);
        }
        if (egg && egg.bx) rate *= (+P.SHINY_BERRY_MULT > 0 ? +P.SHINY_BERRY_MULT : 2);
        return Math.min(1, rate);
    }
    function hatchPctText(rate) {
        if (!(rate > 0)) return '0%';
        var pct = rate * 100;
        var v = pct >= 1 ? Math.round(pct * 100) / 100 : Math.round(pct * 1000) / 1000;
        return v + '%';
    }
    function hatchOddsText(rate) {
        if (!(rate > 0)) return '0%';
        var inv = 1 / rate;
        var frac = Math.abs(inv - Math.round(inv)) < 0.05 ? ('1/' + Math.round(inv)) : ('1/' + inv.toFixed(1));
        return hatchPctText(rate) + '（' + frac + '）';
    }
    function hatchRollText(r) {
        if (r == null || !isFinite(+r)) return '—';
        return (+r).toFixed(6);
    }
    // 蛋 id → 展示名称（含刺刺耳皮卡丘 / 飘浮泡泡说明）
    function hatchEggSpeciesName(id) {
        var n = +id || 0;
        var sp = hatchSpikyCfg();
        if (n === sp.form) return '刺刺耳皮卡丘';
        if (n === CASTFORM_BASE) {
            var cs = hatchCastState();
            if (cs && cs.form && +cs.form !== CASTFORM_BASE) {
                return '飘浮泡泡（此刻孵化为 ' + hatchCastFormName(cs.form) + '）';
            }
            return '飘浮泡泡（孵化时按寄养屋天气定形态）';
        }
        return hatchMonName(n);
    }
    // 孵蛋亲代可选列表（与游戏 canLay 队列 Game.pensionLayers 一致）
    function hatchEligibleParents() {
        var g = hatchGame();
        if (g && typeof g.pensionLayers === 'function') {
            try {
                var arr = g.pensionLayers();
                if (Array.isArray(arr)) {
                    var out = [];
                    for (var i = 0; i < arr.length; i++) {
                        var m = arr[i] && arr[i].mon ? arr[i].mon : arr[i];
                        if (m && m.id != null) out.push(m);
                    }
                    if (out.length || !arr.length) return out;
                }
            } catch (e) { /* ignore */ }
        }
        var p = hatchPension();
        var P = hatchPensionCfg() || {};
        var noEgg = Array.isArray(P.NO_EGG) ? P.NO_EGG : [132];
        var noEggForms = Array.isArray(P.NO_EGG_FORMS) ? P.NO_EGG_FORMS : [];
        var res = [];
        var mons = (p && Array.isArray(p.mons)) ? p.mons : [];
        for (var j = 0; j < mons.length; j++) {
            var mon = mons[j] && mons[j].mon ? mons[j].mon : mons[j];
            if (!mon || mon.id == null) continue;
            var id = +mon.id;
            if (id === 132) continue; // 百变怪只负责配对，不产蛋
            if (noEgg.indexOf(id) >= 0) continue;
            if (noEggForms.indexOf(id) >= 0) continue;
            res.push(mon);
        }
        return res;
    }
    // 反向进化表：to → from（与游戏 Ur() 逐级回溯到最初形态一致）
    function hatchRevEvo() {
        var evo = null;
        try { evo = (sealMod && sealMod.EVOLUTIONS) || null; } catch (e) { evo = null; }
        if (!evo) return {};
        if (hatchRevEvoCache.src === evo) return hatchRevEvoCache.map;
        var map = {};
        Object.keys(evo).forEach(function (from) {
            var arr = evo[from] || [];
            for (var i = 0; i < arr.length; i++) {
                var to = arr[i] && +arr[i].to;
                if (to && map[to] == null) map[to] = +from;
            }
        });
        hatchRevEvoCache = { src: evo, map: map };
        return map;
    }
    // 亲代 → 蛋的基础物种（与游戏 xr 一致：PENSION.LAYS → FORMS.eggOf → 回溯最初形态）
    function hatchBaseEggId(monId) {
        var id = +monId || 0;
        var P = hatchPensionCfg() || {};
        if (P.LAYS && P.LAYS[id] != null) return +P.LAYS[id];
        var F = null;
        try { F = (sealMod && sealMod.FORMS) || null; } catch (e) { F = null; }
        var baseId = id;
        if (F && typeof F.baseOf === 'function') {
            try { var b = +F.baseOf(id); if (b > 0) baseId = b; } catch (e2) { /* ignore */ }
        }
        if (P.LAYS && P.LAYS[baseId] != null) return +P.LAYS[baseId];
        if (F && typeof F.eggOf === 'function') {
            try {
                var e1 = +F.eggOf(id);
                if (e1 > 0) return e1;
                var e2 = +F.eggOf(baseId);
                if (e2 > 0) return e2;
            } catch (e3) { /* ignore */ }
        }
        var rev = hatchRevEvo();
        var cur = baseId, guard = 0;
        while (guard++ < 8 && rev[cur] != null && rev[cur] !== cur) cur = rev[cur];
        return cur || id;
    }
    // 单颗已产出的蛋：异色 / 刺刺耳皮卡丘预测（与游戏 qo() 一致：shiny 属性 → so(服务器) → k 固定随机 → uid/laidAt 哈希）
    function hatchPredictEgg(egg, save) {
        var sp = hatchSpikyCfg();
        var res = {
            id: egg && egg.id != null ? +egg.id : 0,
            shiny: false, confirmed: false, source: 'none', roll: null, rate: 0, spiky: false
        };
        if (!egg) return res;
        res.rate = hatchEggRate(egg);
        res.spiky = res.id === sp.form;
        if (Object.prototype.hasOwnProperty.call(egg, 'shiny')) {
            res.shiny = !!egg.shiny;
            res.confirmed = true;
            res.source = 'shiny';
        } else if (typeof egg.so === 'number') {
            res.shiny = egg.so === 1;
            res.confirmed = true;
            res.source = 'server';
        } else if (Number.isInteger(egg.k)) {
            res.roll = hatchFixedRoll('egg', egg.k, 0, save);
            res.shiny = res.roll < res.rate;
            res.source = 'k';
        } else if (egg.uid != null || egg.laidAt != null) {
            res.roll = hatchHashStr(String(egg.uid != null ? egg.uid : egg.laidAt));
            res.shiny = res.roll < res.rate;
            res.source = 'legacy';
        }
        return res;
    }
    function hatchShinyBrief(pred) {
        if (!pred) return '无法预测';
        if (pred.confirmed) {
            var tag = pred.source === 'server' ? '服务器已确认' : '已确认';
            return (pred.shiny ? '异色★' : '非异色') + '（' + tag + '）';
        }
        if (pred.roll == null) return '无法预测（缺少固定随机序号）';
        return (pred.shiny ? '蛋闪★' : '非闪') +
            '（roll ' + hatchRollText(pred.roll) + (pred.shiny ? ' < ' : ' ≥ ') +
            '阈值 ' + hatchPctText(pred.rate) + '）';
    }
    // 预测未来第 i 颗蛋（按当前寄养屋可产蛋亲代 + 下一随机序号 k 推算，与游戏 xr() 同序）
    function hatchPredictNext(save, count) {
        var g = hatchGame();
        var p = hatchPension();
        var res = { ok: false, reason: '', eggs: [], laid: 0, waitMs: -1, full: false, bx: 0 };
        if (!g || typeof g.pension !== 'function') { res.reason = '等待游戏加载'; return res; }
        if (!p) { res.reason = '寄养屋尚未初始化'; return res; }
        var ditto = false;
        try { if (typeof g.pensionHasDitto === 'function') ditto = !!g.pensionHasDitto(); } catch (e) { /* ignore */ }
        if (!ditto) {
            var pm = Array.isArray(p.mons) ? p.mons : [];
            for (var di = 0; di < pm.length; di++) {
                var dm = pm[di] && pm[di].mon ? pm[di].mon : pm[di];
                if (dm && +dm.id === 132) { ditto = true; break; }
            }
        }
        var parents = hatchEligibleParents();
        var eggs = Array.isArray(p.eggs) ? p.eggs : [];
        var cap = 4;
        try { if (typeof g.penOpen === 'function') { var c = +g.penOpen('eggs'); if (isFinite(c) && c > 0) cap = c; } } catch (e2) { /* ignore */ }
        res.full = eggs.length >= cap;
        var laid = (p.laid != null && isFinite(+p.laid)) ? Math.floor(+p.laid)
            : ((save && save.stats && isFinite(+save.stats.hatched)) ? Math.floor(+save.stats.hatched) + eggs.length : eggs.length);
        res.laid = laid;
        var P = hatchPensionCfg() || {};
        var eggMs = (+P.EGG_MIN > 0 ? +P.EGG_MIN : 240) * 60000;
        var goal = (+p.eggGoal > 0) ? +p.eggGoal : (parents.length ? eggMs : 0);
        res.waitMs = goal > 0 ? Math.max(0, goal - (+p.egg || 0)) : -1;
        res.bx = Math.max(0, Math.floor(+p.bx || 0));
        if (!ditto) { res.reason = '寄养屋里没有百变怪（需要百变怪 + 可产蛋的宝可梦才会产蛋）'; return res; }
        if (!parents.length) { res.reason = '寄养屋里没有可产蛋的宝可梦（百变怪本身不产蛋）'; return res; }
        var n = Math.max(1, Math.floor(+count || 1));
        var sp = hatchSpikyCfg();
        for (var i = 0; i < n; i++) {
            var k = laid + i;
            // 1) 选亲代：xr() 里 ca.roll(0) = Eo('egg', k, 1)
            var rPar = hatchFixedRoll('egg', k, 1, save);
            var pIdx = Math.floor(rPar * parents.length);
            if (pIdx < 0) pIdx = 0;
            if (pIdx >= parents.length) pIdx = parents.length - 1;
            var par = parents[pIdx];
            var baseId = hatchBaseEggId(par.id);
            // 2) 刺刺耳皮卡丘：蛋为皮丘(172) + 亲代为皮卡丘/雷丘 + ca.roll(1) = Eo('egg', k, 2) < rate
            var rollSpiky = null, spiky = false;
            if (baseId === sp.egg) {
                rollSpiky = hatchFixedRoll('egg', k, 2, save);
                var parBase = +par.id;
                try {
                    var FF = sealMod && sealMod.FORMS;
                    if (FF && typeof FF.baseOf === 'function') { var pb = +FF.baseOf(par.id); if (pb > 0) parBase = pb; }
                } catch (e4) { /* ignore */ }
                spiky = (sp.parents.indexOf(+par.id) >= 0 || sp.parents.indexOf(parBase) >= 0) && rollSpiky < sp.rate;
            }
            var eggId = spiky ? sp.form : baseId;
            // 3) 蛋闪：蛋继承亲代 shiny→sp=2 与莓果 buff(bx) 阈值，roll = Eo('egg', k, 0)
            var fakeEgg = {
                id: eggId, reg: par.reg, sp: par.shiny ? 2 : 0,
                bx: i < res.bx ? 1 : 0, k: k
            };
            var rate = hatchEggRate(fakeEgg);
            var roll = hatchFixedRoll('egg', k, 0, save);
            res.eggs.push({
                k: k, parentId: +par.id, parentName: hatchMonName(+par.id),
                baseId: baseId, id: eggId, spiky: spiky, rollSpiky: rollSpiky,
                shiny: roll < rate, roll: roll, rate: rate
            });
        }
        res.ok = true;
        return res;
    }
    // 蛋闪 / 刺刺耳皮卡丘预测文本（孵蛋页展示）
    function hatchPredText(save) {
        var sv = save || readGameSave();
        var out = [];
        var g = hatchGame();
        if (!g || typeof g.pension !== 'function') {
            return '等待游戏加载';
        }
        var p = hatchPension();
        if (!p) return '寄养屋尚未初始化';
        var sp = hatchSpikyCfg();
        var eggs = hatchEggList();
        var now = hatchNow();
        var shinyN = 0, spikyN = 0;
        out.push('【孵化器现有蛋 · ' + eggs.length + ' 枚】');
        if (!eggs.length) {
            out.push('孵化器里还没有蛋。');
        } else {
            for (var i = 0; i < eggs.length; i++) {
                var egg = eggs[i];
                if (!egg) continue;
                var pred = hatchPredictEgg(egg, sv);
                if (pred.shiny) shinyN++;
                if (pred.spiky) spikyN++;
                var eta;
                if (hatchEggReady(egg)) eta = '已就绪';
                else {
                    var left = (+egg.hatchAt) - now;
                    eta = isFinite(left) && left > 0 ? ('还需 ' + hatchFmtMs(left)) : '计时中';
                }
                var line = '· ' + hatchEggSpeciesName(pred.id) + ' #' + pred.id + ' · ' + eta + ' · ' + hatchShinyBrief(pred);
                if (pred.spiky) line += ' · 刺刺耳皮卡丘★';
                else if (+egg.id === sp.egg) line += ' · 普通皮丘（非刺刺耳）';
                out.push(line);
            }
            out.push('小计：预测蛋闪 ' + shinyN + ' 枚 · 刺刺耳皮卡丘 ' + spikyN + ' 枚（阈值按蛋率 ' +
                hatchOddsText(hatchEggRate(eggs[0])) + ' 等各自计算）');
        }
        var next = hatchPredictNext(sv, 4);
        out.push('【下一颗蛋预测 · 按当前亲代与固定随机】');
        if (!next.ok) {
            out.push(next.reason);
        } else {
            var waitTxt = next.waitMs >= 0 ? ('约 ' + hatchFmtMs(next.waitMs) + '后') : '';
            if (next.full) out.push('⚠ 孵化器已满，需先孵出/腾出空位才会产蛋');
            if (next.bx > 0) out.push('神秘果加成：接下来 ' + next.bx + ' 颗蛋蛋闪率 ×' + ((hatchPensionCfg() || {}).SHINY_BERRY_MULT || 2));
            for (var j = 0; j < next.eggs.length; j++) {
                var ne = next.eggs[j];
                var flash = (ne.shiny ? '蛋闪★' : '非闪') + '（roll ' + hatchRollText(ne.roll) +
                    (ne.shiny ? ' < ' : ' ≥ ') + '阈值 ' + hatchPctText(ne.rate) + '）';
                var line2 = '· 未来第 ' + (j + 1) + ' 颗' + (j === 0 && waitTxt ? '（' + waitTxt + '）' : '') +
                    '：' + hatchEggSpeciesName(ne.id) + '（亲代 ' + ne.parentName + '） · ' + flash;
                if (ne.baseId === sp.egg) {
                    if (ne.spiky) line2 += ' · 刺刺耳皮卡丘★（roll ' + hatchRollText(ne.rollSpiky) + ' < ' + hatchPctText(sp.rate) + '）';
                    else line2 += ' · 非刺刺耳（roll ' + hatchRollText(ne.rollSpiky) + ' ≥ ' + hatchPctText(sp.rate) + '）';
                }
                line2 += ' · k=' + ne.k;
                out.push(line2);
            }
            var waitN = 0;
            try { if (typeof g.eggsWaitingN === 'function') waitN = Math.max(0, +g.eggsWaitingN() || 0); } catch (e5) { waitN = 0; }
            if (waitN > 0) out.push('⚠ 有 ' + waitN + ' 枚等待入孵的蛋（活动/赠送蛋）会先占用随机序号，预测序号可能顺延');
        }
        out.push('※ 固定随机：roll 由 训练家身份 + 蛋序号 k 计算（与游戏离线开蛋同一公式）；联网开蛋以服务器确认为准。');
        return out.join('\n');
    }

    function hatchEscHtml(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function hatchEggSprite(id) {
        var n = +id || 0;
        var sp = hatchSpikyCfg();
        if (n === sp.form) n = +sp.egg || 172;
        else if (n >= 35101 && n <= 35103) n = 351;
        else if (n > 100000) n = Math.floor(n / 1000) || 1;
        return ASSET_BASE + 'pokemon/' + Math.max(1, n) + '.png';
    }
    // 蛋闪 / 刺刺耳皮卡丘预测（结构化界面；数据来自同一 hatchPredictEgg / hatchPredictNext）
    function hatchPredHtml(save) {
        var sv = save || readGameSave();
        var g = hatchGame();
        if (!g || typeof g.pension !== 'function') {
            return '<div class="ht-empty">等待寄养屋接口</div>';
        }
        var p = hatchPension();
        if (!p) return '<div class="ht-empty">寄养屋尚未初始化</div>';
        var sp = hatchSpikyCfg();
        var eggs = hatchEggList();
        var now = hatchNow();
        var shinyN = 0, spikyN = 0, rows = [];
        for (var i = 0; i < eggs.length; i++) {
            var egg = eggs[i];
            if (!egg) continue;
            var pred = hatchPredictEgg(egg, sv);
            if (pred.shiny) shinyN++;
            if (pred.spiky) spikyN++;
            var ready = hatchEggReady(egg);
            var eta;
            if (ready) eta = '已就绪';
            else {
                var left = (+egg.hatchAt) - now;
                eta = isFinite(left) && left > 0 ? ('还需 ' + hatchFmtMs(left)) : '计时中';
            }
            var sideTxt = '';
            if (pred.spiky) sideTxt = '刺刺耳★';
            else if (+egg.id === sp.egg) sideTxt = '普通皮丘';
            var pill, detail, cls;
            if (pred.confirmed) {
                pill = pred.shiny ? '异色★' : '非异色';
                detail = pred.source === 'server' ? '服务器确认' : '已确认';
                cls = pred.shiny ? 'shiny' : 'plain';
            } else if (pred.roll != null) {
                pill = pred.shiny ? '蛋闪★' : '非闪';
                detail = hatchRollText(pred.roll) + (pred.shiny ? ' < ' : ' ≥ ') + hatchPctText(pred.rate);
                cls = pred.shiny ? 'shiny' : 'plain';
            } else {
                pill = '无法预测';
                detail = '缺少随机序号';
                cls = 'plain';
            }
            rows.push('<div class="ht-row' + (ready ? ' ready' : '') + '">' +
                '<img class="ht-ico" src="' + hatchEscHtml(hatchEggSprite(pred.id)) + '" alt="">' +
                '<div class="ht-main">' +
                '<div class="ht-name">' + hatchEscHtml(hatchEggSpeciesName(pred.id)) + '<span class="ht-id">#' + pred.id + '</span></div>' +
                '<div class="ht-sub"><span class="ht-tag' + (ready ? ' ok' : '') + '">' + hatchEscHtml(eta) + '</span>' +
                (sideTxt ? '<span class="ht-tag' + (pred.spiky ? ' gold' : '') + '">' + hatchEscHtml(sideTxt) + '</span>' : '') +
                '</div></div>' +
                '<div class="ht-res"><span class="ht-pill ' + cls + '">' + pill + '</span>' +
                '<div class="ht-roll">' + hatchEscHtml(detail) + '</div></div>' +
                '</div>');
        }
        var out = [];
        out.push('<div class="ht-sec-head"><span class="ht-sec-title">现有蛋</span><span class="ht-count">' + eggs.length + ' 枚</span>' +
            (eggs.length ? '<span class="ht-sum">蛋闪 <b>' + shinyN + '</b> · 刺刺耳 <b>' + spikyN + '</b></span>' : '') + '</div>');
        if (!eggs.length) out.push('<div class="ht-empty">孵化器里还没有蛋</div>');
        else out.push('<div class="ht-list">' + rows.join('') + '</div>');

        var next = hatchPredictNext(sv, 4);
        var waitHead = '';
        if (next.ok && next.waitMs >= 0) {
            waitHead = '<span class="ht-wait">约 ' + hatchEscHtml(hatchFmtMs(next.waitMs)) + '后</span>';
        }
        out.push('<div class="ht-sec-head ht-gap"><span class="ht-sec-title">下一颗蛋</span>' + waitHead + '</div>');
        if (!next.ok) {
            out.push('<div class="ht-empty">' + hatchEscHtml(next.reason) + '</div>');
        } else {
            if (next.full) out.push('<div class="ht-note warn">孵化器已满</div>');
            if (next.bx > 0) {
                out.push('<div class="ht-note">神秘果加成：接下来 ' + next.bx + ' 颗蛋闪率 ×' +
                    ((hatchPensionCfg() || {}).SHINY_BERRY_MULT || 2) + '</div>');
            }
            var nrows = [];
            for (var j = 0; j < next.eggs.length; j++) {
                var ne = next.eggs[j];
                var sub = '亲代 ' + hatchEscHtml(ne.parentName) + '<span class="ht-dot">·</span>k=' + ne.k;
                if (ne.baseId === sp.egg) {
                    if (ne.spiky) {
                        sub += '<span class="ht-dot">·</span><span class="ht-tag gold">刺刺耳★</span>' +
                            hatchRollText(ne.rollSpiky) + ' &lt; ' + hatchPctText(sp.rate);
                    } else {
                        sub += '<span class="ht-dot">·</span>普通皮丘 ' + hatchRollText(ne.rollSpiky) + ' ≥ ' + hatchPctText(sp.rate);
                    }
                }
                nrows.push('<div class="ht-row">' +
                    '<span class="ht-idx">' + (j + 1) + '</span>' +
                    '<img class="ht-ico" src="' + hatchEscHtml(hatchEggSprite(ne.id)) + '" alt="">' +
                    '<div class="ht-main">' +
                    '<div class="ht-name">' + hatchEscHtml(hatchEggSpeciesName(ne.id)) + '<span class="ht-id">#' + ne.id + '</span></div>' +
                    '<div class="ht-sub">' + sub + '</div></div>' +
                    '<div class="ht-res"><span class="ht-pill ' + (ne.shiny ? 'shiny' : 'plain') + '">' + (ne.shiny ? '蛋闪★' : '非闪') + '</span>' +
                    '<div class="ht-roll">' + hatchRollText(ne.roll) + (ne.shiny ? ' &lt; ' : ' ≥ ') + hatchPctText(ne.rate) + '</div></div>' +
                    '</div>');
            }
            out.push('<div class="ht-list">' + nrows.join('') + '</div>');
            var waitN = 0;
            try { if (typeof g.eggsWaitingN === 'function') waitN = Math.max(0, +g.eggsWaitingN() || 0); } catch (e5) { waitN = 0; }
            if (waitN > 0) out.push('<div class="ht-note warn">' + waitN + ' 枚等待入孵会占用随机序号，预测可能顺延</div>');
        }
        return out.join('');
    }
    // 状态/日志区：保留状态与错误信息，按行结构化展示
    function hatchInfoHtml(text) {
        var lines = String(text == null ? '' : text).split('\n');
        var out = [];
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i];
            if (!ln) continue;
            var cls = 'ht-info-line';
            if (/^(最近错误|等待重试|⚠|尚未|寄养屋尚未|当前未启用)/.test(ln)) cls += ' warn';
            else if (/^(最近孵出|本次已自动孵出|孵化器：)/.test(ln)) cls += ' head';
            else if (/^· /.test(ln)) cls += ' item';
            out.push('<div class="' + cls + '">' + hatchEscHtml(ln) + '</div>');
        }
        return out.join('');
    }
    function hatchSetRich(el, html, plain) {
        if (!el) return;
        el.innerHTML = html;
        // 真实 DOM 已由 innerHTML 解析；测试桩 / 无解析环境保留纯文本镜像
        if (typeof el.querySelector !== 'function') el.textContent = plain;
    }

    function hatchMonName(id) {
        var n = (id >= 1 && id <= MON_CN.length) ? MON_CN[id - 1] : '';
        if (n) return n;
        if (POKE_CN[id]) return POKE_CN[id];
        return id ? ('#' + id) : '未知宝可梦';
    }

    function hatchFmtMs(ms) {
        if (!(ms > 0)) return '0 秒';
        var sec0 = Math.ceil(ms / 1000);
        var h = Math.floor(sec0 / 3600), m = Math.floor((sec0 % 3600) / 60), sec = sec0 % 60;
        if (h > 0) return h + ' 小时 ' + m + ' 分';
        if (m > 0) return m + ' 分 ' + sec + ' 秒';
        return sec + ' 秒';
    }

    function hatchFmtTime(t) {
        try {
            var d = new Date(t);
            var p2 = function (v) { return (v < 10 ? '0' : '') + v; };
            return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
        } catch (e) { return ''; }
    }

    function hatchWaitText(wait) {
        if (wait === 'off' || wait === 'auth') return '未登录账号，无法向服务器确认蛋的内容（登录后自动继续）';
        if (wait === 'soon') return '服务器要求稍等片刻再试（soon）';
        return '服务器暂时不可达（net）';
    }

    // ---- 飘浮泡泡形态闸门（寄养屋天气在孵化瞬间决定形态） ----
    function hatchWeatherMod() {
        return (sealMod && sealMod.WEATHER) ? sealMod.WEATHER : null;
    }
    function hatchFormsMod() {
        return (sealMod && sealMod.FORMS) ? sealMod.FORMS : null;
    }
    function hatchCastFlagOn(cf) {
        return !state || state[cf.key] !== false;
    }
    // 该形态是否允许孵化（未登记的形态一律不允许）
    function hatchCastFormAllowed(form) {
        var f = String(form);
        for (var i = 0; i < CASTFORM_FLAGS.length; i++) {
            if (CASTFORM_FLAGS[i].form === f) return hatchCastFlagOn(CASTFORM_FLAGS[i]);
        }
        return false;
    }
    // 四开关全部开启 = 不限制（完全走原版顺序，不做形态闸门）
    function hatchCastRestricted() {
        for (var i = 0; i < CASTFORM_FLAGS.length; i++) {
            if (!hatchCastFlagOn(CASTFORM_FLAGS[i])) return true;
        }
        return false;
    }
    function hatchCastAllowedLabels() {
        var on = [];
        for (var i = 0; i < CASTFORM_FLAGS.length; i++) {
            if (hatchCastFlagOn(CASTFORM_FLAGS[i])) on.push(CASTFORM_FLAGS[i].label);
        }
        return on;
    }
    function hatchCastSummary() {
        if (!hatchCastRestricted()) return '不限';
        var on = [];
        for (var i = 0; i < CASTFORM_FLAGS.length; i++) {
            if (hatchCastFlagOn(CASTFORM_FLAGS[i])) on.push(CASTFORM_FLAGS[i].short);
        }
        return on.length ? '允许' + on.join('/') : '全关';
    }
    // 受寄养屋天气影响的原始飘浮泡泡蛋（游戏产蛋 id = 351；已固定形态的蛋与其它宝可梦不受影响）
    function hatchIsCastEgg(egg) {
        return !!(egg && +egg.id === CASTFORM_BASE);
    }
    // 当前寄养屋天气与此刻孵化会得到的飘浮泡泡形态；模块未就绪返回 null
    function hatchCastState() {
        var w = hatchWeatherMod(), f = hatchFormsMod();
        if (!w || typeof w.parkNode !== 'function' || typeof w.current !== 'function') return null;
        if (!f || typeof f.hatchForm !== 'function') return null;
        try {
            var park = w.parkNode();
            if (!park) return null;
            var key = w.current(park);
            var form = +f.hatchForm(CASTFORM_BASE);
            if (!isFinite(form) || !form) form = CASTFORM_BASE;
            var slot = null;
            try { if (typeof w.slot === 'function') slot = +w.slot(); } catch (e) { /* ignore */ }
            var endsAt = 0;
            try { if (typeof w.endsAt === 'function') endsAt = +w.endsAt() || 0; } catch (e) { /* ignore */ }
            var forecast = null;
            try { if (typeof w.hours === 'function') forecast = w.hours(park, 12); } catch (e) { /* ignore */ }
            return {
                key: key == null ? null : String(key),
                form: form,
                slot: (slot != null && isFinite(slot)) ? slot : null,
                endsAt: endsAt,
                forecast: Array.isArray(forecast) ? forecast : null
            };
        } catch (e) { return null; }
    }
    // 天气键 → 飘浮泡泡形态 id（与游戏 FORMS.LIST 各形态的 weather 字段一致）
    function hatchCastFormOfKey(key) {
        if (key === 'sun') return 35101;
        if (key === 'rain' || key === 'storm') return 35102;
        if (key === 'snow') return 35103;
        return 351;
    }
    function hatchWeatherText(key) {
        if (!key) return '无天气';
        return CASTFORM_WEATHER_CN[key] || String(key);
    }
    function hatchWeatherShort(key) {
        if (!key) return '无';
        return CASTFORM_WEATHER_SHORT[key] || String(key);
    }
    function hatchCastFormName(id) {
        var k = String(id);
        return CASTFORM_FORM_NAME[k] || ('#' + k);
    }
    function hatchFmtClock(t) {
        try {
            var d = new Date(t);
            var p2 = function (v) { return (v < 10 ? '0' : '') + v; };
            return p2(d.getHours()) + ':' + p2(d.getMinutes());
        } catch (e) { return ''; }
    }
    // 形态闸门：true = 这颗蛋此刻允许孵化
    function hatchCastOk(egg) {
        if (!hatchIsCastEgg(egg)) return true;
        if (!hatchCastRestricted()) return true;
        var cs = hatchCastState();
        if (!cs) return false; // 读不到天气 / 形态模块时保守暂缓，避免孵错形态
        return hatchCastFormAllowed(cs.form);
    }
    function hatchCastForecastLines(cs) {
        var out = [];
        if (!cs || !cs.forecast || !cs.forecast.length) return out;
        var now = hatchNow();
        var items = cs.forecast, parts = [], nextAt = 0, nextKey = null;
        var curAllowed = hatchCastFormAllowed(cs.form);
        for (var i = 0; i < items.length && i < 12; i++) {
            var it = items[i] || {};
            var key = it.key == null ? null : String(it.key);
            var hit = hatchCastFormAllowed(hatchCastFormOfKey(key));
            var label = i === 0 ? '现在'
                : ((isFinite(+it.at) ? new Date(+it.at).getHours() : i) + '时');
            parts.push(label + ' ' + hatchWeatherShort(key) + (hit ? '★' : ''));
            if (i >= 1 && hit && !nextAt && isFinite(+it.at) && +it.at > 0) {
                nextAt = +it.at;
                nextKey = key;
            }
        }
        if (parts.length) out.push('天气 ' + parts.join(' → '));
        if (curAllowed) {
            if (cs.endsAt > 0) {
                out.push('窗口剩余 ' + hatchFmtMs(Math.max(0, cs.endsAt - now)) + '（' + hatchFmtClock(cs.endsAt) + ' 重判）');
            }
        } else if (nextAt > 0) {
            out.push('下次可孵化 ' + hatchFmtClock(nextAt) + '（约 ' + hatchFmtMs(Math.max(0, nextAt - now)) + '后 · ' + hatchWeatherText(nextKey) + '）');
        } else if (parts.length) {
            out.push('未来 12 小时无已开启形态');
        }
        return out;
    }
    // 孵蛋页说明里的飘浮泡泡段
    function hatchCastLines() {
        var out = [];
        var restricted = hatchCastRestricted();
        var cs = hatchCastState();
        if (!restricted) {
            if (cs) {
                out.push('飘浮泡泡 · 天气 ' + hatchWeatherText(cs.key) + ' → ' + hatchCastFormName(cs.form) + '（不限形态）');
            }
            return out;
        }
        var allowed = hatchCastAllowedLabels();
        out.push('飘浮泡泡 · 允许 ' + (allowed.length ? allowed.join(' / ') : '无'));
        if (!cs) {
            out.push('等待天气数据');
            return out;
        }
        out.push('天气 ' + hatchWeatherText(cs.key) + ' → ' + hatchCastFormName(cs.form));
        var eggs = hatchEggList(), castReady = 0, otherReady = 0;
        for (var i = 0; i < eggs.length; i++) {
            var eg = eggs[i];
            if (!eg || !hatchEggReady(eg)) continue;
            if (hatchIsCastEgg(eg)) castReady++;
            else otherReady++;
        }
        if (hatchCastFormAllowed(cs.form)) {
            out.push('当前形态已开启 · 飘浮泡泡蛋' + (state.hatchOn ? '优先孵化' : '开启自动孵蛋后优先孵化') +
                (castReady ? '（就绪 ' + castReady + '）' : ''));
        } else {
            out.push('当前形态未开启 · 飘浮泡泡蛋' + (state.hatchOn ? '暂缓' : '此刻孵化不保留') +
                (castReady ? '（就绪 ' + castReady + '）' : '') +
                (state.hatchOn ? '，其它蛋照常孵化' + (otherReady ? '（就绪 ' + otherReady + '）' : '') : ''));
        }
        var fc = hatchCastForecastLines(cs);
        for (var j = 0; j < fc.length; j++) out.push(fc[j]);
        return out;
    }
    function hatchClearTimer() {
        if (hatchTimer != null) {
            try { clearTimeout(hatchTimer); } catch (e) { /* ignore */ }
            hatchTimer = null;
        }
    }

    function hatchSchedule() {
        hatchClearTimer();
        if (!state.hatchOn) return;
        var delay = HATCH_POLL_MS;
        if (hatchBusy) {
            delay = 250;
        } else {
            var left = hatchRetryAt - hatchNow();
            if (left > 0) delay = Math.max(250, Math.min(HATCH_POLL_MS, Math.ceil(left)));
        }
        hatchTimer = setTimeout(hatchTick, delay);
    }

    function hatchTick() {
        hatchTimer = null;
        if (!state.hatchOn) return;
        if (!hatchBusy) {
            try { hatchTryNext(); } catch (e) { /* ignore */ }
        }
        renderHatch();
        hatchSchedule();
    }

    // 找一颗已就绪且不在冷却的蛋并开始孵化
    function hatchTryNext() {
        var g = hatchGame();
        if (!g || typeof g.openEgg !== 'function' || typeof g.hatchEgg !== 'function' || typeof g.pension !== 'function') return false;
        var unlocked = true;
        try { if (typeof g.pensionUnlocked === 'function') unlocked = !!g.pensionUnlocked(); } catch (e) { /* ignore */ }
        if (!unlocked) return false;
        var now = hatchNow();
        if (hatchRetryAt > now) return false;
        var eggs = hatchEggList();
        // 清理已不存在的蛋的冷却记录
        var seen = {};
        for (var i = 0; i < eggs.length; i++) {
            var eg = eggs[i];
            if (eg && eg.uid != null) seen[eg.uid] = 1;
        }
        Object.keys(hatchCool).forEach(function (k) { if (!seen[k]) delete hatchCool[k]; });
        // 选蛋：四形态开关全开时按原顺序孵化；
        // 若关闭了任意形态（restricted）：第 0 轮只挑「当前天气对应形态已开启」的飘浮泡泡蛋优先孵化，
        // 第 1 轮孵化其它蛋；飘浮泡泡蛋在该轮已由 hatchCastOk 把关，不符时留在孵化器里等天气。
        var restricted = hatchCastRestricted();
        var pick = null, pass, j;
        for (pass = 0; pass < (restricted ? 2 : 1) && !pick; pass++) {
            for (j = 0; j < eggs.length && !pick; j++) {
                var egg = eggs[j];
                if (!egg || egg.uid == null) continue;
                var isCast = hatchIsCastEgg(egg);
                if (restricted && ((pass === 0) !== isCast)) continue;
                if ((hatchCool[egg.uid] || 0) > now) continue;
                if (!hatchEggReady(egg)) continue;
                if (!hatchCastOk(egg)) continue;
                pick = egg;
            }
        }
        if (!pick) return false;
        hatchDoOne(pick);
        return true;
    }

    function hatchFinish() {
        hatchBusy = false;
        if (state.hatchOn) hatchSchedule();
        renderHatch();
    }

    function hatchRecord(out, egg, cur) {
        var dup = !!out.duplicate;
        var mon = out.mon || null;
        var id = dup ? (+out.id || (mon && +mon.id) || (cur && +cur.id) || 0)
                     : ((mon && +mon.id) || 0);
        var shiny = !!(mon && mon.shiny);
        var isNew = !dup && !!out.isNew;
        hatchCount++;
        if (shiny) hatchShinyN++;
        if (dup) hatchDupN++;
        hatchLog.unshift({
            id: id, name: hatchMonName(id), shiny: shiny, dup: dup, isNew: isNew, at: hatchNow()
        });
        if (hatchLog.length > HATCH_MAX_LOG) hatchLog.length = HATCH_MAX_LOG;
        if (egg && egg.uid != null) delete hatchCool[egg.uid];
        if (cur && cur.uid != null) delete hatchCool[cur.uid];
    }

    // 按游戏原版顺序孵化一颗蛋：openEgg（异步，联网时向服务器确认异色）→ hatchEgg（发放宝可梦）
    function hatchDoOne(egg) {
        var g = hatchGame();
        if (!g) return;
        var uid = egg.uid;
        hatchBusy = true;
        hatchLastErr = '';
        var finishSafe = function () {
            try { hatchFinish(); } catch (e) { /* ignore */ }
        };
        var afterOpen = function (res) {
            try {
                if (!state.hatchOn) return;
                if (!res || res.ok !== true) {
                    hatchWait = (res && res.wait) ? String(res.wait) : 'net';
                    var back = (hatchWait === 'off' || hatchWait === 'auth') ? HATCH_RETRY_LOGIN
                        : (hatchWait === 'soon' ? HATCH_RETRY_SOON : HATCH_RETRY_NET);
                    hatchRetryAt = hatchNow() + back;
                    return;
                }
                hatchWait = '';
                hatchRetryAt = 0;
                // 等待服务器确认期间蛋可能已被改动，重新核对
                var list = hatchEggList(), cur = null;
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && list[i].uid === uid) { cur = list[i]; break; }
                }
                if (!cur || !hatchEggReady(cur)) return;
                // 等服务器确认期间可能跨过整点 / 改了目标形态：再次核对形态闸门，不符就不孵化（蛋留在孵化器）
                if (!hatchCastOk(cur)) return;
                var out;
                try {
                    out = g.hatchEgg(uid);
                } catch (e2) {
                    hatchLastErr = 'hatchEgg 异常：' + (e2 && e2.message ? e2.message : String(e2));
                    hatchCool[uid] = hatchNow() + 10000;
                    return;
                }
                if (!out) {
                    hatchLastErr = 'hatchEgg 返回空（蛋状态可能已变化）';
                    hatchCool[uid] = hatchNow() + 10000;
                    return;
                }
                if (out.error) {
                    hatchLastErr = String(out.error);
                    hatchCool[uid] = hatchNow() + 10000;
                    return;
                }
                try { hatchRecord(out, egg, cur); } catch (e3) { /* ignore */ }
                try {
                    if (sealMod && sealMod.App && typeof sealMod.App.refresh === 'function') sealMod.App.refresh();
                } catch (e4) { /* ignore */ }
            } catch (e5) {
                hatchLastErr = '孵化处理异常：' + (e5 && e5.message ? e5.message : String(e5));
            } finally {
                finishSafe();
            }
        };
        var onFail = function (err) {
            hatchWait = 'net';
            hatchLastErr = 'openEgg 异常：' + (err && err.message ? err.message : String(err));
            hatchRetryAt = hatchNow() + HATCH_RETRY_NET;
            finishSafe();
        };
        try {
            var p = g.openEgg(uid);
            if (p && typeof p.then === 'function') {
                p.then(function (res) { afterOpen(res); }, onFail);
            } else {
                afterOpen(p);
            }
        } catch (e) {
            onFail(e);
        }
    }

    // 开启 / 关闭 / 手动检查 / 页面回到前台时的触发入口
    function hatchPoke() {
        hatchClearTimer();
        if (state.hatchOn && !hatchBusy && hatchRetryAt <= hatchNow()) {
            try { hatchTryNext(); } catch (e) { /* ignore */ }
        }
        renderHatch();
        hatchSchedule();
    }

    function hatchKick() {
        hatchRetryAt = 0;
        hatchWait = '';
        var now = hatchNow();
        Object.keys(hatchCool).forEach(function (k) {
            if (hatchCool[k] > now) hatchCool[k] = now;
        });
        hatchPoke();
    }

    function hatchStop() {
        hatchClearTimer();
        renderHatch();
    }

    function hatchInstall() {
        if (!state.hatchOn) { hatchClearTimer(); return; }
        if (!hatchBusy) {
            try { hatchTryNext(); } catch (e) { /* ignore */ }
        }
        if (hatchTimer == null) hatchSchedule();
    }

    function hatchInfoText() {
        if (!state.hatchOn) {
            var offTxt = '未启用 · 可在寄养屋手动孵化';
            var offCast = hatchCastLines();
            if (offCast.length) offTxt += '\n' + offCast.join('\n');
            return offTxt;
        }
        var g = hatchGame();
        if (!g || typeof g.openEgg !== 'function' || typeof g.hatchEgg !== 'function' || typeof g.pension !== 'function') {
            var waitTxt = '等待孵蛋接口';
            var waitCast = hatchCastLines();
            if (waitCast.length) waitTxt += '\n' + waitCast.join('\n');
            return waitTxt;
        }
        var unlocked = true;
        try { if (typeof g.pensionUnlocked === 'function') unlocked = !!g.pensionUnlocked(); } catch (e) { /* ignore */ }
        if (!unlocked) return '寄养屋未解锁';

        var eggs = hatchEggList();
        var cap = 4;
        try {
            if (typeof g.penOpen === 'function') {
                var c = +g.penOpen('eggs');
                if (isFinite(c) && c > 0) cap = c;
            }
        } catch (e) { /* ignore */ }
        var now = hatchNow();
        var readyN = 0, nextAt = Infinity;
        for (var i = 0; i < eggs.length; i++) {
            var egg = eggs[i];
            if (!egg) continue;
            if (hatchEggReady(egg)) { readyN++; continue; }
            var t = +egg.hatchAt;
            if (isFinite(t) && t < nextAt) nextAt = t;
        }
        var waitN = 0;
        try { if (typeof g.eggsWaitingN === 'function') waitN = Math.max(0, +g.eggsWaitingN() || 0); } catch (e) { /* ignore */ }

        var out = [];
        out.push('孵化器：' + eggs.length + '/' + cap + ' 枚 · 就绪 ' + readyN + ' 枚' +
            (waitN ? ' · 等待入孵 ' + waitN + ' 枚' : '') +
            (nextAt < Infinity ? ' · 下一枚还需 ' + hatchFmtMs(nextAt - now) : ''));
        if (!eggs.length) out.push('暂无蛋');
        out.push('本次已自动孵出：' + hatchCount + ' 只' +
            (hatchShinyN ? ' · 异色 ' + hatchShinyN : '') +
            (hatchDupN ? ' · 重复 ' + hatchDupN : ''));
        if (hatchBusy) {
            out.push('正在孵化');
        } else if (hatchRetryAt > now) {
            out.push('等待重试：' + hatchWaitText(hatchWait) + ' · ' + hatchFmtMs(hatchRetryAt - now) + '后继续');
        } else if (readyN > 0) {
            out.push('即将孵化 ' + readyN + ' 枚');
        } else if (eggs.length > 0) {
            out.push('自动检查中');
        }
        var castLines = hatchCastLines();
        for (var ci = 0; ci < castLines.length; ci++) out.push(castLines[ci]);
        if (hatchLastErr) out.push('最近错误：' + hatchLastErr);
        if (hatchLog.length) {
            out.push('最近孵出：');
            for (var j = 0; j < hatchLog.length; j++) {
                var r = hatchLog[j];
                var tags = [];
                if (r.shiny) tags.push('异色');
                if (r.dup) tags.push('重复');
                else if (r.isNew) tags.push('新图鉴');
                out.push('· ' + hatchFmtTime(r.at) + ' ' + r.name + (tags.length ? '（' + tags.join(' · ') + '）' : ''));
            }
        }
        return out.join('\n');
    }
    function renderHatch() {
        if (!ui) return;
        if (ui.hatchOn) ui.hatchOn.checked = !!state.hatchOn;
        if (ui.swrowHatch) ui.swrowHatch.classList.toggle('dis', !state.hatchOn);
        if (ui.hatchRun) ui.hatchRun.disabled = !state.hatchOn;
        CASTFORM_FLAGS.forEach(function (cf) {
            if (ui[cf.key]) ui[cf.key].checked = hatchCastFlagOn(cf);
            if (ui[cf.key + 'Row']) ui[cf.key + 'Row'].classList.toggle('dis', !state.hatchOn);
        });
        if (ui.hatchStat) {
            var g = hatchGame();
            var ifaceOk = !!(g && typeof g.hatchEgg === 'function' && typeof g.openEgg === 'function');
            var statPlain = '孵蛋接口：' + (ifaceOk ? '已接管' : '等待中') +
                ' · 自动孵蛋' + (state.hatchOn ? '开' : '关') +
                ' · 飘浮泡泡' + hatchCastSummary();
            var statHtml = '<span class="ht-stat-pill' + (ifaceOk ? ' ok' : '') + '">接口 ' + (ifaceOk ? '已接管' : '等待中') + '</span>' +
                '<span class="ht-stat-pill' + (state.hatchOn ? ' ok' : '') + '">自动孵蛋 ' + (state.hatchOn ? '开' : '关') + '</span>' +
                '<span class="ht-stat-pill">飘浮泡泡 ' + hatchEscHtml(hatchCastSummary()) + '</span>';
            hatchSetRich(ui.hatchStat, statHtml, statPlain);
        }
        if (ui.hatchPred) hatchSetRich(ui.hatchPred, hatchPredHtml(), hatchPredText());
        if (ui.hatchInfo) {
            var infoTxt = hatchInfoText();
            hatchSetRich(ui.hatchInfo, hatchInfoHtml(infoTxt), infoTxt);
        }
    }

    // ---------------------------------------------------------------- 游戏城 · 老虎机指定结果

    // 目标结果（3 个滚轮符号）校验：非法 / 缺失项回退默认 777
    function slotNormTarget(v) {
        var arr = Array.isArray(v) ? v : [];
        var out = [];
        for (var i = 0; i < 3; i++) {
            var sym = arr[i];
            out.push(SLOT_SYM_KEYS.indexOf(sym) >= 0 ? sym : SLOT_DEFAULT_TARGET[i]);
        }
        return out;
    }

    function slotMod(a, n) { return ((a % n) + n) % n; }

    // 按停轮下标还原 3×3 可见牌面（与游戏 es(C) 的 grid 完全一致：每列窗口 [C, C+1, C+2]）
    function slotGridAt(stops) {
        var grid = [];
        for (var r = 0; r < 3; r++) {
            var col = [];
            for (var k = 0; k < 3; k++) col.push(SLOT_STRIPS[r][slotMod(stops[r] + k, SLOT_STRIP_LEN)]);
            grid.push(col);
        }
        return grid;
    }

    // 与游戏 es() 一致的五线判定（三连优先，其后两树果 = 2、两大舌贝 = 1）
    function slotEvalGrid(grid) {
        var wins = [], total = 0;
        for (var i = 0; i < SLOT_LINES.length; i++) {
            var ln = SLOT_LINES[i];
            var a = grid[0][ln.rows[0]], b = grid[1][ln.rows[1]], c = grid[2][ln.rows[2]];
            var w = null;
            if (a === b && b === c) w = { line: ln.id, pay: SLOT_PAY[a] || 0, sym: a, n: 3 };
            else if (a === 'berry' && b === 'berry') w = { line: ln.id, pay: SLOT_TWO_BERRY_PAY, sym: 'berry', n: 2 };
            else if (a === 'koki' && b === 'koki') w = { line: ln.id, pay: SLOT_TWO_KOKI_PAY, sym: 'koki', n: 2 };
            if (w) { wins.push(w); total += w.pay; }
        }
        return { grid: grid, wins: wins, total: total };
    }

    // 目标三连 → 三个滚轮停轮下标：
    // 让中间行（中奖线 1，rows [1,1,1]）正好显示目标符号；同一符号在滚轮条上多处出现时，
    // 逐一枚举并优先选择「其它 4 条线不会额外出奖」的停法；只有少数组合因条带相邻符号无法避免（如 小磁怪/树果/x），
    // 此时取额外中奖最少的一组。结果只由目标与固定条带决定，完全确定。
    function slotStopsFor(target) {
        var tgt = slotNormTarget(target);
        var cand = [];
        for (var r = 0; r < 3; r++) {
            var list = [];
            for (var p = 0; p < SLOT_STRIP_LEN; p++) {
                if (SLOT_STRIPS[r][p] === tgt[r]) list.push((p - 1 + SLOT_STRIP_LEN) % SLOT_STRIP_LEN);
            }
            if (!list.length) return null;
            cand.push(list);
        }
        var best = null;
        for (var i = 0; i < cand[0].length; i++) {
            for (var j = 0; j < cand[1].length; j++) {
                for (var k = 0; k < cand[2].length; k++) {
                    var stops = [cand[0][i], cand[1][j], cand[2][k]];
                    var grid = slotGridAt(stops);
                    var ev = slotEvalGrid(grid);
                    var extraN = 0, extraPay = 0;
                    for (var w = 0; w < ev.wins.length; w++) {
                        if (ev.wins[w].line !== 1) { extraN++; extraPay += ev.wins[w].pay; }
                    }
                    // 评分：额外中奖线数优先，其次额外赔付，最后总赔付；同分保留先枚举到的（稳定）
                    var score = extraN * 100000 + extraPay * 100 + ev.total;
                    if (!best || score < best.score) {
                        best = { stops: stops, grid: grid, wins: ev.wins, total: ev.total, score: score };
                    }
                }
            }
        }
        return best;
    }

    function slotCurrentPlan() {
        var tgt = slotNormTarget(state.slotTarget);
        var key = tgt.join(',');
        if (slotStopsCache.key !== key) {
            slotStopsCache.key = key;
            slotStopsCache.val = slotStopsFor(tgt);
        }
        return slotStopsCache.val;
    }

    // 供 Game.fixedRoll("slot", key, reel) 返回：映射到 ks() 里的 floor(值 × 20) === 停轮下标
    function slotForcedRoll(reel) {
        var r = parseInt(reel, 10);
        if (!(r >= 0 && r < 3)) return null;
        var plan = slotCurrentPlan();
        if (!plan || !plan.stops) return null;
        return (plan.stops[r] + 0.5) / SLOT_STRIP_LEN;
    }

    // 在 Game.fixedRoll 的包装链里查找指定层（老虎机 / 推币机可同时叠加，顺序不限）
    function rollWrapperFind(fn, tag, mod) {
        var cur = fn, guard = 0;
        while (cur && guard++ < 32) {
            var sp = cur.__pcSlotWrap, pp = cur.__pcPushWrap;
            if (sp) {
                if (tag === 'slot' && sp.mod === mod) return sp;
                cur = sp.orig;
                continue;
            }
            if (pp) {
                if (tag === 'push' && pp.mod === mod) return pp;
                cur = pp.orig;
                continue;
            }
            break;
        }
        return null;
    }

    function slotInstalled() {
        var g = sealMod && sealMod.Game;
        return !!(g && typeof g.fixedRoll === 'function' && rollWrapperFind(g.fixedRoll, 'slot', g));
    }

    // 包装 Game.fixedRoll：仅拦截 key === "slot" 且开关开启时，按目标结果给出三个滚轮的固定停轮下标；
    // 其它 key（wild / egg / boss / 等）与关闭状态原样透传原版固定随机。只影响老虎机，不改投注、不碰其它玩法。
    function slotInstall() {
        var g = sealMod && sealMod.Game;
        if (!g || typeof g.fixedRoll !== 'function') return false;
        var existing = rollWrapperFind(g.fixedRoll, 'slot', g);
        if (existing) {
            slotPatch = existing;
            return true;
        }
        var orig = g.fixedRoll;
        var wrapped = function (gkey, counter, reel) {
            try {
                if (state.slotOn && gkey === 'slot') {
                    var forced = slotForcedRoll(reel);
                    if (forced != null) return forced;
                }
            } catch (e) { /* ignore */ }
            return orig.apply(this, arguments);
        };
        var patch = { mod: g, orig: orig, wrapped: wrapped };
        wrapped.__pcSlotWrap = patch;
        try { g.fixedRoll = wrapped; } catch (e) { /* ignore */ }
        if (g.fixedRoll !== wrapped) {
            try {
                origDefineProperty(g, 'fixedRoll', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (g.fixedRoll === wrapped) {
            slotPatch = patch;
            return true;
        }
        return false;
    }

    function slotSymText(sym) { return SLOT_SYM_ZH[sym] || String(sym); }
    function slotSymOptionsHtml() {
        return SLOT_SYMS.map(function (sy) {
            return '<option value="' + sy.key + '">' + sy.zh + '</option>';
        }).join('');
    }
    function slotTargetText(tgt) {
        return slotNormTarget(tgt).map(slotSymText).join(' / ');
    }
    function slotWinText(w) {
        var ln = SLOT_LINE_NAMES[w.line] || ('线 ' + w.line);
        if (w.n === 3) return ln + ' 三条' + slotSymText(w.sym) + '（' + w.pay + '）';
        return ln + ' 两个' + slotSymText(w.sym) + '（' + w.pay + '）';
    }
    function slotInfoText() {
        var g = sealMod && sealMod.Game;
        if (!g) return '等待游戏模块';
        if (!slotInstalled()) return '未接管 Game.fixedRoll · 请刷新重试';
        var tgt = slotNormTarget(state.slotTarget);
        var plan = slotStopsFor(tgt);
        if (!plan) return '当前滚轮条无目标符号';
        var head = state.slotOn ? '已启用 · 下次旋转生效' : '未启用 · 当前原版随机';
        var judge = plan.wins.length
            ? plan.wins.map(slotWinText).join('；') + ' → 合计 ' + plan.total + ' × 下注倍率'
            : '未中奖（0）';
        return head + '\n目标 ' + slotTargetText(tgt) + ' · 停轮 ' + plan.stops.join(' / ') + ' · 判定 ' + judge;
    }

    function renderCasino() {
        if (!ui) return;
        if (ui.slotOn) ui.slotOn.checked = !!state.slotOn;
        if (ui.swrowSlot) ui.swrowSlot.classList.toggle('dis', !state.slotOn);
        var tgt = slotNormTarget(state.slotTarget);
        for (var i = 0; i < 3; i++) {
            var el = ui['slotSym' + i];
            if (el) el.value = tgt[i];
        }
        if (ui.slotPresets) {
            var btns = ui.slotPresets.querySelectorAll('[data-slot-preset]');
            for (var b = 0; b < btns.length; b++) {
                var on = String(btns[b].getAttribute('data-slot-preset') || '') === tgt.join(',');
                btns[b].classList.toggle('primary', on);
            }
        }
        if (ui.slotInfo) ui.slotInfo.textContent = slotInfoText();
        if (ui.pachiInfo) ui.pachiInfo.textContent = pachiInfoText();
        if (ui.pushOn) ui.pushOn.checked = !!state.pushOn;
        if (ui.swrowPush) ui.swrowPush.classList.toggle('dis', !state.pushOn);
        if (ui.pushMegaPityOn) ui.pushMegaPityOn.checked = state.pushMegaPityOn !== false;
        if (ui.swrowPushPity) ui.swrowPushPity.classList.toggle('dis', !state.pushOn);
        PUSH_PCT_KEYS.forEach(function (k) {
            if (ui[k]) ui[k].value = String(pushPctClamp(state[k], DEFAULTS[k]));
        });
        if (ui.pushInfo) ui.pushInfo.textContent = pushInfoText();
    }

    // ---------------------------------------------------------------- 游戏城 · 弹珠台奖池进度直接达标

    function pachiInstalled() {
        var g = sealMod && sealMod.Game;
        return !!(g && pachiPatch && pachiPatch.mod === g && g.coinOut === pachiPatch.wrapped);
    }

    // 当前是否在弹珠台页签（游戏把当前页签写在 #screen-casino[data-tab]）
    function pachiIsPachiView() {
        try {
            var scr = document.getElementById('screen-casino');
            if (!scr) return false;
            if (scr.dataset && scr.dataset.tab) return scr.dataset.tab === 'pachi';
            var el = scr.querySelector('.cs-pachi');
            return !!(el && (el.offsetWidth || el.offsetHeight || (el.getClientRects && el.getClientRects().length)));
        } catch (e) { return false; }
    }

    // 与游戏 w() 开头的解锁判定一致：Xe/Oe/Va（Ae）分别判断 sinnoh / unova / kalos 章节是否已随 adv.unlocked 解锁
    function pachiUnlockEligible(g) {
        var adv = g && g.S && g.S.adv;
        var unlocked = adv && typeof adv.unlocked === 'number' ? adv.unlocked : 0;
        var story = sealMod && sealMod.STORY;
        function regionOk(reg) {
            try {
                if (!story || typeof story.firstChapterOf !== 'function') return false;
                var ch = story.firstChapterOf(reg);
                return ch >= 0 && unlocked >= ch;
            } catch (e) { return false; }
        }
        return { sinnoh: regionOk('sinnoh'), unova: regionOk('unova'), kalos: regionOk('kalos') };
    }

    // 复刻游戏 ja()：已获得档位集合。got 已是数组时直接采用；否则用投币后的 paid 与解锁门槛按原公式推算
    function pachiGotSet(sc, ctx) {
        var got = {};
        if (Array.isArray(sc.got)) {
            for (var i0 = 0; i0 < sc.got.length; i0++) got[+sc.got[i0]] = true;
            return got;
        }
        var za = [
            [0, 2],
            [ctx.z == null ? Infinity : ctx.z, 3],
            [ctx.m == null ? Infinity : ctx.m, 4],
            [ctx.k == null ? Infinity : ctx.k, 5]
        ];
        var dt = 0, acc = 0;
        for (var xi = 0; xi < za.length; xi++) {
            var lo = za[xi][0], as = za[xi][1];
            var nxt = za[xi + 1] ? za[xi + 1][0] : ctx.paidAfter;
            var hi = Math.min(ctx.paidAfter, nxt == null ? ctx.paidAfter : nxt);
            if (!(hi > lo)) continue;
            dt %= as;
            acc += hi - lo;
            while (acc >= PACHI_LOT_ATS[dt]) {
                got[dt] = true;
                acc -= PACHI_LOT_ATS[dt];
                dt = (dt + 1) % as;
            }
        }
        return got;
    }

    // 投币扣款前调用：按游戏 w() 同一套规则把 Z.S.casino.gauge 直接补到「当前档位门槛 − 本次投币额」。
    // 随后 w() 把本次投币额加回 gauge 恰好达标，由游戏自身逻辑扣进度、记 got、推进 stage 并 Zn(id) 发放头奖。
    // 每次投币只触发当前一个档位；当前解锁档位全部领完后不再干预（原版自行把 gauge 归零）。
    function pachiPrefillCoin(g, cost) {
        if (!(cost > 0) || !isFinite(cost)) return false;
        var sc = g && g.S && g.S.casino;
        if (!sc || typeof sc !== 'object') return false;
        var el = pachiUnlockEligible(g);
        var paidBefore = (sc.n && isFinite(+sc.n.paid)) ? +sc.n.paid : 0;
        var paidAfter = paidBefore + cost; // w() 在 coinOut 之后执行 Ue.paid += C
        // w() 会在 coinOut 之后按投币前的 paid 补齐首次解锁标记（zFrom / mFrom / kFrom）
        var z = sc.zFrom != null ? sc.zFrom : (el.sinnoh ? paidBefore : null);
        var m = sc.mFrom != null ? sc.mFrom : (el.unova ? paidBefore : null);
        var k = sc.kFrom != null ? sc.kFrom : (el.kalos ? paidBefore : null);
        var count = k != null ? 5 : m != null ? 4 : z != null ? 3 : 2;
        var got = pachiGotSet(sc, { z: z, m: m, k: k, paidAfter: paidAfter });
        var remaining = [];
        for (var i = 0; i < count; i++) if (!got[i]) remaining.push(i);
        if (!remaining.length) return false;
        var stage = (sc.stage || 0) % count;
        if (remaining.indexOf(stage) < 0) {
            var nextStage = null;
            for (var r = 0; r < remaining.length; r++) {
                if (remaining[r] > stage) { nextStage = remaining[r]; break; }
            }
            stage = nextStage == null ? remaining[0] : nextStage;
        }
        try {
            sc.stage = stage;
            sc.gauge = Math.max(0, PACHI_LOT_ATS[stage] - cost);
        } catch (e) { return false; }
        return true;
    }

    // 包装 Game.coinOut：弹珠台开关开启且当前页签为弹珠台时，扣款前把当前档位进度补到门槛；
    // 推币机开关开启且当前页签为推币机时，按配置概率直接发放超级石（详见 pushOnCoinOut）；
    // 其它调用（老虎机 / 商店兑换）与关闭状态原样透传。
    function pachiInstall() {
        var g = sealMod && sealMod.Game;
        if (!g || typeof g.coinOut !== 'function') return false;
        if (g.coinOut.__pcPachiWrap && g.coinOut.__pcPachiWrap.mod === g) {
            pachiPatch = g.coinOut.__pcPachiWrap;
            return true;
        }
        var orig = g.coinOut;
        var wrapped = function (amount) {
            try {
                if (state.pachiFillOn && pachiIsPachiView()) pachiPrefillCoin(g, +amount || 0);
                if (state.pushOn && pushIsPushView()) pushOnCoinOut(g, +amount || 0);
            } catch (e) { /* ignore */ }
            return orig.apply(this, arguments);
        };
        var patch = { mod: g, orig: orig, wrapped: wrapped };
        wrapped.__pcPachiWrap = patch;
        try { g.coinOut = wrapped; } catch (e) { /* ignore */ }
        if (g.coinOut !== wrapped) {
            try {
                origDefineProperty(g, 'coinOut', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (g.coinOut === wrapped) {
            pachiPatch = patch;
            return true;
        }
        return false;
    }

    function pachiInfoText() {
        var g = sealMod && sealMod.Game;
        if (!g) return '等待游戏模块';
        var inst = pachiInstalled();
        var head = state.pachiFillOn
            ? '已开启 · 弹珠台投币直接达标当前档位并触发头奖'
            : '已关闭 · 原版累计进度';
        return head + ' · ' + (inst ? '已接管 Game.coinOut' : '未接管 Game.coinOut · 请刷新重试');
    }

    // ---------------------------------------------------------------- 游戏城 · 推币机奖励概率

    function pushPctClamp(v, def) {
        var n = typeof v === 'number' ? v : parseFloat(v);
        if (!isFinite(n)) return def;
        return Math.max(0, Math.min(100, n));
    }

    function pushCfgRaw() {
        return {
            kinds: {
                gem: pushPctClamp(state.pushGemPct, DEFAULTS.pushGemPct),
                stone: pushPctClamp(state.pushStonePct, DEFAULTS.pushStonePct),
                evo: pushPctClamp(state.pushEvoPct, DEFAULTS.pushEvoPct)
            },
            tiers: [
                pushPctClamp(state.pushTier0Pct, DEFAULTS.pushTier0Pct),
                pushPctClamp(state.pushTier1Pct, DEFAULTS.pushTier1Pct),
                pushPctClamp(state.pushTier2Pct, DEFAULTS.pushTier2Pct),
                pushPctClamp(state.pushTier3Pct, DEFAULTS.pushTier3Pct)
            ]
        };
    }

    // 非负权重归一；总和 <= 0 时退回 fallback（默认原版权重）
    function pushNormWeights(raw, fallback) {
        var arr = [], sum = 0, i;
        for (i = 0; i < raw.length; i++) {
            var v = num(raw[i], 0);
            if (!(v > 0)) v = 0;
            arr.push(v);
            sum += v;
        }
        if (!(sum > 0)) {
            arr = [];
            sum = 0;
            for (i = 0; i < fallback.length; i++) {
                var fv = num(fallback[i], 0);
                if (!(fv > 0)) fv = 0;
                arr.push(fv);
                sum += fv;
            }
            if (!(sum > 0)) return null;
        }
        var out = [];
        for (i = 0; i < arr.length; i++) out.push(arr[i] / sum);
        return out;
    }

    // 当前推币机盘面对象（需要已进入过推币机页签；取不到时返回 null）
    function pushLiveBoardObj() {
        try {
            var c = sealMod && sealMod.Screens && sealMod.Screens.casino;
            if (c && typeof c.pushT === 'function') {
                var z = c.pushT();
                if (z && z.P && typeof z.P === 'object') return z;
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    // 当前推币机盘面的活动配置（需要已进入过推币机页签；取不到时返回 null，改用原版常量）
    function pushLiveBoard() {
        var z = pushLiveBoardObj();
        return z ? z.P : null;
    }

    // 当前是否在推币机页签（游戏把当前页签写在 #screen-casino[data-tab="push"]）
    function pushIsPushView() {
        try {
            var scr = document.getElementById('screen-casino');
            if (!scr) return false;
            if (scr.dataset && scr.dataset.tab) return scr.dataset.tab === 'push';
            return !!scr.querySelector('.cs-push');
        } catch (e) { return false; }
    }

    // 待拾取超级石意图是否仍有效（60 秒未拾取自动过期，避免异常中断后长期伪装 found）
    function pushForceFresh() {
        return pushForceShiny !== null && pushForceShiny !== undefined && pushForceAt > 0 && (Date.now() - pushForceAt) < 60000;
    }

    function pushForceClear() {
        pushForceShiny = null;
        pushForceAt = 0;
    }

    // 未被包装的原始 Mega.found（用于查询真实持有状态）
    function pushMegaFoundOrig(m) {
        try {
            var fn = m && m.found;
            if (fn && fn.__pcPushFoundWrap && fn.__pcPushFoundWrap.mod === m) return fn.__pcPushFoundWrap.orig;
            return fn;
        } catch (e) { return null; }
    }

    // 推币机投币（Game.coinOut）扣款前调用：按配置调整超级石触发概率 / 原版 3300 枚保底。
    // 命中后直接向当前盘面的拾取队列注入一枚已落入代币槽的超级石（kind:"coin"、item:"mega"），
    // 由游戏原版 Mr() 完成横幅 / Mega.give / 图鉴卡片 / 统计与保存；不再依赖天空石落入空气层再物理滚落，
    // 因此不会被空气层悬停、盘面已有超级石（Qi）或已集齐两只（Wr）卡住，100% 时每枚有效投币必出。
    // 关闭保底开关时把 mc 清 0，阻止原版 3300 枚保底再额外产出；未命中时保留 mc 按原版累计。
    // 命中时确定本只超级石的异色意图 pushForceShiny，由 Mega.found / Mega.give 包装保证
    // 提示横幅、实际写入与已集齐后继续产出三者一致。
    function pushOnCoinOut(g, amount) {
        if (!state.pushOn || !pushIsPushView()) return;
        var sc = g && g.S && g.S.casino;
        if (!sc || typeof sc !== 'object') return;
        var push = sc.push || (sc.push = {});
        if (!state.pushMegaPityOn) {
            try { push.mc = 0; } catch (e) { /* ignore */ }
        }
        var pct = pushPctClamp(state.pushMegaPct, DEFAULTS.pushMegaPct);
        if (!(pct > 0)) return;
        if (!(Math.random() * 100 < pct)) return;
        var z = pushLiveBoardObj();
        if (!z || !z.out || typeof z.out.push !== 'function') {
            // 盘面尚未就绪时退回原版方式（预置保底计数让下一次投币触发）
            try { push.mc = PUSH_MEGA_PITY - 1; } catch (e) { /* ignore */ }
            return;
        }
        if (!pushForceFresh()) {
            var hasN = false, hasS = false;
            try {
                var m = sealMod && sealMod.Mega;
                var ofn = pushMegaFoundOrig(m);
                if (typeof ofn === 'function') {
                    hasN = !!ofn.call(m, PUSH_MEGA_KEY, false);
                    hasS = !!ofn.call(m, PUSH_MEGA_KEY, true);
                }
            } catch (e) { /* ignore */ }
            if (hasN && !hasS) pushForceShiny = true;        // 原版补齐：只差异色 → 必出异色
            else if (hasS && !hasN) pushForceShiny = false;  // 原版补齐：只差普通 → 必出普通
            else {
                // 均未持有（首次）或均已持有（原版已停产，开启后继续量产）：按「异色超级石」概率决定
                var sp = pushPctClamp(state.pushMegaShinyPct, DEFAULTS.pushMegaShinyPct);
                pushForceShiny = Math.random() * 100 < sp;
            }
            pushForceAt = Date.now();
        }
        try {
            z.out.push({
                k: 'it', item: 'mega', g: PUSH_MEGA_KEY, kind: 'coin', jetons: 0, bin: 1,
                x: (z.P && z.P.W ? z.P.W * 0.5 : 136), y: (z.P && z.P.D ? z.P.D : 254)
            });
        } catch (e) {
            try { push.mc = PUSH_MEGA_PITY - 1; } catch (e2) { /* ignore */ }
        }
    }

    // 原版 SKY.kinds（保持对象键顺序：[['gem',.55],['stone',.3],['evo',.15]]）
    function pushOrigKinds(p) {
        var out = [];
        try {
            var kinds = p && p.SKY && p.SKY.kinds;
            if (kinds && typeof kinds === 'object') {
                Object.keys(kinds).forEach(function (k) {
                    out.push([k, Math.max(0, num(kinds[k], 0))]);
                });
            }
        } catch (e) { /* ignore */ }
        if (!out.length) {
            for (var i = 0; i < PUSH_KINDS_FALLBACK.length; i++) out.push([PUSH_KINDS_FALLBACK[i][0], PUSH_KINDS_FALLBACK[i][1]]);
        }
        return out;
    }

    // 原版 GEM_TIERS（按阶位顺序，保留 0 权重以保持下标对齐）
    function pushOrigTiers(p) {
        var out = [];
        try {
            var t = p && p.GEM_TIERS;
            if (Array.isArray(t) && t.length) {
                for (var i = 0; i < t.length; i++) out.push(Math.max(0, num(t[i], 0)));
            }
        } catch (e) { /* ignore */ }
        if (!out.length || out.length === 0) out = PUSH_TIERS_FALLBACK.slice();
        else {
            var anyPos = false;
            for (var j = 0; j < out.length; j++) if (out[j] > 0) { anyPos = true; break; }
            if (!anyPos) out = PUSH_TIERS_FALLBACK.slice();
        }
        return out;
    }

    // 按盘面键顺序得到 { orig: 原版权重[], norm: 配置归一权重[] }
    function pushKindWeights(p, cfg) {
        var kinds = pushOrigKinds(p);
        var orig = [], raw = [], fallback = [];
        for (var i = 0; i < kinds.length; i++) {
            var key = kinds[i][0];
            orig.push(kinds[i][1]);
            if (key === 'gem') { raw.push(cfg.kinds.gem); fallback.push(55); }
            else if (key === 'stone') { raw.push(cfg.kinds.stone); fallback.push(30); }
            else if (key === 'evo') { raw.push(cfg.kinds.evo); fallback.push(15); }
            else { raw.push(kinds[i][1] * 100); fallback.push(kinds[i][1] * 100); }
        }
        return { orig: orig, norm: pushNormWeights(raw, fallback) };
    }

    function pushTierWeights(p, cfg) {
        var orig = pushOrigTiers(p);
        var raw = [], fallback = [];
        for (var i = 0; i < orig.length; i++) {
            raw.push(i < cfg.tiers.length ? cfg.tiers[i] : orig[i] * 100);
            fallback.push(i < PUSH_TIERS_FALLBACK.length ? PUSH_TIERS_FALLBACK[i] * 100 : orig[i] * 100);
        }
        return { orig: orig, norm: pushNormWeights(raw, fallback) };
    }

    // 把原版均匀随机数 remap 到配置权重对应的桶内，同时保证返回数仍落在原版权重的同一个桶区间：
    // 游戏 El() 仍按原版 SKY.kinds / GEM_TIERS 区间反查，因此无需改动游戏常量，也不会影响其它随机。
    // 配置权重与原版权重完全一致时直接返回原随机数（默认值下分布与逐次结果都与原版相同）。
    function pushRemapRoll(roll, origWeights, normWeights) {
        if (!normWeights || !normWeights.length || !origWeights || !origWeights.length) return roll;
        var r = num(roll, 0);
        if (!(r >= 0)) r = 0;
        if (r >= 1) r = 0.999999999999;
        var i, oNorm = [], oSum = 0;
        for (i = 0; i < origWeights.length; i++) {
            var ow = Math.max(0, num(origWeights[i], 0));
            oNorm.push(ow);
            oSum += ow;
        }
        if (!(oSum > 0)) return roll;
        if (origWeights.length === normWeights.length) {
            var same = true;
            for (i = 0; i < oNorm.length; i++) {
                if (Math.abs(oNorm[i] / oSum - normWeights[i]) > 1e-12) { same = false; break; }
            }
            if (same) return roll;
        }
        var acc = 0, idx = -1;
        for (i = 0; i < normWeights.length; i++) {
            var nw = normWeights[i];
            if (!(nw > 0)) continue;
            acc += nw;
            if (r < acc - 1e-15) { idx = i; break; }
        }
        if (idx < 0) {
            for (i = normWeights.length - 1; i >= 0; i--) if (normWeights[i] > 0) { idx = i; break; }
        }
        if (idx < 0 || idx >= origWeights.length) return roll;
        var nBefore = 0;
        for (i = 0; i < idx; i++) nBefore += normWeights[i];
        var u = (r - nBefore) / normWeights[idx];
        if (!(u >= 0)) u = 0;
        if (u >= 1) u = 0.999999999999;
        var oBefore = 0;
        for (i = 0; i < idx; i++) oBefore += oNorm[i];
        var oW = oNorm[idx];
        if (!(oW > 0)) return roll;
        var out = oBefore + u * oW;
        if (!(out >= 0) || out >= 1) return roll;
        return out;
    }

    function pushMapSkyRoll(roll, salt) {
        var s = +salt;
        if (s !== 0 && s !== 1) return roll; // salt 2 宝石属性 / salt 3 具体进化石·道具：保持原版等概率
        var cfg = pushCfgRaw();
        var p = pushLiveBoard();
        if (s === 0) {
            var kw = pushKindWeights(p, cfg);
            return pushRemapRoll(roll, kw.orig, kw.norm);
        }
        var tw = pushTierWeights(p, cfg);
        return pushRemapRoll(roll, tw.orig, tw.norm);
    }

    function pushInstalled() {
        var g = sealMod && sealMod.Game;
        return !!(g && typeof g.fixedRoll === 'function' && rollWrapperFind(g.fixedRoll, 'push', g) && pachiInstalled());
    }

    function pushMegaInstalled() {
        var m = sealMod && sealMod.Mega;
        return !!(m && typeof m.give === 'function' && m.give.__pcPushMegaWrap && m.give.__pcPushMegaWrap.mod === m &&
            typeof m.found === 'function' && m.found.__pcPushFoundWrap && m.found.__pcPushFoundWrap.mod === m);
    }

    // 包装 Mega.give：推币机页签 + 开关开启时——
    //   · 若已有强制意图（按概率触发的超级石）则强制按意图写入异色/普通，并统一 Mr() 的 vn 显示，写入后清空意图；
    //   · 否则在普通 + 异色均未持有（如原版 3300 保底触发）时按「异色超级石」概率重新决定 shiny；
    // 原版“已持有普通→必出异色 / 已持有异色→必出普通”的补齐逻辑及其它来源的 Mega.give 调用原样透传。
    function pushMegaInstall() {
        var m = sealMod && sealMod.Mega;
        if (!m || typeof m.give !== 'function') return false;
        if (m.give.__pcPushMegaWrap && m.give.__pcPushMegaWrap.mod === m) {
            pushMegaPatch = m.give.__pcPushMegaWrap;
            return true;
        }
        var orig = m.give;
        var wrapped = function (key, shiny) {
            var args = Array.prototype.slice.call(arguments);
            var isPushMega = false;
            try {
                isPushMega = !!(state.pushOn && key === PUSH_MEGA_KEY && args.length >= 2 && pushIsPushView());
                if (isPushMega) {
                    if (pushForceFresh()) {
                        args[1] = !!pushForceShiny;
                    } else {
                        var ofn = pushMegaFoundOrig(m);
                        if (typeof ofn === 'function' && !ofn.call(m, key, false) && !ofn.call(m, key, true)) {
                            var p = pushPctClamp(state.pushMegaShinyPct, DEFAULTS.pushMegaShinyPct) / 100;
                            args[1] = Math.random() < p;
                        }
                    }
                }
            } catch (e) { /* ignore */ }
            var ret = orig.apply(this, args);
            try {
                if (isPushMega && pushForceFresh()) pushForceClear();
            } catch (e) { /* ignore */ }
            return ret;
        };
        var patch = { mod: m, orig: orig, wrapped: wrapped };
        wrapped.__pcPushMegaWrap = patch;
        try { m.give = wrapped; } catch (e) { /* ignore */ }
        if (m.give !== wrapped) {
            try {
                origDefineProperty(m, 'give', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (m.give === wrapped) {
            pushMegaPatch = patch;
            return true;
        }
        return false;
    }

    // 包装 Mega.found：仅在推币机页签、开关开启、且处于强制超级石待拾取窗口（pushForceFresh）时，
    // 对 alakazite 返回与异色意图一致的状态——使 Wr() 为假、vl() 不把 mega 降级成 gem、Mr() 的 vn 判定
    // 与最终 Mega.give 写入一致（普通/异色均已持有也能继续产出）；其余情况原样透传。
    function pushMegaFoundInstall() {
        var m = sealMod && sealMod.Mega;
        if (!m || typeof m.found !== 'function') return false;
        if (m.found.__pcPushFoundWrap && m.found.__pcPushFoundWrap.mod === m) {
            pushMegaFoundPatch = m.found.__pcPushFoundWrap;
            return true;
        }
        var orig = m.found;
        var wrapped = function (key, shiny) {
            try {
                if (key === PUSH_MEGA_KEY && state.pushOn && pushIsPushView() && pushForceFresh()) {
                    return shiny ? !pushForceShiny : !!pushForceShiny;
                }
            } catch (e) { /* ignore */ }
            return orig.apply(this, arguments);
        };
        var patch = { mod: m, orig: orig, wrapped: wrapped };
        wrapped.__pcPushFoundWrap = patch;
        try { m.found = wrapped; } catch (e) { /* ignore */ }
        if (m.found !== wrapped) {
            try {
                origDefineProperty(m, 'found', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (m.found === wrapped) {
            pushMegaFoundPatch = patch;
            return true;
        }
        return false;
    }

    // 追加包装 Game.fixedRoll（与老虎机包装叠加成链）：仅 state.pushOn 开启且 key === "pushsky" 时
    // 对 salt 0 / salt 1 做权重 remap；其它 key / salt 与关闭状态完全走原链（原版行为）。
    function pushInstall() {
        var g = sealMod && sealMod.Game;
        if (!g || typeof g.fixedRoll !== 'function') return false;
        var existing = rollWrapperFind(g.fixedRoll, 'push', g);
        if (existing) {
            pushPatch = existing;
            return true;
        }
        var orig = g.fixedRoll;
        var wrapped = function (gkey, counter, salt) {
            var r = orig.apply(this, arguments);
            try {
                if (state.pushOn && gkey === 'pushsky') return pushMapSkyRoll(r, salt);
            } catch (e) { /* ignore */ }
            return r;
        };
        var patch = { mod: g, orig: orig, wrapped: wrapped };
        wrapped.__pcPushWrap = patch;
        try { g.fixedRoll = wrapped; } catch (e) { /* ignore */ }
        if (g.fixedRoll !== wrapped) {
            try {
                origDefineProperty(g, 'fixedRoll', {
                    value: wrapped, writable: true, configurable: true, enumerable: true
                });
            } catch (e) { /* ignore */ }
        }
        if (g.fixedRoll === wrapped) {
            pushPatch = patch;
            return true;
        }
        return false;
    }

    function pushPctText(v) {
        var p = Math.round(num(v, 0) * 1000) / 10;
        if (Math.abs(p - Math.round(p)) < 0.05) p = Math.round(p);
        return p + '%';
    }

    function pushEffDisplay(cfg) {
        var p = pushLiveBoard();
        var kw = pushKindWeights(p, cfg).norm || [];
        var tw = pushTierWeights(p, cfg).norm || [];
        var outK = [0, 0, 0], outT = [0, 0, 0, 0];
        var kinds = pushOrigKinds(p);
        for (var i = 0; i < kinds.length && i < kw.length; i++) {
            var pos = kinds[i][0] === 'gem' ? 0 : kinds[i][0] === 'stone' ? 1 : kinds[i][0] === 'evo' ? 2 : -1;
            if (pos >= 0) outK[pos] = kw[i];
        }
        for (var j = 0; j < 4 && j < tw.length; j++) outT[j] = tw[j];
        return { kinds: outK, tiers: outT };
    }

    function pushInfoText() {
        var g = sealMod && sealMod.Game;
        if (!g) return '等待游戏模块';
        if (!pushInstalled()) return '未接管 Game.fixedRoll / Game.coinOut · 请刷新重试';
        var cfg = pushCfgRaw();
        var eff = pushEffDisplay(cfg);
        var kindTxt = '宝石 ' + pushPctText(eff.kinds[0]) + ' / 进化石 ' + pushPctText(eff.kinds[1]) + ' / 进化道具 ' + pushPctText(eff.kinds[2]);
        var tierTxt = '普通 ' + pushPctText(eff.tiers[0]) + ' / 少见 ' + pushPctText(eff.tiers[1]) + ' / 稀有 ' + pushPctText(eff.tiers[2]) + ' / 传说 ' + pushPctText(eff.tiers[3]);
        var ksum = cfg.kinds.gem + cfg.kinds.stone + cfg.kinds.evo;
        var tsum = cfg.tiers[0] + cfg.tiers[1] + cfg.tiers[2] + cfg.tiers[3];
        var notes = [];
        if (ksum <= 0) notes.push('类别权重全为 0，沿用原版 55/30/15');
        else if (Math.abs(ksum - 100) > 1e-9) notes.push('类别权重和 ' + (Math.round(ksum * 10) / 10) + '%，已按比例归一');
        if (tsum <= 0) notes.push('品阶权重全为 0，沿用原版 60/28/10/2');
        else if (Math.abs(tsum - 100) > 1e-9) notes.push('品阶权重和 ' + (Math.round(tsum * 10) / 10) + '%，已按比例归一');
        var megaPct = pushPctClamp(state.pushMegaPct, DEFAULTS.pushMegaPct);
        var shinyPct = pushPctClamp(state.pushMegaShinyPct, DEFAULTS.pushMegaShinyPct);
        var hasN = false, hasS = false;
        try {
            var mm = sealMod && sealMod.Mega;
            var ofn = pushMegaFoundOrig(mm);
            if (typeof ofn === 'function') {
                hasN = !!ofn.call(mm, PUSH_MEGA_KEY, false);
                hasS = !!ofn.call(mm, PUSH_MEGA_KEY, true);
            }
        } catch (e) { /* ignore */ }
        var megaNote;
        if (megaPct <= 0 && !state.pushMegaPityOn) {
            megaNote = '超级石：不会出现';
        } else {
            megaNote = '超级石：额外概率 ' + pushPctText(megaPct / 100) + '/枚' +
                (state.pushMegaPityOn ? '（保留原版 3300 枚有效投币保底）' : '（已关闭原版 3300 枚保底）') +
                ' · 异色超级石：' + pushPctText(shinyPct / 100) +
                (pushMegaInstalled() ? '' : ' · 未接管 Mega.give / Mega.found') +
                ((hasN && hasS) ? ' · 已持有普通与异色，仍按概率产出' : '');
        }
        if (!state.pushOn) {
            return '已关闭 · 原版：宝石 55% / 进化石 30% / 进化道具 15%｜品阶 60% / 28% / 10% / 2%｜超级石 3300 枚保底，异色 10%' +
                (notes.length ? '\n' + notes.join(' · ') : '');
        }
        return '已开启 · 天空奖按配置判定\n类别 ' + kindTxt + '\n品阶 ' + tierTxt +
            (notes.length ? '\n' + notes.join(' · ') : '') +
            '\n' + megaNote;
    }

    function apply() {
        farmInstall();
        tasteInstall();
        hatchInstall();
        try { slotInstall(); } catch (e) { /* ignore */ }
        try { pachiInstall(); } catch (e) { /* ignore */ }
        try { pushInstall(); } catch (e) { /* ignore */ }
        try { pushMegaInstall(); } catch (e) { /* ignore */ }
        try { pushMegaFoundInstall(); } catch (e) { /* ignore */ }
        try { capSyncFixedRate(); } catch (e) { /* ignore */ }
        if (!cfg) {
            applyEncounters();
            render();
            return;
        }

        // ---------- 捕捉 ----------
        if (state.capOn) {
            cfg.CAPTURE_BONUS = num(state.bonus, DEFAULTS.bonus);
            cfg.CAPTURE_MAX = num(state.max, DEFAULTS.max);
            cfg.LEGENDARY_CAPTURE_RATE = num(state.legend, DEFAULTS.legend);
        } else if (base) {
            cfg.CAPTURE_BONUS = base.CAPTURE_BONUS;
            cfg.CAPTURE_MAX = base.CAPTURE_MAX;
            cfg.LEGENDARY_CAPTURE_RATE = base.LEGENDARY_CAPTURE_RATE;
        }

        // ---------- 其它捕捉渠道（游走神兽 / 世界 Boss / 团队战 / 炫彩精英） ----------
        function pctOr(key, def) { return clamp01(num(state[key], def) / 100); }
        if (cfg.ROAMING && base && base.roamCatch !== undefined) {
            cfg.ROAMING.CATCH = state.capOn ? pctOr('roamPct', DEFAULTS.roamPct) : base.roamCatch;
        }
        if (cfg.WORLDBOSS && base && base.worldCatch !== undefined) {
            cfg.WORLDBOSS.CATCH = state.capOn ? pctOr('worldPct', DEFAULTS.worldPct) : base.worldCatch;
        }
        if (cfg.RAID && base) {
            if (base.raidCatch !== undefined) {
                cfg.RAID.CATCH = state.capOn ? pctOr('raidPct', DEFAULTS.raidPct) : base.raidCatch;
            }
            if (base.raidPity !== undefined) {
                cfg.RAID.PITY = state.capOn
                    ? Math.max(2, Math.round(num(state.raidPity, DEFAULTS.raidPity)))
                    : base.raidPity;
            }
        }
        if (cfg.ELITE && cfg.ELITE.CHROMA && base && base.chromaCatch !== undefined) {
            cfg.ELITE.CHROMA.CATCH = state.capOn ? pctOr('chromaPct', DEFAULTS.chromaPct) : base.chromaCatch;
        }

        // ---------- 经验 ----------
        if (state.xpOn) {
            cfg.XP_WINS_PER_LEVEL = positive(state.wins, DEFAULTS.wins);
            cfg.XP_SCALE = positive(state.scale, DEFAULTS.scale);
            cfg.XP_ACTIVE_BONUS = num(state.activeBonus, DEFAULTS.activeBonus);
            cfg.BUDDY_XP_MULT = num(state.buddyMult, DEFAULTS.buddyMult);
            cfg.OFFLINE_XP_MULT = num(state.offlineMult, DEFAULTS.offlineMult);
        } else if (base) {
            XP_KEYS.forEach(function (k) {
                if (base[k] !== undefined) cfg[k] = base[k];
            });
        }

        // ---------- 掉落 ----------
        var dropOn = !!state.dropOn;

        if (cfg.MEGA_STONES && base && base.megaStonesRate !== undefined) {
            cfg.MEGA_STONES.RATE = dropOn
                ? clamp01(num(state.geodePct, DEFAULTS.geodePct) / 100)
                : base.megaStonesRate;
        }
        if (cfg.MEGA_CHAPTER && base) {
            if (base.megaChapterGem !== undefined) {
                cfg.MEGA_CHAPTER.GEM = dropOn
                    ? clamp01(num(state.chapterPct, DEFAULTS.chapterPct) / 100)
                    : base.megaChapterGem;
            }
            if (base.megaChapterShiny !== undefined) {
                cfg.MEGA_CHAPTER.SHINY = dropOn
                    ? clamp01(num(state.chapterShinyPct, DEFAULTS.chapterShinyPct) / 100)
                    : base.megaChapterShiny;
            }
        }
        // 章节 Boss 单独 gem 覆盖：drop = fixedRoll < (RAIDS[i].gem ?? CONFIG.MEGA_CHAPTER.GEM)
        if (megaChaptersMod && Array.isArray(megaChaptersMod.RAIDS) && bossOrig) {
            try {
                megaChaptersMod.RAIDS.forEach(function (b) {
                    if (!b || typeof b.key !== 'string') return;
                    var rec = bossOrig[b.key];
                    var origGem = rec && rec.has ? rec.gem : undefined;
                    var v;
                    if (!dropOn) {
                        v = origGem;
                    } else {
                        var sv = state.bossGem ? state.bossGem[b.key] : undefined;
                        if (sv === undefined) v = origGem;        // 未设置 → 保持原版（两条自带 gem:1）
                        else if (sv === null) v = undefined;      // 明确跟随全局 → 删除覆盖
                        else v = clamp01(num(sv, 0) / 100);       // 0~100% → 0~1，100 即 gem=1 必掉
                    }
                    if (v === undefined) {
                        if (Object.prototype.hasOwnProperty.call(b, 'gem')) delete b.gem;
                    } else {
                        b.gem = v;
                    }
                });
            } catch (e) { /* ignore */ }
        }
        // 地下通道掉落：全局倍率 / 掷骰次数 / 各物品权重倍率
        if (base && cfg.UNDERGROUND && cfg.UNDERGROUND.LOOT) {
            var L = cfg.UNDERGROUND.LOOT;
            if (base.ugLootMult !== undefined) {
                L.LOOT_MULT = dropOn ? Math.max(0, num(state.ugLootMult, base.ugLootMult)) : base.ugLootMult;
            }
            if (base.ugWallRolls !== undefined) {
                L.WALL_ROLLS = dropOn ? Math.min(999, Math.max(0, Math.round(num(state.ugWallRolls, base.ugWallRolls)))) : base.ugWallRolls;
            }
            if (base.ugGuardRolls !== undefined) {
                L.GUARD_ROLLS = dropOn ? Math.min(999, Math.max(0, Math.round(num(state.ugGuardRolls, base.ugGuardRolls)))) : base.ugGuardRolls;
            }
        }
        if (base && base.lootItems && base.lootItems.length) {
            ugMigrateLegacy(); // 旧版倍率 → 绝对权重（只在截获原权重后做一次）
            base.lootItems.forEach(function (rec) {
                var w = rec.item.w;
                for (var i = 0; i < rec.orig.length; i++) {
                    var orig = Number(rec.orig[i]) || 0;
                    var v = orig;
                    if (dropOn) {
                        var ov = ugRawGet(i, rec.id); // 直接权重覆盖（未设置 = 游戏原版）
                        if (ov != null) v = ov;
                    }
                    w[i] = v;
                }
            });
            if (ui) loadUgBandInputs();
        }
        if (megaMod && Array.isArray(megaMod.DROPS) && baseDropRates) {
            var mult = dropOn ? Math.max(0, num(state.wildMult, DEFAULTS.wildMult)) : 1;
            for (var di = 0; di < megaMod.DROPS.length; di++) {
                var d = megaMod.DROPS[di];
                var r0 = baseDropRates[di];
                if (d && typeof r0 === 'number' && isFinite(r0)) d.rate = clamp01(r0 * mult);
            }
        }

        // ---------- 野生异色（闪光）概率：CONFIG.SHINY_RATE = 1 / N ----------
        if (base && typeof base.shinyRate === 'number') {
            if (state.shinyOn) {
                var shinyDen = Math.min(1e9, Math.max(1, num(state.shinyDen, DEFAULTS.shinyDen)));
                cfg.SHINY_RATE = clamp01(1 / shinyDen);
            } else {
                cfg.SHINY_RATE = base.shinyRate;
            }
        }

        // ---------- 野生遭遇（HABITATS） ----------
        applyEncounters();

        render();
        // 掉落页打开时，掉率设置变化后立即刷新预测行内的掉率标签
        if (ui && panelOpen && activeTab === 'drop') renderPrediction();
    }

    function onCaptured() {
        missed = false;
        apply();
    }

    // 只做诊断：找出当前页面加载的是哪个 app.<hash>.js（不参与逻辑）
    function detectAppFile() {
        try {
            var list = document.querySelectorAll('script[src*="/bundle/app."]');
            for (var i = 0; i < list.length; i++) {
                var m = /\/bundle\/(app\.[0-9a-f]+\.js)/i.exec(list[i].src || '');
                if (m) return m[1];
            }
            return '';
        } catch (e) {
            return '';
        }
    }

    // ================================================================ 预测引擎
    // 算法与数据来自 ARIA0514/pokecatch-guanxing（v2.6.2），与游戏 fixedRoll 对齐。

    function u32(x) { return x >>> 0; }
    function imul(a, b) { return (Math.imul(a, b) >>> 0); }
    function hash(str) {
        var qe = u32(1779033703 ^ ((SEEDNUM[0] << 16) | SEEDNUM[1]));
        var fe = u32(3144134277 ^ ((SEEDNUM[2] << 16) | SEEDNUM[3]));
        for (var i = 0; i < str.length; i++) {
            var c = str.charCodeAt(i);
            qe = imul(qe ^ c, 2654435761);
            fe = imul(fe ^ c, 1597334677);
        }
        qe = imul(qe ^ (qe >>> 16), 2246822507) ^ imul(fe ^ (fe >>> 13), 3266489909);
        fe = imul(fe ^ (fe >>> 16), 2246822507) ^ imul(qe ^ (qe >>> 13), 3266489909);
        return (4294967296 * (2097151 & fe) + (qe >>> 0)) / 9007199254740992;
    }
    var SEED = null;
    var SEEDNUM = [24348, 41597, 15337, 49222];
    function roll(tag, counter, idx) { return hash(SEED + '|' + tag + '|' + counter + '|' + idx); }

    // ===== Mega Boss 天气时段 =====
    var SLOT_MS = 3600000;
    var MEGA_EVENT = 0.075;
    function wHash(str) {
        var X = 2166136261;
        for (var i = 0; i < str.length; i++) {
            X = Math.imul(X ^ str.charCodeAt(i), 16777619);
        }
        X ^= X >>> 16; X = Math.imul(X, 2246822507);
        X ^= X >>> 13; X = Math.imul(X, 3266489909);
        X ^= X >>> 16;
        return (X >>> 0) / 4294967296;
    }
    function megaOn(key, slot) {
        var n = 0;
        while (n < 16 && wHash('mraid:' + key + '|' + (slot - n)) < MEGA_EVENT) n++;
        return n % 2 === 1;
    }
    function slotNow() { return Math.floor(Date.now() / SLOT_MS); }
    function todayWindows(key) {
        var d = new Date();
        d.setHours(0, 0, 0, 0);
        var baseMs = d.getTime();
        var out = [];
        var start = null;
        for (var h = 0; h < 24; h++) {
            var slot = Math.floor((baseMs + h * SLOT_MS) / SLOT_MS);
            var on = megaOn(key, slot);
            if (on && start === null) start = h;
            if (!on && start !== null) { out.push([start, h]); start = null; }
        }
        if (start !== null) out.push([start, 24]);
        return out;
    }
    function aliveWin(ranges) {
        var h = new Date().getHours();
        return ranges.filter(function (r) { return r[1] > h; });
    }
    function fmtWin(ranges) {
        return ranges.map(function (r) {
            var a = (r[0] < 10 ? '0' : '') + r[0] + ':00';
            var b = (r[1] < 10 ? '0' : '') + r[1] + ':00';
            return a + '–' + b;
        }).join('、');
    }

    // ===== 普通天气（野生掉落 / 定点仪式） =====
    var WX_CHANCE = 0.54;
    function wxNightSlot(slot) {
        var h = new Date(slot * SLOT_MS).getHours();
        return h >= 20 || h < 8;
    }
    function wxPick(type, V, night) {
        function ok(t) { return !!(V[t] && !(night && WX_TYPES[t] && WX_TYPES[t].daylight)); }
        if (ok(type)) return type;
        var tr = WX_TRANSLATE[type] || [];
        for (var i = 0; i < tr.length; i++) if (ok(tr[i])) return tr[i];
        return null;
    }
    function wxAt(key, slot) {
        var p = WX_PLACES[key];
        if (!p || !p.V || p.indoor) return null;
        if (p.forced && p.forced.length) {
            return p.forced[((slot % p.forced.length) + p.forced.length) % p.forced.length];
        }
        var z = 'ch' + p.ch;
        var n = 0;
        while (n < 64 && wHash(z + '|' + (slot - n)) < WX_CHANCE) n++;
        if (n % 2 === 0) return null;
        var night = wxNightSlot(slot);
        var y = p.B || p.V;
        var keys = Object.keys(y).filter(function (k) { return !(night && WX_TYPES[k] && WX_TYPES[k].daylight); });
        if (!keys.length) return null;
        var total = keys.reduce(function (a, k) { return a + y[k]; }, 0);
        var r = wHash(slot + '|' + z) * total;
        var pick = keys[0];
        for (var i = 0; i < keys.length; i++) {
            r -= y[keys[i]];
            if (r <= 0) { pick = keys[i]; break; }
        }
        return wxPick(pick, p.V, night);
    }

    // ===== 存档读取与 Mega 预测 =====
    function readGameSave() {
        try {
            var raw = localStorage.getItem(SAVE_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (e) { return null; }
    }
    function hasGem(kind, gem, save) {
        var store = (save.mega || {})[kind] || {};
        var v = store[gem];
        return v ? (Number(v[0]) || 0) + (Number(v[1]) || 0) > 0 : false;
    }
    function ownBoth(gem, save) { return hasGem('g', gem, save) && hasGem('s', gem, save); }

    function nextWild(e, save) {
        var tag = e.tag || (Array.isArray(e.gem) ? e.gem[0] : e.gem);
        var start = Number((((save.mega || {}).n || {})[tag]) || 0);
        var list = [].concat(e.gem);
        for (var c = start; c < start + 20000; c++) {
            if (roll('gem:' + tag, c, 0) >= e.rate) continue;
            var pool = list.filter(function (g) { return !ownBoth(g, save); });
            if (!pool.length) return null;
            var g = pool[Math.min(pool.length - 1, Math.floor(roll('gem:' + tag, c, 1) * pool.length))];
            var shiny = hasGem('g', g, save) ? true : hasGem('s', g, save) ? false : roll('gem:' + tag, c, 2) < 0.1;
            return { dist: c - start, gem: g, shiny: shiny };
        }
        return null;
    }
    function nextSpot(e, save) {
        var gem = e.gem;
        var start = Number((((save.mega || {}).q || {})[gem]) || 0);
        var qdRaw = ((save.mega || {}).qd || {})[gem];
        var ownedAny = hasGem('g', gem, save) || hasGem('s', gem, save);
        var qd = qdRaw != null && isFinite(+qdRaw) ? Number(qdRaw) : (ownedAny ? 0 : Math.max(0, Math.floor(start)));
        for (var c = start; c < start + 20000; c++) {
            var chance = Math.min(1, 0.01 + Math.max(0, qd + 1 - 30) * 0.005);
            if (roll('spot:' + gem, c, 0) >= chance) { qd++; continue; }
            var shiny = hasGem('g', gem, save) ? true : hasGem('s', gem, save) ? false : roll('spot:' + gem, c, 1) < 0.1;
            if (hasGem(shiny ? 's' : 'g', gem, save)) continue;
            var qb = Number((((save.mega || {}).qb || {})[gem]) || 0);
            var battles = Number((save.stats || {}).battles || 0);
            return { dist: c - start, gem: gem, shiny: shiny, waitBattles: Math.max(0, qb + 15 - battles) };
        }
        return null;
    }
    function nextBoss(e, save) {
        var key = e.key;
        var start = Number((((save.mega || {}).r || {})[key]) || 0);
        var dry = (((save.mega || {}).dry || {})[key]) || null;
        var n = dry ? (Number(dry.n) || 0) : start;
        var sDry = dry ? (Number(dry.s) || 0) : Math.floor(start * 0.1);
        var ownN = hasGem('g', key, save), ownS = hasGem('s', key, save);
        if (ownN && ownS) return null;
        for (var c = start; c < start + 20000; c++) {
            var bs = ownN || !!e.shiny || roll('mraid:' + key, c, 0) < 0.1;
            var chance;
            if (e.gem != null) {
                chance = e.gem;
            } else {
                var me = (bs ? sDry : n) + 1;
                var from = bs ? 5 : 30, step = bs ? 0.01 : 0.005;
                chance = Math.min(1, 0.03 + Math.max(0, me - from) * step);
            }
            var hit = roll('mraid:' + key, c, 1) < chance;
            var owned = bs ? ownS : ownN;
            if (hit && !owned) return { dist: c - start, gem: key, shiny: bs };
            if (!owned) {
                if (hit) { if (bs) sDry = 0; else n = 0; }
                else { if (bs) sDry++; else n++; }
            }
        }
        return null;
    }
    function simulateGeodes(save, maxOpens) {
        var opened = (((save.under || {}).opened) || [])[4] || 0;
        var owned = {};
        GEODE_KEYS.forEach(function (k) {
            owned[k] = { g: hasGem('g', k, save), s: hasGem('s', k, save) };
        });
        var out = [];
        for (var i = 0; i < maxOpens; i++) {
            var k = opened + i;
            if (roll('geode4', k, 20) >= 0.1) continue;
            var pool = GEODE_KEYS.filter(function (x) { return !(owned[x].g && owned[x].s); });
            if (!pool.length) break;
            var pick = pool[Math.min(pool.length - 1, Math.floor(roll('geode4', k, 21) * pool.length))];
            var shiny = owned[pick].g ? true : owned[pick].s ? false : roll('geode4', k, 22) < 0.1;
            owned[pick][shiny ? 's' : 'g'] = true;
            out.push({ key: pick, shiny: shiny, n: i + 1 });
        }
        return out;
    }
    function placeName(p) {
        if (PLACE_CN[p]) return PLACE_CN[p];
        var m = /^Route (.+)$/.exec(p);
        if (m) return m[1] + '号道路';
        return p;
    }
    function locFromAt(atArr) {
        var first = null;
        for (var i = 0; i < atArr.length; i++) {
            var p = atArr[i];
            var idx = p.indexOf(':');
            var region = idx > 0 ? p.slice(0, idx) : null;
            var place = idx > 0 ? p.slice(idx + 1) : p;
            var chapter = region ? CH_PLACE[region + '|' + place] : undefined;
            var o = { region: region, chapter: chapter != null ? chapter : null, place: place };
            if (!first) first = o;
            if (o.chapter != null) return o;
        }
        return first || { region: null, chapter: null, place: null };
    }

    function buildGroups(save) {
        var groups = [
            { title: '超级 Boss', rows: [] },
            { title: '野生掉落', rows: [] },
            { title: '定点仪式', rows: [] },
            { title: '特殊途径', rows: [] }
        ];
        var st = function (key) { return { g: hasGem('g', key, save), s: hasGem('s', key, save) }; };
        BOSSES.forEach(function (e) {
            var o = st(e.key);
            var cond = (e.when ? (WEATHER_CN[e.when] || e.when) + '，' : '') + e.at.map(placeName).join('、');
            var ch = CH_NAME[e.reg + '|' + e.chapter];
            groups[0].rows.push({
                label: NAMES[e.key] || e.key, cond: cond,
                owned: o, unit: '场', next: (o.g && o.s) ? null : nextBoss(e, save),
                region: e.reg || null, chapter: ch != null ? ch : null,
                bossKey: e.key, when: e.when
            });
        });
        DROPS.forEach(function (e) {
            var keys = [].concat(e.gem);
            var o = {
                g: keys.every(function (k) { return hasGem('g', k, save); }),
                s: keys.every(function (k) { return hasGem('s', k, save); })
            };
            var loc = e.at ? locFromAt(e.at) : { region: null, chapter: null };
            var alts = [];
            var gkey = e.tag || keys[0];
            if (!e.at) {
                alts = (DROP_ENCOUNTERS[gkey] || []).slice();
            } else {
                var seenCh = {};
                e.at.forEach(function (x) {
                    var l = locFromAt([x]);
                    var label = placeName(x.split(':').pop());
                    if (l.chapter != null) {
                        if (seenCh[l.chapter]) return;
                        seenCh[l.chapter] = 1;
                    }
                    var aRegion = l.region || (alts[0] && alts[0].region) || null;
                    var aChapter = l.chapter;
                    var aLabel = label;
                    if (aChapter == null && label === '狩猎地带') {
                        aRegion = 'hoenn';
                        aChapter = 38;
                        aLabel = '丰缘·狩猎地带';
                    }
                    alts.push({ region: aRegion, chapter: aChapter, label: aLabel, raw: x });
                });
            }
            var isAny = !e.at && alts.length > 0;
            var cond = (e.when ? (WEATHER_CN[e.when] || e.when) + '，' : '') +
                (isAny ? '任意地点，' + alts.map(function (a) { return a.label; }).join('、')
                       : (alts.length ? alts.map(function (a) { return a.label; }).join('、') : '任意地点'));
            if (keys.length > 1) {
                var nv = (o.g && o.s) ? null : nextWild(e, save);
                var gemSuffix = nv && nv.gem ? (/[-_]x$/i.test(nv.gem) ? 'X' : /[-_]y$/i.test(nv.gem) ? 'Y' : '') : '';
                groups[1].rows.push({
                    key: gkey, anywhere: isAny,
                    label: keys.map(function (k) { return NAMES[k] || k; }).join('/'),
                    cond: cond, owned: o, unit: '场', when: e.when, alts: alts,
                    multiGem: true, gemSuffix: gemSuffix,
                    next: nv,
                    region: loc.region, chapter: loc.chapter
                });
                return;
            }
            groups[1].rows.push({
                key: gkey, anywhere: isAny,
                label: keys.map(function (k) { return NAMES[k] || k; }).join('/'),
                cond: cond, owned: o, unit: '场', when: e.when, alts: alts,
                next: (o.g && o.s) ? null : nextWild(e, save),
                region: loc.region, chapter: loc.chapter
            });
        });
        SPOTS.forEach(function (e) {
            var o = st(e.gem);
            var loc = locFromAt([e.at]);
            var cond = (e.when ? (WEATHER_CN[e.when] || e.when) + '，' : '') +
                placeName(e.at.split(':').pop()) +
                '，带队 ' + e.team.map(function (id) { return POKE_CN[id] || id; }).join('和');
            groups[2].rows.push({
                key: e.gem,
                label: NAMES[e.gem] || e.gem, cond: cond, owned: o, unit: '次',
                next: (o.g && o.s) ? null : nextSpot(e, save),
                region: loc.region, chapter: loc.chapter,
                when: e.when, wxKey: e.at, team: e.team
            });
        });
        var geoNext = {};
        simulateGeodes(save, 5000).forEach(function (d) { if (!geoNext[d.key]) geoNext[d.key] = d; });
        SPECIALS.forEach(function (e) {
            var o = st(e.key);
            var row = { label: NAMES[e.key] || e.key, cond: e.cond, short: e.short || e.cond, owned: o, next: null, region: null, chapter: null, noHot: true, key: e.key };
            if (e.key === 'audinite') {
                var au = ((save.mega || {}).au) || [0, 0];
                row.prog = { g: Number(au[0]) || 0, s: Number(au[1]) || 0, need: 25 };
            }
            if (e.key === 'alakazite' && !(o.g && o.s)) {
                var mc = Number(((save.casino || {}).push || {}).mc) || 0;
                var remain = Math.max(0, 3300 - mc);
                var target = o.g ? '必出异色' : (o.s ? '必出普通' : '进化石');
                row.next = { dist: remain };
                row.nextText = remain === 0
                    ? ('下一枚 → ' + target)
                    : ('差 ' + remain + ' 次投放 → ' + target);
            }
            if (GEODE_KEYS.indexOf(e.key) >= 0 && !(o.g && o.s)) {
                var gd = geoNext[e.key];
                if (gd) {
                    row.next = { dist: gd.n - 1, shiny: gd.shiny, gem: e.key };
                    row.unit = '个至尊晶洞';
                }
            }
            groups[3].rows.push(row);
        });
        groups.forEach(function (g) {
            g.rows.sort(function (a, b) {
                var ao = a.owned.g && a.owned.s, bo = b.owned.g && b.owned.s;
                if (ao !== bo) return ao ? 1 : -1;
                if (a.next && b.next) return a.next.dist - b.next.dist;
                if (a.next) return -1;
                if (b.next) return 1;
                return 0;
            });
        });
        return groups;
    }

    // 当前是否满足天气/昼夜条件（决定高亮）
    // ===== 章节跳转（打开游戏地图并定位到指定章节） =====
    var CH_REGIONS = [['kanto', 0, 13], ['johto', 14, 30], ['hoenn', 31, 47], ['sinnoh', 48, 65], ['unova', 66, 83], ['kalos', 84, 101]];

    function chapterRegion(ch) {
        for (var i = 0; i < CH_REGIONS.length; i++) {
            if (ch >= CH_REGIONS[i][1] && ch <= CH_REGIONS[i][2]) return CH_REGIONS[i][0];
        }
        return null;
    }

    function chapterMeta(ch) {
        var name = '';
        try {
            var list = sealMod && sealMod.STORY && sealMod.STORY.CHAPTERS;
            if (list && list[ch] && typeof list[ch].name === 'string') name = list[ch].name;
        } catch (e) { /* ignore */ }
        return { name: name, region: chapterRegion(ch) };
    }

    function gameAdv() {
        try {
            var g = sealMod && sealMod.Game;
            if (g && g.S && g.S.adv) return g.S.adv;
        } catch (e) { /* ignore */ }
        var save = readGameSave();
        return (save && save.adv) || null;
    }

    function setPredMsg(text, warn) {
        if (!ui || !ui.predMsg) return;
        ui.predMsg.textContent = text || '';
        ui.predMsg.className = 'pred-msg' + (text ? ' show' : '') + (warn ? ' warn' : '');
        if (predMsgTimer) { clearTimeout(predMsgTimer); predMsgTimer = null; }
        if (text) {
            predMsgTimer = setTimeout(function () {
                if (ui && ui.predMsg) {
                    ui.predMsg.className = 'pred-msg';
                    ui.predMsg.textContent = '';
                }
            }, 9000);
        }
    }

    function closestMatch(el, cls) {
        var n = el;
        while (n) {
            if (n.classList && n.classList.contains(cls)) return n;
            n = n.parentNode || null;
        }
        return null;
    }

    // 一个预测条目可能对应多个地点 / 章节，去重后作为跳转目标
    function rowTargets(r) {
        var out = [], seen = {};
        function add(region, chapter, label) {
            if (chapter == null || chapter === '') return;
            var ch = Number(chapter);
            if (!isFinite(ch) || ch < 0 || seen[ch]) return;
            seen[ch] = 1;
            out.push({ region: region || null, chapter: ch, label: label || '' });
        }
        if (r.alts && r.alts.length) {
            r.alts.forEach(function (a) {
                if (a) add(a.region, a.chapter, a.label);
            });
        }
        if (!out.length && r.chapter != null) add(r.region, r.chapter, '');
        return out;
    }

    function jumpChapter(region, chapter, label) {
        if (!sealMod) return setPredMsg('游戏模块尚未就绪，稍后再试', true);
        var ch = Number(chapter);
        if (!isFinite(ch) || ch < 0) return setPredMsg('该条目没有对应的章节', true);

        var adv = gameAdv();
        if (adv) {
            if (adv.event || adv.zone || adv.tower || adv.league) {
                return setPredMsg('活动 / 团战 / 区域进行中，先退出再跳转', true);
            }
            if (adv.battle) return setPredMsg('战斗进行中，先结束当前战斗再跳转', true);
            if (typeof adv.unlocked === 'number' && ch > adv.unlocked) {
                return setPredMsg('章节 #' + ch + ' 尚未解锁（当前解锁到 #' + adv.unlocked + '）', true);
            }
        }
        try {
            if (document.querySelector('#screen-raid.active')) {
                return setPredMsg('活动 / 团战界面中，先退出再跳转', true);
            }
        } catch (e) { /* ignore */ }
        var reg = region || chapterRegion(ch);
        var meta = chapterMeta(ch);
        var title = '章节 #' + ch + (meta.name ? '（' + meta.name + '）' : '') + (label ? ' · ' + label : '');

        function mapEl() {
            try { return document.querySelector('#screen-map.active'); } catch (e) { return null; }
        }

        var opened = false;
        try {
            var mapScr = sealMod.Screens && sealMod.Screens.map;
            if (mapScr && typeof mapScr.open === 'function') {
                mapScr.open(reg, ch);
                opened = !!mapEl();
            }
        } catch (e) { opened = false; }
        if (!opened) {
            // 退化路径：模拟点击游戏内的章节地图按钮 / 冒险页签
            try {
                if (!mapEl()) {
                    if (!document.querySelector('#screen-adventure.active')) {
                        var tab = document.querySelector('#tabs [data-screen="adventure"]');
                        if (tab) tab.click();
                    }
                    if (!mapEl()) {
                        var cb = document.querySelector('#chapter-btn');
                        if (cb) cb.click();
                    }
                }
            } catch (e) { /* ignore */ }
        }

        if (jumpTimer) { clearTimeout(jumpTimer); jumpTimer = null; }
        var tries = 0;
        function step() {
            tries++;
            var m = mapEl();
            if (!m) {
                if (tries < 12) { jumpTimer = setTimeout(step, 150); return; }
                return setPredMsg('未能打开地图（请先回到冒险界面再试）', true);
            }
            var row = null;
            try { row = m.querySelector('.mp-row[data-ch="' + ch + '"]'); } catch (e) { row = null; }
            if (!row && reg) {
                try {
                    var rg = m.querySelector('.rg[data-rg="' + reg + '"]');
                    if (rg && !rg.classList.contains('active')) rg.click();
                } catch (e) { /* ignore */ }
                try { row = m.querySelector('.mp-row[data-ch="' + ch + '"]'); } catch (e) { row = null; }
            }
            if (row) {
                try { row.click(); } catch (e) { /* ignore */ }
                return setPredMsg('已打开地图并定位到 ' + title + '，点右侧详情里的进入按钮即可出发');
            }
            if (tries < 12) { jumpTimer = setTimeout(step, 150); return; }
            setPredMsg('地图已打开，但没有找到 ' + title, true);
        }
        step();
    }

    function rowIsHot(r) {
        if (r.noHot) return false;
        if (r.owned && r.owned.g && r.owned.s) return false;
        if (r.bossKey) return megaOn(r.bossKey, slotNow());
        var w = r.when;
        if (!w) return true; // 无天气/昼夜限制 = 随时可刷
        if (w === 'day' || w === 'night') {
            var h = new Date().getHours();
            return (w === 'day') === (h >= 8 && h < 20);
        }
        if (r.wxKey) return wxAt(r.wxKey, slotNow()) === w;
        if (r.alts && r.alts.length) {
            return r.alts.some(function (a) { return !!a.raw && wxAt(a.raw, slotNow()) === w; });
        }
        return true;
    }

    function hEsc(s) {
        return String(s).replace(/[&<>"]/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
        });
    }

    // ---- Mega 石掉率：预测行内显示当前生效掉率（与「掉落修改」同步） ----
    var BOSS_ORIG_GEM = { absolite: 1, lucarionite: 1 };

    function wildBaseRate(key) {
        for (var i = 0; i < DROPS.length; i++) {
            var e = DROPS[i];
            var k = e.tag || (Array.isArray(e.gem) ? e.gem[0] : e.gem);
            if (k === key) return e.rate;
        }
        return null;
    }
    function spotOfKey(key) {
        for (var i = 0; i < SPOTS.length; i++) if (SPOTS[i].gem === key) return SPOTS[i];
        return null;
    }
    function wildDropRate(key) {
        var b = wildBaseRate(key);
        if (b == null) return null;
        var mult = state.dropOn ? Math.max(0, num(state.wildMult, DEFAULTS.wildMult)) : 1;
        return clamp01(b * mult);
    }
    function bossDropRate(key) {
        try {
            if (megaChaptersMod && Array.isArray(megaChaptersMod.RAIDS)) {
                for (var i = 0; i < megaChaptersMod.RAIDS.length; i++) {
                    var b = megaChaptersMod.RAIDS[i];
                    if (b && b.key === key && typeof b.gem === 'number') return clamp01(b.gem);
                }
            }
        } catch (e) { /* ignore */ }
        if (cfg && cfg.MEGA_CHAPTER && typeof cfg.MEGA_CHAPTER.GEM === 'number') return clamp01(cfg.MEGA_CHAPTER.GEM);
        if (Object.prototype.hasOwnProperty.call(BOSS_ORIG_GEM, key)) return BOSS_ORIG_GEM[key];
        return clamp01((state.dropOn ? num(state.chapterPct, DEFAULTS.chapterPct) : DEFAULTS.chapterPct) / 100);
    }
    function geodeDropRate() {
        if (cfg && cfg.MEGA_STONES && typeof cfg.MEGA_STONES.RATE === 'number') return clamp01(cfg.MEGA_STONES.RATE);
        return state.dropOn ? clamp01(num(state.geodePct, DEFAULTS.geodePct) / 100) : clamp01(DEFAULTS.geodePct / 100);
    }
    function dropPct(rate) {
        if (!(rate > 0)) return '0%';
        var p = rate * 100;
        return String(p >= 10 ? Math.round(p * 10) / 10 : Math.round(p * 100) / 100) + '%';
    }
    // 某条预测对应的掉率标签：{ txt, mod, tip }；纯条件类特殊途径返回 null
    function predDropChip(r) {
        var rate = null, base = null, label = '掉率', tip = '';
        if (r.bossKey) {
            rate = bossDropRate(r.bossKey);
            base = Object.prototype.hasOwnProperty.call(BOSS_ORIG_GEM, r.bossKey)
                ? BOSS_ORIG_GEM[r.bossKey] : (DEFAULTS.chapterPct / 100);
            tip = '章节 Boss 掉率，可在下方单独设置';
        } else if (r.key && wildBaseRate(r.key) != null) {
            base = wildBaseRate(r.key);
            rate = wildDropRate(r.key);
            var mult = state.dropOn ? Math.max(0, num(state.wildMult, DEFAULTS.wildMult)) : 1;
            tip = '野生掉落率：原版 ' + dropPct(base) + ' × ' + mult + ' = ' + dropPct(rate);
        } else if (r.key && spotOfKey(r.key)) {
            var sp = spotOfKey(r.key);
            var meta = farmSpotMeta();
            base = meta.rate;
            var forced = !!(state.farmOn && state.farmSpotForce);
            if (forced) {
                rate = 1;
                label = '必出';
                tip = '定点循环已开「定点 Mega 石必出」：满足前置（卡洛斯通关、队伍携带指定宝可梦、未同时持有普通+异色）时直接生成待拾取节点，跳过概率、15 场冷却与天气/时段要求';
            } else {
                rate = base;
                tip = '定点仪式：每 ' + meta.gap + ' 场战斗判定一次，基础 ' + dropPct(base) +
                    '（连续 ' + meta.hard + ' 次未中后每次 +' + (meta.step * 100).toFixed(1) + '%）' +
                    (sp.when ? '；原版需要' + (WEATHER_CN[sp.when] || sp.when) + '天气' : '') +
                    '；开循环并启用「定点 Mega 石必出」可 100% 必出';
            }
        } else if (r.key && GEODE_KEYS.indexOf(r.key) >= 0) {
            base = DEFAULTS.geodePct / 100;
            rate = geodeDropRate();
            label = '晶洞';
            tip = '挖到「至高晶洞」时开出 Mega 石的概率';
        } else {
            return null;
        }
        if (rate == null) return null;
        var mod = base != null && Math.abs(rate - base) > 1e-9;
        return {
            txt: label === '必出' ? '必出' : (label + ' ' + dropPct(rate)),
            mod: mod,
            tip: tip + (mod ? ' · 当前已修改' : '')
        };
    }

    function predRowHtml(r, pk, tgts) {
        var done = !!(r.owned && r.owned.g && r.owned.s);
        var hot = !done && rowIsHot(r);
        var badges = '';
        if (r.owned && r.owned.g) badges += '<span class="pbadge pg">普</span>';
        if (r.owned && r.owned.s) badges += '<span class="pbadge ps">异</span>';
        if (!r.owned || (!r.owned.g && !r.owned.s)) badges += '<span class="pbadge pn">无</span>';
        var chip = predDropChip(r);
        var chipHtml = chip
            ? '<span class="pdrop' + (chip.mod ? ' mod' : '') + '" title="' + hEsc(chip.tip) + '">' + hEsc(chip.txt) + '</span>'
            : '';

        var nextTxt = '';
        var subTxt = '';
        if (r.prog) {
            nextTxt = '普通 ' + r.prog.g + '/' + r.prog.need + ' · 异色 ' + r.prog.s + '/' + r.prog.need;
            subTxt = r.cond || '';
        } else if (done) {
            nextTxt = '已毕业';
            subTxt = r.short || r.cond || '';
        } else if (r.nextText) {
            nextTxt = r.nextText;
            subTxt = r.short || r.cond || '';
        } else if (r.next) {
            var u = r.unit || '场';
            var d = r.next.dist === 0 ? ('下一' + u) : ('差 ' + r.next.dist + ' ' + u);
            var gname = r.next.gem ? (NAMES[r.next.gem] || r.next.gem) : '';
            var extra = (gname && gname !== r.label) ? '（' + gname + '）' : '';
            nextTxt = d + ' → ' + (r.next.shiny ? '异色' : '普通') + extra;
            subTxt = r.cond || '';
        } else {
            nextTxt = r.owned && r.owned.g ? '缺异色' : (r.owned && r.owned.s ? '缺普通' : '待达成条件');
            subTxt = r.short || r.cond || '';
        }

        if (r.bossKey) {
            var ws = aliveWin(todayWindows(r.bossKey));
            var wtxt = ws.length ? ('今日可打 ' + fmtWin(ws)) : '今日无时段';
            subTxt = (subTxt ? subTxt + ' · ' : '') + wtxt;
        }
        if (r.next && r.next.waitBattles && r.next.waitBattles > 0) {
            subTxt += ' · 还需等 ' + r.next.waitBattles + ' 场战斗';
        }
        var actHtml = '';
        if (tgts && tgts.length) {
            if (tgts.length === 1) {
                var t0 = tgts[0];
                actHtml = '<button type="button" class="pgo" data-pk="' + hEsc(pk) + '" title="' +
                    hEsc('打开地图并定位到 章节 #' + t0.chapter + (t0.region ? ' · ' + (REGION_CN[t0.region] || t0.region) : '')) +
                    '">前往章节</button>';
            } else {
                var si = PRED_SEL[pk] != null ? PRED_SEL[pk] : 0;
                if (!(si >= 0 && si < tgts.length)) si = 0;
                var opts = '';
                tgts.forEach(function (t, i) {
                    opts += '<option value="' + i + '"' + (i === si ? ' selected' : '') + '>' +
                        hEsc(t.label || ('章节 #' + t.chapter)) + '</option>';
                });
                actHtml = '<span class="pact"><select class="pjsel" data-pk="' + hEsc(pk) + '" title="选择要前往的地点">' +
                    opts + '</select><button type="button" class="pgo" data-pk="' + hEsc(pk) +
                    '" title="打开地图并定位到所选地点所在章节">前往</button></span>';
            }
        }
        var hasTgt = !!(tgts && tgts.length);
        var icoKey = r.bossKey || r.key || '';
        var icoHtml = (icoKey && /^[a-z0-9-]+$/i.test(icoKey))
            ? '<img class="prow-ico" src="' + ASSET_BASE + 'items/' + icoKey + '.png" alt="">'
            : '';
        return '<div class="prow' + (done ? ' done' : '') + (hot ? ' hot' : '') + (hasTgt ? ' canjump' : '') + '"' +
            (hasTgt ? ' data-pk="' + hEsc(pk) + '"' : '') +
            ' title="' + hEsc(r.cond || '') + '">' +
            '<div class="pmain">' + icoHtml + '<span class="pname">' + hEsc(r.label) + '</span>' + badges + chipHtml +
            '<span class="pnext">' + hEsc(nextTxt) + '</span>' +
            (hot ? '<span class="phot">' + (r.bossKey ? '可打' : '现在可刷') + '</span>' : '') +
            '</div>' +
            ((subTxt || actHtml)
                ? '<div class="psub">' + (subTxt ? '<span class="psubtxt">' + hEsc(subTxt) + '</span>' : '') + actHtml + '</div>'
                : '') +
            '</div>';
    }

    // 主折叠：Mega 石预测整体展开 / 收起
    function applyPredFold() {
        if (!ui) return;
        var open = PRED_FOLD.main !== false;
        if (ui.predBox) ui.predBox.className = 'pred-box' + (open ? '' : ' folded');
        if (ui.predBody) ui.predBody.style.display = open ? '' : 'none';
        if (ui.predToggle) {
            try { ui.predToggle.setAttribute('aria-expanded', open ? 'true' : 'false'); } catch (e) { /* ignore */ }
            ui.predToggle.title = '按存档计数器推算 · 每 5 秒自动更新 · 点击' + (open ? '收起' : '展开');
        }
    }

    // 分组折叠：超级 Boss / 野生掉落 / 定点仪式 / 特殊途径
    function applyPredGroupFold(gk) {
        var open = PRED_FOLD[gk] !== false;
        var box = null;
        try {
            if (ui && ui.predList && ui.predList.querySelector) box = ui.predList.querySelector('.pred-group[data-g="' + gk + '"]');
        } catch (e) { box = null; }
        if (!box) { renderPrediction(); return; }
        box.className = 'pred-group' + (open ? '' : ' folded');
        var btn = null, rows = null;
        try { btn = box.querySelector('.pred-sec'); rows = box.querySelector('.pred-rows'); } catch (e) { /* ignore */ }
        if (rows) rows.style.display = open ? '' : 'none';
        if (btn) {
            try { btn.setAttribute('aria-expanded', open ? 'true' : 'false'); } catch (e) { /* ignore */ }
            btn.title = '点击' + (open ? '收起' : '展开') + '「' + (PRED_GROUP_TITLE[gk] || gk) + '」';
        }
    }

    function renderPrediction() {
        if (!ui || !ui.predList) return;
        PRED_TGTS = {};
        var save = readGameSave();
        if (!save || !save.trainer) {
            ui.predSum.textContent = '无存档';
            ui.predList.innerHTML = '<div class="pred-empty">无存档 · 进入游戏保存后读取</div>';
            return;
        }
        SEED = save.trainer.since + ':' + save.trainer.id;

        var mgG = (save.mega || {}).g || {};
        var mgS = (save.mega || {}).s || {};
        var ownG = 0, ownS = 0;
        MEGA_KEYS.forEach(function (k) {
            var a = mgG[k], b = mgS[k];
            if (a && (+a[0] || 0) + (+a[1] || 0) > 0) ownG++;
            if (b && (+b[0] || 0) + (+b[1] || 0) > 0) ownS++;
        });
        ui.predSum.textContent = '普通 ' + ownG + '/' + MEGA_KEYS.length + ' · 异色 ' + ownS + '/' + MEGA_KEYS.length;

        var groups;
        try {
            groups = buildGroups(save);
        } catch (e) {
            ui.predList.innerHTML = '<div class="pred-empty">预测失败：' + hEsc(e && e.message || e) + '</div>';
            return;
        }
        var html = '';
        groups.forEach(function (g, gi) {
            var done = 0;
            g.rows.forEach(function (r) { if (r.owned.g && r.owned.s) done++; });
            var gk = PRED_GROUP_KEY[gi] || ('g' + gi);
            var gOpen = PRED_FOLD[gk] !== false;
            var rowsHtml = '';
            g.rows.forEach(function (r, ri) {
                var pk = r.bossKey ? ('b_' + r.bossKey)
                    : r.key ? ('r_' + r.key)
                    : ('i_' + gi + '_' + ri);
                var tgts = rowTargets(r);
                if (tgts.length) PRED_TGTS[pk] = tgts;
                rowsHtml += predRowHtml(r, pk, tgts);
            });
            html += '<div class="pred-group' + (gOpen ? '' : ' folded') + '" data-g="' + gk + '">' +
                '<button type="button" class="pred-sec" data-gfold="' + gk + '" aria-expanded="' + (gOpen ? 'true' : 'false') +
                '" title="点击' + (gOpen ? '收起' : '展开') + '「' + hEsc(PRED_GROUP_TITLE[gk] || g.title) + '」">' +
                '<span class="fold-arrow">▾</span><span class="gname">' + hEsc(g.title) + '</span>' +
                '<small>' + done + '/' + g.rows.length + '</small></button>' +
                '<div class="pred-rows">' + rowsHtml + '</div></div>';
        });
        if (state.dropOn) {
            html += '<div class="pred-warn">按原版掉率推算 · 随掉落修改联动</div>';
        }
        ui.predList.innerHTML = html;
    }

    // ---------------------------------------------------------------- 交易页：重复高亮（闪光 / 普通）
    // 在交易页（交换板 / 我的报价 / 选择交出或想要的宝可梦弹窗 / 右侧详情抽屉 / 交易确认弹窗）里，
    // 给「重复」的宝可梦加高亮与「重复」角标：
    //   · .ot-box.give（你拿出去交换的）：同种、同闪光状态、同归属地区 ≥ 2 只（送走一只还有备份）
    //   · .ot-box.get （对方给出 / 可选的）：你已拥有同种、同闪光状态的宝可梦（收到只算重复）
    // 闪光重复用金色高亮（tr-dup-shiny），普通重复用蓝色高亮（tr-dup-norm）。
    // 数据只读 sealMod.Game.S（内存中的背包与寄养屋），不修改任何游戏数据，只给 DOM 加类与角标。
    var tradeDup = { mo: null, poll: 0, timer: 0, style: null, installed: false, active: false };
    var TRADE_DUP_CSS = [
        '.ot-box.tr-dup-shiny{outline:2px solid #ffb300!important;outline-offset:1px!important;',
        'box-shadow:0 0 0 2px rgba(255,179,0,.28),0 0 10px rgba(255,179,0,.5)!important;}',
        '.ot-box.tr-dup-norm{outline:2px solid #4cc3ff!important;outline-offset:1px!important;',
        'box-shadow:0 0 0 2px rgba(76,195,255,.26),0 0 10px rgba(76,195,255,.45)!important;}',
        '.ot-box.tr-dup-shiny>.tr-dup-tag{position:absolute;left:0;right:0;bottom:0;height:12px;line-height:12px;text-align:center;',
        'font-size:9px;font-weight:700;letter-spacing:.5px;color:#3a2400;background:linear-gradient(180deg,#ffe082,#ffb300);',
        'white-space:nowrap;pointer-events:none;z-index:5;}',
        '.ot-box.tr-dup-norm>.tr-dup-tag{position:absolute;left:0;right:0;bottom:0;height:12px;line-height:12px;text-align:center;',
        'font-size:9px;font-weight:700;letter-spacing:.5px;color:#05263a;background:linear-gradient(180deg,#b9ecff,#4cc3ff);',
        'white-space:nowrap;pointer-events:none;z-index:5;}',
        '.ot-cell.tr-dup-shiny,.ot-tile.tr-dup-shiny{outline:2px solid #ffb300!important;outline-offset:1px!important;',
        'box-shadow:inset 0 0 0 2px rgba(255,179,0,.35),0 0 12px rgba(255,179,0,.4)!important;}',
        '.ot-cell.tr-dup-norm,.ot-tile.tr-dup-norm{outline:2px solid #4cc3ff!important;outline-offset:1px!important;',
        'box-shadow:inset 0 0 0 2px rgba(76,195,255,.35),0 0 12px rgba(76,195,255,.35)!important;}',
        '.ot-grow.tr-dup-shiny{background:linear-gradient(90deg,rgba(255,179,0,.20),rgba(255,179,0,0))!important;box-shadow:inset 2px 0 0 #ffb300!important;}',
        '.ot-grow.tr-dup-norm{background:linear-gradient(90deg,rgba(76,195,255,.18),rgba(76,195,255,0))!important;box-shadow:inset 2px 0 0 #4cc3ff!important;}',
        '.ot-grow .tr-dup-rowtag{display:inline-block;align-self:flex-start;margin-top:1px;padding:0 4px;height:14px;line-height:14px;font-size:9px;font-weight:700;',
        'border-radius:7px;white-space:nowrap;}',
        '.ot-grow.tr-dup-shiny .tr-dup-rowtag{color:#3a2400;background:linear-gradient(180deg,#ffe082,#ffb300);}',
        '.ot-grow.tr-dup-norm .tr-dup-rowtag{color:#05263a;background:linear-gradient(180deg,#b9ecff,#4cc3ff);}'
    ].join('');

    function tradeDupGame() {
        try { return sealMod && sealMod.Game ? sealMod.Game : null; } catch (e) { return null; }
    }

    // 读取自己当前的宝可梦（背包 + 寄养屋），按「种类 + 闪光 / 普通」分别返回重复判定表：
    //   own[id]         = 拥有至少一只该种闪光（接收侧 → 重复闪光）
    //   giveDup[id]     = 同种闪光在同一归属地区 ≥ 2 只（给出侧 → 还有备份，可放心交换）
    //   ownNorm[id]     = 拥有至少一只该种普通（接收侧 → 重复）
    //   giveDupNorm[id] = 同种普通在同一归属地区 ≥ 2 只（给出侧 → 还有备份，可放心交换）
    function tradeDupAnalyze() {
        var G = tradeDupGame();
        if (!G) return null;
        var S = null;
        try { S = G.S || null; } catch (e) { S = null; }
        if (!S) return null;
        var list = [];
        var add = function (m) { if (m && m.id != null) list.push(m); };
        try { if (Array.isArray(S.mons)) S.mons.forEach(add); } catch (e) { /* ignore */ }
        try {
            var pen = typeof G.pension === 'function' ? G.pension() : null;
            if (pen && Array.isArray(pen.mons)) pen.mons.forEach(function (x) { add(x && x.mon); });
        } catch (e) { /* ignore */ }
        var homeOf = function (m) {
            try {
                if (typeof G.tradeHome === 'function') {
                    var h = G.tradeHome(m.id, m.reg);
                    if (h != null && h !== '') return String(h);
                }
            } catch (e) { /* ignore */ }
            return String(m.reg == null ? '' : m.reg);
        };
        var own = {}, giveDup = {}, ownNorm = {}, giveDupNorm = {}, bucket = {};
        list.forEach(function (m) {
            var id = String(m.id);
            var sh = !!m.shiny;
            if (sh) own[id] = true; else ownNorm[id] = true;
            var h = id + '|' + homeOf(m) + '|' + (sh ? 's' : 'n');
            bucket[h] = (bucket[h] || 0) + 1;
        });
        Object.keys(bucket).forEach(function (h) {
            if (bucket[h] < 2) return;
            var parts = h.split('|');
            if (parts[2] === 's') giveDup[parts[0]] = true;
            else giveDupNorm[parts[0]] = true;
        });
        return { own: own, giveDup: giveDup, ownNorm: ownNorm, giveDupNorm: giveDupNorm };
    }

    function tradeDupVisible() {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
        try {
            if (document.querySelector('.ot-pickdlg') || document.querySelector('.mvd-root.ot-dr')) return true;
            var scr = document.querySelector('#screen-trade');
            if (scr && scr.classList && scr.classList.contains('active')) return true;
        } catch (e) { /* ignore */ }
        return false;
    }

    function tradeDupRoots() {
        var out = [];
        if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return out;
        try {
            var list = document.querySelectorAll('#trade-root, .dexcard-modal.ot-dlg, .mvd-root.ot-dr');
            for (var i = 0; i < list.length; i++) {
                var r = list[i];
                if (r && typeof r.querySelectorAll === 'function') out.push(r);
            }
        } catch (e) { /* ignore */ }
        return out;
    }

    function tradeDupEnsureStyle() {
        if (tradeDup.style) return;
        if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return;
        try {
            var st = document.createElement('style');
            if (!st || String(st.tagName || '').toUpperCase() !== 'STYLE') return;
            st.id = 'pc-trade-dup-style';
            st.textContent = TRADE_DUP_CSS;
            document.head.appendChild(st);
            tradeDup.style = st;
        } catch (e) { /* ignore */ }
    }

    function tradeDupMakeTag(cls, text, title) {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
        try {
            var tag = document.createElement('span');
            if (!tag) return null;
            tag.className = cls;
            tag.textContent = text;
            if (title) tag.title = title;
            return tag;
        } catch (e) { return null; }
    }

    function tradeDupBoxInfo(box) {
        try {
            var isGet = box.classList.contains('get'), isGive = box.classList.contains('give');
            if (!isGet && !isGive) return null;
            var img = box.querySelector ? box.querySelector('img') : null;
            var src = img ? (img.getAttribute ? (img.getAttribute('src') || '') : '') : '';
            if (!src && img && img.src) src = String(img.src);
            var m = /assets\/pokemon\/(?:art\/)?(shiny\/)?(?:still\/)?(\d+)\.(?:png|gif|webp)/.exec(src);
            if (!m) return null;
            var shiny = !!m[1] || !!(box.querySelector && box.querySelector('.shiny-ico'));
            return { id: m[2], get: isGet, give: isGive, shiny: shiny };
        } catch (e) { return null; }
    }

    function tradeDupCls(shiny) { return shiny ? 'tr-dup-shiny' : 'tr-dup-norm'; }

    function tradeDupSetBox(box, on, tip, shiny) {
        try {
            var cls = tradeDupCls(!!shiny), other = tradeDupCls(!shiny);
            if (box.classList.contains(other)) box.classList.remove(other);
            if (on) {
                if (!box.classList.contains(cls)) box.classList.add(cls);
                var cur = box.querySelector ? box.querySelector('.tr-dup-tag') : null;
                if (cur) { cur.textContent = '重复'; if (tip) cur.title = tip; }
                else {
                    var tag = tradeDupMakeTag('tr-dup-tag', '重复', tip);
                    if (tag && box.appendChild) box.appendChild(tag);
                }
            } else {
                if (box.classList.contains(cls)) box.classList.remove(cls);
                if (box.querySelector) {
                    var old = box.querySelector('.tr-dup-tag');
                    if (old && old.parentNode && old.parentNode.removeChild) old.parentNode.removeChild(old);
                    else if (old && old.remove) old.remove();
                }
            }
        } catch (e) { /* ignore */ }
    }

    function tradeDupToggleCls(el, on, shiny) {
        try {
            var cls = tradeDupCls(!!shiny), other = tradeDupCls(!shiny);
            if (el.classList.contains(other)) el.classList.remove(other);
            if (on) { if (!el.classList.contains(cls)) el.classList.add(cls); }
            else if (el.classList.contains(cls)) el.classList.remove(cls);
        } catch (e) { /* ignore */ }
    }

    function tradeDupSetRow(row, on, shiny) {
        tradeDupToggleCls(row, on, shiny);
        try {
            var host = row.querySelector ? row.querySelector('.ot-grow-n') : null;
            var label = shiny ? '重复闪光' : '重复';
            var tip = shiny ? '重复闪光：你还有同种闪光，可放心用于交换' : '重复：你还有同种宝可梦，可放心用于交换';
            if (on) {
                var cur = host && host.querySelector ? host.querySelector('.tr-dup-tag') : null;
                if (cur) { cur.textContent = label; cur.title = tip; }
                else if (host && host.querySelector) {
                    var tag = tradeDupMakeTag('tr-dup-tag tr-dup-rowtag', label, tip);
                    if (tag && host.appendChild) host.appendChild(tag);
                }
            } else if (host && host.querySelector) {
                var old = host.querySelector('.tr-dup-tag');
                if (old && old.parentNode && old.parentNode.removeChild) old.parentNode.removeChild(old);
                else if (old && old.remove) old.remove();
            }
        } catch (e) { /* ignore */ }
    }

    function tradeDupMarked(child) {
        if (!child || !child.classList) return null;
        if (child.classList.contains('tr-dup-shiny')) return true;
        if (child.classList.contains('tr-dup-norm')) return false;
        return null;
    }

    function tradeDupScan() {
        var snap = tradeDupAnalyze();
        if (!snap) return;
        var roots = tradeDupRoots();
        if (!roots.length) return;
        tradeDupEnsureStyle();
        for (var ri = 0; ri < roots.length; ri++) {
            var root = roots[ri];
            var boxes = [];
            try { boxes = root.querySelectorAll('.ot-box'); } catch (e) { boxes = []; }
            for (var bi = 0; bi < boxes.length; bi++) {
                var box = boxes[bi];
                var info = tradeDupBoxInfo(box);
                var dup = false, tip = '', shiny = false;
                if (info) {
                    shiny = !!info.shiny;
                    if (info.get) {
                        dup = !!(shiny ? snap.own[info.id] : snap.ownNorm[info.id]);
                        if (dup) tip = shiny ? '重复闪光：你已拥有该闪光，再获得只算重复' : '重复：你已拥有该宝可梦，再获得只加经验';
                    } else if (info.give) {
                        dup = !!(shiny ? snap.giveDup[info.id] : snap.giveDupNorm[info.id]);
                        if (dup) tip = shiny ? '重复闪光：你还有同种闪光，可放心用于交换' : '重复：你还有同种宝可梦，可放心用于交换';
                    }
                }
                tradeDupSetBox(box, dup, tip, shiny);
            }
            var cells = [];
            try { cells = root.querySelectorAll('.ot-cell, .ot-tile'); } catch (e) { cells = []; }
            for (var ci = 0; ci < cells.length; ci++) {
                var cel = cells[ci];
                var has = false, celShiny = false;
                try {
                    var marked = cel.querySelector ? (cel.querySelector('.ot-box.tr-dup-shiny') || cel.querySelector('.ot-box.tr-dup-norm')) : null;
                    if (marked) { has = true; celShiny = marked.classList.contains('tr-dup-shiny'); }
                } catch (e) { has = false; }
                tradeDupToggleCls(cel, has, celShiny);
            }
            var rows = [];
            try { rows = root.querySelectorAll('.ot-grow'); } catch (e) { rows = []; }
            for (var gi = 0; gi < rows.length; gi++) {
                var row = rows[gi];
                var rhas = false, rshiny = false;
                try {
                    var rmarked = row.querySelector ? (row.querySelector('.ot-box.tr-dup-shiny') || row.querySelector('.ot-box.tr-dup-norm')) : null;
                    if (rmarked) { rhas = true; rshiny = rmarked.classList.contains('tr-dup-shiny'); }
                } catch (e) { rhas = false; }
                tradeDupSetRow(row, rhas, rshiny);
            }
        }
        tradeDup.active = true;
    }

    function tradeDupClear() {
        var roots = tradeDupRoots();
        for (var i = 0; i < roots.length; i++) {
            var root = roots[i];
            var marks = [];
            try { marks = root.querySelectorAll('.tr-dup-shiny, .tr-dup-norm'); } catch (e) { marks = []; }
            for (var j = 0; j < marks.length; j++) {
                try {
                    marks[j].classList.remove('tr-dup-shiny');
                    marks[j].classList.remove('tr-dup-norm');
                } catch (e) { /* ignore */ }
            }
            var tags = [];
            try { tags = root.querySelectorAll('.tr-dup-tag'); } catch (e) { tags = []; }
            for (var k = 0; k < tags.length; k++) {
                try {
                    var tg = tags[k];
                    if (tg.parentNode && tg.parentNode.removeChild) tg.parentNode.removeChild(tg);
                    else if (tg.remove) tg.remove();
                } catch (e) { /* ignore */ }
            }
        }
        tradeDup.active = false;
    }

    function tradeDupRefresh() {
        var on = true;
        try { on = !!state.tradeDupOn; } catch (e) { on = true; }
        if (!on) { tradeDupClear(); return; }
        if (!tradeDupVisible()) { if (tradeDup.active) tradeDupClear(); return; }
        tradeDupScan();
    }

    function tradeDupSchedule() {
        if (tradeDup.timer) return;
        try {
            tradeDup.timer = setTimeout(function () {
                tradeDup.timer = 0;
                try { tradeDupRefresh(); } catch (e) { /* ignore */ }
            }, 120);
        } catch (e) { /* ignore */ }
    }

    function tradeDupInstall() {
        if (tradeDup.installed) return;
        tradeDup.installed = true;
        try {
            if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
                tradeDup.mo = new MutationObserver(function () {
                    try { if (!document.hidden) tradeDupSchedule(); } catch (e) { /* ignore */ }
                });
                tradeDup.mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
            }
        } catch (e) { /* ignore */ }
        try {
            tradeDup.poll = setInterval(function () {
                try { if (!document.hidden) tradeDupRefresh(); } catch (e) { /* ignore */ }
            }, 1000);
        } catch (e) { /* ignore */ }
        try { tradeDupSchedule(); } catch (e) { /* ignore */ }
    }
    try {
        var tradeDupHost = typeof window !== 'undefined' && window ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
        if (tradeDupHost) tradeDupHost.__pcTradeDup = { analyze: tradeDupAnalyze, scan: tradeDupScan, refresh: tradeDupRefresh };
    } catch (e) { /* ignore */ }

    // ---------------------------------------------------------------- 面板

    // ================================================================
    // 内嵌配队面板：把「配队推荐」直接嵌进游戏的 #evt-pick 队伍选择弹窗
    //   · 插入位置：.evt-pick 内 .evt-head 之后、.rp-search 之前（队伍槽与搜索栏之间）
    //   · 覆盖所有带配队功能的模式：按 EventTeam.open 的 key 自动切换模式/队伍槽，再由同一套 renderTeamFor 渲染
    //   · 浮动面板与内嵌面板各自持有独立 ui 映射；事件处理时用 recWithUi 切换上下文，渲染通过 renderTeam() 同时刷新两者
    // ================================================================
    var recPanelUi = null;   // 浮动面板 ui（mount 时记录）
    var recEmbed = { host: null, root: null, ui: null, key: '', opts: null, open: false, folded: false, watchStarted: false, mo: null, poll: 0, lastHookAt: 0, skip: false, live: false };
    var REC_EMBED_HOST_ID = 'pc-evt-rec-embed';
    var REC_EMBED_CSS = [
            ':host{all:initial;display:block;width:100%}',
            '.rec-embed{font:12px/1.45 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:var(--txt);background:var(--bg-2);border:1px solid var(--line-2);border-radius:12px;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,.32)}',
            '.rec-embed *{box-sizing:border-box}',
            '.rec-embed-head{display:flex;align-items:center;flex-wrap:wrap;gap:5px 6px;padding:8px 10px;background:rgba(255,255,255,.025);border-bottom:1px solid var(--line)}',
            '.rec-ev-badge{font-size:10px;font-weight:700;color:#bcd8ff;border:1px solid var(--accent-line);background:var(--accent-soft);padding:1px 7px;border-radius:999px;white-space:nowrap}',
            '.rec-embed-sub{flex:1 1 150px;min-width:0;color:var(--txt-2);font-size:11.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-ev-fold{flex:none;height:24px;padding:0 8px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:var(--surface);color:var(--txt-2);font:11px/1 inherit;cursor:pointer}',
            '.rec-ev-fold:hover{background:var(--surface-2);color:var(--txt)}',
            '.rec-embed-ctrl{display:inline-flex;align-items:center;flex-wrap:wrap;gap:5px;margin-left:auto}',
            '.rec-embed-body{padding:8px 10px 10px;max-height:min(50vh,480px);overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}',
            '.rec-embed.folded .rec-embed-body{display:none}',
            '.rec-embed-body::-webkit-scrollbar{width:6px}',
            '.rec-embed-body::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:3px}',
            '.rec-seg-box{display:inline-flex;align-items:center;gap:3px;height:24px;padding:0 5px 0 7px;font-size:10.5px;color:var(--muted);background:var(--surface);border:1px solid var(--line-2);border-radius:var(--r-xs);white-space:nowrap}',
            '.rec-seg-box select{height:22px;padding:0 2px;font:11px/1 inherit;background:transparent;color:var(--txt);border:0;outline:none;cursor:pointer}',
            '.rec-seg-group{display:inline-flex;align-items:center;height:24px;padding:0 2px 0 6px;gap:2px;font-size:10.5px;color:var(--muted);background:var(--surface);border:1px solid var(--line-2);border-radius:var(--r-xs);white-space:nowrap}',
            '.rec-seg-lbl{padding-right:2px;color:var(--muted)}',
            '.rec-seg-btn{height:20px;padding:0 7px;font:10.5px/18px inherit;color:var(--muted);background:transparent;border:1px solid transparent;border-radius:4px;cursor:pointer;line-height:20px}',
            '.rec-seg-btn:hover{color:var(--txt)}',
            '.rec-seg-btn.on{color:#fff;background:var(--accent-2);border-color:var(--accent)}',
            '.rec-seg-btn:disabled{opacity:.35;cursor:not-allowed}',
            '.rec-chk-box{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;background:var(--surface);border:1px solid var(--line-2);border-radius:var(--r-xs);font-size:10.5px;color:var(--txt-2);white-space:nowrap;cursor:pointer}',
            '.rec-chk{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;color:var(--txt-2);white-space:nowrap;cursor:pointer}',
            '.rec-chk input{margin:0;width:12px;height:12px;accent-color:var(--accent-2)}',
            '.rec-pred{margin:0 0 6px}',
            '.rec-pred-line{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:0 1px 4px}',
            '.rec-pred-label{font-size:10.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-pred-pct{font-size:12px;font-weight:700;color:var(--accent);white-space:nowrap;font-variant-numeric:tabular-nums}',
            '.rec-pred-bar{height:4px;border-radius:999px;background:rgba(255,255,255,.06);overflow:hidden}',
            '.rec-pred-bar>i{display:block;height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,var(--accent),var(--ok));transition:width .25s ease}',
            '.rec-pred-pct.ok{color:var(--ok)}',
            '.rec-pred-pct.warn{color:var(--warn)}',
            '.rec-pred-bar>i.ok{background:linear-gradient(90deg,#3fb37f,#4fd598)}',
            '.rec-pred-bar>i.warn{background:linear-gradient(90deg,#d99a45,#f0b45b)}',
            '.rec-note{font-size:10.5px;color:var(--muted);margin:0 0 6px;padding:5px 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(255,255,255,.02);line-height:1.5}',
            '.rec-note.rec-excl{color:#f2c88b;border-color:var(--warn-line);background:var(--warn-soft);padding:5px 8px}',
            '.rec-note.rec-excl b{color:#ffe0b0}',
            '.rec-applymsg{font-size:10.5px;color:var(--txt-2);margin:0 0 6px}',
            '.rec-embed #recApplyMsg.rec-ok{color:var(--ok)}',
            '.rec-embed #recApplyMsg.rec-err{color:var(--bad)}',
            '.rec-warn{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 8px;margin:0 0 6px;border:1px solid var(--warn-line);background:var(--warn-soft);color:#f2c88b;border-radius:var(--r-sm);font-size:10.5px;line-height:1.45}',
            '.rec-warn b{color:#ffd88f}',
            '.rec-warn button{flex:none;height:24px;padding:0 9px;border-radius:var(--r-xs);border:1px solid var(--ok-line);background:var(--ok-soft);color:#c9f5dd;font:10.5px/1 inherit;font-weight:700;cursor:pointer;white-space:nowrap}',
            '.rec-warn button:hover{background:rgba(79,213,152,.22)}',
            '.rec-sumline{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 6px;padding:6px 8px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm)}',
            '.rec-metrics{flex:1;min-width:0;font-size:10.5px;color:var(--txt-2);line-height:1.65}',
            '.rec-metrics b{color:#8be8bd;font-weight:700;margin:0 1px}',
            '.rec-metrics .rm-sep{color:var(--faint);margin:0 3px}',
            '.rec-apply{flex:none;height:30px;padding:0 12px;border-radius:var(--r-sm);border:1px solid #3bc283;background:linear-gradient(180deg,#2fae71,#208554);color:#fff;font:11.5px/1 inherit;font-weight:700;cursor:pointer;white-space:nowrap}',
            '.rec-apply:hover{filter:brightness(1.08)}',
            '.rec-apply:disabled{opacity:.42;cursor:not-allowed;filter:none}',
            '.rec-adv{display:inline-flex;flex-direction:column;margin:0 0 6px;font-size:10.5px;color:var(--muted)}',
            '.rec-adv summary{cursor:pointer;user-select:none;list-style:none;display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border:1px solid var(--line-2);border-radius:var(--r-xs);background:var(--surface);color:var(--txt-2);white-space:nowrap}',
            '.rec-adv summary::-webkit-details-marker{display:none}',
            '.rec-adv summary::after{content:"▾";font-size:9px;color:var(--faint)}',
            '.rec-adv[open]>summary::after{content:"▴"}',
            '.rec-adv[open]{display:flex;width:100%}',
            '.rec-adv-body{margin-top:5px;padding:7px 8px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);display:flex;flex-direction:column;gap:3px}',
            '.rec-embed .row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0;margin:0;font-size:10.5px;color:var(--txt-2);border-top:1px solid var(--line)}',
            '.rec-embed .row:first-child{border-top:0}',
            '.rec-embed .row.dis{opacity:.42;pointer-events:none}',
            '.rec-embed .row>.k{flex:1;min-width:0;font-size:10.5px;color:var(--txt-2)}',
            '.rec-embed .row>.k small,.rec-embed .row>small{font-size:9.5px;color:var(--faint);line-height:1.4}',
            '.rec-embed .row select{height:24px;max-width:230px;padding:0 6px;border:1px solid var(--line-2);border-radius:var(--r-xs);background:#0a121f;color:var(--txt);font:10.5px inherit;outline:none;text-overflow:ellipsis}',
            '.rec-embed .row input[type=number]{width:86px;height:24px;padding:0 6px;border:1px solid var(--line-2);border-radius:var(--r-xs);background:#0a121f;color:var(--txt);font:10.5px ui-monospace,Consolas,monospace;text-align:right;outline:none}',
            '.rec-embed #recSubs{display:flex;flex-direction:column;gap:2px}',
            '.rec-embed #recSubs .row{align-items:flex-start}',
            '.rec-embed #recSubs .row select{max-width:220px}',
            '.rec-embed #recSubs small{display:none}',
            '.rec-evt-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(148px,1fr));gap:6px;align-items:start}',
            '.rec-embed .rec-card{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;padding:7px 8px;margin:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm);position:relative;min-width:0}',
            '.rec-embed .rec-card.in{border-color:var(--ok-line);background:rgba(79,213,152,.06)}',
            '.rec-embed .rec-idx{display:none}',
            '.rec-embed .rec-ico{width:28px;height:28px;object-fit:contain;flex:none;image-rendering:pixelated}',
            '.rec-embed .rec-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}',
            '.rec-embed .rec-nm{flex:1 1 auto;min-width:0;font-size:11.5px;font-weight:700;color:var(--txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-embed .rec-nm em{font-style:normal;color:var(--faint);font-weight:400;font-size:9.5px;margin-left:2px}',
            '.rec-embed .rec-shiny{width:12px;height:12px;object-fit:contain;vertical-align:-2px;margin-left:3px;flex:none}',
            '.rec-embed .rec-meta{flex:1 1 100%;min-width:0;font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-embed .rec-val{flex:none;font-size:10.5px;font-weight:700;color:#ffd98a;white-space:nowrap;line-height:1.4}',
            '.rec-embed .rec-val small{font-weight:400;color:var(--muted);font-size:9.5px}',
            '.rec-embed .rec-card-detail{flex:none;margin-left:auto}',
            '.rec-embed .rec-card-join{flex:none}',
            '.rec-embed .rec-mini{flex:none;height:22px;padding:0 7px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:var(--surface-2);color:var(--txt-2);font:10px/1 inherit;font-weight:500;cursor:pointer;white-space:nowrap}',
            '.rec-embed .rec-mini:hover{background:var(--surface-3);color:var(--txt)}',
            '.rec-embed .rec-mini.rec-add{border-color:var(--ok-line);background:var(--ok-soft);color:#9ff0c8}',
            '.rec-embed .rec-mini.rec-add:hover{background:rgba(79,213,152,.22);color:#fff}',
            '.rec-embed .rec-inteam{flex:none;font-size:10px;color:var(--ok);border:1px solid var(--ok-line);border-radius:var(--r-xs);padding:2px 6px;white-space:nowrap}',
            '.rec-embed .rec-tag{font-size:9px;padding:0 4px;border-radius:3px;border:1px solid var(--line);background:var(--surface-2);color:var(--txt-2);margin-left:3px;white-space:nowrap}',
            '.rec-embed .rec-tag.warn{color:#ffd0a0;border-color:var(--warn-line);background:var(--warn-soft)}',
            '.rec-embed .rec-tag.ok{color:var(--ok);border-color:var(--ok-line);background:var(--ok-soft)}',
            '.rec-embed .rec-detail{grid-column:1/-1;flex-basis:100%;margin:0;padding:7px 8px;border:1px solid var(--line);border-radius:var(--r-sm);background:#0a111c;font-size:10.5px;color:var(--txt-2);display:flex;flex-direction:column;gap:3px}',
            '.rec-embed .rec-detail-h{font-weight:700;color:var(--txt);font-size:11px}',
            '.rec-embed .rec-detail-h em{font-style:normal;font-weight:400;color:var(--faint);font-size:9.5px}',
            '.rec-embed .rec-detail-row{display:flex;gap:6px;flex-wrap:wrap;align-items:baseline;font-size:10.5px}',
            '.rec-embed .rec-detail-row>span{color:var(--faint);min-width:68px;flex:none}',
            '.rec-embed .rec-detail-row>b{color:var(--txt-2);font-weight:500;flex:1;min-width:0}',
            '.rec-embed .rec-detail-warn{margin-top:3px;padding:4px 6px;border-radius:var(--r-xs);background:var(--warn-soft);color:#f2c88b}',
            '.rec-embed .rec-detail-ok{margin-top:3px;padding:4px 6px;border-radius:var(--r-xs);background:var(--ok-soft);color:var(--ok)}',
            '.rec-ev-hint{display:none}',
            '.rec-embed .rec-more{margin:6px 0 0;font-size:10.5px;color:var(--muted);margin-top:6px}',
            '.rec-embed .rec-more>summary{cursor:pointer;user-select:none;list-style:none;padding:5px 8px;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface);color:var(--txt-2);font-size:10.5px}',
            '.rec-embed .rec-more>summary::-webkit-details-marker{display:none}',
            '.rec-embed .rec-more>summary::before{content:"▸ ";color:var(--faint)}',
            '.rec-embed .rec-more[open]>summary::before{content:"▾ "}',
            '.rec-more-body{padding:8px 0 0;display:flex;flex-direction:column;gap:5px}',
            '.rec-embed .sec-h{display:flex;align-items:baseline;gap:6px;margin:4px 0 2px;padding:0;border:0}',
            '.rec-embed .sec-title{font-size:10.5px;font-weight:700;color:var(--txt-2);display:inline-flex;align-items:center;gap:4px}',
            '.rec-embed .sec-title img,.rec-embed .sec-h small{display:none}',
            '.rec-embed .rec-win,.rec-embed .rec-box{border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface);padding:7px 8px;margin:0}',
            '.rec-embed .rec-win{border:0;background:transparent;padding:0}',
            '.rec-embed .rec-box:empty{display:none}',
            '.rec-embed #recRule,.rec-embed #recNotes{font-size:10px;line-height:1.55;max-height:220px;overflow:auto}',
            '.rec-embed .rec-fold{margin:0;border:0;background:transparent;padding:0}',
            '.rec-embed .rec-fold>summary{list-style:none;cursor:pointer}',
            '.rec-embed .rec-fold>summary::-webkit-details-marker{display:none}',
            '.rec-embed .rec-fold>summary::after{font-size:9.5px}',
            '.rec-embed .rec-pool-bar{display:flex;gap:4px;flex-wrap:wrap;margin:4px 0}',
            '.rec-embed #recPoolSearch{flex:1 1 120px;min-width:100px;height:24px;padding:0 6px;font:10.5px inherit;background:#0a121f;color:var(--txt);border:1px solid var(--line-2);border-radius:var(--r-xs);outline:none}',
            '.rec-embed #recPoolType,.rec-embed #recPoolSort{height:24px;font:10.5px inherit;background:#0a121f;color:var(--txt);border:1px solid var(--line-2);border-radius:var(--r-xs);outline:none}',
            '.rec-embed .rec-list#recBoxList{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:4px;max-height:190px;overflow:auto;padding:1px}',
            '.rec-embed .rec-poke{display:flex;align-items:center;gap:4px;padding:4px 5px;font-size:10px;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-xs)}',
            '.rec-embed .rec-poke img{width:22px;height:22px;object-fit:contain;image-rendering:pixelated}',
            '.rec-embed .rec-poke .rec-poke-nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--txt)}',
            '.rec-embed .rec-poke .rec-poke-meta,.rec-embed .rec-poke .rec-tag{display:none}',
            '.rec-embed .rec-notes{margin:2px 0 0;padding-left:16px;color:var(--muted)}',
            '.rec-embed .rec-notes li{margin:1px 0}',
            '.rec-embed .rec-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:0 8px;margin:2px 0}',
            '.rec-embed .rec-kv{display:flex;justify-content:space-between;gap:6px;font-size:10px;color:var(--muted);padding:3px 0;border-bottom:1px dashed var(--line)}',
            '.rec-embed .rec-kv b{color:var(--txt-2);font-weight:600;text-align:right}',
            '.rec-embed .rec-formula{font-size:10px;color:var(--muted);margin:4px 0 0;line-height:1.55}',
            '.rec-embed .rec-formula b{color:var(--txt-2)}',
            '.rec-embed .rec-up{margin:2px 0 0;padding-left:16px;font-size:10px;color:var(--txt-2);line-height:1.65}',
            '.rec-embed .rec-up li{margin:1px 0}',
            '.rec-embed .rec-win-top{display:flex;align-items:center;gap:8px}',
            '.rec-embed .rec-win-num{flex:none;min-width:64px;font-size:20px;font-weight:800;line-height:1;color:var(--ok);font-family:ui-monospace,Consolas,monospace}',
            '.rec-embed .rec-win-num span{font-size:11px;font-weight:600;color:var(--muted)}',
            '.rec-embed .rec-win-info{flex:1;min-width:0}',
            '.rec-embed .rec-win-band{font-size:11px;font-weight:700;color:var(--txt)}',
            '.rec-embed .rec-win-range{font-weight:400;font-size:9.5px;color:var(--muted)}',
            '.rec-embed .rec-win-bar{height:4px;border-radius:999px;background:rgba(255,255,255,.07);overflow:hidden;margin-top:4px}',
            '.rec-embed .rec-win-stats{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 2px}',
            '.rec-embed .rec-win-stat{flex:1;min-width:74px;padding:4px 6px;border-radius:var(--r-xs);background:rgba(0,0,0,.16);border:1px solid var(--line);font-size:9.5px;color:var(--muted)}',
            '.rec-embed .rec-win-stat b{display:block;color:var(--txt);font-size:11.5px;margin-left:0;font-family:ui-monospace,Consolas,monospace}',
            '.rec-embed .rec-move-notice{font-size:10px;color:#ffd08a;margin:2px 0}',
            '.rec-embed .rec-note b{color:#ffe0b0}',
        // 内嵌面板统一层：控件高度 / 圆角 / 间距与主面板一致
            '.rec-note:empty{display:none}',
            '.rec-seg-box,.rec-seg-group,.rec-chk-box,.rec-ev-fold,.rec-btn{height:26px}',
            '.rec-btn{flex:none;padding:0 10px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:var(--surface);color:var(--txt);font:11px/1 inherit;font-weight:600;cursor:pointer;white-space:nowrap}',
            '.rec-btn:hover{background:var(--surface-2);border-color:var(--accent-line)}',
            '.rec-embed .rec-adv{margin-bottom:5px}',
            '.rec-embed .rec-adv summary{padding:4px 8px;font-size:10.5px}',
            '.rec-embed .rec-note{margin:0 0 6px}',
            '.rec-embed .rec-sumline{margin:0 0 6px}',
            '.rec-embed .rec-apply{height:30px;padding:0 12px}',
        // ---- 世界首领：三队卡片（覆盖内嵌默认的横条 .rec-card 布局）----
            '.rec-embed .wb-teams{display:flex;gap:5px;margin:0 0 6px;flex-wrap:wrap}',
            '.rec-embed .wb-team-tab{flex:1 1 0;min-width:88px;height:30px;padding:0 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--surface);color:var(--muted);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s}',
            '.rec-embed .wb-team-tab:hover{background:var(--surface-2);color:var(--txt)}',
            '.rec-embed .wb-team-tab.active{background:var(--accent-soft);border-color:var(--accent-line);color:#eef5ff}',
            '.rec-embed .wb-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 6px;padding:5px 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(255,255,255,.02);font-size:11px;color:var(--muted)}',
            '.rec-embed .wb-bar b{color:#ffd98a;font-weight:700}',
            '.rec-embed .wb-apply-one{flex:none;height:26px;padding:0 10px;border-radius:var(--r-xs);border:1px solid #3bc283;background:linear-gradient(180deg,#2fae71,#208554);color:#fff;font:11px/1 inherit;font-weight:700;cursor:pointer;white-space:nowrap}',
            '.rec-embed .wb-apply-one:hover{filter:brightness(1.08)}',
            '.rec-embed .wb-cards{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;align-items:start;margin:0 0 6px}',
            '.rec-embed .wb-cards>.pred-empty{grid-column:1/-1}',
            '.rec-embed .wb-cards .rec-card{display:flex;flex-direction:column;align-items:center;text-align:center;gap:3px;padding:7px 4px 6px;margin:0;min-width:0;flex-wrap:nowrap}',
            '.rec-embed .wb-cards .rec-card .rec-ico{width:34px;height:34px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.rec-embed .wb-cards .rec-card .rec-nm{display:block;width:100%;font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:none}',
            '.rec-embed .wb-cards .rec-card .rec-nm em{font-style:normal;color:var(--faint);font-weight:400;font-size:9px}',
            '.rec-embed .wb-cards .rec-card .rec-shiny{width:11px;height:11px}',
            '.rec-embed .wb-cards .rec-card .rec-meta{display:block;max-width:100%;font-size:9.5px;color:var(--muted);margin:0;flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-embed .wb-cards .rec-card .rec-val{font-size:11px;font-weight:700;color:#ffd98a;white-space:nowrap;flex:none}',
            '.rec-embed .wb-cards .rec-card .rec-card-detail{width:100%;height:22px;padding:0;margin:0;font-size:10px;flex:none}',
            '.rec-embed .wb-cards .rec-card .rec-card-join{width:100%;height:22px;padding:0;margin:0;font-size:10px;flex:none;display:flex;align-items:center;justify-content:center}',
            '.rec-embed .wb-cards .rec-card .rec-inteam.rec-card-join{width:100%;height:22px;box-sizing:border-box}',
            '.rec-embed .wb-cards .rec-detail{grid-column:1/-1;width:100%;margin:0}',
        '@media (max-width:560px){.rec-embed .wb-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}',
            // ---- 版本徽标 ----
            '.rec-ev-ver{flex:none;padding:1px 6px;border-radius:999px;border:1px solid var(--line);background:rgba(255,255,255,.03);color:var(--muted);font:600 9px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.02em;white-space:nowrap}',
    ].join('');

    // 在指定的 ui 上下文里执行（浮动面板 / 内嵌面板 / 异步应用流程）
    function recWithUi(targetUi, fn) {
        var prev = ui;
        if (targetUi) ui = targetUi;
        try { return fn(); } finally { ui = prev; }
    }

    // 内嵌块 / 主面板共用的配队页 ui 映射（只含配队推荐页用到的元素）
    function recUiFromRoot(r) {
        if (!r || !r.getElementById) return null;
        var o = { root: r, host: null };
        ['recMode', 'recTier', 'recStrategy', 'recChapter', 'recChapterRow', 'recChapterHint', 'recAllowRank', 'recAllowLv',
            'recSubs', 'recRefresh', 'recApply', 'recApplyMsg', 'recMsg', 'recRule', 'recSum', 'recTeamList', 'recWinBox',
            'recUpgrade', 'recPoolSearch', 'recPoolType', 'recPoolSort', 'recBoxList', 'recMoveBox', 'recNotes', 'sub3Team', 'paneTeam',
            'recBoxFold'].forEach(function (id) { o[id] = r.getElementById(id); });
        return o;
    }

    // 配队推荐页静态控件绑定（档位 / 策略 / 章节 / 允许提升 / 重新配队 / 一键应用）
    function recBindStaticControls(tui) {
        if (!tui) return;
        function on(el, ev, fn) {
            if (!el || !el.addEventListener) return;
            var flag = '__recBoundEv_' + ev;
            if (el[flag]) return;
            el[flag] = true;
            el.addEventListener(ev, fn);
        }
        on(tui.recMode, 'change', function () {
            if (REC_MODES[tui.recMode.value]) state.recMode = tui.recMode.value;
            recMoveNotice = '';
            recDetailOpen = null;
            saveState();
            renderTeam();
        });
        on(tui.recTier, 'change', function () {
            state.recTier = tui.recTier.value === 'f2p' ? 'f2p' : 'luxury';
            recMoveNotice = '';
            recDetailOpen = null;
            saveState();
            renderTeam();
        });
        on(tui.recStrategy, 'change', function () {
            state.recStrategy = tui.recStrategy.value === 'speed' ? 'speed' : 'stable';
            recMoveNotice = '';
            recDetailOpen = null;
            saveState();
            renderTeam();
        });
        on(tui.recAllowRank, 'change', function () {
            state.recAllowRankUp = !!tui.recAllowRank.checked;
            saveState();
            renderTeam();
        });
        on(tui.recAllowLv, 'change', function () {
            state.recAllowLvUp = !!tui.recAllowLv.checked;
            saveState();
            renderTeam();
        });
        on(tui.recChapter, 'change', function () {
            var v = parseInt(String(tui.recChapter.value == null ? '' : tui.recChapter.value), 10);
            state.recChapter = isFinite(v) && v >= 0 ? v : -1;
            recMoveNotice = '';
            recDetailOpen = null;
            saveState();
            renderTeam();
        });
        on(tui.recRefresh, 'click', function () { recDetailOpen = null; renderTeam(); });
        on(tui.recApply, 'click', function () { recApplyTeam(tui); });
    }

    // 渲染入口：同时刷新浮动面板与（打开中的）内嵌面板
    function renderTeam() {
        var main = recPanelUi || ui;
        if (main && main.recMode) recWithUi(main, renderTeamFor);
        if (recEmbed.ui && recEmbed.open) recEmbedRender();
    }

    // ---- EventTeam.open 钩子：拿到打开的是哪支队伍（key/opts）→ 自动切换模式 / 队伍槽
    function recEmbedHookEventTeam(sealObj) {
        if (!sealObj) return;
        var ET = sealObj.EventTeam;
        if (!ET || typeof ET.open !== 'function' || ET.open.__recEmbedHooked) return;
        var orig = ET.open;
        var wrapped = function (key, opts) {
            // 游戏实际调用 EventTeam.open(bossMon, { key: 队伍key, zone, elite, tips, league, reg ... })：
            // 参考 609205 的 HostAdapter 做法，完整保留这次打开的上下文（首参 boss / 第二参 opts），而不是只猜 key
            var useKey = (opts && opts.key != null && opts.key !== '') ? opts.key : key;
            var ret;
            try {
                ret = orig.apply(this, arguments);
            } catch (e) {
                try { recEmbedOnEvtOpen(useKey, opts, key); } catch (e1) { /* ignore */ }
                throw e;
            }
            try { recEmbedOnEvtOpen(useKey, opts, key); } catch (e2) { /* ignore */ }
            return ret;
        };
        wrapped.__recEmbedHooked = true;
        var ok = false;
        try { ET.open = wrapped; ok = ET.open === wrapped; } catch (e3) { ok = false; }
        if (!ok) {
            try {
                Object.defineProperty(ET, 'open', { value: wrapped, configurable: true, writable: true, enumerable: true });
            } catch (e4) { /* 冻结时忽略 */ }
        }
    }

    // 从 EventTeam.open 的首参（boss 宝可梦对象 / 物种编号 / 字符串）提取物种编号
    function recEvtFoeId(arg) {
        if (arg == null) return 0;
        if (typeof arg === 'number') return isFinite(arg) ? Math.floor(arg) : 0;
        if (typeof arg === 'string') return /^\d+$/.test(arg) ? parseInt(arg, 10) : 0;
        if (typeof arg === 'object') {
            var cand = [arg.id, arg.num, arg.foe, arg.species, arg.speciesId];
            for (var i = 0; i < cand.length; i++) {
                var v = cand[i];
                if (typeof v === 'number' && isFinite(v)) return Math.floor(v);
                if (typeof v === 'string' && /^\d+$/.test(v)) return parseInt(v, 10);
            }
        }
        return 0;
    }

    // 按 EventTeam.open(key, opts) 的完整上下文推断配队模式（与游戏真实调用及 609205 的上下文读取一致）
    // 游戏调用：open(bossMon / foe / id, { key, zone, elite, tips, league, reg, size, cap, foes, ... })
    function recEmbedModeFromEvtKey(key, opts) {
        var k = String(key == null ? '' : key);
        var o = (opts && typeof opts === 'object') ? opts : {};
        var cur = (state && REC_MODES[state.recMode]) ? state.recMode : '';
        var mainModes = { story_single: 1, story_gauntlet: 1, progression: 1, legend_capture: 1, mega_raid: 1, mega_chapter: 1 };
        if (k === 'candy') return 'candy';
        if (k === 'bloc') return 'bloc';
        if (k.indexOf('under:') === 0) return 'underground';
        if (k.indexOf('league:') === 0 || o.league) return 'league_elite';
        if (k === 'wb') return 'world_boss';
        if (k.indexOf('raid:') === 0 || k.indexOf('fete15:') === 0) return 'raid';
        if (k.indexOf('zone:') === 0) {
            var zid = parseInt(k.slice(5), 10);
            if (!isFinite(zid) && o.zone != null) zid = parseInt(o.zone, 10);
            // 超级团体战：游戏传 tips（区域奖励提示）且区域 id 在超级区域表内（_opts.elite 也会传，表示阶数）
            if (o.tips != null) return 'mega_raid';
            if (recMegaZoneRowByZone(zid) && !recLegendByZone(zid, null, false)) return 'mega_raid';
            // 道路天气超级战（游戏内「超级团体战：<地点>」）：区域 id = 9000000 + megaId，key = zone:<9000000+megaId>
            if (recMegaChapterByZone(zid)) return 'mega_raid';
            // 传说区域精英：opts.elite = 精英阶数（1–5；异色阶界面用 6）
            if (+o.elite > 0) return 'legend_elite';
            if (recLegendByZone(zid, null, false)) return 'legend_capture';
            if (cur === 'legend_elite' || cur === 'legend_capture' || cur === 'mega_raid') return cur;
            return 'legend_capture';
        }
        if (cur && mainModes[cur]) return cur;
        return 'story_single';
    }

    // 打开 #evt-pick 时按完整上下文同步模式、具体目标与子参数
    // （地下第几队 / 传说区域的具体传说 / 精英阶数 / 超级团体战区域与阶数 / 团战类型与首领 / 联盟地区）
    function recEmbedApplyCtx(key, opts, foeArg) {
        var k = String(key == null ? '' : key);
        var oRaw = (opts && typeof opts === 'object') ? opts : {};
        var o = recSanitizeOpts(state.rec);
        var dirty = false;
        var mk = recEmbedModeFromEvtKey(k, opts);
        if (mk && REC_MODES[mk] && state.recMode !== mk) { state.recMode = mk; dirty = true; }
        var foeId = recEvtFoeId(foeArg !== undefined ? foeArg : (oRaw.foe != null ? oRaw.foe : oRaw.species));
        if (k.indexOf('under:') === 0) {
            var bay = parseInt(k.slice(6), 10);
            if (isFinite(bay) && bay >= 0 && bay <= 3) {
                var slot = bay + 1;
                if (+o.ugSlot !== slot) { o.ugSlot = slot; dirty = true; }
            }
        } else if (k.indexOf('league:') === 0) {
            var reg = k.slice(7);
            if (reg && reg !== 'auto' && recRegionInfo(reg) && o.leagueRegion !== reg) { o.leagueRegion = reg; dirty = true; }
        } else if (k.indexOf('fete15:') === 0 || k.indexOf('raid:') === 0) {
            var sub = k.indexOf('fete15:') === 0 ? 'fete15' : 'shiny';
            if (o.raidSub !== sub) { o.raidSub = sub; dirty = true; }
            // 游戏传入的是本次抽到的团战 BOSS（open(X().bossOn(reg), {key, reg, ...})）：同步到具体首领与其属性池
            if (foeId > 0) {
                var hitType = '';
                for (var ti = 0; ti < REC_TYPES_EN.length; ti++) {
                    if (recRaidBossList(sub, REC_TYPES_EN[ti]).indexOf(foeId) >= 0) { hitType = REC_TYPES_EN[ti]; break; }
                }
                if (hitType) {
                    if (o.raidType !== hitType) { o.raidType = hitType; dirty = true; }
                    if (+o.raidBoss !== foeId) { o.raidBoss = foeId; dirty = true; }
                }
            }
        } else if (k.indexOf('zone:') === 0) {
            var zid = parseInt(k.slice(5), 10);
            if (!isFinite(zid) && oRaw.zone != null) zid = parseInt(oRaw.zone, 10);
            if (mk === 'legend_elite') {
                var leRow = recLegendByZone(zid, foeId, true) || recLegendByZone(zid, foeId, false);
                if (leRow) {
                    if (o.legendEliteKey !== leRow.key) { o.legendEliteKey = leRow.key; dirty = true; }
                    var leMax = leRow.hasChroma ? 6 : 5;
                    var leTier = recClampInt(oRaw.elite, 1, leMax, 1);
                    if (+o.legendEliteTier !== leTier) { o.legendEliteTier = leTier; dirty = true; }
                }
            } else if (mk === 'legend_capture') {
                var lcRow = recLegendByZone(zid, foeId, false);
                if (lcRow && o.legendKey !== lcRow.key) { o.legendKey = lcRow.key; dirty = true; }
            } else if (mk === 'mega_raid') {
                var mcRow = recMegaChapterByZone(zid);
                if (mcRow) {
                    // 道路天气超级战（游戏内「超级团体战：<地点>」）：zone:<9000000+megaId>
                    if (o.megaSub !== 'mega_chapter') { o.megaSub = 'mega_chapter'; dirty = true; }
                    if (o.megaChapterKey !== mcRow.key) { o.megaChapterKey = mcRow.key; dirty = true; }
                } else {
                    var mrow = recMegaZoneRowByZone(zid);
                    if (mrow) {
                        var mkey = String(mrow[0]);
                        if (o.megaSub !== 'mega_zone') { o.megaSub = 'mega_zone'; dirty = true; }
                        if (o.megaZoneKey !== mkey) { o.megaZoneKey = mkey; dirty = true; }
                        var mTierRaw = parseInt(oRaw.elite, 10);
                        if (isFinite(mTierRaw) && mTierRaw > 0) {
                            var mmax = ((+mrow[3] || 0) & 1) ? 6 : 5;
                            var mt = recClampInt(mTierRaw, 1, mmax, 1);
                            if (String(o.megaTier) !== String(mt)) { o.megaTier = mt; dirty = true; }
                        } else {
                            // 游戏 Capture ✨ 界面的 elite 为 0，但 label 带 ✨：对应异色阶（第 6 阶）
                            var mlbl = String(oRaw.label == null ? '' : oRaw.label);
                            if (/✨/.test(mlbl) && ((+mrow[3] || 0) & 1) && String(o.megaTier) !== '6') { o.megaTier = 6; dirty = true; }
                        }
                    }
                }
            }
        }
        if (dirty) {
            state.rec = recSanitizeOpts(o);
            try { saveState(); } catch (e) { /* ignore */ }
        }
    }

    // 非战斗配队界面（新版「我借出的宝可梦」j.LEND=key 'lend'、伙伴/训练家换装卡等）：
    //   EventTeam.open 复用同一个 #evt-pick 弹窗，但 opts 带 compact / twins / 自定义 done / key='lend'，
    //   只用于展示/挑选展示位，不是出战队伍，不挂载配队推荐面板，避免把推荐面板误嵌进这些弹窗
    function recEmbedIsNonBattleCtx(key, opts) {
        var k = String(key == null ? '' : key);
        var o = (opts && typeof opts === 'object') ? opts : {};
        if (k === 'lend') return true;
        if (o.compact === true || o.twins === true) return true;
        if (typeof o.done === 'function' && !o.go) return true;
        return false;
    }
    function recEmbedSkipEl(pick) {
        if (!pick || typeof pick.querySelector !== 'function') return false;
        try {
            if (pick.querySelector('.evt-pick.compact')) return true;
            if (pick.querySelector('.tc-over')) return true;
            var head = pick.querySelector('#evt-pick-head');
            var txt = String((head && head.textContent) || '');
            if (/我借出的宝可梦|Mes Pokémon prêtés|宝可梦借出|借出的宝可梦/.test(txt)) return true;
        } catch (e) { /* ignore */ }
        return false;
    }

    function recEmbedOnEvtOpen(key, opts, foeArg) {
        recEmbed.key = String(key == null ? '' : key);
        recEmbed.opts = opts || null;
        recEmbed.foeArg = foeArg;
        recEmbed.skip = recEmbedIsNonBattleCtx(key, opts);
        if (!recEmbed.skip) {
            try { recEmbed.lastHookAt = Date.now(); } catch (e0) { recEmbed.lastHookAt = 0; }
            try { recEmbedApplyCtx(key, opts, foeArg); } catch (e) { /* ignore */ }
        }
        try { recEmbedTick(true); } catch (e2) { /* ignore */ }
    }

    function recEmbedStartWatch() {
        if (recEmbed.watchStarted) return;
        recEmbed.watchStarted = true;
        try {
            if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
                recEmbed.mo = new MutationObserver(function () { try { recEmbedTick(false); } catch (e) { /* ignore */ } });
                recEmbed.mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
            }
        } catch (e) { /* ignore */ }
        try {
            recEmbed.poll = setInterval(function () { try { recEmbedTick(false); } catch (e) { /* ignore */ } }, 600);
        } catch (e) { /* ignore */ }
    }

    function recEmbedPickEl() {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
        try { return document.querySelector('#evt-pick.open'); } catch (e) { return null; }
    }

    // 从弹窗标题中识别精英/异色阶（「精英 II 对 …」/「Élite II contre …」/「Capture ✨ …」）
    function recHeadEliteTier(txt) {
        var s = String(txt == null ? '' : txt);
        if (/✨/.test(s)) return 6;
        var m = /(?:精英|Élite)\s*(III|IV|II|V|I)(?![A-Za-z0-9])/i.exec(s);
        if (!m) return 0;
        var up = m[1].toUpperCase();
        return ({ I: 1, II: 2, III: 3, IV: 4, V: 5 })[up] || 0;
    }
    // 按弹窗标题里的 Boss 名称反查目标（章节超级战 / 周二传说超级团体战 / 传说区域），取最长匹配避免「超梦」误命中「超级超梦X」
    function recHeadBossMatch(txt) {
        var s = String(txt == null ? '' : txt);
        if (!s) return null;
        var best = null;
        function consider(name, kind, row) {
            var nm = String(name == null ? '' : name).trim();
            if (!nm || s.indexOf(nm) < 0) return;
            if (!best || nm.length > best.name.length) best = { name: nm, kind: kind, row: row };
        }
        var i, r, nm;
        for (i = 0; i < REC_MEGA_CHAPTERS.length; i++) {
            r = REC_MEGA_CHAPTERS[i];
            consider(r[2], 'mega_chapter', r);
        }
        for (i = 0; i < REC_MEGA_ZONES.length; i++) {
            r = REC_MEGA_ZONES[i];
            consider(String(r[4] || '').split(' (Lv.')[0], 'mega_zone', r);
        }
        for (i = 0; i < REC_LEGENDS.length; i++) {
            r = REC_LEGENDS[i];
            nm = String(r[3] || '').replace(/^游走神兽\s*/, '').split(' (Lv.')[0];
            consider(nm, 'legend', r);
            if (nm.indexOf(' (') >= 0) consider(nm.split(' (')[0], 'legend', r);
        }
        return best;
    }

    // 兜底：没能钩到 EventTeam.open（例如模块被冻结）时，按弹窗标题文字猜模式与目标（中 / 法文）
    function recEmbedGuessModeByHead() {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
        var head = null;
        try { head = document.querySelector('#evt-pick-head'); } catch (e) { return; }
        var txt = String((head && head.textContent) || '');
        if (!txt) return;
        var mk = '';
        var o = recSanitizeOpts(state.rec);
        var dirty = false;
        if (/地下通道|Souterrain/i.test(txt)) mk = 'underground';
        else if (/糖果工厂|Fabrique de Bonbons/i.test(txt)) mk = 'candy';
        else if (/宝可方块|Pokébloc/i.test(txt)) mk = 'bloc';
        else if (/世界首领|Défi mondial/i.test(txt)) mk = 'world_boss';
        else {
            var hit = recHeadBossMatch(txt);
            if (hit) {
                var tierByHead = recHeadEliteTier(txt);
                if (hit.kind === 'mega_chapter') {
                    mk = 'mega_raid';
                    if (o.megaSub !== 'mega_chapter') { o.megaSub = 'mega_chapter'; dirty = true; }
                    var mcHead = recMegaChapterInfo(hit.row[0]);
                    if (mcHead && o.megaChapterKey !== mcHead.key) { o.megaChapterKey = mcHead.key; dirty = true; }
                } else if (hit.kind === 'mega_zone') {
                    mk = 'mega_raid';
                    if (o.megaSub !== 'mega_zone') { o.megaSub = 'mega_zone'; dirty = true; }
                    var mzHead = recMegaZoneInfo(hit.row[0]);
                    if (mzHead && o.megaZoneKey !== mzHead.key) { o.megaZoneKey = mzHead.key; dirty = true; }
                    if (tierByHead > 0 && String(o.megaTier) !== String(tierByHead)) { o.megaTier = tierByHead; dirty = true; }
                } else if (hit.kind === 'legend') {
                    var lrHead = recLegendRow(hit.row);
                    if (tierByHead > 0) {
                        mk = 'legend_elite';
                        if (o.legendEliteKey !== lrHead.key) { o.legendEliteKey = lrHead.key; dirty = true; }
                        if (+o.legendEliteTier !== tierByHead) { o.legendEliteTier = tierByHead; dirty = true; }
                    } else {
                        mk = 'legend_capture';
                        if (o.legendKey !== lrHead.key) { o.legendKey = lrHead.key; dirty = true; }
                    }
                }
            }
        }
        if (!mk || !REC_MODES[mk]) return;
        if (state.recMode !== mk) { state.recMode = mk; dirty = true; }
        if (dirty) {
            state.rec = recSanitizeOpts(o);
            try { saveState(); } catch (e2) { /* ignore */ }
        }
    }

    function recEmbedTick(force) {
        var pick = recEmbedPickEl();
        if (!pick) {
            recEmbed.open = false;
            if (recEmbed.host && recEmbed.host.style) recEmbed.host.style.display = 'none';
            return;
        }
        // 只在真实 DOM 环境挂载（缺少 querySelector / insertBefore 的模拟环境不处理）
        if (typeof pick.querySelector !== 'function') return;
        var hookFresh0 = false;
        try { hookFresh0 = !!(recEmbed.lastHookAt && (Date.now() - recEmbed.lastHookAt) < 1500); } catch (eF) { hookFresh0 = false; }
        // 非战斗弹窗（「我借出的宝可梦」/ 伙伴卡等）：不挂载、不显示，避免推荐面板串进这些界面
        if ((hookFresh0 && recEmbed.skip) || recEmbedSkipEl(pick)) {
            recEmbed.open = false;
            if (recEmbed.host && recEmbed.host.style) recEmbed.host.style.display = 'none';
            return;
        }
        var wasOpen = recEmbed.open;
        if (!wasOpen || force) {
            var hookFresh = hookFresh0;
            if (!hookFresh) { try { recEmbedGuessModeByHead(); } catch (e1) { /* ignore */ } }
        }
        if (!recEmbed.host || !recEmbed.host.parentNode) {
            recEmbed.host = null; recEmbed.root = null; recEmbed.ui = null; recEmbed.open = false;
            wasOpen = false;
            recEmbedMount(pick);
        }
        if (!recEmbed.host) return;
        if (recEmbed.host.style) recEmbed.host.style.display = '';
        recEmbed.open = true;
        if (!wasOpen && recEmbed.root && recEmbed.root.getElementById) {
            // 新打开时先清掉上一轮（可能是别的玩法 / Boss）的标题，避免渲染失败或跳过时残留旧文案
            var subReset = recEmbed.root.getElementById('recEvtSub');
            if (subReset) subReset.textContent = '读取中';
        }
        if ((!wasOpen || force) && !recApplyState.busy) recEmbedRender();
        else if (recEmbed.live) {
            try { recEmbedLiveTick(); } catch (eLv) { recEmbed.live = false; }
        }
    }
    // 调试 / 测试钩子：手动驱动一次内嵌面板轮询（真实环境由 600ms setInterval 调用）
    try {
        var recEmbedHost = typeof window !== 'undefined' && window ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
        if (recEmbedHost) {
            recEmbedHost.__pcRecEmbed = {
                tick: function (force) { try { recEmbedTick(!!force); return !!recEmbed.live; } catch (e) { return false; } }
            };
        }
    } catch (eRecHost) { /* ignore */ }

    // 内嵌块 HTML：按 609205 参考脚本的单行头部重做（标题 + 档位/策略/勾选/重新配队/收起；第二行预测百分比 + 进度条）
    // 只保留核心路径：默认看到标题、预测条、摘要、推荐卡片与一键应用；模拟详情/优先级/候选池/规则收进折叠「更多」
    function recEmbedRootHtml() {
        var typeOpts = recTypeOptList().map(function (it) { return '<option value="' + it[0] + '">' + hEsc(it[1]) + '</option>'; }).join('');
        return [
            '<style>', REC_PANEL_CSS, REC_EMBED_CSS, '</style>',
            '<div class="wrap rec-embed" id="recEvtWrap">',
            '  <div class="rec-embed-head">',
            '    <span class="rec-ev-badge">推荐配队</span>',
            '    <span class="rec-ev-ver" id="recEvtVer" title="脚本版本 v' + hEsc(SCRIPT_VERSION) + '">v' + hEsc(SCRIPT_VERSION) + '</span>',
            '    <span class="rec-embed-sub" id="recEvtSub">读取中</span>',
            '    <span class="rec-embed-ctrl">',
            '      <label class="rec-seg-box" title="候选池档位"><span>档位：</span><select id="recTier"><option value="luxury">成型实战</option><option value="f2p">入门零资源</option></select></label>',
            '      <span class="rec-seg-group" id="recStratSeg" title="配队策略"><span class="rec-seg-lbl">策略</span>' +
                '<button type="button" class="rec-seg-btn" data-rec-strat="stable">稳定</button>' +
                '<button type="button" class="rec-seg-btn" data-rec-strat="speed">速杀</button></span>',
            '      <select id="recStrategy" style="display:none"><option value="stable">稳定</option><option value="speed">速杀</option></select>',
            '      <label class="rec-chk rec-chk-box"><input type="checkbox" id="recAllowRank">允许提升级别</label>',
            '      <label class="rec-chk rec-chk-box"><input type="checkbox" id="recAllowLv">允许提升等级</label>',
            '      <button type="button" class="rec-btn" id="recRefresh" title="重新读取存档并配队">重新配队</button>',
            '      <button type="button" class="rec-ev-fold" id="recEvtFold" title="收起 / 展开">收起</button>',
            '    </span>',
            '  </div>',
            '  <div class="rec-embed-body" id="recEvtBody">',
            '    <div class="rec-pred" id="recEvtPred">',
            '      <div class="rec-pred-line"><span class="rec-pred-label" id="recEvtPredLabel"></span><span class="rec-pred-pct" id="recEvtPredPct">—</span></div>',
            '      <div class="rec-pred-bar"><i id="recEvtPredBar"></i></div>',
            '    </div>',
            '    <div class="rec-note" id="recEvtNote" style="display:none"></div>',
            '    <div class="rec-applymsg" id="recApplyMsg" style="display:none"></div>',
            '    <div class="rec-warn" id="recEvtWarn" style="display:none"></div>',
            '    <div class="rec-sumline">',
            '      <div class="rec-metrics" id="recEvtMetrics"></div>',
            '      <button type="button" class="rec-apply" id="recApply" title="一键应用推荐阵容">一键应用推荐阵容</button>',
            '    </div>',
            '    <details class="rec-adv rec-adv-inline" id="recAdv"><summary>目标设置</summary><div class="rec-adv-body">',
            '      <div class="row" id="recChapterRow"><span class="k">章节参考</span><select id="recChapter"><option value="">跟随存档</option></select><small id="recChapterHint"></small></div>',
            '      <div id="recSubs"></div>',
            '    </div></details>',
            '    <div class="rec-list rec-evt-list" id="recTeamList"></div>',
                        '    <details class="rec-more" id="recMore"><summary>更多详情</summary>',
            '      <div class="rec-more-body">',
            '        <div class="sec-h"><span class="sec-title">模拟测算</span></div><div class="rec-win" id="recWinBox"></div>',
            '        <div class="sec-h"><span class="sec-title">提升优先级</span></div><div class="rec-box"><ol class="rec-up" id="recUpgrade"></ol></div>',
            '        <details class="rec-fold" id="recBoxFold"><summary class="sec-h"><span class="sec-title">BOX 候选评估</span></summary>',
            '          <div class="rec-pool-bar">',
            '            <input type="text" id="recPoolSearch" class="rec-pool-search" placeholder="搜索名称 / 编号" spellcheck="false">',
            '            <select id="recPoolType"><option value="all">全部属性</option>' + typeOpts + '</select>',
            '            <select id="recPoolSort"><option value="score">评分优先</option><option value="level">等级降序</option><option value="bst">BST 降序</option><option value="output">输出占比</option></select>',
            '          </div>',
            '          <div class="rec-list" id="recBoxList"></div>',
            '        </details>',
            '        <div class="sec-h"><span class="sec-title">规则</span></div><div class="rec-box" id="recRule"></div>',
            '        <div class="rec-box" id="recNotes"></div>',
            '      </div>',
            '    </details>',
            '  </div>',
            '</div>'
        ].join('');
    }

    // 策略分段按钮（稳定 | 速杀）：与隐藏的 #recStrategy 同步，等价于原下拉 change
    function recEmbedBindStrategy(root) {
        if (!root || !root.getElementById) return;
        var box = root.getElementById('recStratSeg');
        if (!box || box.__recStratBound || !box.addEventListener) return;
        box.__recStratBound = true;
        box.addEventListener('click', function (e) {
            var t = e && e.target;
            var val = '';
            while (t && t !== box) {
                if (t.getAttribute) {
                    var sv = t.getAttribute('data-rec-strat');
                    if (sv === 'stable' || sv === 'speed') { val = sv; break; }
                }
                t = t.parentNode;
            }
            if (!val) return;
            if (val === 'speed' && recLastView && recLastView.setup && !recLastView.setup.supportsSpeed) return;
            if ((state.recStrategy === 'speed' ? 'speed' : 'stable') === val) return;
            state.recStrategy = val;
            recMoveNotice = '';
            recDetailOpen = null;
            saveState();
            renderTeam();
        });
    }

    function recEmbedBindFold(root) {
        if (!root || !root.getElementById) return;
        var btn = root.getElementById('recEvtFold');
        var wrap = root.getElementById('recEvtWrap');
        if (!btn || btn.__recFoldBound) return;
        btn.__recFoldBound = true;
        btn.addEventListener('click', function () {
            recEmbed.folded = !recEmbed.folded;
            if (wrap && wrap.classList) wrap.classList.toggle('folded', recEmbed.folded);
            btn.textContent = recEmbed.folded ? '展开' : '收起';
        });
    }

    // 招式不一致提醒条：一键对齐（保留其余禁用，由游戏自动选招并保存）
    function recEmbedBindWarn(root) {
        if (!root || !root.getElementById) return;
        var warn = root.getElementById('recEvtWarn');
        if (!warn || warn.__recWarnBound || !warn.addEventListener) return;
        warn.__recWarnBound = true;
        warn.addEventListener('click', function (e) {
            var t = e && e.target;
            while (t && t !== warn) {
                if (t.getAttribute) {
                    var act = t.getAttribute('data-rec-act');
                    if (act === 'fixall') {
                        recWithUi(recEmbed.ui, function () { recFixMoves(null); });
                        break;
                    }
                }
                t = t.parentNode;
            }
        });
    }

    function recEmbedMount(pick) {
        if (!pick || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
        if (typeof pick.querySelector !== 'function') return;
        var dialog = null;
        try { dialog = pick.querySelector('.evt-pick'); } catch (e) { dialog = null; }
        if (!dialog) dialog = pick;
        var host = document.createElement('div');
        if (!host || !host.attachShadow) return;
        host.id = REC_EMBED_HOST_ID;
        try { host.className = 'rec-evt-embed-host'; } catch (e) { /* ignore */ }
        var root = null;
        try { root = host.attachShadow({ mode: 'open' }); } catch (e) { return; }
        if (!root || typeof root.getElementById !== 'function') return;
        root.innerHTML = recEmbedRootHtml();
        // 游戏真实结构：.rp-search 在 .evt-head 内部（不是 .evt-pick 的直接子节点）。
        // insertBefore 必须插到 .rp-search 自己的父节点（.evt-head）里，紧挨在搜索栏前；
        // 直接对 .evt-pick 调 insertBefore(host, .rp-search) 会抛 NotFoundError，导致整个内嵌块不出现。
        var anchor = null;
        try { anchor = (typeof dialog.querySelector === 'function') ? dialog.querySelector('.rp-search') : null; } catch (e) { anchor = null; }
        var placed = false;
        try {
            if (anchor && anchor.parentNode && typeof anchor.parentNode.insertBefore === 'function') {
                anchor.parentNode.insertBefore(host, anchor);
                placed = !!host.parentNode;
            }
        } catch (e) { placed = false; }
        if (!placed) {
            try {
                if (typeof dialog.insertBefore === 'function') { dialog.insertBefore(host, null); placed = !!host.parentNode; }
            } catch (e) { placed = false; }
        }
        if (!placed) return;
        recEmbed.host = host;
        recEmbed.root = root;
        recEmbed.ui = recUiFromRoot(root);
        recEmbed.folded = false;
        try { recBindStaticControls(recEmbed.ui); } catch (e) { /* ignore */ }
        try { recEmbedBindFold(root); } catch (e) { /* ignore */ }
        try { recEmbedBindStrategy(root); } catch (e) { /* ignore */ }
        try { recEmbedBindWarn(root); } catch (e) { /* ignore */ }
    }

    // ================================================================
    // 模式预测（真实引擎优先 / 同规则本地回退）
    //   · 地下通道：Underground.simulate 真实引擎（异步多局，失败自动重试并显式提示回退）
    //   · 糖果工厂 / 对战塔：CandyRun.floorOf/floorNode/candiesOf、Tower.floorOf 真实层生成器
    //       + 本地逐回合战斗（6 / 3 只真实敌队、营地、等阶拆分）
    //   · 其余模式：Adventure.winChance 真实引擎（见 recWinPredict）/ 本地逐回合模拟
    // ================================================================
    var REC_FC_UG = {
        BANDS: [1, 25, 50, 75, 100, 150, 200],
        SHARDS: [1, 1, 1, 1, 2, 2, 2], GUARD_SHARDS: [1, 1, 1, 1, 2, 3, 3],
        WALL_TOTAL: [866.8, 840.25, 815.55, 791.5, 758.9, 725.6, 725.8],
        GUARD_TOTAL: [46.8, 55.25, 65.55, 62, 85.9, 88.6, 88.8],
        RARE_W: [2, 2, 6, 6, 12, 12, 12], SHARD_W: 20,
        WALL_ROLLS: 2, GUARD_ROLLS: 2,
        START_FLOORS: [25, 50, 75, 100, 150],
        START_BONUS: { 50: 1.05, 75: 1.1, 100: 1.15, 150: 1.3 }, LOOT_MULT: 1.2,
        STEP_MS: 2800, FLOOR_EXTRA: 0.83,
        WALL_FROM: { 25: 40000, 50: 35000, 75: 30000, 100: 25000, 150: 10000 }, WALL_MS: 45000,
        WALL_SLOW: [1.8, 1.8, 1.2, 1], CAMP: 0.17, GUARD_EVERY: 10, GUARD_MULT: 2,
        DEEP_FROM: 200, DEEP_OVER: 0.002, DEEP2_FROM: 250, DEEP2_OVER: 0.003,
        FOE_RANKS_FROM: 100, FOE_RANKS_EVERY: 50, FOE_RANKS_AFTER: 0.01
    };
    var recFcCache = {};
    var recFcPoolCache = {};
    var recUgSimStore = {};
    var recUgSeedCache = {};
    var REC_FC_CACHE_MAX = 64;
    var REC_FC_POOL_MAX = 64;
    var REC_UG_STORE_MAX = 24;
    var REC_UG_SIM_RUNS = 12;       // 地下真实引擎局数（不足 8 局样本噪声过大）
    var REC_UG_SIM_MAX_TRY = 3;     // 失败自动重试上限
    var REC_UG_SIM_RETRY_MS = 15000;
    var REC_LAYER_RUNS = 12;        // 本地层数模拟局数（糖果 / 塔冲层 / 地下回退）

    function recLayerQuantile(sorted, p) {
        if (!sorted || !sorted.length) return 0;
        var pos = (sorted.length - 1) * p;
        var lo = Math.floor(pos), hi = Math.ceil(pos);
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
    }
    function recFcCacheStore(ck, fc) {
        if (!ck || !fc) return;
        if (recFcCache[ck] == null) {
            var ks = Object.keys(recFcCache);
            if (ks.length >= REC_FC_CACHE_MAX) {
                var drop = ks.length - REC_FC_CACHE_MAX + 1;
                for (var i = 0; i < drop; i++) delete recFcCache[ks[i]];
            }
        }
        recFcCache[ck] = fc;
    }

    // 地下通道：存档可选的合法出发层（游戏 Underground.starts = [1, ...START_FLOORS.filter(best >= f)]）
    function recUgUnlockedStarts(save) {
        var best = (save && save.under && isFinite(+save.under.best)) ? Math.max(0, Math.floor(+save.under.best)) : 0;
        var floors = REC_FC_UG.START_FLOORS;
        try {
            var c = recCfgSrc();
            var sf = c && c.UNDERGROUND && c.UNDERGROUND.START_FLOORS;
            if (Array.isArray(sf) && sf.length) floors = sf;
        } catch (e) { /* ignore */ }
        var starts = [1];
        floors.forEach(function (f) {
            f = +f;
            if (isFinite(f) && f > 1 && best >= f && starts.indexOf(f) < 0) starts.push(f);
        });
        starts.sort(function (a, b) { return a - b; });
        return starts;
    }
    function recUgResolveStart(save, setup) {
        var unlocked = recUgUnlockedStarts(save);
        var raw = setup && setup.opts ? setup.opts.ugStart : 'auto';
        if (raw === 'auto' || raw == null || raw === '') {
            return { start: unlocked[unlocked.length - 1], unlocked: unlocked, requested: null, adjusted: false };
        }
        var req = recClampInt(raw, 1, 1000, 1);
        if (unlocked.indexOf(req) >= 0) return { start: req, unlocked: unlocked, requested: req, adjusted: false };
        return { start: unlocked[unlocked.length - 1], unlocked: unlocked, requested: req, adjusted: true };
    }
    // 地下通道野怪等阶（游戏 Ne）：100 层起每 50 层一阶，最高 RANK_MAX 阶；每阶属性 ×RANK_STAT^阶
    function recFcUgRankAt(f, rnd) {
        if (f < REC_FC_UG.FOE_RANKS_FROM) return 0;
        var maxRank = 5;
        try {
            var c = recCfgSrc();
            maxRank = recClampInt(c && c.UNDERGROUND && c.UNDERGROUND.RANK_MAX, 1, 10, 5);
        } catch (e) { /* ignore */ }
        var x = (f - REC_FC_UG.FOE_RANKS_FROM) / REC_FC_UG.FOE_RANKS_EVERY;
        if (x >= maxRank) return maxRank;
        var lo = Math.floor(x);
        var p = x - lo;
        return (rnd && rnd() < p) ? lo + 1 : lo;
    }
    // 地下通道敌方面板倍率（游戏 pe）：FOE_RANKS 存在时按 (FROM + RANK_MAX*EVERY) 之后逐层 +AFTER；否则按 DEEP 规则
    function recUgStatMult(f) {
        var UG = REC_FC_UG;
        var c = {};
        try { c = (recCfgSrc().UNDERGROUND) || {}; } catch (e) { c = {}; }
        var maxRank = recClampInt(c.RANK_MAX, 1, 10, 5);
        var fr = c.FOE_RANKS;
        if (fr && isFinite(+fr.FROM)) {
            return 1 + Math.max(0, f - (+fr.FROM + maxRank * num(fr.EVERY, UG.FOE_RANKS_EVERY))) * num(fr.AFTER, UG.FOE_RANKS_AFTER);
        }
        var lv0 = num(c.LV0, 30);
        var step = num(c.STEP, 0.7) || 0.7;
        var over = num(c.OVER, 0.007);
        var endLv = Math.ceil((100 - lv0) / step) + 1;
        var deepF = (c.DEEP_FROM != null && isFinite(+c.DEEP_FROM)) ? +c.DEEP_FROM : Infinity;
        var deep2F = Math.max(deepF, (c.DEEP2_FROM != null && isFinite(+c.DEEP2_FROM)) ? +c.DEEP2_FROM : Infinity);
        var deepOver = (c.DEEP_OVER != null && isFinite(+c.DEEP_OVER)) ? +c.DEEP_OVER : over;
        var deep2Over = (c.DEEP2_OVER != null && isFinite(+c.DEEP2_OVER)) ? +c.DEEP2_OVER : deepOver;
        var v = 1;
        if (isFinite(deepF)) {
            v += Math.max(0, Math.min(f, deepF) - endLv) * over;
            v += Math.max(0, Math.min(f, deep2F) - deepF) * deepOver;
            v += Math.max(0, f - deep2F) * deep2Over;
        } else {
            v += Math.max(0, f - endLv) * over;
        }
        return v;
    }
    function recUgSimTheme(themeKey) {
        var th = recUgThemeInfo(themeKey) || REC_UG_THEMES[0];
        var fallbackTypes = th && th[2] ? th[2].slice() : [];
        try {
            var list = (sealMod && sealMod.CONFIG && sealMod.CONFIG.UNDERGROUND && sealMod.CONFIG.UNDERGROUND.THEMES) || null;
            if (list && list.length) {
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && list[i].key === th[0]) {
                        return { key: list[i].key, name: list[i].name || th[1], types: (list[i].types || fallbackTypes).slice() };
                    }
                }
            }
        } catch (e) { /* ignore */ }
        return { key: th ? th[0] : 'crystal', name: th ? th[1] : '水晶', types: fallbackTypes };
    }
    // 地下通道本地（离线）种子：游戏 bt() 在非 Cloud.eggServer 时直接用 W().n（Number.isInteger 且 >=0，否则 0）
    function recUgUnderN(save) {
        try {
            var n = save && save.under && save.under.n;
            if (typeof n === 'number' && isFinite(n) && n >= 0 && Math.floor(n) === n) return n;
        } catch (e) { /* ignore */ }
        return 0;
    }
    // 游戏是否走云端种子：Cloud.eggServer 为真时由 under_seed RPC 下发种子；否则使用本地整数 under.n
    function recUgCloudMod() {
        try {
            var C = sealMod && sealMod.Cloud;
            if (!C) return null;
            var on = false;
            try { on = !!C.eggServer; } catch (e1) { on = false; }
            return on ? C : null;
        } catch (e) { return null; }
    }
    // 解析 underSeed 返回为模拟种子：本地整数或 "n.s"（与 recUgRealSim 同口径）
    function recUgSeedValue(res, underN) {
        if (res && res.local === true) return { seed: underN, n: underN, local: true };
        if (res && typeof res === 'object'
            && typeof res.n === 'number' && isFinite(res.n) && res.n >= 0 && Math.floor(res.n) === res.n
            && typeof res.s === 'string' && res.s.length > 0) {
            return { seed: String(res.n) + '.' + res.s.slice(0, 32), n: res.n, local: false };
        }
        return null;
    }
    // 取某套阵容在「当前出发种子」下的真实种子；离线 / 单人直接用 under.n；云端失败或超时返回 null
    function recUgRealSeedFor(themeKey, start, picked, save) {
        var underN = recUgUnderN(save);
        var uids = [];
        for (var i = 0; i < picked.length; i++) {
            var rm = picked[i] && picked[i].mon;
            if (!rm || rm.uid == null || rm.uid === '') return Promise.resolve(null);
            uids.push(String(rm.uid));
        }
        var C = recUgCloudMod();
        if (!C || typeof C.underSeed !== 'function') return Promise.resolve({ seed: underN, n: underN, local: true });
        var list = uids.slice().sort();
        var sig = underN + '|' + themeKey + '|' + start + '|' + list.join(',');
        var p = recUgSeedCache[sig];
        if (!p) {
            try {
                p = C.underSeed({ n: underN, t: themeKey + '|' + start + '|' + list.join(',') });
            } catch (e) { p = null; }
            if (p && typeof p.then === 'function') {
                var cks = Object.keys(recUgSeedCache);
                if (cks.length >= 160) { for (var ci = 0; ci < cks.length - 159; ci++) delete recUgSeedCache[cks[ci]]; }
                recUgSeedCache[sig] = p;
                (function (pp, key) {
                    var drop = function () { if (recUgSeedCache[key] === pp) delete recUgSeedCache[key]; };
                    pp.then(function (res) {
                        if (!recUgSeedValue(res, underN)) drop();
                    }, drop);
                })(p, sig);
            } else {
                p = null;
            }
        }
        if (!p || typeof p.then !== 'function') return Promise.resolve(null);
        return new Promise(function (resolve) {
            var done = false;
            var timer = null;
            var finish = function (v) {
                if (done) return;
                done = true;
                if (timer != null) { try { clearTimeout(timer); } catch (e0) { /* ignore */ } }
                resolve(v);
            };
            timer = setTimeout(function () { finish(null); }, 6000);
            p.then(function (res) { finish(recUgSeedValue(res, underN)); }, function () { finish(null); });
        });
    }
    // ----------------------------------------------------------------
    // 地下通道真实环境：野生池 / 守卫池 / Mega 形态 / 主题克制（与游戏 Underground.we()/j() 同口径）
    //   · 野生池 j(1, 已通关地区图鉴上限, theme)：该主题属性、排除传说/幻兽/幼体/unique、且范围内没有进化后的终阶形态
    //   · 守卫池 j(387, 493, theme) 按种族值降序取前 GUARD_POOL(10) 只（优先直接读游戏 guardsOf）
    //   · Mega 形态面板取自 Game.DEX[形态id]（超级进化后的真实种族值/属性）
    // ----------------------------------------------------------------
    var recUgPoolCache = {};
    function recUgDexSpeciesById(id) {
        id = +id;
        if (!(id > 0)) return null;
        try {
            var G = sealMod && sealMod.Game;
            var d = G && G.DEX && G.DEX[id];
            if (d && d.stats && Array.isArray(d.types) && d.types.length) {
                var types = [];
                for (var i = 0; i < d.types.length; i++) {
                    var ti = recTypeIdx(d.types[i]);
                    if (ti >= 0 && types.indexOf(ti) < 0) types.push(ti);
                }
                if (types.length) {
                    var st = {
                        hp: +d.stats.hp || 0, atk: +d.stats.atk || 0, def: +d.stats.def || 0,
                        spa: +d.stats.spa || 0, spd: +d.stats.spd || 0, spe: +d.stats.spe || 0
                    };
                    var bst = st.hp + st.atk + st.def + st.spa + st.spd + st.spe;
                    return {
                        id: id, name: d.name || ('#' + id), stats: st, types: types,
                        legendary: !!d.legendary, mythical: !!d.mythical, bst: bst
                    };
                }
            }
        } catch (e) { /* ignore */ }
        return recSpecies(id);
    }
    function recUgDexAvailable() {
        try {
            var G = sealMod && sealMod.Game;
            var d = G && G.DEX;
            if (!d || typeof d !== 'object') return false;
            var ks = Object.keys(d);
            if (!ks.length) return false;
            for (var i = 0; i < ks.length && i < 40; i++) {
                var r = d[ks[i]];
                if (r && r.stats && Array.isArray(r.types) && r.types.length) return true;
            }
            return false;
        } catch (e) { return false; }
    }
    // 已通关地区图鉴上限（游戏 we()：Math.max(151, ...regionsDone dex 上限)）；读不到时按全图鉴 721
    function recUgDexCap() {
        try {
            var G = sealMod && sealMod.Game;
            var S = sealMod && sealMod.STORY;
            if (S && Array.isArray(S.REGIONS) && G && typeof G.regionDone === 'function') {
                var cap = 151;
                for (var i = 0; i < S.REGIONS.length; i++) {
                    var r = S.REGIONS[i];
                    if (r && r.dex && !r.follows && G.regionDone(r.key)) {
                        var hi = Array.isArray(r.dex) ? +r.dex[1] : 0;
                        if (hi > cap) cap = hi;
                    }
                }
                return cap;
            }
        } catch (e) { /* ignore */ }
        return 721;
    }
    function recUgThemeTypes(themeKey) {
        var th = recUgSimTheme(themeKey);
        return (th && th.types) ? th.types.slice() : [];
    }
    function recUgCachePut(key, val) {
        var ks = Object.keys(recUgPoolCache);
        if (ks.length >= 32) { for (var i = 0; i < ks.length - 16; i++) delete recUgPoolCache[ks[i]]; }
        recUgPoolCache[key] = val;
        return val;
    }
    // 主题真实野生池（游戏 j() 规则）
    function recUgWildSpecies(themeKey, save) {
        var types = recUgThemeTypes(themeKey);
        if (!types.length) return [];
        var cap = recUgDexCap();
        var ck = 'w|' + types.slice().sort().join(',') + '|' + cap;
        if (recUgPoolCache[ck]) return recUgPoolCache[ck];
        var out = [];
        if (recUgDexAvailable()) {
            try {
                var dex = sealMod.Game.DEX;
                var evo = (sealMod && sealMod.EVOLUTIONS) || {};
                var ks = Object.keys(dex);
                for (var i = 0; i < ks.length; i++) {
                    var d = dex[ks[i]];
                    if (!d || !d.stats || !Array.isArray(d.types) || !d.types.length) continue;
                    var id = +d.id || +ks[i];
                    if (!(id >= 1) || id > Math.min(cap, 1025)) continue;
                    if (d.legendary || d.mythical || d.baby || d.unique) continue;
                    var hit = false;
                    for (var t = 0; t < d.types.length; t++) if (types.indexOf(d.types[t]) >= 0) { hit = true; break; }
                    if (!hit) continue;
                    var evs = evo[id] || [];
                    var evolvesInRange = false;
                    for (var ei = 0; ei < evs.length; ei++) {
                        var e = evs[ei];
                        if (e && e.to && e.to <= cap && dex[e.to]) { evolvesInRange = true; break; }
                    }
                    if (evolvesInRange) continue;
                    var sp = recUgDexSpeciesById(id);
                    if (sp) out.push(sp);
                }
            } catch (e2) { out = []; }
        }
        return recUgCachePut(ck, out);
    }
    // 主题真实守卫池（游戏 we().guard：神奥 387–493 中该主题最强 GUARD_POOL 只）
    function recUgGuardSpecies(themeKey, save) {
        var types = recUgThemeTypes(themeKey);
        var cap = recUgDexCap();
        var ck = 'g|' + types.slice().sort().join(',') + '|' + cap;
        if (recUgPoolCache[ck]) return recUgPoolCache[ck];
        var out = [];
        try {
            var U = sealMod && sealMod.Underground;
            if (U && typeof U.guardsOf === 'function') {
                var gids = U.guardsOf(themeKey);
                if (Array.isArray(gids) && gids.length) {
                    for (var i = 0; i < gids.length; i++) {
                        var gsp = recUgDexSpeciesById(gids[i]);
                        if (gsp) out.push(gsp);
                    }
                }
            }
        } catch (e) { out = []; }
        if (!out.length) {
            var wild = recUgWildSpecies(themeKey, save);
            out = wild.filter(function (sp) { return sp.id >= 387 && sp.id <= 493; });
            out.sort(function (a, b) { return (b.bst || 0) - (a.bst || 0); });
            out = out.slice(0, 10);
            if (!out.length) out = wild.slice(0, 10);
        }
        return recUgCachePut(ck, out);
    }
    // 主题克制评分：对真实野生池逐只取本系最优倍率再平均（不再对 3 个主题属性连乘）
    function recUgEffBonus(sp, pool) {
        if (!sp || !sp.types || !sp.types.length || !pool || !pool.length) return 1;
        var sum = 0, n = 0;
        for (var i = 0; i < pool.length; i++) {
            var foe = pool[i];
            if (!foe || !foe.types || !foe.types.length) continue;
            var best = 0;
            for (var a = 0; a < sp.types.length; a++) {
                var m = 1;
                for (var d = 0; d < foe.types.length; d++) m *= recTypeMult(sp.types[a], foe.types[d]);
                if (m > best) best = m;
            }
            sum += Math.max(0.25, Math.min(4, best));
            n++;
        }
        if (!n) return 1;
        var avg = sum / n;
        if (avg <= 0.6) return 0.72;
        if (avg <= 1) return 1 - (1 - avg) * 0.5;
        return 1 + 0.24 * Math.min(3, avg - 1);
    }
    //  Stones → 真实 Mega 形态 id（Mega.byKey 兼容 Map 与普通对象）
    function recUgMegaIdFor(baseId, keys) {
        if (!(baseId > 0) || !keys || !keys.length) return 0;
        var M = null, F = null;
        try { M = sealMod && sealMod.Mega; } catch (e) { M = null; }
        try { F = sealMod && sealMod.FORMS; } catch (e2) { F = null; }
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (!k) continue;
            if (REC_MEGA_SPECIES[k] != null && +(REC_MEGA_SPECIES[k]) !== baseId) continue;
            try {
                var g = null;
                if (M && M.byKey) g = (typeof M.byKey.get === 'function') ? M.byKey.get(k) : M.byKey[k];
                if (g && g.mega) return +g.mega;
            } catch (e3) { /* ignore */ }
            try {
                var arr = (F && typeof F.formsOf === 'function') ? (F.formsOf(baseId) || []) : [];
                for (var j = 0; j < arr.length; j++) {
                    if (F.isMega && F.isMega(arr[j])) return +arr[j];
                }
            } catch (e4) { /* ignore */ }
        }
        return 0;
    }
    // 入选成员安排超级进化时，映射到游戏真实 Mega 形态 id（面板取该形态种族值）；取不到时回退近似 ×1.18
    // 已是 Mega 形态的成员（isMegaForm）不再映射，直接沿用自身形态
    function recUgMegaTarget(r) {
        if (!r || r.isMegaForm || !r.megaPick || !r.mega || !r.mega.owned) return 0;
        var baseId = +(r.id || (r.mon && r.mon.id));
        if (!(baseId > 0)) return 0;
        var keys = [];
        if (Array.isArray(r.mega.readyKeys) && r.mega.readyKeys.length) keys = r.mega.readyKeys.slice();
        else if (Array.isArray(r.mega.keys) && r.mega.keys.length) keys = r.mega.keys.slice();
        else if (Array.isArray(r.mega.stones)) keys = r.mega.stones.slice();
        return recUgMegaIdFor(baseId, keys);
    }
    // 持有未消耗超级石的未进化成员可用的真实 Mega 形态物种（用于推荐评分）
    function recUgMegaSpFor(baseId, mega) {
        if (!(baseId > 0) || !mega || !(mega.ready || mega.owned)) return null;
        var keys = (Array.isArray(mega.readyKeys) && mega.readyKeys.length) ? mega.readyKeys.slice() : ((Array.isArray(mega.keys) && mega.keys.length) ? mega.keys.slice() : (Array.isArray(mega.stones) ? mega.stones.slice() : []));
        var mid = recUgMegaIdFor(baseId, keys);
        if (!(mid > 0)) return null;
        return recUgDexSpeciesById(mid);
    }
    // 本地回退模拟用：把已 Mega 的成员替换为真实 Mega 形态（sp/id），避免重复享受 ×1.18 近似
    function recUgMegaRows(picked, tier) {
        if (tier !== 'luxury') return picked;
        return (picked || []).map(function (r) {
            if (!r || !r.megaPick || !r.mega || !r.mega.owned) return r;
            var mid = 0;
            try { mid = recUgMegaTarget(r); } catch (e) { mid = 0; }
            if (!(mid > 0)) return r;
            var msp = recUgDexSpeciesById(mid);
            if (!msp) return r;
            return { id: mid, mon: r.mon, sp: msp, name: msp.name || r.name, mega: r.mega, megaPick: false, isLegend: r.isLegend, score: r.score, bst: r.bst, types: msp.types };
        });
    }
    // 传给游戏引擎的宝可梦（克隆存档对象；档位 / 允许提升 / 超级进化按真实 Mega 形态换算）
    function recUgSimMons(setup, picked, tier) {
        tier = tier === 'f2p' ? 'f2p' : 'luxury';
        var out = [];
        for (var i = 0; i < picked.length; i++) {
            var r = picked[i];
            if (!r || !r.mon || r.mon.uid == null) return null;
            var m;
            try { m = JSON.parse(JSON.stringify(r.mon)); } catch (e) { return null; }
            m.id = +(r.id || m.id);
            if (setup.allowLvUp) m.level = Math.max(1, Math.min(100, setup.capLevel || 100));
            if (tier === 'f2p') {
                m.rank = 0; m.shiny = false; delete m.taste;
            } else {
                if (setup.allowRankUp) m.rank = 5;
                if (r.megaPick && r.mega && r.mega.owned && !r.isMegaForm) {
                    var mid = recUgMegaTarget(r);
                    if (mid > 0) m.id = mid;
                    else m.statMult = (+m.statMult || 1) * REC_WIN_MEGA_MULT;
                }
            }
            if (m.ban != null && !Array.isArray(m.ban)) delete m.ban;
            out.push(m);
        }
        return out.length ? out : null;
    }
    function recUgSimKey(setup, picked, themeKey, start, tier, underN) {
        var part = [];
        for (var i = 0; i < picked.length; i++) {
            var r = picked[i], m = (r && r.mon) || {};
            part.push([
                r && r.id, m.uid, m.level, m.rank, m.shiny ? 1 : 0,
                m.taste ? JSON.stringify(m.taste) : '',
                Array.isArray(m.ban) ? m.ban.join(',') : '',
                (r && r.megaPick && r.mega && r.mega.owned) ? (recUgMegaTarget(r) || 1) : 0
            ]);
        }
        return JSON.stringify([
            themeKey, start, tier || 'luxury', underN || 0,
            setup.allowLvUp ? 1 : 0, setup.allowRankUp ? 1 : 0, setup.capLevel || 100,
            picked.length, part
        ]);
    }
    function recUgSimFinish(key) {
        try {
            if (recEmbed.open && recEmbed.ui && recLastView && recLastView.setup
                && recLastView.setup.modeKey === 'underground') {
                recEmbedRender();
            }
        } catch (e) { /* ignore */ }
    }
    function recUgRealSim(setup, picked, themeKey, start, tier, save) {
        try {
            var U = sealMod && sealMod.Underground;
            if (!U || typeof U.simulate !== 'function') return { state: 'unsupported', results: [] };
            var mons = recUgSimMons(setup, picked, tier);
            if (!mons) return { state: 'unsupported', results: [] };
            var underN = recUgUnderN(save);
            var key = recUgSimKey(setup, picked, themeKey, start, tier, underN);
            var store = recUgSimStore[key];
            var now = Date.now();
            if (store) {
                if (store.state === 'run') return store;
                if (store.state === 'done') return store;
                if (store.state === 'fail') {
                    if ((store.attempts || 1) >= REC_UG_SIM_MAX_TRY || now - (store.failAt || 0) < REC_UG_SIM_RETRY_MS) return store;
                }
            }
            var skeys = Object.keys(recUgSimStore);
            if (!store && skeys.length >= REC_UG_STORE_MAX) {
                for (var di = 0; di < skeys.length && Object.keys(recUgSimStore).length >= REC_UG_STORE_MAX; di++) {
                    var old = recUgSimStore[skeys[di]];
                    if (old && old.state === 'run') continue;
                    delete recUgSimStore[skeys[di]];
                }
            }
            var attempts = store && store.state === 'fail' ? (store.attempts || 1) + 1 : 1;
            store = recUgSimStore[key] = {
                state: 'run', results: [], key: key, attempts: attempts, startedAt: now, failAt: 0,
                exact: false, planned: REC_UG_SIM_RUNS, phase: 'sim', seedKind: 'stat', seedN: null
            };
            var theme = recUgSimTheme(themeKey);
            var fail = function () {
                if (store.state === 'run') { store.state = 'fail'; store.failAt = Date.now(); recUgSimFinish(key); }
            };
            var runSeeds = function (seeds, exactFlag, kind, seedN) {
                store.exact = !!exactFlag;
                store.planned = seeds.length;
                store.seedKind = kind || '';
                store.seedN = (seedN != null && isFinite(+seedN)) ? Math.floor(+seedN) : null;
                store.phase = 'sim';
                var next = function (idx) {
                    if (store.state !== 'run') return;
                    if (idx >= seeds.length) { store.state = 'done'; recUgSimFinish(key); return; }
                    var p = null;
                    try {
                        p = U.simulate(mons, theme, start, seeds[idx]);
                    } catch (e) { fail(); return; }
                    if (!p || typeof p.then !== 'function') { fail(); return; }
                    p.then(function (res) {
                        if (store.state !== 'run') return;
                        if (!res || typeof res !== 'object') { fail(); return; }
                        store.results.push(res);
                        setTimeout(function () { next(idx + 1); }, 0);
                    }, fail);
                };
                next(0);
            };
            var statSeeds = function () {
                var seeds = [];
                for (var i = 0; i < REC_UG_SIM_RUNS; i++) seeds.push('pcugpred-' + i);
                runSeeds(seeds, false, 'stat');
            };
            var exactSeed = function (seed, kind, seedN) { runSeeds([seed], true, kind || 'exact', seedN); };
            var C = recUgCloudMod();
            if (!C) {
                // 离线 / 单人：本次远征种子就是 under.n 整数 → 1 局即得本次真实结果
                exactSeed(underN, 'local', underN);
                return store;
            }
            var uids = [], uidsOk = true;
            for (var pi = 0; pi < picked.length; pi++) {
                var rm = picked[pi] && picked[pi].mon;
                if (!rm || rm.uid == null || rm.uid === '') { uidsOk = false; break; }
                uids.push(String(rm.uid));
            }
            if (typeof C.underSeed !== 'function' || !uidsOk) {
                statSeeds();
                return store;
            }
            // 在线云端：向游戏同一入口读取本次种子（参数与游戏 bt 一致：under.n + 主题|起点|队伍uid）
            store.phase = 'seed';
            store.planned = 1;
            var settled = false;
            var timer = null;
            var fallbackStat = function () {
                if (store.state !== 'run' || settled) return;
                settled = true;
                if (timer != null) { try { clearTimeout(timer); } catch (e0) { /* ignore */ } }
                store.phase = 'sim';
                statSeeds();
            };
            try {
                timer = setTimeout(function () { fallbackStat(); }, 6000);
            } catch (et) { timer = null; }
            var onSeed = function (res) {
                if (store.state !== 'run' || settled) return;
                settled = true;
                if (timer != null) { try { clearTimeout(timer); } catch (e1) { /* ignore */ } }
                store.phase = 'sim';
                if (res && res.local === true) { exactSeed(underN, 'local', underN); return; }
                if (res && typeof res === 'object'
                    && typeof res.n === 'number' && isFinite(res.n) && res.n >= 0 && Math.floor(res.n) === res.n
                    && typeof res.s === 'string' && res.s.length > 0) {
                    exactSeed(String(res.n) + '.' + res.s.slice(0, 32), 'cloud', res.n);
                    return;
                }
                statSeeds();
            };
            var pSeed = null;
            var sig = underN + '|' + themeKey + '|' + start + '|' + uids.slice().sort().join(',');
            if (recUgSeedCache[sig]) pSeed = recUgSeedCache[sig];
            else {
                try {
                    pSeed = C.underSeed({
                        n: underN,
                        t: themeKey + '|' + start + '|' + uids.slice().sort().join(',')
                    });
                } catch (es) { pSeed = null; }
                if (pSeed && typeof pSeed.then === 'function') {
                    var cks = Object.keys(recUgSeedCache);
                    if (cks.length >= 24) { for (var ci = 0; ci < cks.length - 23; ci++) delete recUgSeedCache[cks[ci]]; }
                    recUgSeedCache[sig] = pSeed;
                    var dropSeed = function () { if (recUgSeedCache[sig] === pSeed) delete recUgSeedCache[sig]; };
                    pSeed.then(function (res) {
                        var good = res && (res.local === true || (typeof res.n === 'number' && isFinite(res.n) && res.n >= 0
                            && Math.floor(res.n) === res.n && typeof res.s === 'string' && res.s.length > 0));
                        if (!good) dropSeed();
                    }, dropSeed);
                }
            }
            if (pSeed && typeof pSeed.then === 'function') {
                pSeed.then(onSeed, function () { fallbackStat(); });
            } else {
                if (timer != null) { try { clearTimeout(timer); } catch (e2) { /* ignore */ } }
                settled = true;
                store.phase = 'sim';
                statSeeds();
            }
            return store;
        } catch (e) { return { state: 'unsupported', results: [] }; }
    }
    // 游戏 bt() 的远征总时长口径：(max(res.end, res.at 末项/ steps) + 1) × STEP_MS
    function recUgDurationMs(r, stepMs) {
        if (!r) return 0;
        var endV = num(r.end, 0);
        var ref = (Array.isArray(r.at) && r.at.length) ? num(r.at[r.at.length - 1], 0) : num(r.steps, 0);
        var main = Math.max(endV, ref);
        if (!(main > 0)) main = Math.max(1, num(r.steps, 0));
        return Math.max(1, main + 1) * stepMs;
    }
    function recUgSimSummary(store) {
        if (!store || store.state !== 'done') return null;
        var rs = store.results || [];
        if (!rs.length) return null;
        var stepMs = REC_FC_UG.STEP_MS;
        try { stepMs = num(sealMod.CONFIG.UNDERGROUND.STEP_MS, 2800) || 2800; } catch (e) { /* ignore */ }
        var floors = [], endMs = [], shards = 0, rare = 0, lostGuard = 0, steps = 0, hpVals = [];
        for (var i = 0; i < rs.length; i++) {
            var r = rs[i] || {};
            var fl = Math.max(0, Math.floor(num(r.floors, 0)));
            floors.push(fl);
            endMs.push(recUgDurationMs(r, stepMs));
            steps += Math.max(0, num(r.steps, 0));
            var lt = r.loot || [];
            for (var f = 0; f < lt.length; f++) {
                var arr = lt[f];
                if (!arr || !arr.length) continue;
                for (var j = 0; j < arr.length; j++) {
                    var it = arr[j];
                    if (!it) continue;
                    if (it.k === 'shards') shards += num(it.n, 0);
                    else if (it.k === 'item' && it.id === 'rare-candy') rare += 1;
                }
            }
            if (r.lost === 'guard') lostGuard++;
            if (r.hp && typeof r.hp === 'object') {
                Object.keys(r.hp).forEach(function (uid) {
                    var ha = r.hp[uid];
                    if (Array.isArray(ha) && ha.length) hpVals.push(num(ha[ha.length - 1], 0));
                });
            }
        }
        var sorted = floors.slice().sort(function (a, b) { return a - b; });
        var sumF = 0, sumT = 0;
        floors.forEach(function (x) { sumF += x; });
        endMs.forEach(function (x) { sumT += x; });
        var hpAvg = 0;
        if (hpVals.length) { hpVals.forEach(function (x) { hpAvg += x; }); hpAvg /= hpVals.length; }
        return {
            runs: rs.length, exact: !!store.exact, seedKind: store.seedKind || '',
            seedN: (store.seedN != null && isFinite(+store.seedN)) ? Math.floor(+store.seedN) : null,
            meanFloor: sumF / floors.length, meanMs: sumT / endMs.length,
            q10: Math.floor(recLayerQuantile(sorted, 0.10)),
            q15: Math.floor(recLayerQuantile(sorted, 0.15)), q20: Math.floor(recLayerQuantile(sorted, 0.20)),
            q90: Math.floor(recLayerQuantile(sorted, 0.90)),
            minFloor: sorted[0], maxFloor: sorted[sorted.length - 1],
            shards: shards / rs.length, rare: rare / rs.length, lostGuard: lostGuard,
            avgHpPct: Math.max(0, Math.min(1, hpAvg)), avgTurns: steps / rs.length, floors: floors
        };
    }

    // 地下通道自动排除：今日已出战（under.used）与远征中（under.slots[].team / mons）
    function recUgSlotOf(save, bay) {
        try {
            var under = save && save.under;
            if (!under || !Array.isArray(under.slots)) return null;
            for (var i = 0; i < under.slots.length; i++) {
                var sl = under.slots[i];
                if (sl && +(sl.bay == null ? -1 : sl.bay) === +bay) return sl;
            }
        } catch (e) { /* ignore */ }
        return null;
    }
    // 已出发编队位的真实远征结果：slot.res 由游戏出发时按同一套种子/队伍引擎生成，之后不再重算。
    function recUgSlotActual(slot) {
        try {
            if (!slot || !slot.res || typeof slot.res !== 'object') return null;
            var res = slot.res;
            var U = sealMod && sealMod.Underground;
            var prog = null;
            try { if (U && typeof U.progress === 'function') prog = U.progress(slot); } catch (eP) { prog = null; }
            var fullFloor = Math.max(0, Math.floor(num(res.floors, 0)));
            var recalled = slot.recalled != null;
            var done = !!(prog && prog.done);
            if (!prog) {
                var nowT = 0;
                try { if (sealMod && sealMod.Game && typeof sealMod.Game.time === 'function') nowT = num(sealMod.Game.time(), 0); } catch (eT) { nowT = 0; }
                done = recalled || (!!slot.end && nowT >= num(slot.end, 0));
            }
            var progFloor = prog ? Math.max(0, Math.floor(num(prog.floor, 0))) : fullFloor;
            var outFloor = recalled ? Math.min(fullFloor, progFloor) : fullFloor;
            var resUse = {};
            for (var k in res) if (Object.prototype.hasOwnProperty.call(res, k)) resUse[k] = res[k];
            resUse.floors = outFloor;
            if (outFloor < fullFloor && Array.isArray(res.loot)) resUse.loot = res.loot.slice(0, outFloor);
            var sum = recUgSimSummary({ state: 'done', exact: true, results: [resUse], seedKind: 'slot', seedN: null });
            if (!sum) return null;
            var from = (slot.from != null && isFinite(+slot.from)) ? Math.max(1, Math.floor(+slot.from)) : 1;
            return {
                floor: outFloor, fullFloor: fullFloor, progressFloor: progFloor,
                done: done, recalled: recalled, from: from,
                ms: sum.meanMs, shards: sum.shards, rare: sum.rare,
                theme: slot.theme ? String(slot.theme) : ''
            };
        } catch (e) { return null; }
    }

    function recUgExcluded(save) {
        var used = {}, trip = {}, usedCount = 0, tripCount = 0, trips = [];
        var under = (save && save.under && typeof save.under === 'object' && !Array.isArray(save.under)) ? save.under : null;
        if (under) {
            if (under.used && typeof under.used === 'object') {
                Object.keys(under.used).forEach(function (uid) { if (under.used[uid]) { used[String(uid)] = 1; usedCount++; } });
            }
            if (Array.isArray(under.slots)) {
                under.slots.forEach(function (sl) {
                    if (!sl || typeof sl !== 'object') return;
                    var seen = {};
                    var arr = Array.isArray(sl.team) ? sl.team.slice() : [];
                    (Array.isArray(sl.mons) ? sl.mons : []).forEach(function (m) { if (m && m.uid != null) arr.push(m.uid); });
                    arr.forEach(function (u) {
                        if (u == null || u === '' || seen[String(u)]) return;
                        seen[String(u)] = 1;
                        trip[String(u)] = 1; tripCount++;
                    });
                    var fl = (sl.res && isFinite(+sl.res.floors)) ? Math.max(0, Math.floor(+sl.res.floors)) : 0;
                    trips.push({
                        bay: sl.bay == null ? 0 : Math.max(0, Math.floor(+sl.bay)),
                        theme: sl.theme ? String(sl.theme) : '',
                        floors: fl, from: sl.from != null && isFinite(+sl.from) ? +sl.from : 0,
                        end: sl.end != null && isFinite(+sl.end) ? +sl.end : 0, uids: arr.slice()
                    });
                });
            }
        }
        var uidSet = {};
        Object.keys(used).forEach(function (u) { uidSet[u] = 1; });
        Object.keys(trip).forEach(function (u) { uidSet[u] = 1; });
        return { used: used, trip: trip, uidSet: uidSet, usedCount: usedCount, tripCount: tripCount, trips: trips };
    }

    function recFcSpeciesPool(typeIdxList, limit) {
        var key = (typeIdxList || []).join(',') + '|' + (limit || 8);
        if (recFcPoolCache[key]) return recFcPoolCache[key];
        var list = [];
        try {
            for (var id = 1; id <= 1025 && list.length < 180; id++) {
                var sp = recSpecies(id);
                if (!sp || sp.legendary || sp.mythical || !sp.types || !sp.stats) continue;
                if (sp.bst > 620 || sp.bst < 300) continue;
                var hit = (typeIdxList || []).length === 0;
                for (var i = 0; i < (typeIdxList || []).length; i++) if (sp.types.indexOf(typeIdxList[i]) >= 0) { hit = true; break; }
                if (!hit) continue;
                list.push(sp);
            }
        } catch (e) { list = []; }
        list.sort(function (a, b) { return (b.bst || 0) - (a.bst || 0); });
        var top = list.slice(0, limit || 8);
        var pks = Object.keys(recFcPoolCache);
        if (pks.length >= REC_FC_POOL_MAX) {
            for (var d = 0; d < pks.length - REC_FC_POOL_MAX + 1; d++) delete recFcPoolCache[pks[d]];
        }
        recFcPoolCache[key] = top;
        return top;
    }

    function recFcFmtDur(ms) {
        var m = Math.max(1, Math.round(num(ms, 0) / 60000));
        if (m >= 60) return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分钟';
        return m + ' 分钟';
    }

    // 地下通道期望掉落（回退估算：按游戏 LOOT.BANDS / ITEMS 权重与开始层加成折算）
    function recFcUgLoot(start, endFloor) {
        var U = REC_FC_UG;
        var c = {};
        try { c = (recCfgSrc().UNDERGROUND) || {}; } catch (e) { c = {}; }
        var bonusMap = (c.START_BONUS && typeof c.START_BONUS === 'object') ? c.START_BONUS : U.START_BONUS;
        var lootMult = num(c.LOOT_MULT, U.LOOT_MULT) || U.LOOT_MULT;
        var guardEvery = recClampInt(c.GUARD_EVERY, 0, 1000, U.GUARD_EVERY);
        var bonus = bonusMap[start] || 1, tn = bonus * lootMult;
        var sh = 0, rc = 0, last = Math.floor(endFloor);
        for (var f = start; f <= last; f++) {
            var b = 0;
            for (var i = 0; i < U.BANDS.length; i++) if (f >= U.BANDS[i]) b = i;
            var wr = U.WALL_ROLLS * tn;
            sh += wr * (U.SHARD_W / U.WALL_TOTAL[b]) * U.SHARDS[b];
            rc += wr * (U.RARE_W[b] / U.WALL_TOTAL[b]);
            if (guardEvery && f % guardEvery === 0) {
                sh += U.GUARD_SHARDS[b] * tn;
                var gr = U.GUARD_ROLLS * tn;
                sh += gr * (U.SHARD_W / U.GUARD_TOTAL[b]) * U.SHARDS[b];
                rc += gr * (U.RARE_W[b] / U.GUARD_TOTAL[b]);
            }
        }
        return { shards: Math.max(0, sh), rare: Math.max(0, rc) };
    }

    // 糖果工厂经验糖果（回退公式；真实引擎可用时用 CandyRun.candiesOf）
    function recCandyIsSB(f) {
        var CR = {};
        try { CR = (recCfgSrc().CANDY_RUN) || {}; } catch (e) { CR = {}; }
        var at = num(CR.SB_AT, 10), every = num(CR.SB_EVERY, 10);
        var slow = num(CR.SB_SLOW, 30), slowEvery = num(CR.SB_SLOW_EVERY, 20);
        if (f < at) return false;
        if (!(slow > 0) || f <= slow) return (f - at) % Math.max(1, every) === 0;
        return (f - slow) % Math.max(1, slowEvery) === 0;
    }
    function recFallbackCandyReward(f) {
        var CR = {};
        try { CR = (recCfgSrc().CANDY_RUN) || {}; } catch (e) { CR = {}; }
        var step = num(CR.STEP, 5) || 5;
        if (f % step !== 0) return null;
        var curve = (Array.isArray(CR.CURVE) && CR.CURVE.length >= 2) ? CR.CURVE : [[1, 80], [56, 100]];
        var lvF = 100;
        for (var i = 1; i < curve.length; i++) {
            if (f <= curve[i][0]) {
                lvF = curve[i - 1][1] + (curve[i][1] - curve[i - 1][1]) * (f - curve[i - 1][0]) / Math.max(1, curve[i][0] - curve[i - 1][0]);
                break;
            }
        }
        var Te = Math.min(99, Math.round(lvF));
        var sizes = (Array.isArray(CR.SIZES) && CR.SIZES.length) ? CR.SIZES : [[90, 'exp-candy-xl'], [Infinity, 'exp-candy-big']];
        var item = 'exp-candy-xl';
        for (var s = 0; s < sizes.length; s++) {
            var thr = +sizes[s][0];
            if (!isFinite(thr)) thr = Infinity;
            if (Te < thr) { item = String(sizes[s][1]); break; }
        }
        var G = Math.ceil(curve[curve.length - 1][0]);
        var K = f > curve[curve.length - 1][0] ? num(CR.K2, num(CR.K, 1)) : num(CR.K, 1);
        var pay = f > G ? Math.pow(1 + num(CR.OVER_PAY, 0.21), (f - G) / step) : 1;
        var Gref = recGameRef();
        var xpNext = 0;
        try { if (Gref && typeof Gref.xpForNext === 'function') xpNext = num(Gref.xpForNext(Te, {}), 0); } catch (e) { xpNext = 0; }
        if (!(xpNext > 0)) xpNext = Math.round(60 * Math.pow(Math.max(1, Te), 2.4));
        var expXp = 0;
        try {
            if (Gref && typeof Gref.expCandyXp === 'function') expXp = num(Gref.expCandyXp(item), 0);
        } catch (e2) { expXp = 0; }
        if (!(expXp > 0)) expXp = item === 'exp-candy-xl' ? 250000 : 1000000;
        var n = Math.max(1, Math.round(K * xpNext * pay / expXp));
        return { item: item, n: n };
    }
    // 真实层生成器返回的队伍项（数组 [id, level, rank?] / 统一化对象）→ 敌方规格
    function recLayerSpecsFromTeam(node) {
        var out = [];
        var team = node && node.team;
        if (!Array.isArray(team)) return out;
        for (var i = 0; i < team.length; i++) {
            var e = team[i];
            if (!e) continue;
            var sp = null, lv = node.level, rk = node.rank || 0, sm = node.statMult || 1;
            if (Array.isArray(e)) {
                sp = recSpecies(e[0]);
                if (e[1] != null) lv = e[1];
                if (e[2] != null) rk = e[2];
            } else if (typeof e === 'object') {
                sp = e.sp || recSpecies(e.id != null ? e.id : e[0]);
                if (e.level != null) lv = e.level;
                if (e.rank != null) rk = e.rank;
                if (e.statMult != null) sm = e.statMult;
            }
            if (!sp) continue;
            out.push({ sp: sp, level: lv, rank: rk, statMult: sm });
        }
        return out;
    }

    // ---- 本地层数模拟：通用逐层运行器（糖果 / 对战塔 / 地下回退共用战斗单元口径）
    function recLayerBuildAllies(setup, picked, tier) {
        var out = [];
        for (var i = 0; i < picked.length; i++) out.push(recBuildAllyUnit(picked[i], i, setup, tier));
        return out;
    }
    function recLayerHealAll(hp, allies) {
        for (var i = 0; i < allies.length; i++) hp[i] = allies[i].maxHp;
    }
    function recLayerFinalHpPct(hp, allies) {
        var sum = 0, max = 0;
        for (var i = 0; i < allies.length; i++) {
            max += allies[i].maxHp;
            sum += Math.max(0, hp[i] || 0);
        }
        return max > 0 ? sum / max : 0;
    }

    // 糖果工厂本地层数模拟（真实 CandyRun 层生成器可用时逐层取真实队伍；否则同规则回退）
    function recCandyLayerSim(setup, picked, tier, save) {
        var o = setup.opts || {};
        var maxF = recClampInt(o.candyMaxFloor, 20, 500, 500);
        var cType = setup.candyTypeResolved || 'dragon';
        var typeIdx = recTypeIdx(cType); if (typeIdx < 0) typeIdx = 0;
        var CR = {};
        try { CR = (recCfgSrc().CANDY_RUN) || {}; } catch (e) { CR = {}; }
        var stepFloor = recClampInt(CR.STEP, 1, 100, 5);
        var campEvery = recClampInt(CR.CAMP, 1, 100, 5);
        var stepMs = REC_FC_UG.STEP_MS;
        var hasReal = false;
        try { hasReal = !!(sealMod && sealMod.CandyRun && typeof sealMod.CandyRun.floorOf === 'function'); } catch (e) { hasReal = false; }
        var startF = 1;
        try {
            var cy = save && save.candy;
            var todayKey = recDailyInfo(save).todayKey;
            if (cy && cy.run && cy.run.floor && (!cy.run.day || String(cy.run.day) === String(todayKey))) {
                startF = recClampInt(cy.run.floor, 1, maxF, 1);
            }
        } catch (e2) { /* ignore */ }
        var runs = REC_LAYER_RUNS;
        var seedBase = recFnv1a32('candy|' + cType + '|' + (o.candyDay || '') + '|' + (o.candyProgress || '') + '|' +
            picked.map(function (r) { return r.id + ':' + ((r.mon && r.mon.uid) || ''); }).join(',')) || 1;
        var allies = recLayerBuildAllies(setup, picked, tier);
        var seedList = [], timeList = [], turnList = [], hpList = [];
        var shareWaves = [];
        var dmgSum = allies.map(function () { return 0; });
        var xlTot = 0, bigTot = 0, rareTot = 0, realMiss = 0, battleFloors = 0;
        var manualProg = String(o.candyProgress || 'auto') !== 'auto';
        for (var run = 0; run < runs; run++) {
            var rnd = recParkMiller(((seedBase + run * 104729) >>> 0) || 1);
            var hp = allies.map(function (u) { return u.maxHp; });
            var dmg = allies.map(function () { return 0; });
            var floor = startF - 1, turns = 0, ms = 0;
            for (var f = startF; f <= maxF; f++) {
                var node = null;
                if (hasReal && !manualProg) {
                    try { node = recRealCandyFloor(f, setup, run); } catch (e3) { node = null; }
                    if (!node) realMiss++;
                }
                if (!node) {
                    node = recFallbackCandyFloor(f, setup, run, rnd);
                    if (node && node.kind === 'battle') node.approx = true;
                }
                if (node && node.kind === 'candy') {
                    // 无战斗节点：发放糖果（每 STEP 层）+ 营地满血（每 CAMP 层）
                    var rw = null;
                    try { rw = recRealCandyCandy(f, setup); } catch (e4) { rw = null; }
                    if (!rw) rw = recFallbackCandyReward(f);
                    if (rw) {
                        if (rw.item === 'exp-candy-xl') xlTot += rw.n;
                        else if (rw.item === 'exp-candy-big') bigTot += rw.n;
                    }
                    if (recCandyIsSB(f)) rareTot += recClampInt(CR.SB_N, 0, 999, 5);
                    if (campEvery > 0 && f % campEvery === 0) recLayerHealAll(hp, allies);
                    floor = f;
                    continue;
                }
                var specs = recLayerSpecsFromTeam(node);
                if (!specs.length) {
                    specs.push({ sp: recWinSynthSp([typeIdx], 480 + Math.min(80, Math.round(f * 0.4))), level: (node && node.level) || 100, rank: (node && node.rank) || 0, statMult: (node && node.statMult) || 1 });
                }
                var foes = specs.map(function (s) { return recBuildFoeUnit(s.sp, s.level, s); });
                if (run === 0 && shareWaves.length < 200) shareWaves.push(foes);
                var res = recBattleFight(allies, foes, rnd, { allyHp: hp, dmg: dmg });
                turns += res.turns;
                ms += res.turns * stepMs;
                battleFloors++;
                if (!res.win) break;
                hp = res.hp;
                floor = f;
                if (campEvery > 0 && f % campEvery === 0) recLayerHealAll(hp, allies);
            }
            seedList.push(floor);
            timeList.push(ms);
            turnList.push(turns);
            hpList.push(recLayerFinalHpPct(hp, allies));
            for (var di = 0; di < dmg.length; di++) dmgSum[di] += dmg[di] || 0;
        }
        var sorted = seedList.slice().sort(function (a, b) { return a - b; });
        var sumF = 0, sumT = 0, sumMs = 0, sumHp = 0;
        seedList.forEach(function (x) { sumF += x; });
        turnList.forEach(function (x) { sumT += x; });
        timeList.forEach(function (x) { sumMs += x; });
        hpList.forEach(function (x) { sumHp += x; });
        var totD = 0;
        dmgSum.forEach(function (x) { totD += x; });
        var shares = dmgSum.map(function (x) { return totD > 0 ? x / totD : 0; });
        var rotSharesC = recTeamShares(allies, shareWaves, ((seedBase ^ 0x2545f491) >>> 0) || 1, 3);
        if (rotSharesC.length) shares = rotSharesC;
        var wins = 0;
        seedList.forEach(function (x) { if (x >= maxF) wins++; });
        var source = (hasReal && !manualProg && realMiss === 0) ? 'game' : 'local';
        var note = '';
        if (manualProg) note = '进度池为手动指定：按所选图鉴上限本地生成对手（结果仅供参考）';
        else if (!hasReal) note = '未捕获到游戏 CandyRun 模块：已回退同规则本地层生成器（结果仅供参考）';
        else if (realMiss > 0) note = '部分楼层未取到 CandyRun.floorOf：已回退同规则本地层生成器（' + realMiss + ' 次）';
        return {
            source: source, pending: false, layerKind: 'candy',
            runs: runs, startFloor: startF, targetFloor: maxF,
            meanFloor: sumF / runs, q10: Math.floor(recLayerQuantile(sorted, 0.10)), q15: Math.floor(recLayerQuantile(sorted, 0.15)), q20: Math.floor(recLayerQuantile(sorted, 0.20)), q90: Math.floor(recLayerQuantile(sorted, 0.90)),
            minFloor: sorted[0], maxFloor: sorted[runs - 1],
            meanMs: sumMs / runs, avgHpPct: sumHp / runs, avgTurns: sumT / runs, shares: shares,
            p: (wins + 0.5) / (runs + 1), rawWin: wins / runs,
            rare: rareTot / runs, xl: xlTot / runs, big: bigTot / runs,
            fallbackNote: note
        };
    }

    // 对战塔本地层模拟（单层目标或冲层；真实 Tower.floorOf 优先，3 只敌队 + 等阶拆分）
    function recTowerLayerSim(setup, picked, tier, save) {
        var o = setup.opts || {};
        var isSingle = o.towerSub !== 'climb';
        var maxF = isSingle ? recClampInt(o.towerFloor, 1, 500, 250) : recClampInt(o.towerMaxFloor, 50, 500, 500);
        var startF = 1;
        if (isSingle) startF = maxF;
        else {
            try {
                var tw = save && save.tower;
                var weekKey = setup.towerWeekResolved || recTowerWeekKey();
                if (tw && tw.run && tw.run.floor && (!tw.run.week || String(tw.run.week) === String(weekKey))) {
                    startF = recClampInt(tw.run.floor, 1, maxF, 1);
                }
            } catch (e) { /* ignore */ }
        }
        var hasReal = false;
        try { hasReal = !!(sealMod && sealMod.Tower && typeof sealMod.Tower.floorOf === 'function'); } catch (e2) { hasReal = false; }
        var isRandWeek = o.towerWeek === 'random';
        var runs = isSingle ? Math.max(24, REC_SIM_RUNS) : REC_LAYER_RUNS;
        var stepMs = REC_FC_UG.STEP_MS;
        var seedBase = recFnv1a32('tower|' + startF + '|' + maxF + '|' + (setup.towerWeekResolved || '') + '|' +
            (setup.towerThemesResolved || []).join(',') + '|' +
            picked.map(function (r) { return r.id + ':' + ((r.mon && r.mon.uid) || ''); }).join(',')) || 1;
        var allies = recLayerBuildAllies(setup, picked, tier);
        var seedList = [], timeList = [], turnList = [], hpList = [];
        var shareWaves = [];
        var dmgSum = allies.map(function () { return 0; });
        var realMiss = 0;
        for (var run = 0; run < runs; run++) {
            var rnd = recParkMiller(((seedBase + run * 104729) >>> 0) || 1);
            var hp = allies.map(function (u) { return u.maxHp; });
            var dmg = allies.map(function () { return 0; });
            var floor = startF - 1, turns = 0, ms = 0;
            for (var f = startF; f <= maxF; f++) {
                var node = null;
                if (hasReal && !isRandWeek) {
                    try { node = recRealTowerFloor(f, setup); } catch (e3) { node = null; }
                    if (!node) realMiss++;
                }
                if (!node) node = recFallbackTowerFloor(f, setup, rnd);
                var specs = recLayerSpecsFromTeam(node);
                if (!specs.length) {
                    specs.push({ sp: recWinSynthSp([], 480 + Math.min(70, Math.round(f * 0.35))), level: (node && node.level) || 100, rank: 0, statMult: (node && node.statMult) || 1 });
                }
                var foes = specs.map(function (s) { return recBuildFoeUnit(s.sp, s.level, s); });
                if (run === 0 && shareWaves.length < 200) shareWaves.push(foes);
                var res = recBattleFight(allies, foes, rnd, { allyHp: hp, dmg: dmg });
                turns += res.turns;
                ms += res.turns * stepMs;
                if (!res.win) break;
                hp = res.hp;
                floor = f;
            }
            seedList.push(floor);
            timeList.push(ms);
            turnList.push(turns);
            hpList.push(recLayerFinalHpPct(hp, allies));
            for (var di = 0; di < dmg.length; di++) dmgSum[di] += dmg[di] || 0;
        }
        var sorted = seedList.slice().sort(function (a, b) { return a - b; });
        var sumF = 0, sumT = 0, sumMs = 0, sumHp = 0;
        seedList.forEach(function (x) { sumF += x; });
        turnList.forEach(function (x) { sumT += x; });
        timeList.forEach(function (x) { sumMs += x; });
        hpList.forEach(function (x) { sumHp += x; });
        var totD = 0;
        dmgSum.forEach(function (x) { totD += x; });
        var shares = dmgSum.map(function (x) { return totD > 0 ? x / totD : 0; });
        var rotSharesT = recTeamShares(allies, shareWaves, ((seedBase ^ 0x2545f491) >>> 0) || 1, 3);
        if (rotSharesT.length) shares = rotSharesT;
        var wins = 0;
        seedList.forEach(function (x) { if (x >= maxF) wins++; });
        var source = (hasReal && !isRandWeek && realMiss === 0) ? 'game' : 'local';
        var note = '';
        if (isRandWeek) note = '跨周随机均值：按自选主题属性本地生成对手（结果仅供参考）';
        else if (!hasReal) note = '未捕获到游戏 Tower 模块：已回退同规则本地层生成器（结果仅供参考）';
        else if (realMiss > 0) note = '部分楼层未取到 Tower.floorOf：已回退同规则本地层生成器（' + realMiss + ' 次）';
        return {
            source: source, pending: false, layerKind: isSingle ? 'tower_single' : 'tower',
            runs: runs, startFloor: startF, targetFloor: maxF,
            meanFloor: sumF / runs, q10: Math.floor(recLayerQuantile(sorted, 0.10)), q15: Math.floor(recLayerQuantile(sorted, 0.15)), q20: Math.floor(recLayerQuantile(sorted, 0.20)), q90: Math.floor(recLayerQuantile(sorted, 0.90)),
            minFloor: sorted[0], maxFloor: sorted[runs - 1],
            meanMs: sumMs / runs, avgHpPct: sumHp / runs, avgTurns: sumT / runs, shares: shares,
            p: (wins + 0.5) / (runs + 1), rawWin: wins / runs,
            fallbackNote: note
        };
    }

    // 地下通道本地回退模拟（同规则：LV0/STEP 等级曲线、FOE_RANKS/DEEP 强度、额外战斗、营地、守卫、
    // 不再设置 start+240 上限，按存档/目标层上限跑完）
    function recUgLocalSim(setup, picked, tier, save, start, maxFloor, rStart) {
        var UG = REC_FC_UG;
        var c = {};
        try { c = (recCfgSrc().UNDERGROUND) || {}; } catch (e) { c = {}; }
        var floorsCfg = recClampInt(c.FLOORS, 1, 100000, 1000) || 1000;
        var capFloor = Math.min(Math.max(start, maxFloor || floorsCfg), floorsCfg);
        var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo((setup.opts && setup.opts.ugTheme)) || REC_UG_THEMES[0])[0];
        var th = recUgSimTheme(thKey);
        var typeIdx = th.types.map(recTypeIdx).filter(function (x) { return x >= 0; });
        // 真实野生池（主题属性 + 已通关图鉴上限 + 非进化终阶与传说）与守卫池（神奥 387–493 最强 10 只）
        var pool = [];
        var guardPool = [];
        try { pool = recUgWildSpecies(thKey, save); guardPool = recUgGuardSpecies(thKey, save); } catch (ePool) { pool = []; guardPool = []; }
        if (!pool.length) pool = recFcSpeciesPool(typeIdx, 10);
        if (!guardPool.length) guardPool = pool.slice(0, 10);
        var stepMs = num(c.STEP_MS, UG.STEP_MS) || UG.STEP_MS;
        var floorExtra = num(c.FLOOR_EXTRA, UG.FLOOR_EXTRA);
        var lv0 = num(c.LV0, 30), lvStep = num(c.STEP, 0.7) || 0.7;
        var campP = num(c.CAMP, UG.CAMP);
        var guardEvery = recClampInt(c.GUARD_EVERY, 0, 1000, UG.GUARD_EVERY);
        var guardMult = num(c.GUARD_MULT, UG.GUARD_MULT) || UG.GUARD_MULT;
        var extra = c.EXTRA_FIGHTS || { FROM: 250, TO: 400, MAX: 2 };
        var wallBase = UG.WALL_MS;
        var wf = (c.WALL_FROM && typeof c.WALL_FROM === 'object') ? c.WALL_FROM : UG.WALL_FROM;
        Object.keys(wf).forEach(function (k) { if (start >= +k) wallBase = num(wf[k], wallBase); });
        var wallSlow = Array.isArray(c.WALL_SLOW) && c.WALL_SLOW.length >= 4 ? c.WALL_SLOW : UG.WALL_SLOW;
        var runs = REC_UG_SIM_RUNS;
        var seedBase = recFnv1a32('uglocal|' + thKey + '|' + start + '|' +
            picked.map(function (r) { return r.id + ':' + ((r.mon && r.mon.uid) || ''); }).join(',')) || 1;
        var allies = recLayerBuildAllies(setup, recUgMegaRows(picked, tier), tier);
        var seedList = [], timeList = [], turnList = [], hpList = [];
        var shareWaves = [];
        var dmgSum = allies.map(function () { return 0; });
        var shSum = 0, rareSum = 0;
        function wildSpec(f, rnd) {
            var lvl = Math.min(100, Math.round(lv0 + (f - 1) * lvStep));
            var sp = pool.length ? pool[Math.floor(rnd() * pool.length)] : recWinSynthSp(typeIdx, 430 + Math.min(120, (f - 1) * 45 / 100));
            return { sp: sp, level: lvl, rank: recFcUgRankAt(f, rnd), statMult: recUgStatMult(f) };
        }
        for (var run = 0; run < runs; run++) {
            var rnd = recParkMiller(((seedBase + run * 104729) >>> 0) || 1);
            var hp = allies.map(function (u) { return u.maxHp; });
            var dmg = allies.map(function () { return 0; });
            var floor = start - 1, turns = 0, ms = 0;
            for (var f = start; f <= capFloor; f++) {
                var alive = 0;
                for (var ai = 0; ai < hp.length; ai++) if (hp[ai] > 0) alive++;
                if (!alive) break;
                ms += wallBase * num(wallSlow[Math.max(0, Math.min(3, alive - 1))], 1) + stepMs * floorExtra;
                var dead = false;
                var fightSpecs = [wildSpec(f, rnd)];
                var sn = 0;
                if (extra && f > +extra.FROM) {
                    sn = num(extra.MAX, 2) * Math.min(1, (f - +extra.FROM) / Math.max(1, +extra.TO - +extra.FROM));
                    var nExtra = Math.floor(sn) + (rnd() < (sn % 1) ? 1 : 0);
                    for (var ex = 0; ex < nExtra; ex++) fightSpecs.push(wildSpec(f, rnd));
                }
                for (var fi = 0; fi < fightSpecs.length; fi++) {
                    var foes = [recBuildFoeUnit(fightSpecs[fi].sp, fightSpecs[fi].level, fightSpecs[fi])];
                    if (run === 0 && shareWaves.length < 260) shareWaves.push(foes);
                    var res = recBattleFight(allies, foes, rnd, { allyHp: hp, dmg: dmg });
                    turns += res.turns;
                    ms += res.turns * stepMs;
                    if (!res.win) { dead = true; break; }
                    hp = res.hp;
                }
                if (dead) break;
                // 随机营地（游戏 CAMP 概率，回满 HP）
                if (campP > 0 && rnd() < campP) recLayerHealAll(hp, allies);
                if (guardEvery && f % guardEvery === 0) {
                    // 守卫前营地（回满）+ 守卫（高 BST 物种，面板 ×GUARD_MULT）
                    recLayerHealAll(hp, allies);
                    var gLvl = Math.min(100, Math.round(lv0 + (f - 1) * lvStep));
                    var gSp = guardPool.length ? guardPool[Math.floor(rnd() * guardPool.length)] : (pool.length ? pool[0] : recWinSynthSp(typeIdx, 520));
                    var gSpec = { sp: gSp, level: gLvl, rank: recFcUgRankAt(f, rnd), statMult: recUgStatMult(f) * guardMult };
                    var gFoe = [recBuildFoeUnit(gSp, gLvl, gSpec)];
                    if (run === 0 && shareWaves.length < 260) shareWaves.push(gFoe);
                    var gRes = recBattleFight(allies, gFoe, rnd, { allyHp: hp, dmg: dmg });
                    turns += gRes.turns;
                    ms += gRes.turns * stepMs;
                    if (!gRes.win) break;
                    hp = gRes.hp;
                }
                floor = f;
            }
            var lt = recFcUgLoot(start, Math.max(start - 1, floor));
            shSum += lt.shards; rareSum += lt.rare;
            seedList.push(floor);
            timeList.push(ms);
            turnList.push(turns);
            hpList.push(recLayerFinalHpPct(hp, allies));
            for (var di = 0; di < dmg.length; di++) dmgSum[di] += dmg[di] || 0;
        }
        var sorted = seedList.slice().sort(function (a, b) { return a - b; });
        var sumF = 0, sumT = 0, sumMs = 0, sumHp = 0;
        seedList.forEach(function (x) { sumF += x; });
        turnList.forEach(function (x) { sumT += x; });
        timeList.forEach(function (x) { sumMs += x; });
        hpList.forEach(function (x) { sumHp += x; });
        var totD = 0;
        dmgSum.forEach(function (x) { totD += x; });
        var shares = dmgSum.map(function (x) { return totD > 0 ? x / totD : 0; });
        var rotSharesU = recTeamShares(allies, shareWaves, ((seedBase ^ 0x2545f491) >>> 0) || 1, 3);
        if (rotSharesU.length) shares = rotSharesU;
        var wins = 0;
        seedList.forEach(function (x) { if (x >= capFloor) wins++; });
        return {
            source: 'local', pending: false, layerKind: 'underground',
            runs: runs, startFloor: start, targetFloor: capFloor,
            requestedStart: rStart ? rStart.requested : null, startAdjusted: !!(rStart && rStart.adjusted),
            unlockedStarts: rStart ? rStart.unlocked : [1],
            meanFloor: sumF / runs, q10: Math.floor(recLayerQuantile(sorted, 0.10)), q15: Math.floor(recLayerQuantile(sorted, 0.15)), q20: Math.floor(recLayerQuantile(sorted, 0.20)), q90: Math.floor(recLayerQuantile(sorted, 0.90)),
            minFloor: sorted[0], maxFloor: sorted[runs - 1],
            meanMs: sumMs / runs, avgHpPct: sumHp / runs, avgTurns: sumT / runs, shares: shares,
            shards: shSum / runs, rare: rareSum / runs, lostGuard: 0,
            p: (wins + 0.5) / (runs + 1), rawWin: wins / runs,
            fallbackNote: ''
        };
    }

    // 真实 Underground.simulate 不返回各成员伤害：按同主题/同层段抽样敌人做全队轮换输出占比估算
    function recUgRealShares(setup, picked, tier, start, endFloor) {
        var UG = REC_FC_UG;
        var c = {};
        try { c = (recCfgSrc().UNDERGROUND) || {}; } catch (e) { c = {}; }
        var floorsCfg = recClampInt(c.FLOORS, 1, 100000, 1000) || 1000;
        var end = Math.min(floorsCfg, Math.max(start, Math.floor(num(endFloor, start + 30))));
        var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo(setup.opts && setup.opts.ugTheme) || REC_UG_THEMES[0])[0];
        var th = recUgSimTheme(thKey);
        var typeIdx = th.types.map(recTypeIdx).filter(function (x) { return x >= 0; });
        var pool = [], guardPool = [];
        try { pool = recUgWildSpecies(thKey, null); guardPool = recUgGuardSpecies(thKey, null); } catch (ePool) { pool = []; guardPool = []; }
        if (!pool.length) pool = recFcSpeciesPool(typeIdx, 10);
        if (!guardPool.length) guardPool = pool.slice(0, 10);
        var lv0 = num(c.LV0, 30), lvStep = num(c.STEP, 0.7) || 0.7;
        var guardEvery = recClampInt(c.GUARD_EVERY, 0, 1000, UG.GUARD_EVERY);
        var guardMult = num(c.GUARD_MULT, UG.GUARD_MULT) || UG.GUARD_MULT;
        var rnd = recParkMiller((recFnv1a32('ugshare|' + thKey + '|' + start + '|' + end) >>> 0) || 1);
        var span = Math.max(1, end - start + 1);
        var nS = Math.min(span, 36);
        var waves = [];
        for (var i = 0; i < nS; i++) {
            var f = start + Math.floor(i * Math.max(0, span - 1) / Math.max(1, nS - 1));
            var lvl = Math.min(100, Math.round(lv0 + (f - 1) * lvStep));
            var sp = pool.length ? pool[Math.floor(rnd() * pool.length)] : recWinSynthSp(typeIdx, 430 + Math.min(120, (f - 1) * 45 / 100));
            var spec = { sp: sp, level: lvl, rank: recFcUgRankAt(f, rnd), statMult: recUgStatMult(f) };
            waves.push([recBuildFoeUnit(sp, lvl, spec)]);
            if (guardEvery && f % guardEvery === 0) {
                var gSp = guardPool.length ? guardPool[Math.floor(rnd() * guardPool.length)] : (pool.length ? pool[0] : recWinSynthSp(typeIdx, 520));
                var gSpec = { sp: gSp, level: lvl, rank: recFcUgRankAt(f, rnd), statMult: recUgStatMult(f) * guardMult };
                waves.push([recBuildFoeUnit(gSp, lvl, gSpec)]);
            }
        }
        var allies = recLayerBuildAllies(setup, recUgMegaRows(picked, tier), tier);
        var shares = recTeamShares(allies, waves, (recFnv1a32('ugshareout|' + thKey + '|' + start) >>> 0) || 1, 3);
        return shares.length ? shares : allies.map(function () { return 0; });
    }

    // ----------------------------------------------------------------
    // 地下通道推荐阵容实测择优（游戏真实引擎 Underground.simulate，异步；按阵容签名 + 当前种子序号缓存）
    //   · 稳定强度优先：固定种子 pcugteam-0/1/2 的均值做坐标下降 —— 强队不会因为某颗真实种子手气差被换掉
    //   · 同强度比手气：稳定层数与最优相差 ≤ max(2 层, 1%) 的阵容里，再按当前出发真实种子挑可达层数最高者
    //   · 真实种子由云端 underSeed 按 (under.n, 主题|起点|队伍uid) 决定；每次出发 under.n +1，同队下一场结果也会变
    //   · 云端种子不可用 → 只按稳定强度，沿用 ≥+8% 且 ≥+8 层阈值
    //   · 候选池：评分前 N + 所有已持有超级石的可 Mega 成员（保证 M 形态核心能进入评估）
    //   · 仅当捕获到真实 DEX/引擎时启用；不改变同步接口与离线回退
    // ----------------------------------------------------------------
    var recUgPickStore = {};
    var REC_UG_PICK_STORE_MAX = 16;
    var REC_UG_PICK_POOL = 7;
    var REC_UG_PICK_SEEDS = ['pcugteam-0', 'pcugteam-1', 'pcugteam-2'];
    var REC_UG_PICK_LUCK_TOL = 2;
    function recUgPickKey(setup, rows, tier, save) {
        try {
            var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo(setup.opts && setup.opts.ugTheme) || REC_UG_THEMES[0])[0];
            var start = recUgResolveStart(save, setup).start;
            var parts = [];
            for (var i = 0; i < rows.length; i++) {
                var r = rows[i], m = (r && r.mon) || {};
                if (!r || !r.eligible || !r.sp) continue;
                parts.push([
                    r.id, m.uid != null ? String(m.uid) : '', m.level, m.rank, m.shiny ? 1 : 0,
                    m.taste ? JSON.stringify(m.taste) : '', Array.isArray(m.ban) ? m.ban.join(',') : '',
                    r.mega && r.mega.owned ? 1 : 0,
                    r.mega && r.mega.ready ? 1 : 0,
                    r.isMegaForm ? 1 : 0,
                    r.mega && r.mega.keys ? r.mega.keys.join(',') : '',
                    r.megaOff ? 1 : 0, r.isLegend ? 1 : 0
                ]);
            }
            parts.sort(function (a, b) { return String(a[0] + '|' + a[1]).localeCompare(String(b[0] + '|' + b[1])); });
            return JSON.stringify([
                'ugpick-v3', thKey, start, recUgUnderN(save), tier || 'luxury',
                setup.allowLvUp ? 1 : 0, setup.allowRankUp ? 1 : 0, setup.capLevel || 100,
                setup.maxLegends, setup.maxMegas, setup.teamSize, parts
            ]);
        } catch (e) { return ''; }
    }
    function recUgPickCloneRow(r) {
        return {
            id: r.id, name: r.name, sp: r.sp, mon: r.mon, mega: r.mega, megaOff: r.megaOff,
            isLegend: r.isLegend, isMegaForm: !!r.isMegaForm, megaBaseId: r.megaBaseId || 0,
            score: r.score, megaScore: r.megaScore, bst: r.bst,
            types: r.types, eligible: r.eligible, megaPick: false
        };
    }
    function recUgPickSetMega(list, megaCap) {
        list.forEach(function (r) { r.megaPick = false; });
        var n = 0;
        if (megaCap === 0) return n;
        // 已是 Mega 形态的成员固定占 1 个超级进化名额
        list.forEach(function (r) { if (r.isMegaForm) { r.megaPick = true; n++; } });
        var cand = list.filter(function (r) { return !r.isMegaForm && r.mega && r.mega.stones.length > 0 && r.mega.ready && !r.megaOff; }).sort(function (a, b) {
            return (Number(b.mega.owned) - Number(a.mega.owned)) || ((b.megaScore || b.score) - (a.megaScore || a.score));
        });
        for (var i = 0; i < cand.length; i++) {
            if (megaCap >= 0 && n >= megaCap) break;
            cand[i].megaPick = true;
            n++;
        }
        return n;
    }
    function recUgPickRowKey(r) {
        var m = (r && r.mon) || {};
        return (m.uid != null ? String(m.uid) : '') + ':' + (r && r.id);
    }
    function recUgPickHas(list, row) {
        var k = recUgPickRowKey(row);
        for (var i = 0; i < list.length; i++) if (recUgPickRowKey(list[i]) === k) return true;
        return false;
    }
    function recUgPickConstraintOk(list, cap, megaCap, setup, targetSize) {
        if (!Array.isArray(list) || !list.length) return false;
        if (targetSize && list.length > targetSize) return false;
        var ids = {}, uids = {}, legendN = 0, megaN = 0;
        for (var i = 0; i < list.length; i++) {
            var r = list[i], m = (r && r.mon) || {};
            if (!r || !r.sp) return false;
            if (ids[r.id]) return false;
            ids[r.id] = 1;
            if (m.uid != null) {
                if (uids[String(m.uid)]) return false;
                uids[String(m.uid)] = 1;
            }
            if (r.isLegend) legendN++;
            if (r.isMegaForm) megaN++;
            for (var j = 0; j < list.length; j++) {
                if (j !== i && list[j] && recTeamApart(r.id, list[j].id)) return false;
            }
        }
        if (cap >= 0 && legendN > cap) return false;
        if (setup && setup.maxLegends >= 0 && legendN > setup.maxLegends) return false;
        var mcap = (typeof megaCap === 'number') ? megaCap : (setup ? setup.maxMegas : -1);
        if (mcap === 0 && megaN > 0) return false;
        if (mcap > 0 && megaN > mcap) return false;
        return true;
    }
    function recUgPickPool(rows, picked, setup, tier, megaCap) {
        var elig = rows.filter(function (r) {
            return r && r.eligible && r.sp && r.mon && r.mon.uid != null;
        }).sort(function (a, b) {
            return (b.score - a.score) || ((b.bst || 0) - (a.bst || 0)) || (a.id - b.id);
        });
        var pool = elig.slice(0, REC_UG_PICK_POOL);
        function has(r) {
            var k = recUgPickRowKey(r);
            for (var i = 0; i < pool.length; i++) if (recUgPickRowKey(pool[i]) === k) return true;
            return false;
        }
        // 已是 Mega 形态 / 持有未消耗超级石的可 Mega 成员优先进入候选（参考站推荐常见 M 形态核心）
        if (megaCap !== 0 && tier !== 'f2p') {
            var megas = elig.filter(function (r) {
                return !has(r) && (r.isMegaForm || (r.mega && r.mega.ready && r.mega.stones && r.mega.stones.length && !r.megaOff));
            });
            for (var i = 0; i < megas.length && pool.length < REC_UG_PICK_POOL + 4; i++) pool.push(megas[i]);
        }
        (picked || []).forEach(function (r) { if (r && r.eligible && !has(r)) pool.push(r); });
        return pool;
    }
    function recUgPickEval(trials, themeObj, start, setup, tier, seed) {
        return new Promise(function (resolve) {
            var mons = null;
            try { mons = recUgSimMons(setup, trials, tier); } catch (e) { mons = null; }
            if (!mons) { resolve(null); return; }
            var U = null;
            try { U = sealMod && sealMod.Underground; } catch (e1) { U = null; }
            if (!U || typeof U.simulate !== 'function') { resolve(null); return; }
            var p = null;
            try { p = U.simulate(mons, themeObj, start, seed); } catch (e2) { resolve(null); return; }
            if (!p || typeof p.then !== 'function') { resolve(null); return; }
            p.then(function (res) {
                if (!res || typeof res !== 'object') { resolve(null); return; }
                resolve(Math.max(0, Math.floor(num(res.floors, 0))));
            }, function () { resolve(null); });
        });
    }
    function recUgPickFinish() {
        try {
            if (typeof renderTeam === 'function') { renderTeam(); return; }
        } catch (e) { /* ignore */ }
        try {
            if (recEmbed.open && recEmbed.ui && recLastView && recLastView.setup && recLastView.setup.modeKey === 'underground') recEmbedRender();
        } catch (e2) { /* ignore */ }
    }
    function recUgPickKick(setup, rows, basePicked, tier, save, key, cap, megaCap) {
        var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo(setup.opts && setup.opts.ugTheme) || REC_UG_THEMES[0])[0];
        var start = recUgResolveStart(save, setup).start;
        var themeObj = recUgSimTheme(thKey);
        var pool = recUgPickPool(rows, basePicked, setup, tier, megaCap);
        if (pool.length < 2) return;
        var store = recUgPickStore[key] = {
            state: 'run', best: null, evals: 0, score: 0, startedAt: Date.now(), dead: false, real: false,
            robust: null, baseRobust: null, baseScore: 0,
            total: Math.max(1, (1 + basePicked.length * pool.length) * REC_UG_PICK_SEEDS.length + 7)
        };
        var baseKeys = {};
        basePicked.forEach(function (r) { baseKeys[recUgPickRowKey(r)] = 1; });
        var hasAlt = false;
        for (var ai = 0; ai < pool.length; ai++) if (!baseKeys[recUgPickRowKey(pool[ai])]) { hasAlt = true; break; }
        if (!hasAlt) { store.state = 'done'; store.best = null; return; }
        // 清理最旧缓存（停止其后台循环）
        var ks = Object.keys(recUgPickStore);
        if (ks.length > REC_UG_PICK_STORE_MAX) {
            ks.sort(function (a, b) { return (recUgPickStore[a].startedAt || 0) - (recUgPickStore[b].startedAt || 0); });
            for (var ki = 0; ki < ks.length - REC_UG_PICK_STORE_MAX; ki++) {
                if (ks[ki] === key) continue;
                try { recUgPickStore[ks[ki]].dead = true; } catch (e0) { /* ignore */ }
                delete recUgPickStore[ks[ki]];
            }
        }
        (async function () {
            try {
                var baseTrial = basePicked.map(recUgPickCloneRow);
                recUgPickSetMega(baseTrial, megaCap);
                var listKey = function (list) {
                    return list.map(recUgPickRowKey).sort().join('|');
                };
                var evalAt = async function (list, seed) {
                    if (store.dead || store.state !== 'run') return -1;
                    var fl = await recUgPickEval(list, themeObj, start, setup, tier, seed);
                    if (store.dead || store.state !== 'run') return -1;
                    store.evals++;
                    if (fl == null) return -1;
                    await new Promise(function (r) { setTimeout(r, 0); });
                    return fl;
                };
                // 稳定强度：多个固定种子的平均可达层数（与 under.n / 真实种子无关，只反映队伍强度）
                var evalRobust = async function (list) {
                    var sum = 0, cnt = 0;
                    for (var si = 0; si < REC_UG_PICK_SEEDS.length; si++) {
                        var fl = await evalAt(list, REC_UG_PICK_SEEDS[si]);
                        if (fl == null || fl < 0) continue;
                        sum += fl; cnt++;
                    }
                    return cnt ? sum / cnt : -1;
                };
                // 当前出发真实种子：云端 underSeed 按 (under.n, 主题|起点|队伍uid) 决定；每次出发 under.n +1
                var evalReal = async function (list) {
                    if (store.dead || store.state !== 'run') return -1;
                    var sd = await recUgRealSeedFor(thKey, start, list, save);
                    if (store.dead || store.state !== 'run') return -1;
                    if (!sd) return -1;
                    return await evalAt(list, sd.seed);
                };
                var baseRob = await evalRobust(baseTrial);
                if (baseRob < 0) { store.state = 'fail'; return; }
                store.baseRobust = baseRob;
                var teams = {};
                var baseKey = listKey(baseTrial);
                teams[baseKey] = { key: baseKey, list: baseTrial, rob: baseRob, isBase: true };
                var bestList = baseTrial, bestRob = baseRob;
                // 逐位替换（坐标下降）：目标 = 稳定强度
                for (var slot = 0; slot < bestList.length; slot++) {
                    for (var pi = 0; pi < pool.length; pi++) {
                        if (store.dead || store.state !== 'run') return;
                        var cand = pool[pi];
                        if (recUgPickHas(bestList, cand)) continue;
                        var trial = bestList.map(recUgPickCloneRow);
                        trial[slot] = recUgPickCloneRow(cand);
                        if (!recUgPickConstraintOk(trial, cap, megaCap, setup, 0)) continue;
                        recUgPickSetMega(trial, megaCap);
                        var tk = listKey(trial);
                        if (teams[tk]) continue;
                        var rb = await evalRobust(trial);
                        if (rb < 0) continue;
                        teams[tk] = { key: tk, list: trial, rob: rb, isBase: false };
                        if (rb > bestRob + 1e-9) { bestRob = rb; bestList = trial; }
                    }
                }
                // 短名单：稳定强度不低于 max(初选, 最优 - 容差) 的阵容（初选必参与比较）
                var tol = Math.max(REC_UG_PICK_LUCK_TOL, bestRob * 0.01);
                var floorRob = Math.max(baseRob, bestRob - tol);
                var shortlist = [];
                Object.keys(teams).forEach(function (k) {
                    var t = teams[k];
                    if (t.rob >= floorRob - 1e-9) shortlist.push(t);
                });
                shortlist.sort(function (a, b) {
                    return (b.rob - a.rob) || ((a.isBase ? 1 : 0) - (b.isBase ? 1 : 0));
                });
                if (shortlist.length > 6) shortlist = shortlist.slice(0, 6);
                var baseIn = false;
                for (var sb = 0; sb < shortlist.length; sb++) if (shortlist[sb].isBase) { baseIn = true; break; }
                if (!baseIn) shortlist.push(teams[baseKey]);
                // 短名单内按当前真实种子挑手气最顺的（真实层数相同再比稳定强度）
                var anyReal = false;
                var pick = null;
                for (var fi = 0; fi < shortlist.length; fi++) {
                    if (store.dead || store.state !== 'run') return;
                    var ent = shortlist[fi];
                    var rr = await evalReal(ent.list);
                    if (rr < 0) continue;
                    anyReal = true;
                    ent.real = rr;
                    if (!pick || rr > pick.real + 1e-9 || (Math.abs(rr - pick.real) <= 1e-9 && ent.rob > pick.rob + 1e-9)) pick = ent;
                }
                var baseEnt = teams[baseKey];
                if (anyReal) {
                    store.real = true;
                    if (!pick) pick = baseEnt;
                    store.score = pick.real;
                    store.baseScore = (baseEnt.real != null) ? baseEnt.real : baseRob;
                    if (!pick.isBase && pick.rob >= baseRob - 1e-9) {
                        store.best = pick.list.map(function (r) {
                            return { uid: (r.mon && r.mon.uid != null) ? String(r.mon.uid) : '', id: r.id };
                        });
                        store.robust = pick.rob;
                    } else {
                        store.best = null;
                        store.robust = baseRob;
                    }
                } else {
                    // 云端种子不可用：只按稳定强度替换，沿用 ≥+8% 且 ≥+8 层阈值
                    store.real = false;
                    var topEnt = baseEnt;
                    Object.keys(teams).forEach(function (k) {
                        var t = teams[k];
                        if (t.isBase) return;
                        if (t.rob > topEnt.rob + 1e-9) topEnt = t;
                    });
                    var better = !topEnt.isBase && topEnt.rob >= baseRob * 1.08 && topEnt.rob >= baseRob + 8;
                    if (better) {
                        store.best = topEnt.list.map(function (r) {
                            return { uid: (r.mon && r.mon.uid != null) ? String(r.mon.uid) : '', id: r.id };
                        });
                        store.score = topEnt.rob;
                        store.robust = topEnt.rob;
                    } else {
                        store.best = null;
                        store.score = baseRob;
                        store.robust = baseRob;
                    }
                    store.baseScore = baseRob;
                }
                store.state = 'done';
            } catch (eKick) {
                try { store.state = 'fail'; } catch (eS) { /* ignore */ }
            } finally {
                try { if (store.state === 'done' && !store.dead) recUgPickFinish(); } catch (eFin) { /* ignore */ }
            }
        })();
    }
    function recUgPickHandle(setup, rows, picked, tier, save) {
        var cap = setup.maxLegends, megaCap = setup.maxMegas;
        var key = recUgPickKey(setup, rows, tier, save);
        if (!key) return null;
        var store = recUgPickStore[key];
        if (store && store.state === 'done' && store.best && store.best.length) {
            var list = [], seen = {};
            for (var i = 0; i < store.best.length; i++) {
                var b = store.best[i], hit = null;
                for (var j = 0; j < rows.length; j++) {
                    var r = rows[j], m = (r && r.mon) || {};
                    if (!r || !r.eligible || !r.sp) continue;
                    if (r.id === b.id && String(m.uid != null ? m.uid : '') === String(b.uid || '')) { hit = r; break; }
                }
                if (!hit) return null;
                var hk = recUgPickRowKey(hit);
                if (seen[hk]) return null;
                seen[hk] = 1;
                list.push(hit);
            }
            if (list.length === picked.length && recUgPickConstraintOk(list, cap, megaCap, setup, 0)) return { picked: list };
            return null;
        }
        if (!store) {
            if (!recUgDexAvailable()) return null;
            var U = null;
            try { U = sealMod && sealMod.Underground; } catch (eU) { U = null; }
            if (!U || typeof U.simulate !== 'function') return null;
            try { recUgPickKick(setup, rows, picked, tier, save, key, cap, megaCap); } catch (eK) { /* ignore */ }
        }
        return null;
    }
    function recUgPickStatus(setup, rows, tier, save) {
        try {
            var key = recUgPickKey(setup, rows || [], tier, save);
            var st = key ? recUgPickStore[key] : null;
            if (!st) return null;
            return {
                state: st.state, evals: st.evals || 0, score: st.score || 0,
                robust: (st.robust != null && isFinite(st.robust)) ? st.robust : null,
                baseRobust: (st.baseRobust != null && isFinite(st.baseRobust)) ? st.baseRobust : null,
                total: st.total || 0,
                refined: !!(st.best && st.best.length)
            };
        } catch (e) { return null; }
    }

    // 层数模式统一预测入口：糖果 / 对战塔 / 地下通道（返回 recWinPredict 与 recForecast 共用）
    function recLayerPredict(setup, picked, tier, save, modeKey, sync) {
        if (!setup || !picked || !picked.length) return null;
        if (modeKey === 'underground') {
            var rStart = recUgResolveStart(save, setup);
            var start = rStart.start;
            var maxFloor = recClampInt(setup.opts && setup.opts.ugMax, 50, 1000, 1000);
            if (maxFloor < start) maxFloor = Math.min(1000, start);
            var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo(setup.opts && setup.opts.ugTheme) || REC_UG_THEMES[0])[0];
            // 该编队位已出发：显示本次远征的真实结果（slot.res），绝不再按下一场种子/剩余队伍重算
            var occSlotN = recClampInt(setup.ugResolved && setup.ugResolved.slot, 1, 4, 1);
            var occSlot = recUgSlotOf(save, occSlotN - 1);
            var occAct = occSlot ? recUgSlotActual(occSlot) : null;
            if (occAct) {
                var occMax = Math.max(occAct.from, maxFloor);
                return {
                    source: 'game', pending: false, layerKind: 'underground', occupied: true, actual: true,
                    runs: 1, startFloor: occAct.from, targetFloor: occMax,
                    requestedStart: rStart.requested, startAdjusted: rStart.adjusted, unlockedStarts: rStart.unlocked,
                    exact: true, seedKind: 'slot', seedN: null,
                    meanFloor: occAct.floor, q10: occAct.floor, q15: occAct.floor, q20: occAct.floor, q90: occAct.floor,
                    minFloor: occAct.floor, maxFloor: occAct.floor,
                    meanMs: occAct.ms, avgHpPct: 0, avgTurns: 0, shares: null,
                    shards: occAct.shards, rare: occAct.rare, lostGuard: 0,
                    p: occAct.floor >= occMax ? 1 : 0, rawWin: occAct.floor >= occMax ? 1 : 0,
                    fallbackNote: ''
                };
            }
            var store = recUgRealSim(setup, picked, thKey, start, tier, save);
            if (store && store.state === 'run') {
                return {
                    pending: true, done: (store.results || []).length, runs: store.planned || REC_UG_SIM_RUNS,
                    phase: store.phase || 'sim',
                    source: 'game', layerKind: 'underground', startFloor: start, targetFloor: maxFloor,
                    requestedStart: rStart.requested, startAdjusted: rStart.adjusted, unlockedStarts: rStart.unlocked
                };
            }
            var sumReal = recUgSimSummary(store);
            if (sumReal) {
                var wins = 0;
                (sumReal.floors || []).forEach(function (fl) { if (fl >= maxFloor) wins++; });
                var isExact = !!sumReal.exact;
                return {
                    source: 'game', pending: false, layerKind: 'underground',
                    runs: sumReal.runs, startFloor: start, targetFloor: maxFloor,
                    requestedStart: rStart.requested, startAdjusted: rStart.adjusted, unlockedStarts: rStart.unlocked,
                    exact: isExact, seedKind: sumReal.seedKind, seedN: sumReal.seedN,
                    meanFloor: sumReal.meanFloor, q10: sumReal.q10, q15: sumReal.q15, q20: sumReal.q20, q90: sumReal.q90,
                    minFloor: sumReal.minFloor, maxFloor: sumReal.maxFloor,
                    meanMs: sumReal.meanMs, avgHpPct: sumReal.avgHpPct, avgTurns: sumReal.avgTurns,
                    shares: recUgRealShares(setup, picked, tier, start, sumReal.meanFloor || maxFloor),
                    shards: sumReal.shards, rare: sumReal.rare, lostGuard: sumReal.lostGuard,
                    // 真实种子 1 局是确定结果：达成 100% / 未达成 0%，不能套 (wins+0.5)/(runs+1) 变成恒 25%/75%
                    p: isExact ? (wins ? 1 : 0) : ((wins + 0.5) / (sumReal.runs + 1)),
                    rawWin: sumReal.runs ? (wins / sumReal.runs) : 0,
                    fallbackNote: ''
                };
            }
            var loc = recUgLocalSim(setup, picked, tier, save, start, maxFloor, rStart);
            var reason = (store && store.state === 'fail')
                ? '游戏真实引擎 Underground.simulate 模拟失败（已自动重试）'
                : '未捕获到游戏 Underground.simulate 引擎';
            loc.fallbackNote = reason + '：已回退本地同规则近似模型（结果仅供参考，不写入缓存）';
            return loc;
        }
        if (modeKey === 'candy') return recCandyLayerSim(setup, picked, tier, save);
        if (modeKey === 'tower') return recTowerLayerSim(setup, picked, tier, save);
        return null;
    }

    // 预测结果缓存键（包含目标 / 选项 / 存档状态 / 阵容禁用招式与口味等全部维度）
    function recFcCacheKey(mk, setup, plan, tier, save) {
        try {
            var o = setup.opts || {};
            var pickedKey = (plan.picked || []).map(function (r) {
                var m = (r && r.mon) || {};
                return [
                    r && r.id, m.uid, m.level, m.rank, m.shiny ? 1 : 0,
                    m.taste ? JSON.stringify(m.taste) : '',
                    Array.isArray(m.ban) ? m.ban.join(',') : '',
                    r && r.megaPick ? 1 : 0,
                    r && r.mega && r.mega.owned ? 1 : 0,
                    r && r.mega && r.mega.stones ? r.mega.stones.join(',') : ''
                ];
            });
            var T = setup.target || {};
            var saveKey = null;
            if (save) {
                var under = save.under || {};
                var usedKeys = (under.used && typeof under.used === 'object') ? Object.keys(under.used).filter(function (k) { return under.used[k]; }).join(',') : '';
                var slotTeams = Array.isArray(under.slots) ? under.slots.map(function (sl) {
                    if (!sl) return '';
                    return [sl.bay, sl.theme, (Array.isArray(sl.team) ? sl.team : []).join('+'), (Array.isArray(sl.mons) ? sl.mons.map(function (x) { return x && x.uid; }).join('+') : '')].join(':');
                }).join('|') : '';
                var cy = save.candy || {};
                var tw = save.tower || {};
                var adv = save.adv || {};
                var wb = save.wb || {};
                saveKey = [
                    under.best || 0, under.n != null ? under.n : 0, usedKeys, slotTeams, under.next ? JSON.stringify(under.next) : '',
                    cy.best || 0, (cy.run && [cy.run.day, cy.run.floor].join(':')), cy.last ? [cy.last.day, cy.last.floor].join(':') : '',
                    (tw.run && [tw.run.week, tw.run.floor].join(':')), JSON.stringify(tw.best || ''),
                    adv.chapter, adv.unlocked, adv.region || (adv.league && adv.league.reg) || '', (adv.badges || []).join(','),
                    JSON.stringify(wb.fight || wb.ed || wb.n || ''), wb.boost ? JSON.stringify(wb.boost) : '', wb.day != null ? wb.day : ''
                ];
            }
            return JSON.stringify([
                mk, tier, setup.allowRankUp ? 1 : 0, setup.allowLvUp ? 1 : 0, setup.strategy,
                setup.capLevel || 100, setup.chapterIdx, setup.chapterFollow ? 1 : 0,
                T.name || '', T.level != null ? T.level : '', (T.bossIds || []).join(','), (T.types || []).join(','),
                [
                    o.gauntletKind, o.gauntletRegion, o.leagueRegion, o.leagueTier,
                    o.legendKey, o.legendEliteKey, o.legendEliteTier,
                    o.raidSub, o.raidType, o.raidBoss,
                    o.megaSub, o.megaZoneKey, o.megaTier, o.megaChapterKey,
                    o.candyType, o.candyProgress, o.candyDay, o.candyMaxFloor,
                    o.towerSub, o.towerFloor, o.towerTheme1, o.towerTheme2, o.towerWeek, o.towerMaxFloor,
                    o.ugSlot, o.ugTheme, o.ugStart, o.ugMax, o.ugNight ? 1 : 0, o.ugArceus ? 1 : 0,
                    o.blocBoss, o.blocTaste, o.wbDay,
                    o.progRegion, o.progStarter, o.progStyle, o.progDepth, o.progPost ? 1 : 0
                ],
                [
                    setup.candyTypeResolved, setup.candyProgressResolved,
                    (setup.towerThemesResolved || []).join(','), setup.towerWeekResolved,
                    setup.ugResolved ? [setup.ugResolved.slot, setup.ugResolved.themeKey].join(':') : '',
                    setup.megaResolved ? [setup.megaResolved.key, setup.megaResolved.tier, setup.megaResolved.bossId].join(':') : '',
                    setup.blocResolved ? [setup.blocResolved.bossId, setup.blocResolved.taste].join(':') : '',
                    setup.leagueRegionResolved, setup.gauntletRegionResolved
                ],
                pickedKey, saveKey
            ]);
        } catch (e) { return ''; }
    }

    function recForecast(setup, plan, tier, save, modeKey, winIn) {
        if (!setup || !plan) return null;
        var mk = modeKey || setup.modeKey;
        var picked = plan.picked || [];
        var st = setup.opts || {};
        var ugOccN = 0, ugOccAct = null;
        if (mk === 'underground') {
            ugOccN = recClampInt(setup.ugResolved && setup.ugResolved.slot, 1, 4, 1);
            var ugOccSlot = recUgSlotOf(save, ugOccN - 1);
            if (ugOccSlot) ugOccAct = recUgSlotActual(ugOccSlot);
        }
        var ck = ugOccAct ? '' : recFcCacheKey(mk, setup, plan, tier, save);
        if (mk !== 'world_boss' && ck && recFcCache[ck]) return recFcCache[ck];
        var win = winIn || (ugOccAct ? {} : (recWinPredict(setup, plan, tier, save) || {}));
        var fc = { modeKey: mk, kind: 'win', win: win, hidePred: false, title: '', metricsHtml: '', noteHtml: '', noteClass: '', predLabel: '', predPct: '', predFill: 0 };
        function sep() { return '<span class="rm-sep">·</span>'; }
        var teamSize = (setup.mode && setup.mode.teamSize) || picked.length || 1;
        var recTag = ' · 推荐 ' + picked.length + '/' + teamSize + ' 只';
        function fallbackHtml(layer) {
            return (layer && layer.fallbackNote) ? '<div class="rec-formula">⚠ ' + hEsc(layer.fallbackNote) + '</div>' : '';
        }

        // 该编队位已出发：直接展示本次远征结果（slot.res），不再预测「下一场」造成 249→329 之类的跳变
        if (mk === 'underground' && ugOccAct) {
            var occEx = recUgExcluded(save);
            var occSlotZh = ['第一队', '第二队', '第三队', '第四队'][ugOccN - 1] || ('队伍' + ugOccN);
            var occTh = recUgThemeInfo(ugOccAct.theme) || recUgThemeInfo(setup.ugResolved && setup.ugResolved.themeKey) || REC_UG_THEMES[0];
            var occMax = recClampInt(st.ugMax, 50, 1000, 1000);
            if (occMax < ugOccAct.from) occMax = Math.min(1000, ugOccAct.from);
            var occHit = ugOccAct.floor >= occMax;
            var occState = ugOccAct.recalled ? '已召回' : (ugOccAct.done ? '已完成' : '远征中');
            var occNxKey = null;
            try { if (save && save.under && save.under.next) occNxKey = save.under.next[ugOccN - 1]; } catch (eNx) { occNxKey = null; }
            var occNx = occNxKey ? recUgThemeInfo(occNxKey) : null;
            fc.kind = 'floor'; fc.hidePred = false; fc.realSim = true; fc.fallback = false; fc.noCache = true;
            var occAchBase = Math.max(0, num(ugOccAct.floor, 0));
            var occAchTgt = Math.max(1, num(occMax, 1));
            var occAchPct = Math.max(0, Math.min(100, occAchBase / occAchTgt * 100));
            fc.predLabel = '';
            fc.predPct = occAchPct.toFixed(1) + '%';
            fc.predFill = occAchPct;
            fc.predTone = occAchBase >= occAchTgt - 1e-9 ? 'ok' : 'warn';
            fc.title = '神奥地下通道 · ' + occSlotZh + '（' + occTh[1] + '）· ' + occState + ' · 起点 F' + ugOccAct.from;
            fc.noteHtml = '已排除 今日出战 <b>' + occEx.usedCount + '</b> · 远征 <b>' + occEx.tripCount + '</b> · 起点 <b>F' + ugOccAct.from + '</b>' +
                (ugOccAct.done ? (ugOccAct.recalled ? ' · 已召回，奖励待领取' : ' · 已完成，奖励待领取') : ' · 本队正在远征');
            fc.noteClass = 'rec-excl';
            fc.metricsHtml = '本队已出发' + sep() + '状态 <b>' + occState + '</b>' + sep() +
                '起点 <b>F' + ugOccAct.from + '</b>' + sep() +
                '预计 <b>' + hEsc(recFcFmtDur(ugOccAct.ms)) + '</b>' + sep() +
                (ugOccAct.recalled ? '召回层数' : '结算可达') + ' <b>' + ugOccAct.floor + ' 层</b>' + sep() +
                '目标 <b>F' + occMax + '</b> <b style="color:' + (occHit ? '#4fd598' : '#ef7d7d') + '">' + (occHit ? '已达成' : '未达成') + '</b>' + sep() +
                '碎片 <b>' + num(ugOccAct.shards, 0).toFixed(1) + '</b>' + sep() +
                '糖果 <b>' + num(ugOccAct.rare, 0).toFixed(2) + '</b>' +
                '<div class="rec-formula">本次远征结果在出发时已确定，与出发前预测为同一场，不再按下一场重算' +
                (occNx ? ' · 领取后下一场主题：' + hEsc(occNx[1]) : '') + '</div>';
            return fc;
        }

        if (mk === 'underground' && picked.length) {
            var ex = recUgExcluded(save);
            var rStart = recUgResolveStart(save, setup);
            var start = rStart.start;
            var slotN = recClampInt(st.ugSlot, 1, 4, 1);
            var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || REC_UG_THEMES[0][0];
            var thInfo = recUgThemeInfo(thKey) || REC_UG_THEMES[0];
            var layer = (win && win.layer) || null;
            if (!layer) { try { layer = recLayerPredict(setup, picked, tier, save, 'underground', false); } catch (eL) { layer = null; } }
            fc.kind = 'floor'; fc.hidePred = false;
            fc.title = '神奥地下通道 · 队伍' + slotN + '（' + thInfo[1] + '）· 从 F' + start + ' 出发' + recTag;
            var tripTxt = '';
            if (ex.trips && ex.trips.length) {
                tripTxt = ' · 远征中：' + ex.trips.map(function (tr) {
                    var tn = recUgThemeInfo(tr.theme);
                    return '第' + (tr.bay + 1) + '队' + (tn ? '（' + tn[1] + '）' : '') +
                        (tr.floors ? ' 已达 F' + tr.floors : ' 已出发');
                }).join(' / ');
            }
            fc.noteHtml = '已排除 今日出战 <b>' + ex.usedCount + '</b> · 远征 <b>' + ex.tripCount + '</b> · 起点 <b>F' + start + '</b>' +
                (rStart.adjusted ? ' · F' + rStart.requested + ' 未解锁，已改用 F' + start : '') +
                (tripTxt ? hEsc(tripTxt) : '');
            fc.noteClass = 'rec-excl';
            if (!layer || layer.pending) {
                fc.pending = true; fc.live = true;
                var ugPd = Math.max(0, num(layer && layer.done, 0));
                var ugPr = Math.max(1, num(layer && layer.runs, REC_UG_SIM_RUNS));
                // 总进度条：读取种子占 4%，模拟推进到 60%，后台择优 60%–99%
                var ugFill = (layer && layer.phase === 'seed') ? 4 : (4 + ugPd / ugPr * 56);
                ugFill = Math.max(0, Math.min(99, ugFill));
                fc.predLabel = '';
                fc.predPct = ugFill.toFixed(1) + '%';
                fc.predFill = ugFill;
                fc.metricsHtml = '';
            } else {
                fc.realSim = layer.source === 'game';
                fc.fallback = layer.source !== 'game';
                var ugDur = hEsc(recFcFmtDur(layer.meanMs));
                var ugSh = num(layer.shards, 0).toFixed(1);
                var ugRare = num(layer.rare, 0).toFixed(2);
                var ugPickSt = null;
                try { ugPickSt = recUgPickStatus(setup, (plan && plan.rows) || [], tier, save); } catch (eUgSt0) { ugPickSt = null; }
                var stableFloor = null;
                if (ugPickSt && ugPickSt.state === 'done') {
                    if (plan && plan.ugPickRefined && ugPickSt.robust != null) stableFloor = ugPickSt.robust;
                    else if (!(plan && plan.ugPickRefined) && !ugPickSt.refined && ugPickSt.baseRobust != null) stableFloor = ugPickSt.baseRobust;
                }
                if (layer.exact) {
                    var exactHit = num(layer.p, 0) >= 0.999;
                    var seedTxt = (layer.seedN != null) ? ('当前出发种子 #' + layer.seedN) : '当前出发种子';
                    var hasStable = (stableFloor != null && isFinite(stableFloor));
                    fc.metricsHtml = '起点 <b>F' + start + '</b>' + sep() +
                        '预计 <b>' + ugDur + '</b>' + sep() +
                        (hasStable ? ('稳定可达 <b>' + Math.round(stableFloor) + ' 层</b>' + sep()) : '') +
                        (hasStable ? '本种子可达' : '现在出发可达') + ' <b>' + Math.round(num(layer.meanFloor, 0)) + ' 层</b>' + sep() +
                        '目标 <b>F' + layer.targetFloor + '</b> <b style="color:' + (exactHit ? '#4fd598' : '#ef7d7d') + '">' + (exactHit ? '已达成' : '未达成') + '</b>' + sep() +
                        '碎片 <b>' + ugSh + '</b>' + sep() +
                        '糖果 <b>' + ugRare + '</b>' +
                        '<div class="rec-formula">1 局 · ' + (layer.source === 'game' ? '游戏引擎' : '本地模拟') + ' · ' + seedTxt +
                        (hasStable
                            ? ' · 稳定可达=多种子平均（看队伍强度，不随种子变化）；本种子可达=当前种子精确模拟（每派出一次种子 +1，同队也会浮动）'
                            : ' · 按当前真实种子精确模拟（本队现在出发的确定结果；出发后种子 +1 且已出战成员被排除，预测会按下一场重算）') + '</div>' +
                        fallbackHtml(layer);
                } else {
                    fc.metricsHtml = '起点 <b>F' + start + '</b>' + sep() +
                        '预计 <b>' + ugDur + '</b>' + sep() +
                        '期望 <b>' + Math.round(num(layer.meanFloor, 0)) + ' 层</b>' + sep() +
                        '常见区间 <b>' + layer.q10 + '–' + layer.q90 + ' 层</b>' + sep() +
                        '保底 <b>' + layer.q15 + ' 层</b>' + sep() +
                        '碎片 <b>' + ugSh + '</b>' + sep() +
                        '糖果 <b>' + ugRare + '</b>' +
                        '<div class="rec-formula">' + layer.runs + ' 局 · ' + (layer.source === 'game' ? '游戏引擎' : '本地模拟') + ' · 目标 F' + layer.targetFloor + '</div>' +
                        fallbackHtml(layer);
                }
                var ugAchHasStable = (stableFloor != null && isFinite(stableFloor));
                var ugAchBase = ugAchHasStable ? stableFloor : num(layer.meanFloor, 0);
                var ugAchTgt = Math.max(1, num(layer.targetFloor, 1));
                var ugAchPct = Math.max(0, Math.min(100, ugAchBase / ugAchTgt * 100));
                fc.predLabel = '';
                fc.predPct = ugAchPct.toFixed(1) + '%';
                fc.predFill = ugAchPct;
                fc.predTone = ugAchBase >= ugAchTgt - 1e-9 ? 'ok' : 'warn';
                try {
                    if (ugPickSt && ugPickSt.state === 'run') {
                        var ugPkEv = Math.max(0, num(ugPickSt.evals, 0));
                        var ugPkTot = Math.max(1, num(ugPickSt.total, 0));
                        fc.live = true;
                        var ugPkFill = Math.max(60, Math.min(99, 60 + ugPkEv / ugPkTot * 39));
                        fc.predLabel = '';
                        fc.predPct = ugPkFill.toFixed(1) + '%';
                        fc.predFill = ugPkFill;
                        fc.predTone = '';
                        fc.noCache = true;
                    } else if (plan && plan.ugPickRefined) {
                        fc.metricsHtml += '<div class="rec-formula">阵容已按稳定强度择优（同强度取当前种子手气较顺）</div>';
                    }
                } catch (eUgSt) { /* ignore */ }
                if (layer.fallbackNote) fc.noCache = true;
            }
        } else if (mk === 'candy' && picked.length) {
            var cType = setup.candyTypeResolved || 'dragon';
            var cIdx = recTypeIdx(cType);
            var cMax = recClampInt(st.candyMaxFloor, 20, 500, 500);
            var layerC = (win && win.layer) || null;
            if (!layerC) { try { layerC = recLayerPredict(setup, picked, tier, save, 'candy', false); } catch (eC) { layerC = null; } }
            fc.kind = 'floor'; fc.hidePred = false;
            fc.title = '糖果工厂 · 今日属性「' + (REC_TYPES[cIdx] || '—') + '」· 上限 F' + cMax +
                (layerC && layerC.startFloor > 1 ? ' · 从进行中 F' + layerC.startFloor + ' 起' : '') + recTag;
            if (!layerC) {
                fc.hidePred = true;
                fc.metricsHtml = '暂无可用的糖果工厂预测数据';
            } else {
                fc.fallback = layerC.source !== 'game';
                fc.metricsHtml = '常见区间 <b>' + layerC.q10 + '–' + layerC.q90 + ' 层</b>' + sep() +
                    '保底 <b>' + layerC.q15 + ' 层</b>' + sep() +
                    '期望 <b>' + layerC.meanFloor.toFixed(1) + ' 层</b>' + sep() +
                    '神奇糖果 <b>' + num(layerC.rare, 0).toFixed(2) + '</b>' + sep() +
                    '经验糖果 XL/特大 <b>' + num(layerC.xl, 0).toFixed(1) + '/' + num(layerC.big, 0).toFixed(1) + '</b>' +
                    '<div class="rec-formula">' + layerC.runs + ' 局 · ' + (layerC.source === 'game' ? '游戏层生成器' : '本地模拟') + '</div>' +
                    fallbackHtml(layerC);
                var cAchBase = num(layerC.meanFloor, 0);
                var cAchTgt = Math.max(1, num(layerC.targetFloor, cMax));
                var cAchPct = Math.max(0, Math.min(100, cAchBase / cAchTgt * 100));
                fc.predLabel = '';
                fc.predPct = cAchPct.toFixed(1) + '%';
                fc.predFill = cAchPct;
                fc.predTone = cAchBase >= cAchTgt - 1e-9 ? 'ok' : 'warn';
                if (layerC.fallbackNote) fc.noCache = true;
            }
        } else if (mk === 'tower' && st.towerSub === 'climb' && picked.length) {
            var tMax = recClampInt(st.towerMaxFloor, 50, 500, 500);
            var layerT = (win && win.layer) || null;
            if (!layerT) { try { layerT = recLayerPredict(setup, picked, tier, save, 'tower', false); } catch (eT) { layerT = null; } }
            fc.kind = 'floor'; fc.hidePred = false;
            fc.title = '对战塔冲层 · 上限 F' + tMax + (layerT && layerT.startFloor > 1 ? ' · 从进行中 F' + layerT.startFloor + ' 起' : '') + recTag;
            if (!layerT) {
                fc.hidePred = true;
                fc.metricsHtml = '暂无可用的对战塔预测数据';
            } else {
                fc.fallback = layerT.source !== 'game';
                fc.metricsHtml = '常见区间 <b>' + layerT.q10 + '–' + layerT.q90 + ' 层</b>' + sep() +
                    '保底 <b>' + layerT.q15 + ' 层</b>' + sep() +
                    '期望 <b>' + layerT.meanFloor.toFixed(1) + ' 层</b>' + sep() +
                    '推荐 <b>' + picked.length + '/' + teamSize + '</b> 只' +
                    '<div class="rec-formula">' + layerT.runs + ' 局 · ' + (layerT.source === 'game' ? '游戏层生成器' : '本地模拟') + '</div>' +
                    fallbackHtml(layerT);
                var tAchBase = num(layerT.meanFloor, 0);
                var tAchTgt = Math.max(1, num(layerT.targetFloor, tMax));
                var tAchPct = Math.max(0, Math.min(100, tAchBase / tAchTgt * 100));
                fc.predLabel = '';
                fc.predPct = tAchPct.toFixed(1) + '%';
                fc.predFill = tAchPct;
                fc.predTone = tAchBase >= tAchTgt - 1e-9 ? 'ok' : 'warn';
                if (layerT.fallbackNote) fc.noCache = true;
            }
        } else {
            // 其余模式：胜率/层数目标预测 + 模式化文案
            var mname = (setup.mode && setup.mode.name) || mk;
            fc.title = mname + ' · ' + (setup.target && setup.target.name ? setup.target.name : '—') + recTag;
            var parts = [];
            if (win && win.ok && win.special === 'worldboss') {
                var wbPlanF = plan.wb || {};
                var wbBoostF = Math.max(1, num(wbPlanF.boost, win.boost || 1));
                var perDayF = 3;
                try { perDayF = num(recCfgSrc() && recCfgSrc().WORLDBOSS && recCfgSrc().WORLDBOSS.PER_DAY, 3) || 3; } catch (ePer) { perDayF = 3; }
                var usedTodayF = 0;
                try {
                    var WBf = sealMod && sealMod.WorldBoss;
                    if (WBf && typeof WBf.mine === 'function') {
                        var mineF = WBf.mine();
                        if (mineF && mineF.n != null) usedTodayF = Math.max(0, Math.min(perDayF, Math.floor(num(mineF.n, 0))));
                    }
                } catch (eWbU) { usedTodayF = 0; }
                if (!usedTodayF && save && save.wb && save.wb.n != null) usedTodayF = Math.max(0, Math.min(perDayF, Math.floor(num(save.wb.n, 0))));
                var wbEvsF = Array.isArray(wbPlanF.evals) ? wbPlanF.evals : [];
                var wbTiF = Math.max(1, Math.min(3, Math.floor(num(recWbTab, 1)) || 1)) - 1;
                var curEvF = wbEvsF[wbTiF] || recEvalWorldBossTeam((wbPlanF.teams && wbPlanF.teams[wbTiF]) || picked);
                var pctShieldF = Math.max(0, num(wbPlanF.minShieldPct, num(win.pct, 0)));
                fc.noCache = true;
                fc.title = '世界首领破盾 · 今日 ' + usedTodayF + '/' + perDayF + ' 次攻击 · 推荐 ' + picked.length + '/' + teamSize + ' 只';
                fc.predLabel = '三日破盾预测 · 三队总伤 / 护盾';
                fc.predPct = pctShieldF.toFixed(1) + '%';
                fc.predFill = Math.max(0, Math.min(100, pctShieldF));
                parts.push('今日 ' + perDayF + ' 次攻击总伤害 <b>' + recFmtWan(num(wbPlanF.daily, 0)) + '</b>');
                parts.push('预计 3 日破盾 <b>' + pctShieldF.toFixed(1) + '%</b>');
                parts.push('本队耗时 <b>' + num(curEvF.durationS, 0).toFixed(1) + 's</b>');
                var dmgF = num(curEvF.expectedDamage, 0) * wbBoostF;
                var loRange = curEvF.lo != null ? num(curEvF.lo, 0) * wbBoostF : dmgF * 0.9;
                var hiRange = curEvF.hi != null ? num(curEvF.hi, 0) * wbBoostF : dmgF * 1.1;
                parts.push('第' + (wbTiF + 1) + '队预计伤害 <b>' + recFmtWan(dmgF) + '</b>（浮动 ' + recFmtWan(loRange) + '–' + recFmtWan(hiRange) + '）');
                if (usedTodayF >= perDayF) parts.push('<span style="color:#ffcf5c">今日攻击次数已用完</span>');
            } else if (win && win.ok && win.pending) {
                fc.pending = true;
                var wnPd = Math.max(0, num(win.pendingDone, 0));
                var wnPr = Math.max(1, num(win.pendingRuns, REC_UG_SIM_RUNS));
                fc.predLabel = '正在用游戏引擎重新模拟…';
                fc.predPct = wnPd + '/' + wnPr;
                fc.predFill = Math.max(0, Math.min(100, wnPd / wnPr * 100));
                parts.push('正在按当前参数模拟 <b>' + wnPd + '/' + wnPr + '</b> 局');
                parts.push('完成后自动更新胜率 / 目标达成率');
            } else if (win && win.ok) {
                var wp = Math.max(0, Math.min(100, num(win.p, 0) * 100));
                var wpTxt = recWinPctTxt(win.p);
                var engLabel = win.layer
                    ? (win.layer.source === 'game' ? '游戏引擎' : '本地模拟')
                    : (win.engine === 'game' ? '游戏引擎' : win.engine === 'blocPlan' ? '游戏模拟' : '本地模拟');
                var rateLabel = win.layer ? '目标达成率' : (win.engine === 'game' ? '游戏胜率' : '模拟胜率');
                fc.predLabel = rateLabel + ' · ' + engLabel;
                fc.predPct = wpTxt + '%';
                fc.predFill = wp;
                parts.push(rateLabel + ' <b>' + wpTxt + '%</b>');
                parts.push('平均回合 <b>' + num(win.avgTurns, 0).toFixed(1) + '</b>');
                parts.push('剩余 HP <b>' + Math.round(num(win.avgHpPct, 0) * 100) + '%</b>');
                parts.push('推荐 <b>' + picked.length + '/' + teamSize + '</b> 只');
                if (win.band && win.band.text) parts.push(hEsc(win.band.text));
                if (win.layer && win.layer.fallbackNote) parts.push('<span style="color:#ffcf5c">⚠ ' + hEsc(win.layer.fallbackNote) + '</span>');
            } else if (win && win.msg) {
                fc.predLabel = '预测：' + win.msg;
                fc.predPct = '—'; fc.predFill = 0;
                parts.push('暂无可评估数据');
            }
            fc.metricsHtml = parts.join(sep());
        }
        if (ck && !fc.pending && !fc.noCache) recFcCacheStore(ck, fc);
        return fc;
    }

    function recEmbedSyncHead() {
        if (!recEmbed.root || !recEmbed.root.getElementById) return;
        var root = recEmbed.root;
        var sub = root.getElementById('recEvtSub');
        var note = root.getElementById('recEvtNote');
        var metrics = root.getElementById('recEvtMetrics');
        var warn = root.getElementById('recEvtWarn');
        var adv = root.getElementById('recAdv');
        var predBox = root.getElementById('recEvtPred');
        var predLabel = root.getElementById('recEvtPredLabel');
        var predPct = root.getElementById('recEvtPredPct');
        var predBar = root.getElementById('recEvtPredBar');
        var segBox = root.getElementById('recStratSeg');
        var v = recLastView;
        var txt = '读取中', noteHtml = '', noteShow = false, metTxt = '—', warnHtml = '';
        var predLabelTxt = '测算中', predPctTxt = '—', predFill = 0, hidePred = false, predTone = '', anyLive = false;
        if (v && v.setup) {
            var mode = v.setup.mode || {};
            var tgt = v.setup.target || {};
            var plan = v.plan || {};
            var win = v.win || {};
            var planPicked = plan.picked || null;
            var fc = null;
            try { fc = recForecast(v.setup, plan, v.tier, v.save, v.setup.modeKey, win); } catch (eFc) { fc = null; }
            if (fc) {
                txt = fc.title || ((mode.name || v.setup.modeKey || '配队') + ' · ' + (tgt.name || '—'));
                metTxt = (fc.metricsHtml != null && fc.metricsHtml !== '') ? fc.metricsHtml : (fc.pending ? '' : '—');
                hidePred = !!fc.hidePred;
                predLabelTxt = fc.predLabel || '';
                predPctTxt = fc.predPct || '—';
                predFill = num(fc.predFill, 0);
                predTone = fc.predTone || '';
                anyLive = !!(fc.live || fc.pending);
                if (fc.noteHtml) { noteHtml = fc.noteHtml; noteShow = true; }
            } else {
                txt = (mode.name || v.setup.modeKey || '配队') + ' · ' + (tgt.name || '—');
                if (planPicked) txt += ' · 推荐 ' + planPicked.length + '/' + (mode.teamSize || '?') + ' 只';
            }
            if (!v.save || (!v.save.trainer && !v.boxCount)) {
                noteShow = true; noteHtml = '未读到存档 · 保存进度后点「重新配队」';
                metTxt = '未读取到存档';
            } else if (!v.boxCount && !noteHtml) {
                noteShow = true; noteHtml = 'BOX 为空，无法给出推荐';
            }
            if (planPicked) {
                var mism = [];
                planPicked.forEach(function (r) { if (r.moveChk && r.moveChk.mismatch) mism.push(r); });
                if (mism.length) {
                    warnHtml = '<span>招式不一致：<b>' + mism.length + '</b> 只' +
                        (mism.length <= 3 ? '（' + mism.map(function (r) { return hEsc(r.name); }).join('、') + '）' : '') +
                        (recMoveNotice ? ' · ' + hEsc(recMoveNotice) : '') + '</span>' +
                        '<button type="button" data-rec-act="fixall">一键对齐（' + mism.length + '）</button>';
                }
            }
            if (adv && adv.querySelector) {
                var sm = adv.querySelector('summary');
                if (sm) sm.textContent = '目标设置 · ' + (tgt.name || mode.name || '当前目标');
            }
            if (segBox && segBox.querySelectorAll) {
                try {
                    var curStrat = v.setup.strategy === 'speed' ? 'speed' : 'stable';
                    var btns = segBox.querySelectorAll('[data-rec-strat]');
                    Array.prototype.forEach.call(btns, function (b) {
                        var sv = b.getAttribute('data-rec-strat');
                        if (b.classList) b.classList.toggle('on', sv === curStrat);
                        b.disabled = !v.setup.supportsSpeed;
                    });
                } catch (eSeg) { /* ignore */ }
            }
        }
        if (sub) sub.textContent = txt;
        if (note) {
            if (noteShow) {
                if (note.style) note.style.display = '';
                note.innerHTML = noteHtml;
                try { note.className = 'rec-note rec-excl'; } catch (eN) { /* ignore */ }
            } else {
                if (note.style) note.style.display = 'none';
            }
        }
        if (metrics) metrics.innerHTML = metTxt;
        if (predBox && predBox.style) predBox.style.display = hidePred ? 'none' : '';
        if (!hidePred) {
            if (predLabel) predLabel.textContent = predLabelTxt;
            if (predPct) {
                predPct.textContent = predPctTxt;
                try { predPct.className = 'rec-pred-pct' + (predTone ? ' ' + predTone : ''); } catch (ePT) { /* ignore */ }
            }
            if (predBar && predBar.style) {
                predBar.style.width = predFill.toFixed(1) + '%';
                try { predBar.className = predTone || ''; } catch (ePB) { /* ignore */ }
            }
        }
        recEmbed.live = anyLive;
        if (warn) {
            if (warn.style) warn.style.display = warnHtml ? '' : 'none';
            warn.innerHTML = warnHtml;
        }
    }

    // 配队测算进行中的轻量进度探针（地下通道：读取种子 → 12 局异步模拟 → 后台稳定强度择优）
    function recEmbedLiveProbe() {
        var v = recLastView;
        if (!v || !v.setup || v.setup.modeKey !== 'underground') return null;
        var picked = (v.plan && v.plan.picked) || [];
        if (!picked.length) return null;
        var setup = v.setup, tier = v.tier, save = v.save;
        var rStart = recUgResolveStart(save, setup);
        var thKey = (setup.ugResolved && setup.ugResolved.themeKey) || (recUgThemeInfo(setup.opts && setup.opts.ugTheme) || REC_UG_THEMES[0])[0];
        var store = null;
        try { store = recUgRealSim(setup, picked, thKey, rStart.start, tier, save); } catch (eS) { store = null; }
        if (store && store.state === 'run') {
            var fill = 4;
            if (store.phase !== 'seed') {
                var dn = (store.results || []).length, rn = Math.max(1, num(store.planned, REC_UG_SIM_RUNS));
                fill = 4 + dn / rn * 56;
            }
            fill = Math.max(0, Math.min(99, fill));
            return { label: '', pct: fill.toFixed(1) + '%', fill: fill, metrics: '' };
        }
        var pick = null;
        try { pick = recUgPickStatus(setup, (v.plan && v.plan.rows) || [], tier, save); } catch (eP) { pick = null; }
        if (pick && pick.state === 'run') {
            var ev = Math.max(0, num(pick.evals, 0));
            var tot = Math.max(1, num(pick.total, 0));
            var pkFill = Math.max(60, Math.min(99, 60 + ev / tot * 39));
            return { label: '', pct: pkFill.toFixed(1) + '%', fill: pkFill, metrics: '' };
        }
        return { finished: true };
    }
    // 轮询只刷新进度条与进度文案（不整块重绘，避免打断悬停 / 详情）；全部算完后触发一次完整渲染
    function recEmbedLiveTick() {
        if (!recEmbed.root || !recEmbed.root.getElementById) return;
        var pr = recEmbedLiveProbe();
        if (!pr) { recEmbed.live = false; return; }
        if (pr.finished) { recEmbed.live = false; recEmbedRender(); return; }
        var root = recEmbed.root;
        var box = root.getElementById('recEvtPred');
        var label = root.getElementById('recEvtPredLabel');
        var pct = root.getElementById('recEvtPredPct');
        var bar = root.getElementById('recEvtPredBar');
        var metrics = root.getElementById('recEvtMetrics');
        if (box && box.style) box.style.display = '';
        if (label) label.textContent = pr.label;
        if (pct) {
            pct.textContent = pr.pct;
            try { pct.className = 'rec-pred-pct'; } catch (ePC) { /* ignore */ }
        }
        if (bar && bar.style) {
            bar.style.width = Math.max(0, Math.min(100, num(pr.fill, 0))).toFixed(1) + '%';
            try { bar.className = ''; } catch (eBR) { /* ignore */ }
        }
        if (metrics && pr.metrics != null) metrics.innerHTML = pr.metrics;
    }

    function recEmbedRender() {
        if (!recEmbed.ui || !recEmbed.open) return;
        recEmbed.live = false;
        try {
            recWithUi(recEmbed.ui, function () {
                renderTeamFor();
                recEmbedSyncHead();
            });
        } catch (e) {
            // 渲染异常时不能把上一次（可能是别的玩法 / Boss）的标题留在面板里
            try {
                if (recEmbed.root && recEmbed.root.getElementById) {
                    var sub = recEmbed.root.getElementById('recEvtSub');
                    if (sub) {
                        var curMode = (state.recMode && REC_MODES[state.recMode]) ? REC_MODES[state.recMode] : null;
                        sub.textContent = (curMode ? curMode.name : '配队') + ' · 渲染异常 · 点「重新配队」重试';
                    }
                    var note = recEmbed.root.getElementById('recEvtNote');
                    if (note) {
                        if (note.style) note.style.display = '';
                        note.textContent = '渲染异常：' + String(e && e.message ? e.message : e);
                    }
                }
            } catch (e2) { /* ignore */ }
        }
    }

    // 浮层面板样式（浮动面板与内嵌配队面板共用；内嵌时另加少量作用域样式）
    var REC_PANEL_CSS = [
            ':host{all:initial}',
            '*{box-sizing:border-box}',
            '.wrap{--bg:#0a111c;--bg-2:#0d1523;--surface:#121c2c;--surface-2:#172338;--surface-3:#1d2b43;--line:rgba(146,170,212,.14);--line-2:rgba(146,170,212,.27);--txt:#e8eff9;--txt-2:#c2cfe4;--muted:#93a5c0;--faint:#697b99;--accent:#5b9bf5;--accent-2:#3a76d2;--accent-soft:rgba(91,155,245,.14);--accent-line:rgba(91,155,245,.42);--ok:#4fd598;--ok-soft:rgba(79,213,152,.12);--ok-line:rgba(79,213,152,.36);--warn:#f0b45f;--warn-soft:rgba(240,180,95,.12);--warn-line:rgba(240,180,95,.34);--bad:#ef7d7d;--r-lg:14px;--r-md:10px;--r-sm:7px;--r-xs:5px;font:12.5px/1.5 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:var(--txt);position:relative;-webkit-font-smoothing:antialiased;--ctl-w:128px}',
            'button{font-family:inherit}',
            '.panel{position:fixed;right:16px;top:64px;width:min(404px,calc(100vw - 24px));max-height:calc(100vh - 80px);overflow-y:auto;pointer-events:auto;padding:12px;border-radius:var(--r-lg);border:1px solid var(--line-2);background:linear-gradient(180deg,#0c1424 0,#0a111c 140px);box-shadow:0 18px 50px rgba(0,0,0,.58);display:none;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}',
            '.panel.open{display:block;animation:pcIn .16s ease-out}',
            '@keyframes pcIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',
            '.panel::-webkit-scrollbar{width:6px}',
            '.panel::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:3px}',
            '.panel::-webkit-scrollbar-track{background:transparent}',
            '.head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:-12px -12px 10px;padding:10px 12px;border-bottom:1px solid var(--line);background:var(--bg-2);border-radius:var(--r-lg) var(--r-lg) 0 0;position:relative}',
            '.brand{display:flex;align-items:center;gap:7px;min-width:0}',
            '.brand-ico{width:20px;height:20px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.brand-txt{display:flex;align-items:center;min-width:0}',
            '.ttl{font-weight:700;font-size:13px;letter-spacing:.02em;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.sub{display:none}',
            '.cats{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin-bottom:8px;padding:3px;background:var(--bg-2);border:1px solid var(--line);border-radius:var(--r-md)}',
            '.cat{display:flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 4px;border-radius:var(--r-sm);border:1px solid transparent;background:transparent;color:var(--muted);font:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s}',
            '.cat img{width:13px;height:13px;object-fit:contain;image-rendering:pixelated;flex:none;opacity:.75}',
            '.cat:hover{background:rgba(255,255,255,.04);color:var(--txt)}',
            '.cat.active{background:var(--accent-soft);border-color:var(--accent-line);color:#eaf3ff}',
            '.cat.active img{opacity:1}',
            '.tabs{display:block;margin-bottom:8px}',
            '.sub-tabs{display:none;gap:3px;padding:3px;background:rgba(255,255,255,.02);border:1px solid var(--line);border-radius:var(--r-sm)}',
            '.sub-tabs.active{display:flex}',
            '.tab{flex:1;display:flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 4px;border-radius:var(--r-xs);border:0;background:transparent;color:var(--muted);font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s;font-weight:500}',
            '.tab img{width:12px;height:12px;object-fit:contain;image-rendering:pixelated;flex:none;opacity:.75}',
            '.tab:hover{background:rgba(255,255,255,.05);color:var(--txt)}',
            '.tab.active{background:var(--surface-3);color:#fff;border-color:var(--accent-line);font-weight:600;box-shadow:inset 0 0 0 1px var(--accent-line)}',
            '.tab.active img{opacity:1}',
            '.sub3-tabs{display:none;grid-template-columns:repeat(auto-fit,minmax(68px,1fr));gap:3px;margin-top:6px;padding-top:6px;border-top:1px solid var(--line);margin:0 0 8px;padding:3px;border-radius:var(--r-sm);background:rgba(255,255,255,.02);border:1px solid var(--line)}',
            '.sub3-tabs.active{display:flex}',
            '.tab3{display:flex;align-items:center;justify-content:center;height:24px;padding:0 4px;border-radius:var(--r-xs);border:0;background:transparent;color:var(--muted);font-size:11px;line-height:1.2;font-family:inherit;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s;flex:1;gap:3px;font-weight:500}',
            '.tab3:hover{background:rgba(255,255,255,.05);color:var(--txt)}',
            '.tab3.active{background:var(--accent-soft);color:#eaf3ff;border-color:var(--accent-line);font-weight:600;box-shadow:inset 0 0 0 1px var(--accent-line)}',
            '.pane{display:none}',
            '.pane.active{display:block}',
            '.status{font-size:11px;color:var(--muted);margin:0 0 8px;line-height:1.45;padding:6px 9px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(255,255,255,.02)}',
            '.status.ok{color:#a8e9c6;border-color:var(--ok-line);background:var(--ok-soft)}',
            '.status.warn{color:#f2c88b;border-color:var(--warn-line);background:var(--warn-soft)}',
            '.diag{display:none}',
            '.badge{display:inline-flex;align-items:center;font-size:10px;font-weight:600;padding:2px 7px;border-radius:999px;background:var(--accent-soft);color:#a9c9f8;border:1px solid var(--accent-line);white-space:nowrap;flex:none}',
            '.badge.live{background:var(--ok-soft);color:var(--ok);border-color:var(--ok-line)}',
            '.card{padding:2px 10px;margin-bottom:8px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface)}',
            '.swrow{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:42px;padding:7px 10px;border-radius:var(--r-md);background:var(--surface);border:1px solid var(--line);margin-bottom:8px}',
            '.card .swrow{margin:6px -2px;padding:7px 8px;background:rgba(255,255,255,.02);border-color:transparent;min-height:0}',
            '.swrow.dis{opacity:.45}',
            '', '.row.dis{opacity:.42;pointer-events:none}',
            '.swrow .lab{display:flex;align-items:flex-start;gap:1px;flex-wrap:wrap;font-size:12px;font-weight:600;color:var(--txt);min-width:0;flex:1;flex-direction:column;line-height:1.35}',
            '.lab-ico{width:16px;height:16px;object-fit:contain;image-rendering:pixelated;flex:none;display:none}',
            '.swrow .lab small,.k small{display:block;margin-top:1px;font-size:10.5px;font-weight:400;color:var(--muted);line-height:1.4}',
            '.sw{position:relative;display:inline-block;width:38px;height:22px;flex:none}',
            '.sw input{opacity:0;width:0;height:0;position:absolute}',
            '.sl{position:absolute;inset:0;border-radius:999px;background:var(--surface-3);border:1px solid var(--line-2);cursor:pointer;transition:.18s}',
            '.sl:before{content:"";position:absolute;width:16px;height:16px;left:2px;top:2px;border-radius:50%;background:#dfe7f5;transition:.18s;box-shadow:0 1px 2px rgba(0,0,0,.35)}',
            '.sw input:checked+.sl{background:#2ea66a;border-color:#3dc584}',
            '.sw input:checked+.sl:before{transform:translateX(16px);background:#fff}',
            '.row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;border-top:1px solid var(--line);min-height:38px}',
            '.card .row:first-child{border-top:0}',
            '.k{display:flex;flex-direction:column;font-size:12px;font-weight:500;color:var(--txt-2);min-width:0;flex:1;line-height:1.35}',
            '.ov{color:#cfdcf0;font-weight:600;font-variant-numeric:tabular-nums}',
            '.row input,.row select{width:116px;flex:none;height:28px;padding:0 8px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:11.5px/1.4 ui-monospace,Consolas,"Microsoft YaHei",monospace;text-align:right;outline:none;transition:border-color .15s,box-shadow .15s}',
            '.row select{text-align:left;cursor:pointer;padding-right:4px;text-overflow:ellipsis;font-family:inherit;font-size:11.5px}',
            '.row input:focus,.row select:focus,.enc-sel:focus,.enc-find:focus,.ugsel:focus,.ugrow input:focus,.encrow input:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}',
            '.btns{display:flex;gap:6px;margin-top:10px}',
            '.btns button{flex:1;height:32px;padding:0 10px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:var(--surface-2);color:var(--txt);font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background .15s,border-color .15s}',
            '.btns button:hover{background:var(--surface-3);border-color:rgba(146,170,212,.38)}',
            '.btns button.primary{background:linear-gradient(180deg,#2fae71,#208554);border-color:#3bc283;color:#fff}',
            '.btns button.primary:hover{filter:brightness(1.08)}',
            '.btns button:disabled{opacity:.42;cursor:default}',
            '.mini{height:28px;padding:0 10px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:var(--surface-2);color:var(--txt-2);font:inherit;font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,color .15s}',
            '.mini:hover{background:var(--surface-3);color:var(--txt)}',
            '.mini.ghost{background:transparent;color:var(--muted)}',
            '.mini.ghost:hover{background:var(--surface-2);color:var(--txt)}',
            '.mini.warm{border-color:var(--warn-line);color:var(--warn);background:var(--warn-soft)}',
            '.mini.warm:hover{background:rgba(240,180,95,.2)}',
            '.hint{font-size:10.5px;color:var(--muted);margin:2px 0 0;line-height:1.55}',
            '.sec-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px 0 6px;padding-top:10px;border-top:0;font-size:11.5px;font-weight:700;color:#a9c2ea;letter-spacing:.02em;padding:0 0 0 8px;border-left:2px solid var(--accent-line);line-height:1.3;min-height:16px}',
            '.sec-h small{font-weight:400;color:var(--faint);font-size:10.5px;text-align:right}',
            '.sec-title{display:flex;align-items:center;gap:0;min-width:0}',
            '.sec-ico{width:14px;height:14px;object-fit:contain;image-rendering:pixelated;flex:none;opacity:.9;margin-right:5px;vertical-align:-2px}',
            '.rec-fold{margin:0}',
            '.rec-fold>summary{cursor:pointer;list-style:none;user-select:none;margin:0}',
            '.rec-fold>summary::-webkit-details-marker{display:none}',
            '.rec-fold>summary::after{content:"展开";font-weight:400;font-size:10.5px;color:var(--faint);white-space:nowrap;margin-left:8px}',
            '.rec-fold[open]>summary::after{content:"收起"}',
            '.rec-fold>summary .sec-title{flex:1}',
            '.rec-fold>.rec-list{margin-top:4px}',
            '.pred-box{margin:0 0 8px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface);overflow:hidden}',
            '.fold-h{display:flex;align-items:center;gap:6px;width:100%;height:38px;padding:0 10px;border:0;background:rgba(255,255,255,.02);color:var(--txt);font:inherit;font-size:12px;font-weight:700;cursor:pointer;text-align:left;transition:background .15s}',
            '.fold-h:hover{background:rgba(255,255,255,.05)}',
            '.fold-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.fold-h .pred-sum{font-weight:500;font-size:10.5px;color:var(--muted);white-space:nowrap;flex:none;font-variant-numeric:tabular-nums}',
            '.fold-arrow{display:inline-block;width:10px;flex:none;text-align:center;font-size:9px;color:var(--faint);transition:transform .15s ease}',
            '.pred-box.folded .fold-h .fold-arrow{transform:rotate(-90deg)}',
            '.pred-box.folded .fold-body{display:none}',
            '.fold-body{border-top:1px solid var(--line);padding:2px 8px 4px}',
            '.pred-list{max-height:46vh;overflow:auto;margin:0 -4px;padding:0 4px 2px;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}',
            '.pred-list::-webkit-scrollbar{width:6px}',
            '.pred-list::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:3px}',
            '.pred-group{margin:6px 0 2px}',
            '.pred-sec{display:flex;align-items:center;gap:6px;width:100%;padding:7px 8px;border:0;border-radius:var(--r-sm);background:var(--surface-2);color:var(--txt-2);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;text-align:left;transition:background .15s}',
            '.pred-sec:hover{background:var(--surface-3)}',
            '.pred-sec .gname{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.pred-sec small{padding:1px 6px;border-radius:999px;background:rgba(255,255,255,.05);color:var(--muted);font-weight:500;font-size:10px;font-variant-numeric:tabular-nums;white-space:nowrap;flex:none}',
            '.pred-group.folded .pred-sec .fold-arrow{transform:rotate(-90deg)}',
            '.pred-group.folded .pred-rows{display:none}',
            '.pred-rows{padding:2px 0 0}',
            '.prow{padding:8px 4px;border-bottom:1px solid rgba(146,170,212,.08)}',
            '.prow:last-child{border-bottom:0}',
            '.prow.done{opacity:.48}',
            '.prow.hot{background:var(--warn-soft);border-radius:var(--r-sm);box-shadow:inset 2px 0 0 var(--warn)}',
            '.pmain{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
            '.prow-ico{width:22px;height:22px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.pname{font-size:12px;font-weight:600;color:var(--txt)}',
            '.pnext{font-size:11.5px;color:#8fe3b6;margin-left:2px;font-variant-numeric:tabular-nums}',
            '.prow.done .pnext{color:var(--faint)}',
            '.prow.hot .pnext{color:#ffdca6}',
            '.phot{margin-left:auto;font-size:10px;color:#2a1c05;background:var(--warn);border-radius:4px;padding:1px 5px;font-weight:700}',
            '.psub{display:flex;align-items:flex-start;gap:6px;flex-wrap:wrap;font-size:10.5px;color:var(--muted);margin-top:3px;line-height:1.45}',
            '.psubtxt{flex:1;min-width:0}',
            '.prow.canjump{cursor:pointer}',
            '.pgo{flex:none;height:24px;padding:0 8px;border-radius:var(--r-xs);border:1px solid var(--accent-line);background:var(--accent-soft);color:#bfdcff;font:11px/1 inherit;font-family:inherit;cursor:pointer;white-space:nowrap}',
            '.pgo:hover{background:rgba(91,155,245,.28);color:#fff}',
            '.pact{display:inline-flex;align-items:center;gap:4px;flex:none;margin-left:auto}',
            '.pact .pgo{margin-left:0}',
            '.pjsel{max-width:112px;height:24px;padding:0 4px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:#0a121f;color:#cfe0ff;font:10.5px/1.4 inherit;outline:none}',
            '.pred-msg{display:none;margin:0 0 6px;padding:6px 8px;border-radius:var(--r-sm);background:var(--ok-soft);color:var(--ok);font-size:11px;line-height:1.5}',
            '.pred-msg.show{display:block}',
            '.pred-msg.warn{background:var(--warn-soft);color:#f2c88b}',
            '.pbadge{font-size:9.5px;line-height:1.4;padding:1px 4px;border-radius:4px;font-weight:700}',
            '.pbadge.pg{background:#2c3c59;color:#cfe0ff}',
            '.pbadge.ps{background:#5a4318;color:#ffd98a}',
            '.pbadge.pn{background:rgba(255,255,255,.06);color:var(--faint)}',
            '.pdrop{font-size:10px;line-height:1.4;padding:1px 5px;border-radius:4px;background:var(--accent-soft);color:#a9c9f8;border:1px solid rgba(91,155,245,.28);white-space:nowrap;font-variant-numeric:tabular-nums}',
            '.pdrop.mod{background:var(--warn-soft);color:var(--warn);border-color:var(--warn-line)}',
            '.pred-empty{padding:12px 2px;color:var(--muted);font-size:11.5px}',
            '.pred-warn{margin:8px 0 0;padding:6px 8px;border-radius:var(--r-sm);background:var(--warn-soft);color:#f2c88b;font-size:10.5px;line-height:1.5}',
            '.ugbar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0}',
            '.ugbar .k{flex:1;min-width:0;font-size:11.5px;color:var(--muted)}',
            '.ugbar select{width:116px;flex:none;height:28px;padding:0 6px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:11px/1.4 inherit;outline:none;cursor:pointer}',
            '.ugbar .mini{flex:none;height:28px;padding:0 8px;font-size:11px}',
            '.ug-list{max-height:220px;overflow:auto;margin:2px 0 0;padding:0 2px;border-top:1px solid var(--line);scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}',
            '.ugrow{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 0;border-bottom:1px solid rgba(146,170,212,.08)}',
            '.ugrow:last-child{border-bottom:0}',
            '.ugn{display:flex;flex-direction:column;flex:1;min-width:0;font-size:11.5px;color:var(--txt-2);line-height:1.35}',
            '.ugn small{font-size:10px;color:var(--faint);font-weight:400}',
            '.row-ico{width:20px;height:20px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.ugsel{width:92px;flex:none;height:26px;padding:0 4px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:10.5px/1.4 inherit;outline:none;cursor:pointer;text-align:left}',
            '.ugp{flex:none;min-width:48px;text-align:right;font:10.5px/1.4 ui-monospace,Consolas,monospace;color:#8fe3b6;font-variant-numeric:tabular-nums}',
            '.ugrow input{width:62px;flex:none;height:26px;padding:0 6px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:#fff;font:11.5px/1.4 ui-monospace,Consolas,monospace;text-align:right;outline:none}',
            '.ug-list::-webkit-scrollbar,.enc-list::-webkit-scrollbar{width:6px}',
            '.ug-list::-webkit-scrollbar-thumb,.enc-list::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:3px}',
            '.enc-find{width:100%;height:30px;padding:0 9px;margin:0 0 6px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:11.5px/1.4 inherit;outline:none}',
            '.enc-find::placeholder,.rec-pool-search::placeholder{color:var(--faint)}',
            '.enc-sel{width:100%;height:30px;padding:0 8px;margin:0 0 6px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:11.5px/1.4 inherit;outline:none;cursor:pointer}',
            '.enc-list{max-height:230px;overflow:auto;margin:0;padding:0 2px;border-top:1px solid var(--line);margin-bottom:8px}',
            '.encrow{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 0;border-bottom:1px solid rgba(146,170,212,.08)}',
            '.encrow:last-child{border-bottom:0}',
            '.encrow.off{opacity:.4}',
            '.encrow.mod .enc-nm{color:#ffdca6}',
            '.sp-ico{width:24px;height:24px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.enc-nm{font-size:11.5px;font-weight:500;color:var(--txt)}',
            '.enc-nm em{font-style:normal;color:var(--faint);font-size:10px;font-weight:400}',
            '.encrow input{width:62px;flex:none;height:26px;padding:0 6px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:#fff;font:11.5px/1.4 ui-monospace,Consolas,monospace;text-align:right;outline:none}',
            '.encrow input.mod{border-color:var(--warn-line);color:#ffdca6}',
            '.encp-wrap{display:inline-flex;align-items:center;position:relative;flex:none}',
            '.encp-wrap input{width:68px;padding-right:15px}',
            '.encp-unit{position:absolute;right:5px;font-size:10px;color:var(--muted);pointer-events:none}',
            '.enc-empty{padding:12px 2px;color:var(--muted);font-size:11.5px;line-height:1.5}',
            '.enc-hide{display:none!important}',
            '.enc-spinfo{padding:6px 9px;font-size:11px;color:var(--muted);line-height:1.55;margin:0 0 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(255,255,255,.02);white-space:pre-line}',
            '.enc-spinfo b{color:var(--txt);font-weight:600}',
            '.enc-sphead{display:flex;align-items:baseline;justify-content:space-between;gap:6px;padding:6px 0 3px;font-size:11px;font-weight:700;color:#a9c9f8;border-bottom:1px dashed var(--line)}',
            '.enc-sphead small{font-weight:400;color:var(--faint);font-size:10px}',
            '.enc-sphead.mod{color:#ffdca6}',
            '.enc-lay{font-size:11px;color:var(--txt-2)}',
            '.enc-cur-list{max-height:168px!important}',
            '.sec-h .mini{height:24px;padding:0 8px;font-size:10.5px;flex:none}',
            '.enc-cond{display:inline-block;margin-left:4px;padding:0 4px;border-radius:3px;background:var(--accent-soft);color:#a9c9f8;font-size:9.5px}',
            '.enc-cur-meta{font-weight:500;color:var(--muted);font-size:10.5px;margin-left:auto}',
            '.tchip{display:inline-flex;align-items:center;gap:3px;padding:2px 6px 2px 3px;border-radius:999px;border:1px solid var(--line);background:rgba(255,255,255,.03);font-size:10px;color:var(--txt-2)}',
            '.tchip img{width:18px;height:18px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.farm-stat{padding:8px 10px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--surface);margin:0 0 8px;font-size:11px;color:var(--muted);line-height:1.55;white-space:pre-line}',
            '.farm-stat.ok{color:#9fe3bd;border-color:var(--ok-line);background:var(--ok-soft)}',
            '.farm-stat.warn{color:#f2c88b;border-color:var(--warn-line);background:var(--warn-soft)}',
            '.mini-sp{width:20px;height:20px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '#paneFarm .btns .mini{flex:none;height:28px;padding:0 9px;font-size:11px}',
            '.ht-ctrl{padding:8px 10px;margin:0 0 8px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface);margin-bottom:8px}',
            '.ht-ctrl .swrow{margin:0 0 8px;padding:7px 8px;min-height:0;background:rgba(255,255,255,.02);border-color:transparent}',
            '.ht-btn{display:block;width:100%;height:32px;padding:0 10px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:var(--surface-2);color:var(--txt);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;transition:background .15s}',
            '.ht-btn.primary{background:linear-gradient(180deg,#2fae71,#208554);border-color:#3bc283;color:#fff}',
            '.ht-btn.primary:hover{filter:brightness(1.08)}',
            '.ht-btn:disabled{opacity:.42;cursor:default}',
            '.ht-card{padding:10px;margin:0 0 8px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface);margin-bottom:8px}',
            '.ht-sec-head{display:flex;align-items:center;gap:6px;margin:0 0 7px;min-height:18px}',
            '.ht-sec-head.ht-gap{margin-top:11px;padding-top:10px;border-top:1px solid var(--line)}',
            '.ht-sec-title{font-size:11.5px;font-weight:700;color:var(--txt-2)}',
            '.ht-count{font-size:9.5px;color:#a9c9f8;padding:1px 6px;border-radius:999px;background:var(--accent-soft)}',
            '.ht-sum{margin-left:auto;font-size:10.5px;color:var(--muted);white-space:nowrap}',
            '.ht-sum b{color:var(--warn);font-weight:700}',
            '.ht-wait{margin-left:auto;font-size:10.5px;color:var(--muted);white-space:nowrap}',
            '.ht-list{display:flex;flex-direction:column;gap:4px}',
            '.ht-row{display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:var(--r-sm);border:1px solid transparent;background:rgba(255,255,255,.025)}',
            '.ht-row.ready{border-color:var(--ok-line);background:var(--ok-soft)}',
            '.ht-idx{flex:none;width:18px;height:18px;display:flex;align-items:center;justify-content:center;border-radius:5px;background:var(--accent-soft);color:#a9c9f8;font-size:9.5px;font-weight:700}',
            '.ht-ico{width:28px;height:28px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.ht-main{flex:1;min-width:0}',
            '.ht-name{display:flex;align-items:baseline;gap:4px;font-size:11.5px;font-weight:600;color:var(--txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.ht-id{font-size:9.5px;font-weight:400;color:var(--faint);flex:none}',
            '.ht-sub{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:2px;font-size:10px;color:var(--muted);line-height:1.4}',
            '.ht-dot{color:var(--faint);margin:0 1px}',
            '.ht-tag{display:inline-flex;align-items:center;padding:0 5px;border-radius:4px;border:1px solid var(--line);background:rgba(255,255,255,.03);color:var(--txt-2);font-size:9.5px;line-height:1.55;white-space:nowrap}',
            '.ht-tag.ok{border-color:var(--ok-line);background:var(--ok-soft);color:var(--ok)}',
            '.ht-tag.gold{border-color:var(--warn-line);background:var(--warn-soft);color:var(--warn)}',
            '.ht-res{flex:none;text-align:right;min-width:76px}',
            '.ht-pill{display:inline-flex;align-items:center;justify-content:center;padding:1px 6px;border-radius:999px;font-size:9.5px;font-weight:700;line-height:1.55;white-space:nowrap}',
            '.ht-pill.shiny{background:var(--warn-soft);color:var(--warn);border:1px solid var(--warn-line)}',
            '.ht-pill.plain{background:rgba(255,255,255,.04);color:var(--muted);border:1px solid var(--line)}',
            '.ht-roll{margin-top:2px;font-size:9px;color:var(--faint);line-height:1.35;white-space:nowrap}',
            '.ht-empty{padding:8px 2px;font-size:11px;color:var(--muted)}',
            '.ht-note{margin:5px 0 0;padding:6px 8px;border-radius:var(--r-sm);font-size:10.5px;line-height:1.5;color:#a9c9f8;background:var(--accent-soft);border:1px solid rgba(91,155,245,.2)}',
            '.ht-note.warn{color:#f2c88b;background:var(--warn-soft);border-color:var(--warn-line)}',
            '.ht-card .ht-note:first-child{margin-top:0}',
            '.ht-cast-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:0 0 2px}',
            '.ht-cast-item{display:flex;align-items:center;gap:7px;padding:7px 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--surface);min-width:0}',
            '.ht-cast-item.dis{opacity:.42}',
            '.ht-cast-lab{flex:1;min-width:0;font-size:11px;font-weight:500;color:var(--txt-2);line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.ht-stat{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0 6px}',
            '.ht-stat-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;border:1px solid var(--line);background:var(--surface);font-size:10px;color:var(--muted);line-height:1.6}',
            '.ht-stat-pill.ok{color:var(--ok);border-color:var(--ok-line);background:var(--ok-soft)}',
            '.ht-log{padding:9px 10px;border-style:dashed;border-color:var(--line);background:transparent}',
            '.ht-info-line{font-size:10.5px;color:var(--muted);line-height:1.6;word-break:break-word}',
            '.ht-info-line+.ht-info-line{margin-top:2px}',
            '.ht-info-line.head{color:var(--txt-2);font-weight:600}',
            '.ht-info-line.item{color:var(--muted);padding-left:6px}',
            '.ht-info-line.warn{color:#f2c88b}',
            '.rec-box{padding:8px 10px;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface);margin-bottom:8px}',
            '.rec-h{display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:700;color:var(--txt-2);margin-bottom:6px}',
            '.rec-h small{margin-left:auto;font-weight:400;color:var(--faint);font-size:10px}',
            '.rec-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}',
            '.rec-kv{display:flex;justify-content:space-between;gap:6px;font-size:11px;color:var(--muted);padding:3px 0;border-bottom:1px dashed var(--line)}',
            '.rec-kv b{color:var(--txt-2);font-weight:600;text-align:right}',
            '.rec-formula{font-size:10.5px;color:var(--muted);line-height:1.55;margin-top:5px;word-break:break-word}',
            '.rec-formula b{color:var(--txt-2);font-weight:600}',
            '.rec-notes{margin:4px 0 0;padding-left:16px;font-size:10.5px;color:var(--muted);line-height:1.6}',
            '#recSubs .row{align-items:flex-start}',
            '#recSubs .row .k{flex:1;min-width:0}',
            '#recSubs .row select{width:340px;max-width:66%;min-width:0;padding-right:6px;text-overflow:ellipsis}',
            '#recSubs .row input[type=number]{width:92px;flex:none}',
            '#recSubs .rec-formula{margin-top:6px}',
            '.rec-list{display:flex;flex-direction:column;gap:4px;margin-bottom:6px}',
            '.rec-card{display:flex;align-items:center;gap:7px;padding:7px 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--surface);flex-wrap:wrap}',
            '.rec-card.mega{border-color:var(--warn-line);background:rgba(240,180,95,.05)}',
            '.rec-idx{width:16px;flex:none;text-align:center;font-size:10px;color:var(--faint)}',
            '.rec-ico{width:28px;height:28px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.rec-main{flex:1;min-width:0}',
            '.rec-nm{display:block;font-size:11.5px;color:var(--txt);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-nm em{font-style:normal;color:var(--faint);font-weight:400;font-size:10px}',
            '.rec-shiny{width:12px;height:12px;object-fit:contain;vertical-align:-2px;margin-left:3px;flex:none}',
            '.rec-meta{display:block;font-size:10px;color:var(--muted);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.rec-val{flex:none;text-align:right;font-size:10.5px;color:#a9c9f8;white-space:nowrap;font-variant-numeric:tabular-nums}',
            '.rec-val small{font-size:9.5px;color:var(--muted);font-weight:400}',
            '.rec-tag{display:inline-block;margin-left:3px;padding:0 4px;border-radius:4px;background:var(--accent-soft);color:#a9c9f8;font-size:9.5px;font-weight:500;vertical-align:1px}',
            '.rec-tag.warn{background:var(--warn-soft);color:var(--warn)}',
            '.rec-tag.ok{background:var(--ok-soft);color:var(--ok)}',
            '.rec-row{display:flex;align-items:center;gap:6px;padding:5px 7px;border-radius:var(--r-sm);background:rgba(255,255,255,.025);font-size:11px;color:var(--txt-2)}',
            '.rec-row .rec-nm{font-size:11px}',
            '.rec-row .rec-st{flex:none;font-size:10px;color:var(--muted);white-space:nowrap}',
            '.rec-up{margin:0;padding-left:16px;font-size:10.5px;color:var(--txt-2);line-height:1.7}',
            '.rec-up .todo{color:var(--warn)}',
            '.rec-up .done{color:var(--ok)}',
            '.rec-ta{width:100%;min-height:120px;resize:vertical;border-radius:var(--r-sm);border:1px solid var(--line);background:#0a121f;color:var(--txt-2);font-size:10.5px;font-family:ui-monospace,Consolas,monospace;padding:7px;line-height:1.5;box-sizing:border-box;margin-bottom:6px}',
            '.rec-win{padding:9px 10px;border-radius:var(--r-md);border:1px solid var(--accent-line);background:linear-gradient(160deg,var(--accent-soft),rgba(255,255,255,.015));margin-bottom:8px}',
            '.rec-win-top{display:flex;align-items:center;gap:10px;margin:0 0 7px}',
            '.rec-win-num{flex:none;min-width:84px;text-align:center;font-size:28px;font-weight:800;line-height:1;font-family:ui-monospace,Consolas,monospace;color:#a9c9f8}',
            '.rec-win-num span{font-size:13px;font-weight:600;color:var(--muted);margin-left:1px}',
            '.rec-win-num.good,.rec-win-num.great{color:var(--ok)}',
            '.rec-win-num.fair{color:var(--warn)}',
            '.rec-win-num.weak,.rec-win-num.bad,.rec-win-num.dire{color:var(--bad)}',
            '.rec-win-info{flex:1;min-width:0}',
            '.rec-win-band{font-size:11.5px;font-weight:700;color:var(--txt);margin-bottom:4px}',
            '.rec-win-range{font-weight:400;font-size:10px;color:var(--muted);margin-left:4px}',
            '.rec-win-th{font-size:10px;color:var(--muted);margin-bottom:3px}',
            '.rec-win-th b.ok{color:var(--ok)}',
            '.rec-win-th b.warn{color:var(--warn)}',
            '.rec-win-bar{height:5px;border-radius:999px;background:rgba(255,255,255,.07);overflow:hidden}',
            '.rec-win-bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--accent),var(--ok))}',
            '.rec-win-bar i.fair{background:linear-gradient(90deg,var(--accent),var(--warn))}',
            '.rec-win-bar i.weak,.rec-win-bar i.bad,.rec-win-bar i.dire{background:linear-gradient(90deg,var(--warn),var(--bad))}',
            '.rec-warn{color:var(--warn)}',
            '.rec-win-stats{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 4px}',
            '.rec-win-stat{flex:1;min-width:88px;display:flex;flex-direction:column;gap:1px;padding:5px 7px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(0,0,0,.15)}',
            '.rec-win-stat em{font-style:normal;font-size:9.5px;color:var(--muted)}',
            '.rec-win-stat b{font-size:12.5px;color:var(--txt);font-family:ui-monospace,Consolas,monospace}',
            '.rec-card-btns{display:inline-flex;align-items:center;gap:4px;flex:none;margin-left:auto}',
            '.rec-mini{flex:none;height:24px;padding:0 7px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:var(--surface-2);color:var(--txt-2);font:10.5px/1 inherit;font-family:inherit;cursor:pointer;white-space:nowrap}',
            '.rec-mini:hover{background:var(--surface-3);color:var(--txt)}',
            '.rec-mini.rec-add{border-color:var(--ok-line);background:var(--ok-soft);color:#9fe7b8}',
            '.rec-mini.rec-add:hover{background:rgba(79,213,152,.22);color:#fff}',
            '.rec-inteam{flex:none;padding:2px 6px;border-radius:var(--r-xs);background:var(--ok-soft);color:var(--ok);font-size:10px;white-space:nowrap}',
            '.rec-detail{flex-basis:100%;margin:0 0 2px 23px;padding:6px 8px;border-radius:var(--r-sm);border:1px dashed var(--accent-line);background:rgba(0,0,0,.18);font-size:10.5px;color:var(--txt-2);line-height:1.55}',
            '.rec-detail-h{font-size:11px;font-weight:700;color:var(--txt);margin-bottom:3px}',
            '.rec-detail-h em{font-style:normal;font-weight:400;color:var(--faint);font-size:10px}',
            '.rec-detail-row{display:flex;gap:6px;align-items:baseline;padding:1px 0}',
            '.rec-detail-row span{flex:none;min-width:72px;color:var(--muted)}',
            '.rec-detail-row b{flex:1;min-width:0;color:var(--txt);font-weight:500;word-break:break-word}',
            '.rec-detail-warn{margin-top:3px;padding:4px 6px;border-radius:var(--r-xs);background:var(--warn-soft);color:#f2c88b}',
            '.rec-detail-ok{margin-top:3px;padding:4px 6px;border-radius:var(--r-xs);background:var(--ok-soft);color:var(--ok)}',
            '.rec-move-notice{padding:4px 7px;margin-bottom:5px;border-radius:var(--r-xs);background:var(--ok-soft);color:var(--ok);font-size:10.5px;line-height:1.5}',
            '.rec-move-ok{padding:5px 7px;border-radius:var(--r-xs);background:var(--ok-soft);color:var(--ok);font-size:10.5px;line-height:1.5}',
            '.rec-move-item{display:flex;align-items:center;gap:6px;padding:5px 0;border-bottom:1px dashed var(--line)}',
            '.rec-move-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;font-size:11px;color:var(--txt)}',
            '.rec-move-main em{font-style:normal;color:var(--faint);font-weight:400;font-size:10px}',
            '.rec-move-diff{font-size:10px;color:#f2c88b;word-break:break-word}',
            '.rec-move-all{margin-top:6px;text-align:right}',
            '.rec-pool-bar{display:flex;gap:4px;flex-wrap:wrap;margin:0 0 6px}',
            '.rec-pool-search{flex:1;min-width:120px;height:28px;padding:0 8px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:11px inherit;outline:none}',
            '.rec-pool-bar select{flex:none;height:28px;padding:0 5px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:10.5px inherit;outline:none;cursor:pointer}',
            '.rec-pool-count{font-size:10px;color:var(--faint);margin-bottom:4px}',
            '#recBoxList{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px}',
            '.rec-poke{display:flex;align-items:center;gap:5px;padding:5px 6px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(255,255,255,.025);font-size:10.5px;color:var(--txt-2);min-width:0}',
            '.rec-poke.can{cursor:pointer;border-color:var(--accent-line)}',
            '.rec-poke.can:hover{background:var(--accent-soft)}',
            '.rec-poke.pick{border-color:var(--warn-line);background:var(--warn-soft)}',
            '.rec-poke.in{border-color:var(--ok-line);background:var(--ok-soft)}',
            '.rec-poke .rec-ico{width:24px;height:24px}',
            '.rec-poke-nm{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;color:var(--txt)}',
            '.rec-poke-nm em{font-style:normal;font-weight:400;color:var(--faint);font-size:9.5px}',
            '.rec-poke-meta{display:none}',
            '.rec-poke .rec-tag{margin-left:0}',
            '.rec-poke[data-sp] .rec-poke-nm{flex:1}',
            // ---- UI 统一层：统一间距、控件尺寸、三级导航与信息条 ----
            '.s3-pane{display:none}',
            '.s3-pane.active{display:block}',
            '.cat.active img,.tab.active img,.tab3.active img{opacity:1}',
            '.tab3 img{width:12px;height:12px;object-fit:contain;image-rendering:pixelated;flex:none;opacity:.7}',
            '.upd-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 10px;border-radius:var(--r-sm);border:1px solid var(--accent-line);background:linear-gradient(180deg,rgba(91,155,245,.28),rgba(91,155,245,.12));color:#eaf3ff;font:inherit;font-size:11px;font-weight:700;line-height:1;white-space:nowrap;flex:none;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s,opacity .15s}',
            '.upd-btn:hover{background:rgba(91,155,245,.32);border-color:#7db2ff;box-shadow:0 0 0 2px rgba(91,155,245,.16)}',
            '.upd-btn:active{transform:translateY(1px)}',
            '.upd-btn:disabled,.upd-btn.busy{opacity:.62;cursor:progress;box-shadow:none;transform:none;border-color:var(--line-2)}',
            '.upd-toast{position:absolute;left:12px;right:12px;top:calc(100% + 6px);z-index:30;display:none;padding:7px 10px;border-radius:var(--r-sm);border:1px solid var(--line-2);background:#101b2d;color:var(--txt-2);font-size:11px;font-weight:500;line-height:1.5;text-align:left;white-space:normal;box-shadow:0 10px 26px rgba(0,0,0,.55);animation:pcIn .14s ease-out}',
            '.upd-toast.show{display:block}',
            '.upd-toast.ok{color:#b6f0d2;border-color:var(--ok-line);background:rgba(14,35,29,.97)}',
            '.upd-toast.bad{color:#ffc2c2;border-color:rgba(239,125,125,.45);background:rgba(44,20,24,.97)}',
            '.upd-toast a{color:#8fc0ff;text-decoration:underline;cursor:pointer}',
            '.swrow .lab small{margin-top:0;font-size:10.5px;font-weight:400;color:var(--muted);line-height:1.4}',
            '.k small{font-size:10.5px;color:var(--muted);font-weight:400;line-height:1.4}',
            '.row input,.row select,.ugbar select{width:var(--ctl-w);height:28px;padding:0 7px;font-size:11.5px;border-radius:var(--r-xs)}',
            '.row input{text-align:right}',
            '.row select,.ugbar select{font-family:inherit;text-align:left;padding-right:2px}',
            // 经验页：填写框 + 常用档位下拉
            '.row .xpcombo{display:inline-flex;align-items:center;gap:4px;flex:none}',
            '.row .xpcombo input[type=number]{width:58px;flex:none;min-width:0;text-align:right}',
            '.row .xpcombo select{width:66px;flex:none;min-width:0;padding:0 2px 0 5px}',
            '.enc-spinfo:empty,.hint:empty{display:none}',
            '.taste-sel{width:148px;flex:none;height:28px;padding:0 6px;border-radius:var(--r-xs);border:1px solid var(--line-2);background:#0a121f;color:var(--txt);font:11.5px/1.4 inherit;outline:none;cursor:pointer;text-overflow:ellipsis}',
            '.slot-presets{flex-wrap:wrap;margin:0 0 8px}',
            '.slot-presets button{flex:1;min-width:68px}',
            '#paneFarm .enc-sel{margin-bottom:6px}',
            '#paneDrop .drop-acts{margin:0 0 10px}',
            '.ht-ctrl .ht-btn{height:30px;font-size:11.5px}',
            '#paneTaste .row{min-height:40px}',
            '#paneHatch .ht-stat{margin:0 0 8px}',
            '#paneHatch .ht-log{margin-bottom:0}',
            // ---- 世界首领：三队 × 6 只分队展示 + 逐队一键上场 ----
            '.wb-teams{display:flex;gap:5px;margin:0 0 6px;flex-wrap:wrap}',
            '.wb-team-tab{flex:1 1 0;min-width:88px;height:30px;padding:0 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:var(--surface);color:var(--muted);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s}',
            '.wb-team-tab:hover{background:var(--surface-2);color:var(--txt)}',
            '.wb-team-tab.active{background:var(--accent-soft);border-color:var(--accent-line);color:#eef5ff}',
            '.wb-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 6px;padding:5px 8px;border-radius:var(--r-sm);border:1px solid var(--line);background:rgba(255,255,255,.02);font-size:11px;color:var(--muted)}',
            '.wb-bar b{color:#ffd98a;font-weight:700}',
            '.wb-apply-one{flex:none;height:26px;padding:0 10px;border-radius:var(--r-xs);border:1px solid #3bc283;background:linear-gradient(180deg,#2fae71,#208554);color:#fff;font:11px/1 inherit;font-weight:700;cursor:pointer;white-space:nowrap}',
            '.wb-apply-one:hover{filter:brightness(1.08)}',
            '.wb-cards{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;align-items:start;margin:0 0 6px}',
            '.wb-cards>.pred-empty{grid-column:1/-1}',
            '.wb-cards .rec-card{display:flex;flex-direction:column;align-items:center;text-align:center;gap:3px;padding:7px 4px 6px;margin:0;min-width:0;flex-wrap:nowrap}',
            '.wb-cards .rec-card .rec-ico{width:34px;height:34px;object-fit:contain;image-rendering:pixelated;flex:none}',
            '.wb-cards .rec-card .rec-nm{display:block;width:100%;font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
            '.wb-cards .rec-card .rec-nm em{font-style:normal;color:var(--faint);font-weight:400;font-size:9px}',
            '.wb-cards .rec-card .rec-meta{display:block;max-width:100%;font-size:9.5px;color:var(--muted);margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
            '.wb-cards .rec-card .rec-val{font-size:11px;font-weight:700;color:#ffd98a;white-space:nowrap;flex:none}',
            '.wb-cards .rec-card .rec-card-detail{width:100%;height:22px;padding:0;margin:0;font-size:10px;flex:none}',
            '.wb-cards .rec-card .rec-card-join{width:100%;height:22px;padding:0;margin:0;font-size:10px;flex:none;display:flex;align-items:center;justify-content:center}',
            '.wb-cards .rec-card .rec-inteam.rec-card-join{width:100%;height:22px;box-sizing:border-box}',
            '.wb-cards .rec-detail{grid-column:1/-1;width:100%;margin:0}',
            '@media (max-width:560px){.wb-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}',
            // ---- 头部：品牌标识 / 版本徽标 / 装饰 ----
            '.head{background:linear-gradient(180deg,rgba(91,155,245,.12),rgba(13,21,35,0) 92%),var(--bg-2);border-bottom-color:var(--line-2);gap:8px}',
            '.head::after{content:"";position:absolute;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,var(--accent),#7fd6ff 42%,rgba(127,214,255,0));opacity:.85}',
            '.brand{flex:1;gap:8px}',
            '.brand-logo{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border-radius:9px;border:1px solid var(--accent-line);background:linear-gradient(160deg,var(--accent-soft),rgba(255,255,255,.02));box-shadow:inset 0 1px 0 rgba(255,255,255,.08)}',
            '.brand-txt{flex:1;flex-direction:column;align-items:flex-start;gap:0;min-width:0;line-height:1.25}',
            '.brand-txt .ttl{max-width:100%}',
            '.brand-sub{font-size:9px;font-weight:600;letter-spacing:.08em;color:var(--muted);white-space:nowrap}',
            '.ver-chip{display:inline-flex;align-items:center;height:18px;padding:0 7px;flex:none;border-radius:999px;border:1px solid var(--accent-line);background:var(--accent-soft);color:#bcd8ff;font:600 9.5px/1 ui-monospace,Consolas,monospace;letter-spacing:.02em;cursor:pointer;transition:background .15s,color .15s,border-color .15s}',
            '.ver-chip:hover{background:rgba(91,155,245,.24);color:#fff;border-color:#7db2ff}',
            '.upd-btn{flex:none}',
            // ---- 分类导航 / 分区标题 / 卡片装饰 ----
            '.cats{box-shadow:inset 0 1px 0 rgba(255,255,255,.03)}',
            '.cat.active{background:linear-gradient(180deg,rgba(91,155,245,.24),rgba(91,155,245,.10));box-shadow:inset 0 0 0 1px rgba(127,178,255,.18),0 1px 0 rgba(0,0,0,.2)}',
            '.sec-h{margin:14px 0 7px;padding:3px 8px 3px 9px;border-left:3px solid var(--accent);border-radius:0 var(--r-xs) var(--r-xs) 0;background:linear-gradient(90deg,var(--accent-soft),rgba(91,155,245,0) 68%)}',
            '.card,.swrow,.ht-ctrl,.ht-card{box-shadow:inset 0 0 0 1px rgba(255,255,255,.015)}',
            // ---- 底部信息栏（版本标识） ----
            '.panel-foot{display:flex;align-items:center;gap:6px;margin:14px 0 0;padding:8px 2px 0;border-top:1px solid var(--line);font-size:10px;color:var(--faint);letter-spacing:.02em}',
            '.panel-foot .foot-dot{width:6px;height:6px;flex:none;border-radius:50%;background:var(--ok);box-shadow:0 0 0 3px var(--ok-soft)}',
            '.panel-foot .foot-sp{flex:1}',
            '.panel-foot .foot-ver{padding:1px 6px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--muted);font:600 9.5px/1.5 ui-monospace,Consolas,monospace;cursor:pointer}',
            '.panel-foot .foot-ver:hover{color:var(--txt);border-color:var(--line-2)}',
    ].join('');

    // ---- 游戏内嵌入口：面板宿主挂进游戏 #app，顶栏「在线信息」左侧放游戏风格的打开按钮 ----
    var recEntry = { btn: null, style: null, mo: null, timer: 0, onResize: null };
    var REC_ENTRY_CSS = [
        '#pc-tb-open{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--control-h,38px);padding:0 12px 0 10px;box-sizing:border-box;border:2px solid var(--line,rgba(146,170,212,.32));border-radius:999px;background:transparent;color:var(--text,#e8eff9);font:inherit;font-size:var(--fs-caption,12px);font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;transition:border-color .15s,background .15s,transform .1s;-webkit-tap-highlight-color:transparent}',
        '#pc-tb-open:hover{border-color:var(--line-hover,rgba(146,170,212,.6));background:var(--panel-2,rgba(146,170,212,.1))}',
        '#pc-tb-open:active{transform:scale(.97)}',
        '#pc-tb-open.open{border-color:var(--accent,var(--red,#e35d5d));background:var(--panel-2,rgba(146,170,212,.1))}',
        '#pc-tb-open img{width:22px;height:22px;object-fit:contain;image-rendering:pixelated;display:block;flex:none}',
        '#pc-tb-open .l{display:inline-block;line-height:1}',
        '@media (max-width:720px){#pc-tb-open{width:var(--control-h,38px);padding:0}#pc-tb-open .l{display:none}}'
    ].join('');
    function recEntryEnsureStyle() {
        try {
            if (recEntry.style && recEntry.style.parentNode) return;
            if (typeof document === 'undefined' || !document.head || !document.createElement) return;
            var st = document.getElementById ? document.getElementById('pc-tb-entry-style') : null;
            if (!st) {
                st = document.createElement('style');
                st.id = 'pc-tb-entry-style';
                st.textContent = REC_ENTRY_CSS;
                document.head.appendChild(st);
            }
            recEntry.style = st;
        } catch (e) { /* ignore */ }
    }
    function recEntryPosition() {
        if (!ui || !ui.panel || !ui.panel.style) return;
        var vw = 1024, vh = 768;
        try {
            if (typeof window !== 'undefined' && window) {
                vw = window.innerWidth || vw;
                vh = window.innerHeight || vh;
            }
            if (document.documentElement) {
                vw = document.documentElement.clientWidth || vw;
                vh = document.documentElement.clientHeight || vh;
            }
        } catch (e0) { /* ignore */ }
        var top = 64, right = 16, maxH = Math.max(160, vh - 80);
        try {
            var bar = document.querySelector ? (document.querySelector('#topbar') || document.querySelector('.topbar')) : null;
            var acts = bar && bar.querySelector ? (bar.querySelector('.tb-acts') || bar) : bar;
            var br = bar && bar.getBoundingClientRect ? bar.getBoundingClientRect() : null;
            var ar = acts && acts.getBoundingClientRect ? acts.getBoundingClientRect() : null;
            if (br && br.height > 0) top = Math.max(8, Math.round(br.bottom + 8));
            if (ar && ar.width > 0) {
                right = Math.max(12, Math.round(vw - ar.right));
                if (!(br && br.height > 0)) top = Math.max(8, Math.round(ar.bottom + 8));
            }
            maxH = Math.max(160, Math.floor(vh - top - 12));
        } catch (e1) { /* ignore */ }
        var stl = ui.panel.style;
        stl.top = top + 'px';
        stl.right = right + 'px';
        stl.left = 'auto';
        stl.bottom = 'auto';
        stl.maxHeight = maxH + 'px';
    }
    function recEntryToggle(force) {
        if (!ui || !ui.panel) return false;
        panelOpen = typeof force === 'boolean' ? force : !panelOpen;
        if (ui.panel.classList) ui.panel.classList.toggle('open', panelOpen);
        if (recEntry.btn) {
            recEntry.btn.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
            if (recEntry.btn.classList) recEntry.btn.classList.toggle('open', panelOpen);
        }
        if (panelOpen) {
            recEntryPosition();
            if (activeTab === 'drop') renderPrediction();
            if (activeTab === 'hatch') renderHatch();
        }
        return panelOpen;
    }
    function recEntryMount() {
        // 1) 宿主挂进游戏容器 #app（脚本面板成为游戏 DOM 的一部分；找不到时退回 body）
        try {
            var app = document.getElementById ? document.getElementById('app') : null;
            if (!app && document.querySelector) app = document.querySelector('#app');
            var parent = app || document.body || document.documentElement;
            var hostEl = ui && ui.host;
            if (parent && hostEl && hostEl.parentNode !== parent && parent.appendChild) parent.appendChild(hostEl);
        } catch (e0) { /* ignore */ }
        // 2) 顶栏按钮：紧贴「在线信息」#tb-online 左侧
        if (recEntry.btn && recEntry.btn.parentNode) return true;
        var acts = null;
        try {
            acts = document.querySelector ? (document.querySelector('#topbar .tb-acts') || document.querySelector('#topbar') || document.querySelector('.tb-acts')) : null;
        } catch (e1) { acts = null; }
        if (!acts || !acts.appendChild) return false;
        recEntryEnsureStyle();
        var btn = null;
        try {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'pc-tb-open';
            btn.title = 'PokeCatch 助手 v' + SCRIPT_VERSION + '（点击打开 / 收起助手面板）';
            btn.setAttribute('aria-label', '打开 PokeCatch 助手面板');
            btn.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
            btn.innerHTML = '<img src="' + ASSET_BASE + 'items/poke-ball.png" alt=""><span class="l">助手</span>';
            btn.addEventListener('click', function (e) {
                if (e && e.stopPropagation) e.stopPropagation();
                recEntryToggle();
            });
        } catch (e2) { btn = null; }
        if (!btn) return false;
        var ref = null;
        try { ref = document.getElementById ? document.getElementById('tb-online') : null; } catch (e3) { ref = null; }
        if (!ref && acts.querySelector) { try { ref = acts.querySelector('#tb-online'); } catch (e4) { ref = null; } }
        try {
            if (ref && ref.parentNode === acts && acts.insertBefore) acts.insertBefore(btn, ref);
            else if (acts.firstChild && acts.insertBefore) acts.insertBefore(btn, acts.firstChild);
            else acts.appendChild(btn);
        } catch (e5) {
            try { acts.appendChild(btn); } catch (e6) { return false; }
        }
        recEntry.btn = btn;
        if (panelOpen && btn.classList) btn.classList.add('open');
        return true;
    }
    function recEntryInstall() {
        try { recEntryMount(); } catch (e) { /* ignore */ }
        try {
            if (!recEntry.mo && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
                recEntry.mo = new MutationObserver(function () {
                    if (!recEntry.btn || !recEntry.btn.parentNode) { try { recEntryMount(); } catch (e) { /* ignore */ } }
                });
                recEntry.mo.observe(document.body, { childList: true, subtree: true });
            }
        } catch (e) { /* ignore */ }
        try {
            if (!recEntry.timer && typeof setInterval === 'function') {
                recEntry.timer = setInterval(function () {
                    try { if (!recEntry.btn || !recEntry.btn.parentNode) recEntryMount(); } catch (e) { /* ignore */ }
                }, 1000);
            }
        } catch (e) { /* ignore */ }
        try {
            var win = (typeof window !== 'undefined' && window) ? window : null;
            if (win && win.addEventListener && !recEntry.onResize) {
                recEntry.onResize = function () { if (panelOpen) recEntryPosition(); };
                win.addEventListener('resize', recEntry.onResize);
            }
        } catch (e) { /* ignore */ }
        try {
            var entryHost = (typeof window !== 'undefined' && window) ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
            if (entryHost) entryHost.__pcEntry = { mount: recEntryMount, toggle: recEntryToggle, position: recEntryPosition };
        } catch (e) { /* ignore */ }
    }

    // ---- 脚本更新：打开油猴更新页（站点 CSP 禁止跨域 fetch，无法在页面内直接下载比对版本） ----
    function updToastShow(html, kind) {
        if (!ui || !ui.updToast) return;
        var el = ui.updToast;
        el.className = 'upd-toast show' + (kind ? ' ' + kind : '');
        el.innerHTML = html;
        if (updToastTimer) { try { clearTimeout(updToastTimer); } catch (e) { /* ignore */ } updToastTimer = 0; }
        updToastTimer = setTimeout(function () {
            updToastTimer = 0;
            if (ui && ui.updToast) ui.updToast.className = 'upd-toast';
        }, kind === 'bad' ? 10000 : 7000);
    }
    function updSetBusy(busy) {
        updBusy = !!busy;
        if (!ui || !ui.updBtn) return;
        ui.updBtn.disabled = !!busy;
        if (ui.updBtn.classList) {
            if (busy) ui.updBtn.classList.add('busy'); else ui.updBtn.classList.remove('busy');
        }
        ui.updBtn.textContent = busy ? '更新中…' : '脚本更新';
        try { ui.updBtn.setAttribute('aria-busy', busy ? 'true' : 'false'); } catch (e) { /* ignore */ }
    }
    function updRun() {
        if (updBusy) return;
        if (!ui || !ui.updBtn) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            updToastShow('更新失败：当前设备处于离线状态，请连接网络后重试。', 'bad');
            return;
        }
        updSetBusy(true);
        updToastShow('正在打开发更新页面（当前 v' + hEsc(SCRIPT_VERSION) + '）…', '');
        var w = null;
        try { w = window.open(SCRIPT_UPDATE_PAGE, '_blank'); } catch (e) { w = null; }
        if (!w) {
            updSetBusy(false);
            updToastShow('更新失败：浏览器拦截了新窗口。请允许本站弹出窗口后重试，或' +
                '<a href="' + hEsc(SCRIPT_UPDATE_PAGE) + '" target="_blank" rel="noopener">手动打开更新页面</a>。', 'bad');
            return;
        }
        try { w.opener = null; } catch (e) { /* ignore */ }
        setTimeout(function () {
            updSetBusy(false);
            updToastShow('已打开脚本更新页面：请在打开的页面中点击「更新 / 重新安装」确认；若提示已是最新版本则无需更新，完成后刷新本页生效。' +
                '若页面未加载，可<a href="' + hEsc(SCRIPT_UPDATE_PAGE) + '" target="_blank" rel="noopener">点此重试</a>。', 'ok');
        }, 350);
    }

    function mount() {
        if (ui) return;
        var host = document.createElement('div');
        host.id = 'pc-capture-tamper-host';
        host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483000;pointer-events:none;';
        var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
        try {
            root.addEventListener('error', function (e) {
                var t = e && e.target;
                if (t && t.tagName === 'IMG') { t.style.display = 'none'; }
            }, true);
        } catch (e) { /* ignore */ }

        var decoImg = function (cls, path) {
            return '<img class="' + cls + '" src="' + ASSET_BASE + path + '" alt="">';
        };
        var secIco = function (path) { return decoImg('sec-ico', path); };
        root.innerHTML = [
            '<style>',
            REC_PANEL_CSS,
            '</style>',
            '<div class="wrap">',
            '  <div class="panel" id="panel">',
            '    <div class="head">',
            '      <div class="brand">',
            '        <span class="brand-logo"><img class="brand-ico" src="' + ASSET_BASE + 'items/poke-ball.png" alt=""></span>',
            '        <div class="brand-txt">',
            '          <span class="brand-sub">POKECATCH 助手</span>',
            '          <span class="ttl" id="ttl">捕捉概率修改</span>',
            '        </div>',
            '        <span class="ver-chip" id="verBadge" title="当前脚本版本 v' + SCRIPT_VERSION + ' · 点击查看">v' + SCRIPT_VERSION + '</span>',
            '      </div>',
            '      <button type="button" class="upd-btn" id="updBtn" title="当前 v' + SCRIPT_VERSION + ' · 打开更新页面检查新版本">脚本更新</button>',
            '      <div class="upd-toast" id="updToast" role="status" aria-live="polite"></div>',
            '    </div>',
            '    <div class="cats" id="catBar">',
            '      <button type="button" class="cat" id="catPred" data-cat="pred" title="预测">' + secIco('ui/mega-symbol.png') + '预测</button>',
            '      <button type="button" class="cat" id="catLoop" data-cat="loop" title="循环">' + secIco('ui/tallgrass-icon.png') + '循环</button>',
            '      <button type="button" class="cat active" id="catMod" data-cat="mod" title="修改">' + secIco('items/poke-ball.png') + '修改</button>',
            '    </div>',
            '    <div class="tabs" id="tabBar">',
            '      <div class="sub-tabs" id="subPred" data-cat="pred">',
            '        <button type="button" class="tab" id="tabDrop">' + secIco('ui/underground/geode-rare.png') + '掉落</button>',
            '        <button type="button" class="tab" id="tabHatch">' + secIco('items/mystery-egg.png') + '孵蛋</button>',
            '      </div>',
            '      <div class="sub-tabs" id="subLoop" data-cat="loop">',
            '        <button type="button" class="tab" id="tabFarm">' + secIco('ui/tallgrass-icon.png') + '循环</button>',
            '      </div>',
            '      <div class="sub-tabs active" id="subMod" data-cat="mod">',
            '        <button type="button" class="tab active" id="tabCap">' + secIco('items/poke-ball.png') + '捕捉</button>',
            '        <button type="button" class="tab" id="tabXp">' + secIco('items/rare-candy.png') + '经验</button>',
            '        <button type="button" class="tab" id="tabEnc">' + secIco('ui/shiny-charm.png') + '遭遇</button>',
            '        <button type="button" class="tab" id="tabTaste">' + secIco('items/mystery-candy.png') + '口味</button>',
            '        <button type="button" class="tab" id="tabCasino">' + secIco('ui/mega-symbol.png') + '游戏城</button>',
            '      </div>',
            '    </div>',
            '    <div class="status" id="status">等待游戏配置</div>',
            '    <div class="diag" id="diag"></div>',
            // ---------------- 捕捉页
            '    <div class="pane active" id="paneCap">',
            '      <div class="swrow" id="swrowCap">',
            '        <span class="lab">启用捕捉修改</span>',
            '        <label class="sw" title="捕捉开关"><input type="checkbox" id="capOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="card">',
            '        <div class="row"><span class="k">普通捕捉加成<small>255 = 必中</small></span><select id="bonus">' + optHtml(BONUS_OPTS, function (v) { return v === 255 ? '255（必中）' : String(v); }) + '</select></div>',
            '        <div class="row"><span class="k">捕捉概率上限<small>原版 1</small></span><select id="max">' + optHtml(CAPMAX_OPTS) + '</select></div>',
            '        <div class="row"><span class="k">传说 / 幻兽<small>255 = 必中</small></span><select id="legend">' + optHtml(LEGEND_OPTS, function (v) { return v === 255 ? '255（必中）' : String(v); }) + '</select></div>',
            '      </div>',
            '      <div class="card">',
            '        <div class="row"><span class="k">游走神兽捕捉 %<small>原版 <span class="ov" id="ovRoam">4</span>%</small></span><select id="roamPct">' + optHtml(PCT_OPTS.roam, '%') + '</select></div>',
            '        <div class="row"><span class="k">世界 Boss 捕捉 %<small>原版 <span class="ov" id="ovWorld">1</span>%</small></span><select id="worldPct">' + optHtml(PCT_OPTS.world, '%') + '</select></div>',
            '        <div class="row"><span class="k">团队战捕捉 %<small>原版 <span class="ov" id="ovRaid">1</span>%</small></span><select id="raidPct">' + optHtml(PCT_OPTS.raid, '%') + '</select></div>',
            '        <div class="row"><span class="k">团队战保底次数<small>原版 <span class="ov" id="ovPity">150</span> 次</small></span><select id="raidPity">' + optHtml(PITY_OPTS, function (v) { return v + ' 次' + (v === 2 ? '（推荐）' : v === 150 ? '（原版）' : ''); }) + '</select></div>',
            '        <div class="row"><span class="k">炫彩精英捕捉 %<small>原版 <span class="ov" id="ovChroma">1</span>%</small></span><select id="chromaPct">' + optHtml(PCT_OPTS.chroma, '%') + '</select></div>',
            '      </div>',
            '      <div class="swrow" id="swrowFixed">',
            '        <span class="lab">修改固定捕获率战斗</span>',
            '        <label class="sw" title="固定捕获率战斗开关"><input type="checkbox" id="fixedOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="card">',
            '        <div class="row"><span class="k">固定捕获率战斗捕捉 %<small>100% = 必中</small></span><select id="fixedPct">' + optHtml(PCT_OPTS.fixed, '%') + '</select></div>',
            '      </div>',
            '      <div class="btns">',
            '        <button type="button" class="primary" id="capPreset">一键必中</button>',
            '        <button type="button" id="capOrig">原始数值</button>',
            '      </div>',
            '    </div>',
            // ---------------- 经验页
            '    <div class="pane" id="paneXp">',
            '      <div class="swrow" id="swrowXp">',
            '        <span class="lab">启用经验修改</span>',
            '        <label class="sw" title="经验开关"><input type="checkbox" id="xpOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="card">',
            '        <div class="row"><span class="k">每级所需击倒数<small>原版 <span class="ov" id="ovWins">15</span> · 可填写或下拉选择</small></span>' + xpComboHtml('wins', XP_WINS_OPTS) + '</div>',
            '        <div class="row"><span class="k">升级经验倍率<small>原版 <span class="ov" id="ovScale">3</span> · 可填写或下拉选择</small></span>' + xpComboHtml('scale', XP_SCALE_OPTS) + '</div>',
            '        <div class="row"><span class="k">出战成员倍率<small>可填写或下拉选择</small></span>' + xpComboHtml('activeBonus', XP_ACTIVE_OPTS) + '</div>',
            '        <div class="row"><span class="k">伙伴经验倍率<small>可填写或下拉选择</small></span>' + xpComboHtml('buddyMult', XP_BUDDY_OPTS) + '</div>',
            '        <div class="row"><span class="k">离线经验倍率<small>原版 <span class="ov" id="ovBonus">1.1 / 1.3 / 1</span> · 可填写或下拉选择</small></span>' + xpComboHtml('offlineMult', XP_OFFLINE_OPTS) + '</div>',
            '      </div>',
            '      <div class="hint" id="xpInfo"></div>',
            '      <div class="btns">',
            '        <button type="button" class="primary" id="xpPreset">极速升级</button>',
            '        <button type="button" id="xpOrig">原始数值</button>',
            '      </div>',
            '    </div>',
            // ---------------- 遭遇页（三级：当前地点 / 异色 / 按宝可梦 / 按地点）
            '    <div class="pane" id="paneEnc">',
            '      <div class="swrow" id="swrowEnc">',
            '        <span class="lab">启用遭遇权重修改</span>',
            '        <label class="sw" title="遭遇开关"><input type="checkbox" id="encOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="sub3-tabs active" id="sub3Enc" data-pane="enc">',
            '        <button type="button" class="tab3 active" data-s3="cur">' + secIco('ui/town-map.png') + '当前地点</button>',
            '        <button type="button" class="tab3" data-s3="rate">' + secIco('ui/shiny-charm.png') + '异色</button>',
            '        <button type="button" class="tab3" data-s3="species">' + secIco('pokemon/25.png') + '按宝可梦</button>',
            '        <button type="button" class="tab3" data-s3="loc">' + secIco('ui/tallgrass-icon.png') + '按地点</button>',
            '        <button type="button" class="tab3" data-s3="rare" title="稀有出现概率">' + secIco('ui/underground/geode-rare.png') + '稀有</button>',
            '      </div>',
            '      <div class="s3-pane active" data-s3-pane="enc" data-s3="cur">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/town-map.png') + '当前地点宝可梦概率</span><span class="enc-cur-meta" id="encCurMeta">读取中</span><button type="button" class="mini ghost" id="encCurRefresh" title="重新读取当前地点">↻ 刷新</button></div>',
            '        <div class="ug-list enc-list enc-cur-list" id="encCurBox"></div>',
            '        <div class="btns" id="encCurBtns"><button type="button" class="mini ghost enc-hide" id="encCurPick">在「按地点」中定位</button></div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="enc" data-s3="rate">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/shiny-charm.png') + '异色概率（野生遭遇 + 地下化石）</span></div>',
            '        <div class="swrow" id="swrowShiny">',
            '          <span class="lab">启用异色概率修改</span>',
            '          <label class="sw" title="异色概率开关（野生遭遇 + 地下化石复活）"><input type="checkbox" id="shinyOn"><span class="sl"></span></label>',
            '        </div>',
            '        <div class="card">',
            '          <div class="row">',
            '            <span class="k">基础概率<small>1/N · 原版 1/<span class="ov" id="ovShinyRate">2048</span></small><br><small>同时作用于地下通道化石复活</small></span>',
            '            <select id="shinyDen">' + optHtml(SHINY_OPTS, function (v) { return '1/' + v + (v === 1 ? '（必出）' : v === 2048 ? '（原版）' : ''); }) + '</select>',
            '          </div>',
            '        </div>',
            '        <div class="enc-spinfo" id="shinyInfo"></div>',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/shiny-charm.png') + '交易页提示</span></div>',
            '        <div class="swrow" id="swrowTradeDup">',
            '          <span class="lab">高亮重复宝可梦<small>交易页标出重复与已有的闪光 / 普通宝可梦</small></span>',
            '          <label class="sw" title="交易页重复闪光高亮开关"><input type="checkbox" id="tradeDupOn"><span class="sl"></span></label>',
            '        </div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="enc" data-s3="species">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('pokemon/25.png') + '按宝可梦搜索</span></div>',
            '        <input type="text" class="enc-find" id="encSpFind" placeholder="名称或编号，如 小火龙 / 4">',
            '        <div id="encSpWrap">',
            '          <select class="enc-sel" id="encSpPick" title="匹配到的宝可梦"></select>',
            '          <div class="enc-spinfo" id="encSpInfo"></div>',
            '          <div class="ug-list enc-list" id="encSpList"></div>',
            '        </div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="enc" data-s3="loc">',
            '        <div id="encLocWrap">',
            '          <div class="sec-h"><span class="sec-title">' + secIco('ui/town-map.png') + '按地点修改</span><small id="encLocMeta">读取中</small></div>',
            '          <input type="text" class="enc-find" id="encLocFind" placeholder="筛选地点">',
            '          <select class="enc-sel" id="encLoc"></select>',
            '          <div class="ugbar">',
            '            <span class="k">层 / 条件<small id="encLayerMeta"></small></span>',
            '            <button type="button" class="mini ghost" id="encClearLoc" title="恢复本地点原始权重">还原本地点</button>',
            '          </div>',
            '          <select class="enc-sel" id="encLayer"></select>',
            '          <input type="text" class="enc-find" id="encRowFind" placeholder="筛选物种（名称 / 编号）">',
            '          <div class="ug-list enc-list" id="encList"></div>',
            '          <div class="btns"><button type="button" id="encOrig">全部还原</button></div>',
            '        </div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="enc" data-s3="rare">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/underground/geode-rare.png') + '稀有出现</span><small class="enc-cur-meta" id="encRareMeta"></small></div>',
            '        <div class="ug-list enc-list" id="encRareList"></div>',
            '        <div class="btns"><button type="button" id="encRareOrig">全部还原</button></div>',
            '      </div>',
            '    </div>',
            // ---------------- 掉落页（三级：预测 / 掉率 / 章节 Boss / 地下通道）
            '    <div class="pane" id="paneDrop">',
            '      <div class="swrow" id="swrowDrop">',
            '        <span class="lab">启用掉落修改</span>',
            '        <label class="sw" title="掉落开关"><input type="checkbox" id="dropOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="sub3-tabs active" id="sub3Drop" data-pane="drop">',
            '        <button type="button" class="tab3 active" data-s3="pred">' + secIco('ui/mega-symbol.png') + '预测</button>',
            '        <button type="button" class="tab3" data-s3="rate">' + secIco('ui/underground/geode-rare.png') + '掉率</button>',
            '        <button type="button" class="tab3" data-s3="boss">' + secIco('ui/underground/geode-legendary.png') + '章节 Boss</button>',
            '        <button type="button" class="tab3" data-s3="ug">' + secIco('ui/town-map.png') + '地下通道</button>',
            '      </div>',
            '      <div class="s3-pane active" data-s3-pane="drop" data-s3="pred">',
            '        <div class="pred-box" id="predBox">',
            '          <button type="button" class="fold-h" id="predToggle" aria-expanded="true" title="收起 / 展开">',
            '            <span class="fold-arrow">▾</span>',
            '            <span class="fold-title">Mega 石预测</span>',
            '            <span class="pred-sum" id="predSum">读取中</span>',
            '          </button>',
            '          <div class="fold-body" id="predBody">',
            '            <div class="pred-msg" id="predMsg"></div>',
            '            <div class="pred-list" id="predList"></div>',
            '          </div>',
            '        </div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="drop" data-s3="rate">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/mega-symbol.png') + 'Mega 石掉落概率</span></div>',
            '        <div class="card">',
            '          <div class="row"><span class="k">野生 Mega 石掉率 ×<small>原版 <span class="ov" id="ovWild">1% / 1.5% / 3%</span></small></span><select id="wildMult">' + optHtml(WILD_MULT_OPTS, function (v) { return '×' + v; }) + '</select></div>',
            '          <div class="row"><span class="k">至高晶洞掉率 %<small>原版 <span class="ov" id="ovGeodeRate">10</span>%</small></span><select id="geodePct">' + optHtml(PCT_OPTS.geode, '%') + '</select></div>',
            '          <div class="row"><span class="k">章节 Boss 掉率 %<small>原版 <span class="ov" id="ovChapterRate">3</span>%</small></span><select id="chapterPct">' + optHtml(PCT_OPTS.chapter, '%') + '</select></div>',
            '          <div class="row"><span class="k">章节 Boss 异色 %<small>原版 <span class="ov" id="ovChapterShiny">10</span>%</small></span><select id="chapterShinyPct">' + optHtml(PCT_OPTS.chapterShiny, '%') + '</select></div>',
            '        </div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="drop" data-s3="boss">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/underground/geode-legendary.png') + '章节 Boss 单独掉率</span></div>',
            '        <div class="ug-list" id="bossGemList">' + BOSS_GEMS.map(function (b) {
                return '<div class="ugrow"><img class="row-ico" src="' + ASSET_BASE + 'items/' + b.key + '.png" alt=""><span class="ugn">' + b.name + '</span>' +
                    '<span class="ugp" id="bossP_' + b.key + '">—</span>' +
                    '<select class="ugsel" id="bossG_' + b.key + '" data-boss="' + b.key + '" title="跟随全局或单独设置"><option value="">跟随全局</option>' +
                    optHtml(BOSS_GEM_OPTS, function (v) { return v === 100 ? '100%（必掉）' : v + '%'; }) + '</select></div>';
            }).join('') + '</div>',
            '        <div class="btns">',
            '          <button type="button" class="primary" id="bossGemAll">全部必掉</button>',
            '          <button type="button" id="bossGemFollow">全部跟随全局</button>',
            '        </div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="drop" data-s3="ug">',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/underground/geode-rare.png') + '地下通道掉落</span></div>',
            '        <div class="card">',
            '          <div class="row"><span class="k">全局掉落倍率<small>原版 ×<span class="ov" id="ovUgLoot">1.2</span></small></span><select id="ugLootMult">' + optHtml(UG_LOOT_OPTS, function (v) { return '×' + v; }) + '</select></div>',
            '          <div class="row"><span class="k">墙壁掷骰次数<small>原版 <span class="ov" id="ovUgWall">2</span> 次</small></span><select id="ugWallRolls">' + optHtml(ROLL_OPTS, function (v) { return v + ' 次'; }) + '</select></div>',
            '          <div class="row"><span class="k">守卫掷骰次数<small>原版 <span class="ov" id="ovUgGuard">2</span> 次</small></span><select id="ugGuardRolls">' + optHtml(ROLL_OPTS, function (v) { return v + ' 次'; }) + '</select></div>',
            '        </div>',
            '        <div class="sec-h"><span class="sec-title">' + secIco('items/rare-candy.png') + '各物品权重</span></div>',
            '        <div class="ugbar">',
            '          <span class="k">深度段</span>',
            '          <select id="ugBand">' + UG_BANDS.map(function (b) {
                    return '<option value="' + b.idx + '"' + (b.idx === 5 ? ' selected' : '') + '>' + b.label + '</option>';
                }).join('') + '</select>',
            '          <button type="button" class="mini" id="ugCopyAll" title="套用到全部深度段">复制到全层</button>',
            '        </div>',
            '        <div class="ug-list">' + UG_ITEMS.map(function (it) {
                return '<div class="ugrow"><span class="ugn">' + it.name + '<small id="ugN_' + it.id + '"></small></span>' +
                    '<span class="ugp" id="ugP_' + it.id + '">—</span>' +
                    '<input type="number" class="ugw" id="ugW_' + it.id + '" data-ug="' + it.id + '" step="any" min="0"></div>';
            }).join('') + '</div>',
            '      </div>',
            '      <div class="btns drop-acts" style="margin-top:10px">',
            '        <button type="button" class="primary" id="dropPreset">拉满掉率</button>',
            '        <button type="button" id="dropOrig">原始数值</button>',
            '      </div>',
            '    </div>',
            // ---------------- 定点循环页
            '    <div class="pane" id="paneFarm">',
            '      <div class="swrow" id="swrowFarm">',
            '        <span class="lab">启用定点循环刷野生</span>',
            '        <label class="sw" title="定点循环开关"><input type="checkbox" id="farmOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="enc-spinfo farm-stat" id="farmStat"></div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('ui/tallgrass-icon.png') + '循环目标</span></div>',
            '      <select class="enc-sel" id="farmCh" title="要循环的章节"></select>',
            '      <select class="enc-sel" id="farmLoc" title="要循环刷的野生地点"></select>',
            '      <div class="btns" style="margin:8px 0 0">',
            '        <button type="button" class="mini" id="farmFromCur" title="读取当前地点">取当前地点</button>',
            '        <button type="button" class="mini warm" id="farmRefresh" title="重开本章并重新判定定点 Mega 石">重开本章</button>',
            '      </div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('items/rare-candy.png') + '自动治疗</span></div>',
            '      <div class="swrow" id="swrowFarmHeal">',
            '        <span class="lab">每 N 次野生遭遇后自动治疗</span>',
            '        <label class="sw" title="自动治疗开关"><input type="checkbox" id="farmHeal"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="card"><div class="row" id="farmHealRow">',
            '        <span class="k">治疗间隔<small>1 = 每场回满</small></span>',
            '        <select id="farmHealEvery">' + optHtml(HEAL_OPTS, function (v) { return '每 ' + v + ' 次'; }) + '</select>',
            '      </div></div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('ui/mega-symbol.png') + '定点 Mega 石</span></div>',
            '      <div class="swrow" id="swrowFarmSpot">',
            '        <span class="lab">定点 Mega 石必出</span>',
            '        <label class="sw" title="定点石必出开关"><input type="checkbox" id="farmSpotForce"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="hint" id="farmSpotInfo" style="display:none"></div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('items/rotom-fridge.png') + '定点特殊遭遇</span></div>',
            '      <div class="swrow" id="swrowFarmStatic">',
            '        <span class="lab">定点特殊遭遇必出</span>',
            '        <label class="sw" title="定点特殊遭遇必出开关"><input type="checkbox" id="farmStaticForce"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="hint" id="farmStaticInfo" style="display:none"></div>',
            '    </div>',
            // ---------------- 口味页
            '    <div class="pane" id="paneTaste">',
            '      <div class="swrow" id="swrowTaste">',
            '        <span class="lab">固定为想要的口味</span>',
            '        <label class="sw" title="口味固定开关"><input type="checkbox" id="tasteOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="card">',
            '        <div class="row" id="tasteLikeRow">',
            '          <span class="k">喜欢的口味<small>×1.1（+10%）</small></span>',
            '          <select class="taste-sel" id="tasteLike">' +
                TASTE_STATS.map(function (st) {
                    return '<option value="' + st + '">' + TASTE_NAMES[st] + '</option>';
                }).join('') + '</select>',
            '        </div>',
            '        <div class="row" id="tasteHateRow">',
            '          <span class="k">不喜欢的口味<small>×0.8（−20%）</small></span>',
            '          <select class="taste-sel" id="tasteHate">' +
                '<option value="">随机（避开喜欢）</option>' +
                TASTE_STATS.map(function (st) {
                    return '<option value="' + st + '">' + TASTE_NAMES[st] + '</option>';
                }).join('') + '</select>',
            '        </div>',
            '      </div>',
            '      <div class="swrow" id="swrowTasteBoost">',
            '        <span class="lab">彩色宝可方块增强<small>每次使用彩色方块提升更多（原版每次 +1 点，满 25 点 = +20%）</small></span>',
            '        <label class="sw" title="彩色宝可方块增强开关"><input type="checkbox" id="tasteBoostOn"><span class="sl"></span></label>',
            '      </div>',
            '      <div class="card">',
            '        <div class="row" id="tasteBoostRow">',
            '          <span class="k">每次使用增加点数<small>原版 1 点 · 可填写或下拉选择</small></span>' + xpComboHtml('tasteBoostGain', TASTE_BOOST_OPTS),
            '        </div>',
            '      </div>',
            '      <div class="enc-spinfo" id="tasteInfo"></div>',
            '    </div>',
            // ---------------- 游戏城页（三级：老虎机 / 弹珠台 / 推币机）
            '    <div class="pane" id="paneCasino">',
            '      <div class="sub3-tabs active" id="sub3Casino" data-pane="casino">',
            '        <button type="button" class="tab3 active" data-s3="slot">' + secIco('items/poke-ball.png') + '老虎机</button>',
            '        <button type="button" class="tab3" data-s3="pachi">' + secIco('ui/sparkle.svg') + '弹珠台</button>',
            '        <button type="button" class="tab3" data-s3="push">' + secIco('ui/underground/geode-rare.png') + '推币机</button>',
            '      </div>',
            '      <div class="s3-pane active" data-s3-pane="casino" data-s3="slot">',
            '        <div class="swrow" id="swrowSlot">',
            '          <span class="lab">启用老虎机指定结果</span>',
            '          <label class="sw" title="老虎机指定结果开关"><input type="checkbox" id="slotOn"><span class="sl"></span></label>',
            '        </div>',
            '        <div class="sec-h"><span class="sec-title">' + secIco('items/poke-ball.png') + '目标结果（三个滚轮）</span></div>',
            '        <div class="card" id="slotCard">',
            '          <div class="row"><span class="k">第一滚轮（左）<small>停在中间行</small></span><select id="slotSym0">' + slotSymOptionsHtml() + '</select></div>',
            '          <div class="row"><span class="k">第二滚轮（中）<small>停在中间行</small></span><select id="slotSym1">' + slotSymOptionsHtml() + '</select></div>',
            '          <div class="row"><span class="k">第三滚轮（右）<small>停在中间行</small></span><select id="slotSym2">' + slotSymOptionsHtml() + '</select></div>',
            '        </div>',
            '        <div class="btns slot-presets" id="slotPresets">',
            '          <button type="button" class="mini ghost" data-slot-preset="seven,seven,seven">777</button>',
            '          <button type="button" class="mini ghost" data-slot-preset="bar,bar,bar">BAR ×3</button>',
            '          <button type="button" class="mini ghost" data-slot-preset="pika,pika,pika">皮卡丘 ×3</button>',
            '          <button type="button" class="mini ghost" data-slot-preset="berry,berry,berry">树果 ×3</button>',
            '        </div>',
            '        <div class="enc-spinfo" id="slotInfo"></div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="casino" data-s3="pachi">',
            '        <div class="swrow" id="swrowPachi">',
            '          <span class="lab">奖池进度直接达标</span>',
            '          <label class="sw" title="弹珠台奖池进度直接达标开关"><input type="checkbox" id="pachiFillOn"><span class="sl"></span></label>',
            '        </div>',
            '        <div class="enc-spinfo" id="pachiInfo"></div>',
            '      </div>',
            '      <div class="s3-pane" data-s3-pane="casino" data-s3="push">',
            '        <div class="swrow" id="swrowPush">',
            '          <span class="lab">启用推币机概率调整</span>',
            '          <label class="sw" title="推币机奖励概率调整开关"><input type="checkbox" id="pushOn"><span class="sl"></span></label>',
            '        </div>',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/underground/geode-rare.png') + '天空奖类别权重</span></div>',
            '        <div class="card" id="pushCard">',
            '          <div class="row"><span class="k">宝石<small>大类权重（0–100）</small></span><input type="number" id="pushGemPct" min="0" max="100" step="any" value="55"></div>',
            '          <div class="row"><span class="k">进化石<small>大类权重（0–100）</small></span><input type="number" id="pushStonePct" min="0" max="100" step="any" value="30"></div>',
            '          <div class="row"><span class="k">进化道具<small>大类权重（0–100）</small></span><input type="number" id="pushEvoPct" min="0" max="100" step="any" value="15"></div>',
            '        </div>',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/underground/geode-legendary.png') + '宝石品阶权重</span></div>',
            '        <div class="card">',
            '          <div class="row"><span class="k">普通<small>宝石内权重（0–100）</small></span><input type="number" id="pushTier0Pct" min="0" max="100" step="any" value="60"></div>',
            '          <div class="row"><span class="k">少见<small>宝石内权重（0–100）</small></span><input type="number" id="pushTier1Pct" min="0" max="100" step="any" value="28"></div>',
            '          <div class="row"><span class="k">稀有<small>宝石内权重（0–100）</small></span><input type="number" id="pushTier2Pct" min="0" max="100" step="any" value="10"></div>',
            '          <div class="row"><span class="k">传说<small>宝石内权重（0–100）</small></span><input type="number" id="pushTier3Pct" min="0" max="100" step="any" value="2"></div>',
            '        </div>',
            '        <div class="sec-h"><span class="sec-title">' + secIco('ui/mega-symbol.png') + '超级石</span></div>',
            '        <div class="card">',
            '          <div class="row"><span class="k">超级石<small>每枚投币额外触发概率（0–100）</small></span><input type="number" id="pushMegaPct" min="0" max="100" step="any" value="0"></div>',
            '          <div class="row"><span class="k">异色超级石<small>首次获得时的异色概率（0–100）</small></span><input type="number" id="pushMegaShinyPct" min="0" max="100" step="any" value="10"></div>',
            '        </div>',
            '        <div class="swrow" id="swrowPushPity">',
            '          <span class="lab">保留原版保底<small>每 3300 枚有效投币必出一次超级石</small></span>',
            '          <label class="sw" title="保留原版保底"><input type="checkbox" id="pushMegaPityOn" checked><span class="sl"></span></label>',
            '        </div>',
            '        <div class="btns" style="margin:0 0 8px"><button type="button" class="mini" id="pushReset">恢复原版概率</button></div>',
            '        <div class="enc-spinfo" id="pushInfo"></div>',
            '      </div>',
            '    </div>',
            // ---------------- 孵蛋页
            '    <div class="pane" id="paneHatch">',
            '      <div class="ht-ctrl">',
            '        <div class="swrow" id="swrowHatch">',
            '          <span class="lab">自动孵蛋</span>',
            '          <label class="sw" title="自动孵蛋开关"><input type="checkbox" id="hatchOn"><span class="sl"></span></label>',
            '        </div>',
            '        <button type="button" class="ht-btn primary" id="hatchRun" title="立即检查并孵化已就绪的蛋">立即检查</button>',
            '      </div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('items/mystery-egg.png') + '蛋闪预测</span></div>',
            '      <div class="ht-card" id="hatchPred"></div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('ui/sparkle.svg') + '飘浮泡泡形态开关</span></div>',
            '      <div class="ht-cast-grid">',
        ].concat(CASTFORM_FLAGS.map(function (cf) {
            var shortLab = cf.label.replace('形态', '');
            return [
                '        <div class="ht-cast-item" id="' + cf.key + 'Row">',
                '          <img class="mini-sp" src="' + ASSET_BASE + 'pokemon/' + cf.form + '.png" alt="">',
                '          <span class="ht-cast-lab">' + shortLab + '</span>',
                '          <label class="sw" title="允许孵化' + cf.label + '"><input type="checkbox" id="' + cf.key + '"><span class="sl"></span></label>',
                '        </div>'
            ].join('');
        })).concat([
            '      </div>',
            '      <div class="sec-h"><span class="sec-title">' + secIco('ui/tallgrass-icon.png') + '运行状态</span></div>',
            '      <div class="ht-stat" id="hatchStat"></div>',
            '      <div class="ht-card ht-log" id="hatchInfo"></div>',
            '    </div>',
            '    <div class="panel-foot"><span class="foot-dot"></span><span>PokeCatch 助手 · 仅本地生效</span><span class="foot-sp"></span><span class="foot-ver" id="verFoot" title="当前脚本版本 v' + SCRIPT_VERSION + ' · 点击查看">v' + SCRIPT_VERSION + '</span></div>',
            '  </div>',
            '</div>'
        ]).join('');

        ui = {
            root: root,
            host: host,
            panel: root.getElementById('panel'),
            updBtn: root.getElementById('updBtn'),
            updToast: root.getElementById('updToast'),
            verBadge: root.getElementById('verBadge'),
            verFoot: root.getElementById('verFoot'),
            ttl: root.getElementById('ttl'),
            tabCap: root.getElementById('tabCap'),
            tabXp: root.getElementById('tabXp'),
            tabEnc: root.getElementById('tabEnc'),
            tabDrop: root.getElementById('tabDrop'),
            tabFarm: root.getElementById('tabFarm'),
            tabTaste: root.getElementById('tabTaste'),
            tabCasino: root.getElementById('tabCasino'),
            tabHatch: root.getElementById('tabHatch'),
            catPred: root.getElementById('catPred'),
            catLoop: root.getElementById('catLoop'),
            catTeam: root.getElementById('catTeam'),
            catMod: root.getElementById('catMod'),
            tabBar: root.getElementById('tabBar'),
            subPred: root.getElementById('subPred'),
            subLoop: root.getElementById('subLoop'),
            subTeam: root.getElementById('subTeam'),
            subMod: root.getElementById('subMod'),
            sub3Team: root.getElementById('sub3Team'),
            tabTeam: root.getElementById('tabTeam'),
            tabBox: root.getElementById('tabBox'),
            paneTeam: root.getElementById('paneTeam'),
            paneBox: root.getElementById('paneBox'),
            recMode: root.getElementById('recMode'),
            recTier: root.getElementById('recTier'),
            recStrategy: root.getElementById('recStrategy'),
            recChapter: root.getElementById('recChapter'),
            recChapterRow: root.getElementById('recChapterRow'),
            recChapterHint: root.getElementById('recChapterHint'),
            recAllowRank: root.getElementById('recAllowRank'),
            recAllowLv: root.getElementById('recAllowLv'),
            recSubs: root.getElementById('recSubs'),
            recRefresh: root.getElementById('recRefresh'),
            recApply: root.getElementById('recApply'),
            recApplyMsg: root.getElementById('recApplyMsg'),
            recMsg: root.getElementById('recMsg'),
            recRule: root.getElementById('recRule'),
            recSum: root.getElementById('recSum'),
            recTeamList: root.getElementById('recTeamList'),
            recWinBox: root.getElementById('recWinBox'),
            recUpgrade: root.getElementById('recUpgrade'),
            recPoolSearch: root.getElementById('recPoolSearch'),
            recPoolType: root.getElementById('recPoolType'),
            recPoolSort: root.getElementById('recPoolSort'),
            recBoxList: root.getElementById('recBoxList'),
            recMoveBox: root.getElementById('recMoveBox'),
            recNotes: root.getElementById('recNotes'),
            boxSum: root.getElementById('boxSum'),
            boxRefresh: root.getElementById('boxRefresh'),
            boxList: root.getElementById('boxList'),
            boxMd: root.getElementById('boxMd'),
            paneCap: root.getElementById('paneCap'),
            paneXp: root.getElementById('paneXp'),
            paneEnc: root.getElementById('paneEnc'),
            paneDrop: root.getElementById('paneDrop'),
            paneFarm: root.getElementById('paneFarm'),
            paneTaste: root.getElementById('paneTaste'),
            paneCasino: root.getElementById('paneCasino'),
            swrowSlot: root.getElementById('swrowSlot'),
            slotOn: root.getElementById('slotOn'),
            slotSym0: root.getElementById('slotSym0'),
            slotSym1: root.getElementById('slotSym1'),
            slotSym2: root.getElementById('slotSym2'),
            slotCard: root.getElementById('slotCard'),
            slotPresets: root.getElementById('slotPresets'),
            slotInfo: root.getElementById('slotInfo'),
            pachiFillOn: root.getElementById('pachiFillOn'),
            swrowPachi: root.getElementById('swrowPachi'),
            pachiInfo: root.getElementById('pachiInfo'),
            swrowPush: root.getElementById('swrowPush'),
            pushOn: root.getElementById('pushOn'),
            pushCard: root.getElementById('pushCard'),
            pushGemPct: root.getElementById('pushGemPct'),
            pushStonePct: root.getElementById('pushStonePct'),
            pushEvoPct: root.getElementById('pushEvoPct'),
            pushTier0Pct: root.getElementById('pushTier0Pct'),
            pushTier1Pct: root.getElementById('pushTier1Pct'),
            pushTier2Pct: root.getElementById('pushTier2Pct'),
            pushTier3Pct: root.getElementById('pushTier3Pct'),
            pushMegaPct: root.getElementById('pushMegaPct'),
            pushMegaShinyPct: root.getElementById('pushMegaShinyPct'),
            pushMegaPityOn: root.getElementById('pushMegaPityOn'),
            swrowPushPity: root.getElementById('swrowPushPity'),
            pushReset: root.getElementById('pushReset'),
            pushInfo: root.getElementById('pushInfo'),
            paneHatch: root.getElementById('paneHatch'),
            swrowHatch: root.getElementById('swrowHatch'),
            hatchOn: root.getElementById('hatchOn'),
            hatchRun: root.getElementById('hatchRun'),
            hatchPred: root.getElementById('hatchPred'),
            hatchStat: root.getElementById('hatchStat'),
            hatchCastSun: root.getElementById('hatchCastSun'),
            hatchCastRain: root.getElementById('hatchCastRain'),
            hatchCastSnow: root.getElementById('hatchCastSnow'),
            hatchCastNormal: root.getElementById('hatchCastNormal'),
            hatchCastSunRow: root.getElementById('hatchCastSunRow'),
            hatchCastRainRow: root.getElementById('hatchCastRainRow'),
            hatchCastSnowRow: root.getElementById('hatchCastSnowRow'),
            hatchCastNormalRow: root.getElementById('hatchCastNormalRow'),
            hatchInfo: root.getElementById('hatchInfo'),
            swrowTaste: root.getElementById('swrowTaste'),
            tasteOn: root.getElementById('tasteOn'),
            tasteLike: root.getElementById('tasteLike'),
            tasteHate: root.getElementById('tasteHate'),
            tasteLikeRow: root.getElementById('tasteLikeRow'),
            tasteHateRow: root.getElementById('tasteHateRow'),
            tasteBoostOn: root.getElementById('tasteBoostOn'),
            tasteBoostGain: root.getElementById('tasteBoostGain'),
            tasteBoostRow: root.getElementById('tasteBoostRow'),
            tasteInfo: root.getElementById('tasteInfo'),
            swrowFarm: root.getElementById('swrowFarm'),
            farmOn: root.getElementById('farmOn'),
            farmCh: root.getElementById('farmCh'),
            farmLoc: root.getElementById('farmLoc'),
            farmFromCur: root.getElementById('farmFromCur'),
            farmRefresh: root.getElementById('farmRefresh'),
            farmHeal: root.getElementById('farmHeal'),
            farmHealEvery: root.getElementById('farmHealEvery'),
            swrowFarmHeal: root.getElementById('swrowFarmHeal'),
            farmHealRow: root.getElementById('farmHealRow'),
            swrowFarmSpot: root.getElementById('swrowFarmSpot'),
            farmSpotForce: root.getElementById('farmSpotForce'),
            swrowFarmStatic: root.getElementById('swrowFarmStatic'),
            farmStaticForce: root.getElementById('farmStaticForce'),
            farmStat: root.getElementById('farmStat'),
            farmSpotInfo: root.getElementById('farmSpotInfo'),
            farmStaticInfo: root.getElementById('farmStaticInfo'),
            swrowEnc: root.getElementById('swrowEnc'),
            encOn: root.getElementById('encOn'),
            swrowShiny: root.getElementById('swrowShiny'),
            shinyOn: root.getElementById('shinyOn'),
            swrowTradeDup: root.getElementById('swrowTradeDup'),
            tradeDupOn: root.getElementById('tradeDupOn'),
            shinyInfo: root.getElementById('shinyInfo'),
            xpInfo: root.getElementById('xpInfo'),
            ovShinyRate: root.getElementById('ovShinyRate'),
            encLocWrap: root.getElementById('encLocWrap'),
            encLocFind: root.getElementById('encLocFind'),
            encRowFind: root.getElementById('encRowFind'),
            encSpFind: root.getElementById('encSpFind'),
            encCurMeta: root.getElementById('encCurMeta'),
            encCurBox: root.getElementById('encCurBox'),
            encCurRefresh: root.getElementById('encCurRefresh'),
            encCurPick: root.getElementById('encCurPick'),
            encSpWrap: root.getElementById('encSpWrap'),
            encSpPick: root.getElementById('encSpPick'),
            encSpInfo: root.getElementById('encSpInfo'),
            encSpList: root.getElementById('encSpList'),
            encLocMeta: root.getElementById('encLocMeta'),
            encLoc: root.getElementById('encLoc'),
            encLayer: root.getElementById('encLayer'),
            encLayerMeta: root.getElementById('encLayerMeta'),
            encClearLoc: root.getElementById('encClearLoc'),
            encList: root.getElementById('encList'),
            encOrig: root.getElementById('encOrig'),
            encRareList: root.getElementById('encRareList'),
            encRareMeta: root.getElementById('encRareMeta'),
            encRareOrig: root.getElementById('encRareOrig'),
            status: root.getElementById('status'),
            diag: root.getElementById('diag'),
            swrowCap: root.getElementById('swrowCap'),
            swrowXp: root.getElementById('swrowXp'),
            swrowDrop: root.getElementById('swrowDrop'),
            swrowFixed: root.getElementById('swrowFixed'),
            capOn: root.getElementById('capOn'),
            fixedOn: root.getElementById('fixedOn'),
            xpOn: root.getElementById('xpOn'),
            dropOn: root.getElementById('dropOn'),
            capPreset: root.getElementById('capPreset'),
            capOrig: root.getElementById('capOrig'),
            xpPreset: root.getElementById('xpPreset'),
            xpOrig: root.getElementById('xpOrig'),
            dropPreset: root.getElementById('dropPreset'),
            dropOrig: root.getElementById('dropOrig'),
            bossGemAll: root.getElementById('bossGemAll'),
            bossGemFollow: root.getElementById('bossGemFollow'),
            ovWins: root.getElementById('ovWins'),
            ovScale: root.getElementById('ovScale'),
            ovBonus: root.getElementById('ovBonus'),
            ovWild: root.getElementById('ovWild'),
            ovGeodeRate: root.getElementById('ovGeodeRate'),
            ovChapterRate: root.getElementById('ovChapterRate'),
            ovChapterShiny: root.getElementById('ovChapterShiny'),
            ovRoam: root.getElementById('ovRoam'),
            ovWorld: root.getElementById('ovWorld'),
            ovRaid: root.getElementById('ovRaid'),
            ovPity: root.getElementById('ovPity'),
            ovChroma: root.getElementById('ovChroma'),
            ovUgLoot: root.getElementById('ovUgLoot'),
            ovUgWall: root.getElementById('ovUgWall'),
            ovUgGuard: root.getElementById('ovUgGuard'),
            ugBand: root.getElementById('ugBand'),
            ugCopyAll: root.getElementById('ugCopyAll'),
            predSum: root.getElementById('predSum'),
            predList: root.getElementById('predList'),
            predMsg: root.getElementById('predMsg'),
            predBox: root.getElementById('predBox'),
            predBody: root.getElementById('predBody'),
            predToggle: root.getElementById('predToggle'),
            inputs: {},
            xpPicks: {},
            ugWInputs: {},
            ugNames: {},
            ugPct: {},
            bossGemInputs: {},
            bossGemPct: {}
        };
        STATE_KEYS.forEach(function (k) {
            ui.inputs[k] = root.getElementById(k);
        });
        COMBO_KEYS.forEach(function (k) {
            ui.xpPicks[k] = root.getElementById(k + 'Pick');
        });
        UG_ITEMS.forEach(function (it) {
            ui.ugWInputs[it.id] = root.getElementById('ugW_' + it.id);
            ui.ugNames[it.id] = root.getElementById('ugN_' + it.id);
            ui.ugPct[it.id] = root.getElementById('ugP_' + it.id);
        });
        BOSS_GEMS.forEach(function (b) {
            ui.bossGemInputs[b.key] = root.getElementById('bossG_' + b.key);
            ui.bossGemPct[b.key] = root.getElementById('bossP_' + b.key);
        });
        recPanelUi = ui;
        try { recEmbedStartWatch(); } catch (e) { /* ignore */ }

        // 防止面板里的点击 / 按键冒泡到游戏页面触发快捷键
        ['click', 'pointerdown', 'mousedown', 'keydown', 'keyup', 'wheel', 'touchstart'].forEach(function (ev) {
            root.addEventListener(ev, function (e) { e.stopPropagation(); });
        });

        if (ui.updBtn) {
            ui.updBtn.addEventListener('click', function (e) {
                if (e && e.stopPropagation) e.stopPropagation();
                updRun();
            });
        }
        function showVersionInfo() {
            updToastShow('当前脚本版本 <b>v' + hEsc(SCRIPT_VERSION) + '</b>；点击右上角「脚本更新」可打开更新页面检查新版本。', '');
        }
        if (ui.verBadge) ui.verBadge.addEventListener('click', function (e) { if (e && e.stopPropagation) e.stopPropagation(); showVersionInfo(); });
        if (ui.verFoot) ui.verFoot.addEventListener('click', function (e) { if (e && e.stopPropagation) e.stopPropagation(); showVersionInfo(); });

        // 页面回到前台：补一次自动孵蛋检查（后台标签页计时器可能被浏览器节流）
        try {
            document.addEventListener('visibilitychange', function () {
                if (!document.hidden && state.hatchOn) hatchPoke();
            });
        } catch (e) { /* ignore */ }

        // 功能分类：助手面板只保留「预测 / 修改」；配队面板已移除（推荐配队在游戏队伍弹窗内嵌）
        // 下方保留 team / box 的旧页签映射与事件，仅当对应元素存在时生效（真实 DOM 已无这些节点）
        var CAT_OF_TAB = {
            cap: 'mod', xp: 'mod', enc: 'mod', taste: 'mod', casino: 'mod',
            drop: 'pred', hatch: 'pred',
            farm: 'loop', team: 'team', box: 'team'
        };
        var TAB_BTN = {
            cap: 'tabCap', xp: 'tabXp', enc: 'tabEnc', drop: 'tabDrop', farm: 'tabFarm',
            taste: 'tabTaste', casino: 'tabCasino', hatch: 'tabHatch', team: 'tabTeam', box: 'tabBox'
        };
        var TAB_PANE = {
            cap: 'paneCap', xp: 'paneXp', enc: 'paneEnc', drop: 'paneDrop', farm: 'paneFarm',
            taste: 'paneTaste', casino: 'paneCasino', hatch: 'paneHatch', team: 'paneTeam', box: 'paneBox'
        };
        var TAB_TTL = {
            cap: '捕捉概率修改', xp: '经验倍率修改', enc: '遭遇概率修改', drop: 'Mega 石预测与掉落',
            farm: '定点循环刷野生', taste: '彩虹方块口味固定', casino: '游戏城', hatch: '孵蛋预测',
            team: '配队推荐', box: 'BOX 一览与导出'
        };
        function applyCatUi() {
            if (ui.catPred) ui.catPred.classList.toggle('active', activeCat === 'pred');
            if (ui.catLoop) ui.catLoop.classList.toggle('active', activeCat === 'loop');
            if (ui.catTeam) ui.catTeam.classList.toggle('active', activeCat === 'team');
            if (ui.catMod) ui.catMod.classList.toggle('active', activeCat === 'mod');
            if (ui.subPred) ui.subPred.classList.toggle('active', activeCat === 'pred');
            if (ui.subLoop) ui.subLoop.classList.toggle('active', activeCat === 'loop');
            if (ui.subTeam) ui.subTeam.classList.toggle('active', activeCat === 'team');
            if (ui.subMod) ui.subMod.classList.toggle('active', activeCat === 'mod');
            // 循环为独立一级分类（只有一个页面），隐藏多余的二级页签行
            if (ui.tabBar) ui.tabBar.style.display = (activeCat === 'loop') ? 'none' : '';
        }
        function showTab(which) {
            if (!TAB_TTL[which]) which = 'cap';
            activeTab = which;
            activeCat = CAT_OF_TAB[which] || 'mod';
            if (activeCat === 'mod') lastModTab = which;
            if (activeCat === 'pred') lastPredTab = which;
            if (activeCat === 'team') lastTeamTab = which;
            Object.keys(TAB_BTN).forEach(function (k) {
                if (ui[TAB_BTN[k]]) ui[TAB_BTN[k]].classList.toggle('active', k === which);
                if (ui[TAB_PANE[k]]) ui[TAB_PANE[k]].classList.toggle('active', k === which);
            });
            applyCatUi();
            if (ui.sub3Team) ui.sub3Team.classList.toggle('active', which === 'team');
            ui.ttl.textContent = TAB_TTL[which] || TAB_TTL.cap;
            if (which === 'drop') renderPrediction();
            if (which === 'enc') renderEnc();
            if (which === 'farm') renderFarm();
            if (which === 'taste') renderTaste();
            if (which === 'casino') renderCasino();
            if (which === 'hatch') renderHatch();
            if (which === 'team') renderTeam();
            if (which === 'box') renderBox();
        }
        function showCat(cat) {
            var tgt = cat === 'pred' ? lastPredTab : cat === 'loop' ? 'farm'
                : (cat === 'team' && ui.catTeam) ? lastTeamTab : lastModTab;
            showTab(tgt || (cat === 'team' && ui.catTeam ? 'team' : cat === 'pred' ? 'drop' : cat === 'loop' ? 'farm' : 'cap'));
        }
        ui.tabCap.addEventListener('click', function () { showTab('cap'); });
        ui.tabXp.addEventListener('click', function () { showTab('xp'); });
        ui.tabEnc.addEventListener('click', function () { showTab('enc'); });
        ui.tabDrop.addEventListener('click', function () { showTab('drop'); });
        ui.tabFarm.addEventListener('click', function () { showTab('farm'); });
        ui.tabTaste.addEventListener('click', function () { showTab('taste'); });
        if (ui.tabCasino) ui.tabCasino.addEventListener('click', function () { showTab('casino'); });
        ui.tabHatch.addEventListener('click', function () { showTab('hatch'); });
        if (ui.tabTeam) ui.tabTeam.addEventListener('click', function () { showTab('team'); });
        if (ui.tabBox) ui.tabBox.addEventListener('click', function () { showTab('box'); });
        if (ui.catPred) ui.catPred.addEventListener('click', function () { showCat('pred'); });
        if (ui.catLoop) ui.catLoop.addEventListener('click', function () { showCat('loop'); });
        if (ui.catTeam) ui.catTeam.addEventListener('click', function () { showCat('team'); });
        if (ui.catMod) ui.catMod.addEventListener('click', function () { showCat('mod'); });

        // 三级导航：页内分组（遭遇 / 掉落 / 游戏城）
        function setSub3(pane, key) {
            if (!ui || !ui.root || !ui.root.querySelector) return;
            var bar = ui.root.querySelector('.sub3-tabs[data-pane="' + pane + '"]');
            if (!bar) return;
            var btns = bar.querySelectorAll ? bar.querySelectorAll('[data-s3]') : [];
            var valid = false;
            for (var i = 0; i < btns.length; i++) if (btns[i].getAttribute('data-s3') === key) valid = true;
            if (!valid) key = btns.length ? btns[0].getAttribute('data-s3') : '';
            sub3State[pane] = key;
            for (var j = 0; j < btns.length; j++) {
                btns[j].classList.toggle('active', btns[j].getAttribute('data-s3') === key);
            }
            var panes = ui.root.querySelectorAll('.s3-pane[data-s3-pane="' + pane + '"]');
            for (var k = 0; k < panes.length; k++) {
                panes[k].classList.toggle('active', panes[k].getAttribute('data-s3') === key);
            }
        }
        function bindSub3() {
            if (!ui || !ui.root || !ui.root.querySelectorAll) return;
            var bars = ui.root.querySelectorAll('.sub3-tabs[data-pane]');
            Array.prototype.forEach.call(bars, function (bar) {
                if (bar.__pcSub3Bound || !bar.addEventListener) return;
                bar.__pcSub3Bound = true;
                var pane = bar.getAttribute('data-pane');
                bar.addEventListener('click', function (e) {
                    var t = e && e.target;
                    while (t && t !== bar) {
                        if (t.getAttribute) {
                            var key = t.getAttribute('data-s3');
                            if (key) { setSub3(pane, key); return; }
                        }
                        t = t.parentNode;
                    }
                });
            });
            Object.keys(sub3State).forEach(function (p) { setSub3(p, sub3State[p]); });
        }
        bindSub3();
        // 主面板已不再包含配队页；保留兼容绑定（真实 DOM 中元素不存在 → 空操作）与测试桩兼容
        recBindStaticControls(ui);
        if (ui.boxRefresh) ui.boxRefresh.addEventListener('click', function () { renderBox(); });

        // 分项开关
        ui.capOn.addEventListener('change', function () {
            state.capOn = !!ui.capOn.checked;
            saveState();
            apply();
        });
        ui.fixedOn.addEventListener('change', function () {
            state.fixedOn = !!ui.fixedOn.checked;
            saveState();
            apply();
        });
        ui.xpOn.addEventListener('change', function () {
            state.xpOn = !!ui.xpOn.checked;
            saveState();
            apply();
        });
        ui.dropOn.addEventListener('change', function () {
            state.dropOn = !!ui.dropOn.checked;
            saveState();
            apply();
        });

        // 遭遇页：开关 / 地点筛选 / 地点与层切换 / 行内权重编辑 / 还原
        ui.encOn.addEventListener('change', function () {
            state.encOn = !!ui.encOn.checked;
            saveState();
            apply();
        });
        ui.shinyOn.addEventListener('change', function () {
            state.shinyOn = !!ui.shinyOn.checked;
            saveState();
            apply();
        });
        if (ui.tradeDupOn) ui.tradeDupOn.addEventListener('change', function () {
            state.tradeDupOn = !!ui.tradeDupOn.checked;
            saveState();
            try { tradeDupRefresh(); } catch (eTd) { /* ignore */ }
        });
        // 游戏城页：老虎机开关 / 三个滚轮符号 / 快捷预设（改目标时自动开启，下一次旋转直接生效）
        if (ui.slotOn) ui.slotOn.addEventListener('change', function () {
            state.slotOn = !!ui.slotOn.checked;
            saveState();
            apply();
        });
        ['slotSym0', 'slotSym1', 'slotSym2'].forEach(function (id, idx) {
            var el = ui[id];
            if (!el) return;
            el.addEventListener('change', function () {
                var tgt = slotNormTarget(state.slotTarget);
                var v = String(el.value || '');
                tgt[idx] = SLOT_SYM_KEYS.indexOf(v) >= 0 ? v : SLOT_DEFAULT_TARGET[idx];
                state.slotTarget = tgt;
                state.slotOn = true;
                saveState();
                apply();
            });
        });
        if (ui.slotPresets) ui.slotPresets.addEventListener('click', function (e) {
            var t = e && e.target;
            var btn = t && t.closest ? t.closest('[data-slot-preset]') : null;
            if (!btn) return;
            state.slotTarget = slotNormTarget(String(btn.getAttribute('data-slot-preset') || '').split(','));
            state.slotOn = true;
            saveState();
            apply();
        });
        // 游戏城页：弹珠台奖池进度直接达标开关（保存后立即生效）
        if (ui.pachiFillOn) ui.pachiFillOn.addEventListener('change', function () {
            state.pachiFillOn = !!ui.pachiFillOn.checked;
            saveState();
            apply();
        });
        // 游戏城页：推币机奖励概率（0–100，越界自动夹紧；天空奖总和不为 100 时按权重自动归一）
        if (ui.pushOn) ui.pushOn.addEventListener('change', function () {
            state.pushOn = !!ui.pushOn.checked;
            if (!state.pushOn) pushForceClear();
            saveState();
            apply();
        });
        if (ui.pushMegaPityOn) ui.pushMegaPityOn.addEventListener('change', function () {
            state.pushMegaPityOn = !!ui.pushMegaPityOn.checked;
            saveState();
            apply();
        });
        PUSH_PCT_KEYS.forEach(function (k) {
            var el = ui[k];
            if (!el) return;
            el.addEventListener('change', function () {
                var raw = String(el.value == null ? '' : el.value).trim().replace(',', '.');
                var n = raw === '' ? NaN : parseFloat(raw);
                if (!isFinite(n)) n = DEFAULTS[k];
                n = Math.max(0, Math.min(100, n));
                state[k] = n;
                state.pushOn = true;
                if (ui.pushOn) ui.pushOn.checked = true;
                el.value = String(n);
                saveState();
                apply();
            });
        });
        if (ui.pushReset) ui.pushReset.addEventListener('click', function () {
            PUSH_PCT_KEYS.forEach(function (k) { state[k] = DEFAULTS[k]; });
            state.pushMegaPityOn = DEFAULTS.pushMegaPityOn;
            saveState();
            syncInputs();
            apply();
            ui.pushReset.textContent = '已恢复原版';
            setTimeout(function () {
                if (ui && ui.pushReset) ui.pushReset.textContent = '恢复原版概率';
            }, 1200);
        });
        ui.encCurRefresh.addEventListener('click', function () {
            renderEncCurrent();
        });
        ui.encCurPick.addEventListener('click', function () {
            if (!encCurLocKey || !habOrig || !Object.prototype.hasOwnProperty.call(habOrig, encCurLocKey)) return;
            state.encLoc = encCurLocKey;
            state.encLayer = 'base';
            if (ui.encSpFind) ui.encSpFind.value = '';
            encSpSel = null;
            if (ui.encRowFind) ui.encRowFind.value = '';
            saveState();
            setSub3('enc', 'loc');
            renderEnc();
        });
        ui.encSpFind.addEventListener('input', function () {
            encSpSel = null;
            renderEnc();
        });
        ui.encSpPick.addEventListener('change', function () {
            var v = parseInt(String(ui.encSpPick.value || ''), 10);
            encSpSel = isFinite(v) && v > 0 ? v : null;
            renderEnc();
        });
        ui.encRowFind.addEventListener('input', function () {
            renderEncRows();
        });
        ui.encSpList.addEventListener('change', function (e) {
            var t = e && e.target;
            if (!t || !t.getAttribute) return;
            var skey = t.getAttribute('data-key');
            if (skey) {
                var sn = parseFloat(String(t.value == null ? '' : t.value).trim());
                if (!encSetSpecial(skey, sn)) renderEnc();
                return;
            }
            var sp = t.getAttribute('data-sp');
            var loc = t.getAttribute('data-loc');
            var lk = t.getAttribute('data-lk');
            if (!sp || !/^\d+$/.test(sp) || !loc || !lk) return;
            if (!habOrig || !habOrig[loc] || !Object.prototype.hasOwnProperty.call(habOrig[loc], lk)) { renderEnc(); return; }
            var n = parseFloat(String(t.value == null ? '' : t.value).trim());
            if (!isFinite(n) || n < 0 || n > 1e9) { renderEnc(); return; }
            encSetOverrideAt(loc, lk, sp, n);
        });
        ui.encLocFind.addEventListener('input', function () {
            var keys = encFilteredLocs();
            if (keys.length && keys.indexOf(state.encLoc) < 0) {
                state.encLoc = keys[0];
                state.encLayer = 'base';
                saveState();
            }
            renderEnc();
        });
        ui.encLoc.addEventListener('change', function () {
            if (!habOrig) return;
            var v = String(ui.encLoc.value || '');
            if (!Object.prototype.hasOwnProperty.call(habOrig, v)) return;
            state.encLoc = v;
            state.encLayer = 'base';
            saveState();
            renderEnc();
        });
        ui.encLayer.addEventListener('change', function () {
            var v = String(ui.encLayer.value || 'base');
            state.encLayer = v || 'base';
            saveState();
            renderEnc();
        });
        ui.encList.addEventListener('change', function (e) {
            var t = e && e.target;
            if (!t || !t.getAttribute) return;
            var sp = t.getAttribute('data-sp');
            if (!sp || !/^\d+$/.test(sp)) return;
            var n = parseFloat(String(t.value == null ? '' : t.value).trim());
            if (!isFinite(n) || n < 0 || n > 1e9) { renderEnc(); return; }
            encSetOverride(sp, n);
        });
        ui.encClearLoc.addEventListener('click', function () {
            if (state.encOv && state.encLoc && state.encOv[state.encLoc]) {
                delete state.encOv[state.encLoc];
                saveState();
                apply();
            }
        });
        ui.encOrig.addEventListener('click', function () {
            state.encOv = {};
            saveState();
            apply();
        });
        if (ui.encRareList) ui.encRareList.addEventListener('change', function (e) {
            var t = e && e.target;
            if (!t || !t.getAttribute) return;
            var key = t.getAttribute('data-key');
            if (!key) return;
            var n = parseFloat(String(t.value == null ? '' : t.value).trim());
            if (!encSetSpecial(key, n)) renderEnc();
        });
        if (ui.encRareOrig) ui.encRareOrig.addEventListener('click', function () {
            state.encSpOv = {};
            saveState();
            apply();
        });

        // 定点循环页：开关 / 章节与地点选择 / 取当前地点 / 刷新状态
        ui.farmOn.addEventListener('change', function () {
            var on = !!ui.farmOn.checked;
            if (!on) {
                farmRestoreIfPruned();
                state.farmOn = false;
            } else {
                var t = farmCurrentTarget();
                var ch0 = state.farmCh | 0, loc0 = typeof state.farmLoc === 'string' ? state.farmLoc : '';
                if (!(ch0 >= 0 && loc0 && farmChapterHasLoc(ch0, loc0))) {
                    if (t.ch != null) {
                        state.farmCh = t.ch;
                        state.farmLoc = t.loc;
                    } else {
                        var list = farmChapterList();
                        if (list.length) {
                            state.farmCh = list[0].idx;
                            state.farmLoc = list[0].locs.length ? list[0].locs[0].name : '';
                        }
                    }
                }
                farmCount = 0;
                farmHealCount = 0;
                farmSinceHeal = 0;
                farmGemCount = 0;
                farmGemLast = '';
                farmSinceRespot = 0;
                state.farmOn = true;
                farmForceNow = true;
                farmInstall();
                // 开启时（非战斗/非事件中）立刻按当前目标重开章节：必出开关开启且条件满足时直接写入待拾取并生成道具节点
                if (!farmForceRebuildNow()) {
                    // 不满足立即重开条件（战斗中/事件中等）：保持 farmForceNow，等安全后由 farmPreStep 触发
                }
            }
            saveState();
            render();
        });
        // 循环自动治疗开关 / 每 N 次遭遇间隔
        ui.farmHeal.addEventListener('change', function () {
            state.farmHeal = !!ui.farmHeal.checked;
            farmSinceHeal = 0;
            saveState();
            render();
        });
        // 定点 Mega 石必出开关：打开时立即强制重开本章生成待拾取节点
        if (ui.farmSpotForce) ui.farmSpotForce.addEventListener('change', function () {
            state.farmSpotForce = !!ui.farmSpotForce.checked;
            farmForceNow = true;
            saveState();
            if (state.farmSpotForce && state.farmOn) farmForceRebuildNow();
            renderFarm();
        });
        // 定点特殊遭遇必出开关：打开立即重开本章补入 static 节点；关闭后恢复普通裁剪（节点列表重建）
        if (ui.farmStaticForce) ui.farmStaticForce.addEventListener('change', function () {
            state.farmStaticForce = !!ui.farmStaticForce.checked;
            farmForceNow = true;
            saveState();
            if (state.farmOn) farmForceRebuildNow();
            renderFarm();
        });
        ui.farmHealEvery.addEventListener('change', function () {
            var n = parseFloat(ui.farmHealEvery.value);
            if (isFinite(n) && n >= 1) {
                state.farmHealEvery = Math.max(1, Math.min(9999, Math.round(n)));
                farmSinceHeal = 0;
                saveState();
            }
            render();
        });
        ui.farmCh.addEventListener('change', function () {
            var ch = parseInt(String(ui.farmCh.value || ''), 10);
            if (!isFinite(ch) || ch < 0) return;
            if (state.farmOn) farmRestoreIfPruned();
            state.farmCh = ch;
            farmSinceRespot = 0;
            farmForceNow = true;
            var locs = farmChapterLocs(ch);
            var keep = typeof state.farmLoc === 'string' ? state.farmLoc : '';
            var okLoc = false;
            for (var i = 0; i < locs.length; i++) if (locs[i].name === keep) { okLoc = true; break; }
            state.farmLoc = okLoc && locs.length ? keep : (locs.length ? locs[0].name : '');
            saveState();
            render();
        });
        ui.farmLoc.addEventListener('change', function () {
            var loc = String(ui.farmLoc.value || '');
            if (!loc || !farmChapterHasLoc(state.farmCh | 0, loc)) return;
            if (state.farmOn) farmRestoreIfPruned();
            state.farmLoc = loc;
            farmSinceRespot = 0;
            farmForceNow = true;
            saveState();
            render();
        });
        ui.farmFromCur.addEventListener('click', function () {
            var t = farmCurrentTarget();
            if (t.hint) {
                render();
                if (ui.farmStat) {
                    ui.farmStat.textContent = t.hint;
                    ui.farmStat.className = 'enc-spinfo farm-stat warn';
                }
                return;
            }
            if (state.farmOn) farmRestoreIfPruned();
            state.farmCh = t.ch;
            state.farmLoc = t.loc;
            farmSinceRespot = 0;
            farmForceNow = true;
            saveState();
            render();
        });
        ui.farmRefresh.addEventListener('click', function () {
            farmInstall();
            // 运行中（安全状态）：立即重开本章刷新定点判定；必出开关开启且条件满足时直接写入待拾取
            try {
                if (state.farmOn) farmForceRebuildNow();
            } catch (e) { /* ignore */ }
            renderFarm();
        });

        // 口味页：开关 / 喜欢口味 / 不喜欢口味
        if (ui.tasteOn) ui.tasteOn.addEventListener('change', function () {
            state.tasteOn = !!ui.tasteOn.checked;
            saveState();
            render();
        });
        if (ui.tasteLike) ui.tasteLike.addEventListener('change', function () {
            var v = String(ui.tasteLike.value || '');
            if (TASTE_STATS.indexOf(v) < 0) { renderTaste(); return; }
            state.tasteLike = v;
            saveState();
            render();
        });
        if (ui.tasteHate) ui.tasteHate.addEventListener('change', function () {
            var v = String(ui.tasteHate.value || '');
            if (v !== '' && TASTE_STATS.indexOf(v) < 0) { renderTaste(); return; }
            state.tasteHate = v;
            saveState();
            render();
        });
        if (ui.tasteBoostOn) ui.tasteBoostOn.addEventListener('change', function () {
            state.tasteBoostOn = !!ui.tasteBoostOn.checked;
            saveState();
            render();
        });

        // 孵蛋页：自动孵蛋开关 / 立即检查
        if (ui.hatchOn) ui.hatchOn.addEventListener('change', function () {
            state.hatchOn = !!ui.hatchOn.checked;
            saveState();
            if (state.hatchOn) hatchKick(); else hatchStop();
            render();
        });
        if (ui.hatchRun) ui.hatchRun.addEventListener('click', function () {
            if (!state.hatchOn) { renderHatch(); return; }
            hatchKick();
        });
        // 飘浮泡泡 4 形态开关：各自独立控制某形态是否允许孵化
        CASTFORM_FLAGS.forEach(function (cf) {
            var box = ui[cf.key];
            if (!box) return;
            box.addEventListener('change', function () {
                state[cf.key] = !!box.checked;
                saveState();
                if (state.hatchOn) {
                    // 开关改变后立刻重新评估：新开启的形态若正好命中当前天气就优先孵飘浮泡泡蛋
                    hatchPoke();
                } else {
                    renderHatch();
                }
                render();
            });
        });

        // 数值输入（输入框与常用档位下拉共用同一校验/保存逻辑）
        function commitInput(key, mode, rawVal) {
            var el = ui.inputs[key];
            var n = parseFloat(rawVal);
            var ok = isFinite(n);
            if (ok) {
                if (mode === 'pos') ok = n > 0;
                else if (mode === 'pct') ok = n >= 0 && n <= 100;
                else if (mode === 'int2') ok = n >= 2;
                else if (mode === 'int0') ok = n >= 0;
                else if (mode === 'den') ok = n >= 1;
                else ok = n >= 0;
            }
            if (ok) {
                state[key] = mode === 'pos' ? positive(n, DEFAULTS[key])
                    : mode === 'int2' ? Math.round(n)
                    : mode === 'int0' ? Math.min(999, Math.round(n))
                    : mode === 'den' ? Math.min(1e9, n)
                    : n;
            }
            setCtrlValue(el, state[key]);
            if (ui.xpPicks && ui.xpPicks[key]) setCtrlValue(ui.xpPicks[key], state[key]);
            saveState();
            apply();
        }
        function bindInput(key, mode) {
            var el = ui.inputs[key];
            el.addEventListener('change', function () { commitInput(key, mode, el.value); });
        }
        // 经验 / 口味页下拉档位：选中后写入对应输入框并立即生效
        COMBO_KEYS.forEach(function (k) {
            var pick = ui.xpPicks[k];
            if (!pick) return;
            pick.addEventListener('change', function () {
                commitInput(k, k === 'wins' || k === 'scale' || k === 'tasteBoostGain' ? 'pos' : 'nonneg', pick.value);
            });
        });
        ['bonus', 'max', 'legend', 'activeBonus', 'buddyMult', 'offlineMult', 'wildMult', 'ugLootMult'].forEach(function (k) {
            bindInput(k, 'nonneg');
        });
        ['wins', 'scale', 'tasteBoostGain'].forEach(function (k) { bindInput(k, 'pos'); });
        ['ugWallRolls', 'ugGuardRolls'].forEach(function (k) { bindInput(k, 'int0'); });
        ['geodePct', 'chapterPct', 'chapterShinyPct', 'roamPct', 'worldPct', 'raidPct', 'chromaPct', 'fixedPct'].forEach(function (k) {
            bindInput(k, 'pct');
        });
        bindInput('raidPity', 'int2');
        bindInput('shinyDen', 'den');

        // 地下通道各物品权重（绝对值，按当前所选深度段独立编辑）
        UG_ITEMS.forEach(function (it) {
            var el = ui.ugWInputs[it.id];
            if (!el) return;
            el.addEventListener('change', function () {
                var n = parseFloat(el.value);
                if (isFinite(n) && n >= 0) {
                    ugSetWeight(ugShownBand, it.id, n);
                    el.value = base ? ugFmtW(ugWeight(ugShownBand, it.id)) : ugFmtW(Math.max(0, n));
                } else {
                    el.value = base ? ugFmtW(ugWeight(ugShownBand, it.id)) : '';
                }
                saveState();
                apply();
            });
        });
        if (ui.ugBand) {
            ui.ugBand.addEventListener('change', function () {
                var nb = ugBandOf(ui.ugBand.value);
                if (nb !== ugShownBand) {
                    commitUgInputs(); // 把切走前可能未失焦的输入写入旧层
                    ugShownBand = nb;
                    state.ugBand = nb;
                    saveState();
                    loadUgBandInputs();
                    apply(); // 同步所有权重并刷新占比 / 层标记
                } else {
                    renderUgOdds();
                }
            });
        }
        if (ui.ugCopyAll) {
            ui.ugCopyAll.addEventListener('click', function () {
                commitUgInputs();
                if (base && base.lootItems) {
                    var src = state.ugRaw[ugShownBand] || {};
                    var changed = {};
                    base.lootItems.forEach(function (rec) {
                        if (Object.prototype.hasOwnProperty.call(src, rec.id)) changed[rec.id] = src[rec.id];
                    });
                    var rows = makeUgRaw();
                    for (var b = 0; b < UG_BAND_COUNT; b++) {
                        base.lootItems.forEach(function (rec) {
                            if (!Object.prototype.hasOwnProperty.call(changed, rec.id)) return;
                            var v = Math.max(0, num(changed[rec.id], 0));
                            var orig = Number(rec.orig[b]) || 0;
                            if (Math.abs(v - orig) > 1e-9) rows[b][rec.id] = v;
                        });
                    }
                    state.ugRaw = rows;
                }
                saveState();
                apply();
                ui.ugCopyAll.textContent = '已复制';
                setTimeout(function () {
                    if (ui && ui.ugCopyAll) ui.ugCopyAll.textContent = '复制到全层';
                }, 1200);
            });
        }

        // 章节 Boss 单独 gem 覆盖
        BOSS_GEMS.forEach(function (bg) {
            var el = ui.bossGemInputs[bg.key];
            if (!el) return;
            el.addEventListener('change', function () {
                var raw = String(el.value).trim();
                if (raw === '') {
                    state.bossGem[bg.key] = null; // 留空 = 删除 gem 覆盖，跟随全局 MEGA_CHAPTER.GEM
                    el.value = '';
                } else {
                    var n = parseFloat(raw);
                    if (isFinite(n) && n >= 0 && n <= 100) {
                        state.bossGem[bg.key] = n;
                        el.value = String(n);
                    } else {
                        el.value = bossGemInputText(bg.key);
                    }
                }
                saveState();
                apply();
            });
        });
        if (ui.bossGemAll) {
            ui.bossGemAll.addEventListener('click', function () {
                state.bossGem = makeBossGemAll(100); // 全部写入 gem=1 → 必掉
                saveState();
                syncInputs();
                apply();
            });
        }
        if (ui.bossGemFollow) {
            ui.bossGemFollow.addEventListener('click', function () {
                state.bossGem = makeBossGemAll(null); // 全部删除 gem 覆盖 → 跟随全局
                saveState();
                syncInputs();
                apply();
            });
        }

        // 预设 / 恢复
        function setState(patch) {
            for (var k in patch) state[k] = patch[k];
            saveState();
            syncInputs();
            apply();
        }
        ui.capPreset.addEventListener('click', function () {
            state.capOn = true;
            setState(CAP_PRESET);
        });
        ui.capOrig.addEventListener('click', function () {
            if (!base) return;
            function p(v, def) { return v == null ? def : Math.round(v * 10000) / 100; }
            setState({
                bonus: base.CAPTURE_BONUS, max: base.CAPTURE_MAX, legend: base.LEGENDARY_CAPTURE_RATE,
                roamPct: p(base.roamCatch, DEFAULTS.roamPct),
                worldPct: p(base.worldCatch, DEFAULTS.worldPct),
                raidPct: p(base.raidCatch, DEFAULTS.raidPct),
                raidPity: base.raidPity == null ? DEFAULTS.raidPity : base.raidPity,
                chromaPct: p(base.chromaCatch, DEFAULTS.chromaPct),
                fixedOn: false, // 固定捕获率战斗恢复原版（各静态遭遇自己的 3 / 13 / 25）
                fixedPct: DEFAULTS.fixedPct
            });
        });
        ui.xpPreset.addEventListener('click', function () {
            state.xpOn = true;
            setState(XP_PRESET);
        });
        ui.xpOrig.addEventListener('click', function () {
            if (!base) return;
            setState({
                wins: base.XP_WINS_PER_LEVEL, scale: base.XP_SCALE,
                activeBonus: base.XP_ACTIVE_BONUS, buddyMult: base.BUDDY_XP_MULT, offlineMult: base.OFFLINE_XP_MULT
            });
        });
        ui.dropPreset.addEventListener('click', function () {
            state.dropOn = true;
            var patch = {};
            for (var k in DROP_PRESET) patch[k] = DROP_PRESET[k];
            patch.ugRaw = ugPresetRows(DROP_UG_PRESET); // 预设按各层原版权重 × 倍率生成绝对权重（7 个深度段）
            patch.bossGem = makeBossGemAll(100);   // 章节 Boss 全部写 gem=1 必掉
            setState(patch);
        });
        ui.dropOrig.addEventListener('click', function () {
            if (!base) return;
            function pct(v, def) { return v == null ? def : Math.round(v * 10000) / 100; }
            setState({
                wildMult: 1,
                geodePct: pct(base.megaStonesRate, DEFAULTS.geodePct),
                chapterPct: pct(base.megaChapterGem, DEFAULTS.chapterPct),
                chapterShinyPct: pct(base.megaChapterShiny, DEFAULTS.chapterShinyPct),
                ugLootMult: base.ugLootMult == null ? DEFAULTS.ugLootMult : base.ugLootMult,
                ugWallRolls: base.ugWallRolls == null ? DEFAULTS.ugWallRolls : base.ugWallRolls,
                ugGuardRolls: base.ugGuardRolls == null ? DEFAULTS.ugGuardRolls : base.ugGuardRolls,
                ugRaw: makeUgRaw(),
                bossGem: {}
            });
        });


        // 预测折叠：整体展开 / 收起
        if (ui.predToggle) {
            ui.predToggle.addEventListener('click', function () {
                PRED_FOLD.main = !(PRED_FOLD.main !== false);
                saveState();
                applyPredFold();
            });
        }
        // 预测页：点击条目 / 「前往章节」打开地图并按章节跳转；多地点下拉记录所选地点
        ui.predList.addEventListener('click', function (e) {
            var t = e && e.target;
            if (!t) return;
            if (closestMatch(t, 'pjsel')) return; // 点下拉框本身不触发跳转
            var sec = closestMatch(t, 'pred-sec');
            if (sec) {
                var gk = sec.getAttribute ? sec.getAttribute('data-gfold') : '';
                if (gk && Object.prototype.hasOwnProperty.call(PRED_FOLD, gk)) {
                    PRED_FOLD[gk] = !(PRED_FOLD[gk] !== false);
                    saveState();
                    applyPredGroupFold(gk);
                }
                return;
            }
            var btn = closestMatch(t, 'pgo');
            var pk = null;
            if (btn) {
                pk = btn.getAttribute('data-pk');
            } else {
                var row = closestMatch(t, 'prow');
                if (!row) return;
                pk = row.getAttribute('data-pk');
            }
            if (!pk) return;
            var tgts = PRED_TGTS[pk];
            if (!tgts || !tgts.length) return;
            var idx = PRED_SEL[pk] != null ? PRED_SEL[pk] : 0;
            if (!(idx >= 0 && idx < tgts.length)) idx = 0;
            var tg = tgts[idx];
            jumpChapter(tg.region, tg.chapter, tg.label);
        });
        ui.predList.addEventListener('change', function (e) {
            var sel = closestMatch(e && e.target, 'pjsel');
            if (!sel) return;
            var pk = sel.getAttribute('data-pk');
            var i = parseInt(sel.value, 10);
            if (pk && isFinite(i) && i >= 0) PRED_SEL[pk] = i;
        });

        recEntryInstall();
        syncInputs();
        render();
        renderPrediction();
        applyPredFold();
        watch();
        setTimeout(function () {
            if (!cfg) {
                missed = true;
                render();
                console.warn('[PokeCatch 篡改] 未截获 CONFIG：游戏可能更新了防篡改方式');
            }
        }, 10000);
        setInterval(function () {
            try { capSyncFixedRate(); } catch (e) { /* ignore */ }
        }, 1000);
        setInterval(function () {
            if (panelOpen && activeTab === 'drop') renderPrediction();
        }, 5000);
    }

    // 当前下拉所选的深度段
    function ugBandInput() {
        var sel = ui && ui.ugBand ? parseInt(ui.ugBand.value, 10) : NaN;
        return isFinite(sel) ? ugBandOf(sel) : ugShownBand;
    }

    // 把当前显示的 21 个输入框写回 state.ugRaw[ugShownBand]（切层/复制前调用，避免未失焦的编辑丢失）
    function commitUgInputs() {
        if (!ui) return;
        UG_ITEMS.forEach(function (it) {
            var el = ui.ugWInputs[it.id];
            if (!el) return;
            var n = parseFloat(el.value);
            if (isFinite(n) && n >= 0) ugSetWeight(ugShownBand, it.id, n);
            el.value = base ? ugFmtW(ugWeight(ugShownBand, it.id)) : '';
        });
    }

    // 把 state.ugRaw[ugShownBand]（未设置 = 游戏原版）的 21 个权重填进输入框，并标出该层原版权重
    function loadUgBandInputs() {
        if (!ui) return;
        var omap = ugOrigMap();
        UG_ITEMS.forEach(function (it) {
            var el = ui.ugWInputs[it.id];
            var orig = ugOrigWeight(ugShownBand, it.id);
            var hasBase = orig != null;
            if (el) {
                el.value = hasBase ? ugFmtW(ugWeight(ugShownBand, it.id)) : '';
                el.placeholder = hasBase ? '' : '原版';
                el.title = hasBase
                    ? '原版权重 ' + ugFmtW(orig) + ' · 0 = 该层不掉落'
                    : '等待读取权重';
            }
            var nm = ui.ugNames && ui.ugNames[it.id];
            if (nm) nm.textContent = hasBase ? '原 ' + ugFmtW(orig) : '';
        });
    }

    function bandModified(b) {
        var row = state.ugRaw && state.ugRaw[b];
        if (!row) return false;
        var keys = Object.keys(row);
        for (var i = 0; i < keys.length; i++) {
            var id = keys[i];
            var v = row[id];
            if (typeof v !== 'number' || !isFinite(v) || v < 0) continue;
            var orig = ugOrigWeight(b, id);
            if (orig == null) return true;
            if (Math.abs(v - orig) > 1e-9) return true;
        }
        return false;
    }

    // 深度段下拉：已单独修改过的层在名字后标 ●
    function refreshBandLabels() {
        if (!ui || !ui.ugBand || !ui.ugBand.options) return;
        for (var i = 0; i < ui.ugBand.options.length; i++) {
            var opt = ui.ugBand.options[i];
            var b = parseInt(opt.value, 10);
            if (!isFinite(b) || !UG_BANDS[b]) continue;
            opt.textContent = UG_BANDS[b].label + (bandModified(b) ? ' ●' : '');
        }
        ui.ugBand.title = '● = 该层已单独修改';
    }

    // 地下通道：按所选深度段计算各物品「每次掷骰」的占比（%）
    function computeUgOdds() {
        if (!base || !base.lootItems || !ui) return null;
        var b = ugBandInput();
        var on = !!state.dropOn;
        var rows = [], total = 0;
        base.lootItems.forEach(function (rec) {
            var orig = Number(rec.orig[b]) || 0;
            var w = orig;
            if (on) {
                var ov = ugRawGet(b, rec.id);
                if (ov != null) w = ov;
            }
            // 对应游戏 le()：地区未解锁导致 of 为空的物品会被剔出奖池
            if (Array.isArray(rec.item.of) && rec.item.of.length === 0) w = 0;
            if (!(w > 0)) w = 0;
            rows.push({ id: rec.id, w: w });
            total += w;
        });
        var map = {};
        rows.forEach(function (r) { map[r.id] = total > 0 ? r.w / total * 100 : 0; });
        return map;
    }

    function fmtShare(v) {
        if (!(v > 0)) return '0';
        if (v < 0.01) return '<0.01%';
        if (v < 1) return v.toFixed(2) + '%';
        return v.toFixed(1) + '%';
    }

    function renderUgOdds() {
        if (!ui || !ui.ugPct) return;
        refreshBandLabels();
        var map = computeUgOdds();
        if (!map) {
            UG_ITEMS.forEach(function (it) {
                if (ui.ugPct[it.id]) ui.ugPct[it.id].textContent = '—';
            });
            return;
        }
        UG_ITEMS.forEach(function (it) {
            if (ui.ugPct[it.id]) ui.ugPct[it.id].textContent = fmtShare(map[it.id] || 0);
        });
    }

    // ---------------------------------------------------------------- 遭遇页

    function encPokeName(id) {
        var n = +id;
        if (!isFinite(n)) return '';
        if (n >= 1 && n <= MON_CN.length) return MON_CN[n - 1];
        if (n > 1000) {
            var bid = Math.floor(n / 100);
            if (bid >= 1 && bid <= MON_CN.length) return MON_CN[bid - 1] + '·形态' + (n % 100);
        }
        return '';
    }

    function encLayerLabel(lk) {
        if (lk === 'base') return '基础（全天）';
        if (lk.indexOf('quest:') === 0) return '剧情条件';
        return ENC_LAYER_CN[lk] || lk;
    }

    var ENC_LAYER_ORDER = ['base', 'day', 'night', 'morning', 'rain', 'storm', 'sun', 'fog', 'snow',
        'blizzard', 'gale', 'sand', 'ash', 'spring', 'summer', 'autumn', 'winter'];

    function encFilteredLocs() {
        if (!habOrig) return [];
        var all = Object.keys(habOrig);
        var q = '';
        try { q = ui && ui.encLocFind ? String(ui.encLocFind.value || '').trim().toLowerCase() : ''; } catch (e) { q = ''; }
        if (!q) return all;
        return all.filter(function (k) { return k.toLowerCase().indexOf(q) >= 0; });
    }

    function encLayerKeys(locKey) {
        var layers = habOrig && habOrig[locKey];
        if (!layers) return [];
        return Object.keys(layers).sort(function (a, b) {
            var ia = ENC_LAYER_ORDER.indexOf(a), ib = ENC_LAYER_ORDER.indexOf(b);
            if (ia < 0 && ib < 0) return a < b ? -1 : a > b ? 1 : 0;
            if (ia < 0) return 1;
            if (ib < 0) return -1;
            return ia - ib;
        });
    }

    function encOvMap(loc, lk) {
        var ov = state.encOv && state.encOv[loc] && state.encOv[loc][lk];
        return ov && typeof ov === 'object' ? ov : null;
    }

    // 写入/取消一条（地点+层+物种）覆盖；等于原版数值时视为取消覆盖
    function encSetOverrideAt(loc, lk, sp, n) {
        if (!habOrig) return;
        var layers = habOrig[loc];
        if (!layers || !layers[lk]) { renderEnc(); return; }
        var origHas = Object.prototype.hasOwnProperty.call(layers[lk], sp);
        var origVal = origHas ? layers[lk][sp] : null;
        // 本层原本没有该键：填回与 base 相同的数值视为取消追加
        var baseVal = layers.base && Object.prototype.hasOwnProperty.call(layers.base, sp) ? layers.base[sp] : null;
        var isCancel = origHas
            ? Math.abs(n - origVal) < 1e-9
            : (typeof baseVal === 'number' && Math.abs(n - baseVal) < 1e-9);
        if (!state.encOv || typeof state.encOv !== 'object') state.encOv = {};
        if (isCancel) {
            if (state.encOv[loc] && state.encOv[loc][lk]) {
                delete state.encOv[loc][lk][sp];
                if (!Object.keys(state.encOv[loc][lk]).length) delete state.encOv[loc][lk];
                if (!Object.keys(state.encOv[loc]).length) delete state.encOv[loc];
            }
        } else {
            if (!state.encOv[loc]) state.encOv[loc] = {};
            if (!state.encOv[loc][lk]) state.encOv[loc][lk] = {};
            state.encOv[loc][lk][sp] = n;
        }
        saveState();
        apply();
    }

    function encSetOverride(sp, n) {
        encSetOverrideAt(state.encLoc, state.encLayer, sp, n);
    }

    // 计算某地点某层的全部物种权重行（合并 base：本层有键按本层，否则继承 base）
    function encLayerData(loc, lk) {
        var tgt = habMod && habMod[loc];
        var layers = habOrig && habOrig[loc];
        if (!tgt || !layers) return null;
        var baseObj = tgt.base || {};
        var layerObj = lk === 'base' ? baseObj : tgt[lk];
        if (!layerObj || typeof layerObj !== 'object') return null;
        var origBase = layers.base || {};
        var origLayer = layers[lk] || {};
        var ov = encOvMap(loc, lk);
        var ids = {};
        Object.keys(baseObj).forEach(function (id) { if (/^\d+$/.test(id)) ids[id] = 1; });
        if (lk !== 'base') {
            Object.keys(layerObj).forEach(function (id) { if (/^\d+$/.test(id)) ids[id] = 1; });
        }
        var rows = [], total = 0;
        Object.keys(ids).forEach(function (id) {
            var w;
            if (lk === 'base') w = Number(layerObj[id]) || 0;
            else if (Object.prototype.hasOwnProperty.call(layerObj, id)) w = Number(layerObj[id]) || 0;
            else w = Number(baseObj[id]) || 0;
            if (!(w > 0)) w = 0;
            total += w;
            rows.push({
                id: id, w: w,
                origHas: Object.prototype.hasOwnProperty.call(origLayer, id),
                orig: Number(origLayer[id]),
                baseOrig: Number(origBase[id])
            });
        });
        return { rows: rows, total: total, ov: ov };
    }

    // ---- 按宝可梦名字 / 编号搜索 ----

    // HABITATS 里出现过的物种 ∪ 1..图鉴编号（便于搜到当前表里没出现的宝可梦）
    function encSpeciesIds() {
        if (encSpIdsCache) return encSpIdsCache;
        var set = {};
        if (habOrig) {
            Object.keys(habOrig).forEach(function (loc) {
                var layers = habOrig[loc];
                if (!layers || typeof layers !== 'object') return;
                Object.keys(layers).forEach(function (lk) {
                    var layer = layers[lk];
                    if (!layer || typeof layer !== 'object') return;
                    Object.keys(layer).forEach(function (sp) { if (/^\d+$/.test(sp)) set[sp] = 1; });
                });
            });
        }
        for (var i = 1; i <= MON_CN.length; i++) set[i] = 1;
        encSpIdsCache = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
        return encSpIdsCache;
    }

    // 名字或编号匹配：完全匹配 → 编号前缀 → 名字包含 → 编号包含
    function encMatchSpecies(q) {
        q = String(q || '').trim().toLowerCase();
        if (!q) return [];
        var onlyNum = /^\d+$/.test(q);
        var exact = [], pref = [], nameHit = [], idSub = [];
        encSpeciesIds().forEach(function (id) {
            var idStr = String(id);
            var nm = (encPokeName(id) || '').toLowerCase();
            if (idStr === q || (!onlyNum && nm === q)) exact.push(id);
            else if (idStr.indexOf(q) === 0) pref.push(id);
            else if (!onlyNum && nm.indexOf(q) >= 0) nameHit.push(id);
            else if (!onlyNum && idStr.indexOf(q) >= 0) idSub.push(id);
        });
        return exact.concat(pref, nameHit, idSub);
    }

    // 某物种在哪些地点/层的合并权重表里出现（base 有则各层都继承显示）
    function encSpeciesResults(sp) {
        var out = [];
        if (!habOrig) return out;
        var key = String(sp);
        Object.keys(habOrig).forEach(function (loc) {
            var hits = [];
            encLayerKeys(loc).forEach(function (lk) {
                var d = encLayerData(loc, lk);
                if (!d) return;
                for (var i = 0; i < d.rows.length; i++) {
                    if (d.rows[i].id === key) {
                        hits.push({ lk: lk, r: d.rows[i], total: d.total, ov: d.ov });
                        break;
                    }
                }
            });
            if (hits.length) out.push({ loc: loc, layers: hits });
        });
        return out;
    }

    function renderEncSpecies(q) {
        if (!ui || !ui.encSpPick) return;
        var MAX = 80;
        var matches = encMatchSpecies(q);
        if (!matches.length) {
            ui.encSpPick.innerHTML = '';
            if (ui.encSpInfo) ui.encSpInfo.innerHTML = '未找到 <b>' + hEsc(q) + '</b>';
            if (ui.encSpList) ui.encSpList.innerHTML = '<div class="enc-empty">换个名称或编号试试</div>';
            return;
        }
        var shown = matches.slice(0, MAX);
        var sel = encSpSel;
        if (sel == null || shown.indexOf(sel) < 0) { sel = shown[0]; encSpSel = sel; }
        ui.encSpPick.innerHTML = shown.map(function (id) {
            var nm = encPokeName(id) || ('#' + id);
            return '<option value="' + id + '"' + (id === sel ? ' selected' : '') + '>' + hEsc(nm + ' #' + id) + '</option>';
        }).join('');
        ui.encSpPick.value = String(sel);

        var locs = encSpeciesResults(sel);
        var spSpecials = [];
        encSpecialEntries().forEach(function (it) {
            it.members.forEach(function (m) {
                if (m.id === Number(sel)) spSpecials.push({ it: it, m: m });
            });
        });
        var layerCnt = 0, modCnt = 0;
        locs.forEach(function (g) {
            layerCnt += g.layers.length;
            g.layers.forEach(function (h) {
                if (h.ov && Object.prototype.hasOwnProperty.call(h.ov, String(sel))) modCnt++;
            });
        });
        var nm = recMonName(sel) || ('#' + sel);
        var info = '<b>' + hEsc(nm) + ' #' + sel + '</b> · ';
        if (!locs.length && !spSpecials.length) {
            info += '未收录于分布表';
        } else {
            if (locs.length) {
                info += '出现于 <b>' + locs.length + '</b> 个地点 / <b>' + layerCnt + '</b> 层' +
                    (modCnt ? ' · 已改 <b>' + modCnt + '</b> 层' : '');
            } else {
                info += '普通分布表未收录';
            }
            if (spSpecials.length) info += ' · 稀有出现 <b>' + spSpecials.length + '</b> 处';
        }
        if (matches.length > MAX) {
            info += '<br>匹配 ' + matches.length + ' 个，仅列前 ' + MAX + ' 个';
        }
        if (ui.encSpInfo) ui.encSpInfo.innerHTML = info;
        if (!ui.encSpList) return;
        if (!locs.length && !spSpecials.length) {
            ui.encSpList.innerHTML = '<div class="enc-empty">该宝可梦未收录于分布表</div>';
            return;
        }
        var html = locs.map(function (g) {
            var locOvs = state.encOv && state.encOv[g.loc];
            var hasLocMod = !!(locOvs && Object.keys(locOvs).length);
            var h = '<div class="enc-sphead' + (hasLocMod ? ' mod' : '') + '" data-loc="' + hEsc(g.loc) + '">' +
                '<span>' + hEsc(g.loc) + '</span><small>' + g.layers.length + ' 层</small></div>';
            h += g.layers.map(function (hh) {
                var r = hh.r, lk = hh.lk;
                var isMod = !!(hh.ov && Object.prototype.hasOwnProperty.call(hh.ov, r.id));
                var share = hh.total > 0 ? r.w / hh.total * 100 : 0;
                var baseTxt = isFinite(r.baseOrig) ? String(r.baseOrig) : '—';
                var hint;
                if (lk === 'base') hint = '原版 ' + r.orig;
                else if (r.origHas) hint = '本层原版 ' + r.orig + ' · 基础 ' + baseTxt;
                else hint = '继承基础 ' + r.w;
                if (isMod) hint += ' · 已改';
                var layTxt = encLayerLabel(lk);
                var attrs = ' data-sp="' + r.id + '" data-loc="' + hEsc(g.loc) + '" data-lk="' + hEsc(lk) + '"';
                return '<div class="encrow' + (r.w > 0 ? '' : ' off') + (isMod ? ' mod' : '') + '"' + attrs + '>' +
                    '<img class="sp-ico" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                    '<span class="ugn"><span class="enc-nm enc-lay">' + hEsc(layTxt) + '</span>' +
                    '<small>' + hEsc(hint) + '</small></span>' +
                    '<span class="ugp">' + fmtShare(share) + '</span>' +
                    '<input type="number" class="encw' + (isMod ? ' mod' : '') + '"' + attrs +
                    ' step="any" min="0" value="' + r.w + '" title="' + hEsc(nm + ' #' + r.id + ' · ' + g.loc + ' · ' + layTxt + ' · ' + hint) + '"></div>';
            }).join('');
            return h;
        }).join('');
        if (spSpecials.length) {
            html += '<div class="enc-sphead">稀有出现<small>独立占比</small></div>' +
                spSpecials.map(function (x) { return encSpecialEntryHtml(x.it, x.m); }).join('');
        }
        ui.encSpList.innerHTML = html;
    }

    // ---- 稀有出现（每日稀有 / 甜甜蜜树 / 区域额外）----

    function encZoneZh(z) {
        var s = String(z == null ? '' : z);
        var bar = s.indexOf('|');
        var nm = bar >= 0 ? s.slice(0, bar) : s;
        return farmZh(nm) || nm;
    }

    function encSpecialTodayRaw(it) {
        if (it.kind !== 'daily' && it.kind !== 'honey') return '';
        try {
            var adv = sealMod && sealMod.Adventure;
            if (adv && typeof adv.spotToday === 'function') {
                var tz = adv.spotToday(it.entry);
                if (tz) return String(tz);
            }
        } catch (e) { /* ignore */ }
        return '';
    }

    function encSpecialGroupMeta(it) {
        var today = encSpecialTodayRaw(it);
        if (it.kind === 'daily' && it.zones.length <= 1) {
            return it.zones.length ? encZoneZh(it.zones[0]) : (today ? encZoneZh(today) : '');
        }
        if (it.kind === 'daily' || it.kind === 'honey') {
            if (today) return '今日：' + encZoneZh(today);
            return it.zones.length ? ('共 ' + it.zones.length + ' 处') : '';
        }
        return it.zones.length ? encZoneZh(it.zones[0]) : '';
    }

    function encSpecialRowHtml(it, m, opt) {
        opt = opt || {};
        var map = state.encSpOv && typeof state.encSpOv === 'object' ? state.encSpOv : {};
        var nm = recMonName(m.id) || ('#' + m.id);
        var isMod = encMemberHasOv(m) || encLegacyShare(it) != null;
        var p = state.encOn ? encMemberEffP(it, m) : m.origP;
        var pct = encPctNum(p);
        var sub = [];
        if (opt.withGroup) {
            var gm = encSpecialGroupMeta(it);
            sub.push(it.label + (gm ? ' · ' + gm : ''));
        }
        if (m.kind === 'when') sub.push(encLayerLabel(m.layer));
        if (!state.encOn && encMemberHasOv(m)) sub.push('已存 ' + encPctNum(map[m.key]) + '%');
        var subHtml = sub.length ? '<small>' + hEsc(sub.join(' · ')) + '</small>' : '';
        var tip = nm + ' #' + m.id + ' · ' + it.label + ' · 原版 ' + encPctNum(m.origP) + '%';
        return '<div class="encrow' + (isMod ? ' mod' : '') + '" data-ekey="' + hEsc(it.key) + '">' +
            '<img class="sp-ico" src="' + ASSET_BASE + 'pokemon/' + m.id + '.png" alt="">' +
            '<span class="ugn"><span class="enc-nm">' + hEsc(nm) + ' <em>#' + m.id + '</em></span>' + subHtml + '</span>' +
            '<span class="encp-wrap"><input type="number" class="encw' + (isMod ? ' mod' : '') + '" data-key="' + hEsc(m.key) + '"' +
            ' step="any" min="0" max="99.99" value="' + hEsc(pct) + '" title="' + hEsc(tip) + '"><span class="encp-unit">%</span></span>' +
            '</div>';
    }

    function encSpecialEntryHtml(it, onlyMember) {
        var mod = encLegacyShare(it) != null || it.members.some(function (m) { return encMemberHasOv(m); });
        var zonesTxt = it.zones.map(encZoneZh).join('、');
        var meta = encSpecialGroupMeta(it);
        var h = '';
        if (!onlyMember) {
            h += '<div class="enc-sphead' + (mod ? ' mod' : '') + '" title="' + hEsc(zonesTxt) + '">' +
                '<span>' + hEsc(it.label) + '</span><small>' + hEsc(meta) + '</small></div>';
        }
        if (onlyMember) {
            h += encSpecialRowHtml(it, onlyMember, { withGroup: true });
        } else {
            h += it.members.map(function (m) { return encSpecialRowHtml(it, m, {}); }).join('');
        }
        return h;
    }

    function encSpecialRowsHtml(list) {
        return list.map(function (it) { return encSpecialEntryHtml(it, null); }).join('');
    }

    function renderEncSpecial() {
        if (!ui || !ui.encRareList) return;
        var list = encSpecialEntries();
        var total = 0;
        list.forEach(function (it) { total += it.members.length; });
        if (ui.encRareMeta) {
            ui.encRareMeta.textContent = list.length
                ? ('共 ' + total + ' 只' + (state.encOn ? '' : ' · 未启用'))
                : '未读取';
        }
        if (!list.length) {
            ui.encRareList.innerHTML = '<div class="enc-empty">未读取到稀有出现配置</div>';
            return;
        }
        ui.encRareList.innerHTML = encSpecialRowsHtml(list);
    }

    // ---- 当前地点宝可梦概率（读取冒险进度 → 游戏 zonePool 实时计算，失败时用 HABITATS base 估算）----

    function encIsWildNode(n) {
        return !!(n && n.type === 'wild' && ((n.areas && n.areas.length) || (n.pool && n.pool.length) || (n.species && n.species.length)));
    }

    function encLocKeyOfNode(node) {
        if (!node) return null;
        if (node.habitat) return node.habitat;
        if (node.areas && node.areas.length) return (node.name || '') + '|' + node.areas.join('+');
        if (node.species && node.species.length) return (node.name || '') + '|species';
        return null;
    }

    // 取当前/最近的野生地点节点；返回 { node, chapter, locKey, name } 或 { hint }
    function encCurrentInfo() {
        var adv = sealMod && sealMod.Adventure;
        if (!adv) return null;
        var st = null;
        try { st = adv.state; } catch (e) { st = null; }
        if (!st || !Array.isArray(st.nodes) || !st.nodes.length) return null;
        if (st.tower) return { hint: '对战塔 / 糖果通道中无野生遭遇' };
        if (st.league) return { hint: '联盟挑战中无野生遭遇' };
        var idx = Math.max(0, Math.min((st.node | 0) || 0, st.nodes.length - 1));
        var node = null, i;
        for (i = idx; i < st.nodes.length && !node; i++) if (encIsWildNode(st.nodes[i])) node = st.nodes[i];
        if (!node) for (i = idx; i >= 0 && !node; i--) if (encIsWildNode(st.nodes[i])) node = st.nodes[i];
        if (!node) return { hint: '当前位置没有野生宝可梦' };
        var locKey = null;
        if (typeof adv.habitatKey === 'function') {
            try { locKey = adv.habitatKey(node); } catch (e) { locKey = null; }
        }
        if (!locKey) locKey = encLocKeyOfNode(node);
        return { node: node, chapter: st.chapter, locKey: locKey, name: String(node.name || '') };
    }

    function encCurRowsFromGame(adv, cur) {
        if (!adv || typeof adv.zonePool !== 'function') return null;
        try {
            var list = adv.zonePool(cur.node, cur.chapter, true, null, true, true);
            if (!Array.isArray(list)) return null;
            var rows = list.filter(function (r) { return r && !r.off && r.w > 0; });
            var total = 0;
            rows.forEach(function (r) { total += Number(r.w) || 0; });
            return rows.map(function (r) {
                var pct = (typeof r.pct === 'number' && isFinite(r.pct)) ? r.pct : (total > 0 ? r.w / total : 0);
                return { id: r.id, pct: pct, min: r.min, max: r.max, when: r.when, evolved: !!r.evolved };
            }).sort(function (a, b) { return b.pct - a.pct; });
        } catch (e) {
            return null;
        }
    }

    function encCurRowsFromHab(cur) {
        if (!cur.locKey || !habOrig || !Object.prototype.hasOwnProperty.call(habOrig, cur.locKey)) return null;
        var d = encLayerData(cur.locKey, 'base');
        if (!d) return null;
        return d.rows.filter(function (r) { return r.w > 0; })
            .sort(function (a, b) { return (b.w - a.w) || ((+a.id) - (+b.id)); })
            .map(function (r) {
                return { id: +r.id, pct: d.total > 0 ? r.w / d.total : 0, min: null, max: null, when: null, evolved: false };
            });
    }

    function renderEncCurrent() {
        if (!ui || !ui.encCurBox) return;
        var cur = encCurrentInfo();
        encCurLocKey = null;
        if (ui.encCurPick) {
            ui.encCurPick.classList.add('enc-hide');
            ui.encCurPick.title = '';
        }
        if (!cur || cur.hint) {
            if (ui.encCurMeta) ui.encCurMeta.textContent = cur && cur.hint ? '—' : '未读取';
            ui.encCurBox.innerHTML = '<div class="enc-empty">' +
                hEsc(cur && cur.hint ? cur.hint : '未读取到冒险进度，进入冒险后点「↻」') + '</div>';
            return;
        }
        var adv = sealMod.Adventure;
        var rows = encCurRowsFromGame(adv, cur);
        var src = 'game';
        if (!rows) { rows = encCurRowsFromHab(cur); src = 'hab'; }
        var locInHab = !!(cur.locKey && habOrig && Object.prototype.hasOwnProperty.call(habOrig, cur.locKey));
        if (locInHab) {
            encCurLocKey = cur.locKey;
            if (ui.encCurPick) {
                ui.encCurPick.classList.remove('enc-hide');
                ui.encCurPick.title = '在「按地点修改」中定位';
            }
        }
        if (ui.encCurMeta) {
            ui.encCurMeta.textContent = (cur.name || cur.locKey || '当前地点') + (src === 'hab' ? ' · 估算' : '');
        }
        if (!rows) {
            ui.encCurBox.innerHTML = '<div class="enc-empty">当前地点无遭遇数据</div>';
            return;
        }
        if (!rows.length) {
            ui.encCurBox.innerHTML = '<div class="enc-empty">当前没有可遭遇的宝可梦</div>';
            return;
        }
        ui.encCurBox.innerHTML = rows.map(function (r) {
            var nm = encPokeName(r.id) || ('#' + r.id);
            var lv = (r.min != null && r.max != null) ? ('Lv.' + r.min + '–' + r.max) : '—';
            var tags = '';
            if (r.when && r.when.length) {
                tags = r.when.map(function (k) {
                    return '<span class="enc-cond">' + hEsc(encLayerLabel(k)) + '</span>';
                }).join('');
            }
            if (r.evolved) tags += '<span class="enc-cond">进化</span>';
            return '<div class="encrow enccur" data-sp="' + r.id + '">' +
                '<img class="sp-ico" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                '<span class="ugn"><span class="enc-nm">' + hEsc(nm) + ' <em>#' + r.id + '</em>' + tags + '</span>' +
                '<small>' + hEsc(lv) + '</small></span>' +
                '<span class="ugp">' + fmtShare(r.pct * 100) + '</span></div>';
        }).join('');
    }

    function renderEnc() {
        if (!ui || !ui.encLoc) return;
        ui.encOn.checked = !!state.encOn;
        if (ui.swrowEnc) ui.swrowEnc.classList.toggle('dis', !state.encOn);
        var spq = '';
        try { spq = ui.encSpFind ? String(ui.encSpFind.value || '').trim() : ''; } catch (e) { spq = ''; }
        var searching = !!spq;
        // 按宝可梦 / 按地点已拆分为三级页签，两处内容始终保留在各自页签内
        if (ui.encLocWrap) ui.encLocWrap.classList.remove('enc-hide');
        if (ui.encSpWrap) ui.encSpWrap.classList.remove('enc-hide');
        renderEncCurrent();
        renderEncSpecial();
        if (!habMod || !habOrig) {
            if (ui.encLocMeta) ui.encLocMeta.textContent = '等待加载';
            if (ui.encLoc) { ui.encLoc.innerHTML = ''; ui.encLoc.value = ''; }
            if (ui.encLayer) { ui.encLayer.innerHTML = ''; ui.encLayer.value = ''; }
            if (ui.encList) ui.encList.innerHTML = '<div class="enc-empty">等待加载分布数据</div>';
            if (ui.encSpPick) { ui.encSpPick.innerHTML = ''; ui.encSpPick.value = ''; }
            if (ui.encSpInfo) ui.encSpInfo.textContent = searching ? '等待加载分布数据' : '';
            if (ui.encSpList) ui.encSpList.innerHTML = searching ? '<div class="enc-empty">等待加载分布数据</div>' : '';
            return;
        }
        var all = Object.keys(habOrig);
        var keys = encFilteredLocs();
        if (!state.encLoc || !Object.prototype.hasOwnProperty.call(habOrig, state.encLoc)) {
            state.encLoc = keys.length ? keys[0] : all[0];
            state.encLayer = 'base';
        } else if (keys.length && keys.indexOf(state.encLoc) < 0) {
            state.encLoc = keys[0];
            state.encLayer = 'base';
        }
        var loc = state.encLoc;
        var layerKeys = encLayerKeys(loc);
        if (layerKeys.indexOf(state.encLayer) < 0) state.encLayer = layerKeys.length ? layerKeys[0] : 'base';
        var lk = state.encLayer;

        ui.encLoc.innerHTML = keys.map(function (k) {
            var ovLoc = state.encOv && state.encOv[k];
            var mark = ovLoc && typeof ovLoc === 'object' && Object.keys(ovLoc).length ? ' ●' : '';
            return '<option value="' + hEsc(k) + '"' + (k === loc ? ' selected' : '') + '>' + hEsc(k) + mark + '</option>';
        }).join('');
        ui.encLoc.value = loc;
        if (ui.encLocMeta) {
            ui.encLocMeta.textContent = '共 ' + all.length + ' 个地点' + (keys.length !== all.length ? ' · 筛选 ' + keys.length + ' 个' : '');
        }

        ui.encLayer.innerHTML = layerKeys.map(function (x) {
            var mark = encOvMap(loc, x) ? ' ●' : '';
            return '<option value="' + hEsc(x) + '"' + (x === lk ? ' selected' : '') + '>' + hEsc(encLayerLabel(x)) + mark + '</option>';
        }).join('');
        ui.encLayer.value = lk;
        if (ui.encLayerMeta) ui.encLayerMeta.textContent = encLayerLabel(lk);

        renderEncRows();
        if (searching) renderEncSpecies(spq);

        if (ui.encClearLoc) ui.encClearLoc.disabled = !(state.encOv && state.encOv[loc] && Object.keys(state.encOv[loc]).length);
    }

    function renderEncRows() {
        if (!ui || !ui.encList) return;
        var loc = state.encLoc, lk = state.encLayer;
        var d = encLayerData(loc, lk);
        if (!d) { ui.encList.innerHTML = ''; return; }
        var rows = d.rows, ov = d.ov;
        var rq = '';
        try { rq = ui.encRowFind ? String(ui.encRowFind.value || '').trim().toLowerCase() : ''; } catch (e) { rq = ''; }
        if (rq) {
            var onlyNum = /^\d+$/.test(rq);
            rows = rows.filter(function (r) {
                if (onlyNum) return String(r.id) === rq;
                return (encPokeName(r.id) || '').toLowerCase().indexOf(rq) >= 0;
            });
        }
        rows.sort(function (a, b) { return (b.w - a.w) || ((+a.id) - (+b.id)); });
        if (!rows.length) {
            ui.encList.innerHTML = rq
                ? '<div class="enc-empty">本层没有匹配「' + hEsc(rq) + '」的物种</div>'
                : '<div class="enc-empty">该层没有物种权重</div>';
            return;
        }
        var total = d.total;
        ui.encList.innerHTML = rows.map(function (r) {
            var nm = encPokeName(r.id);
            var isMod = !!(ov && Object.prototype.hasOwnProperty.call(ov, r.id));
            var share = total > 0 ? r.w / total * 100 : 0;
            var baseTxt = isFinite(r.baseOrig) ? String(r.baseOrig) : '—';
            var hint;
            if (lk === 'base') hint = '原版 ' + r.orig;
            else if (r.origHas) hint = '本层 ' + r.orig + ' · 基础 ' + baseTxt;
            else hint = '继承基础 ' + baseTxt;
            if (isMod) hint += ' · 已改';
            var nameTxt = (nm || ('#' + r.id)) + ' #' + r.id;
            return '<div class="encrow' + (r.w > 0 ? '' : ' off') + (isMod ? ' mod' : '') + '" data-sp="' + r.id + '">' +
                '<img class="sp-ico" src="' + ASSET_BASE + 'pokemon/' + r.id + '.png" alt="">' +
                '<span class="ugn"><span class="enc-nm">' + hEsc(nm || ('#' + r.id)) + ' <em>#' + r.id + '</em></span>' +
                '<small>' + hEsc(hint) + '</small></span>' +
                '<span class="ugp" id="encP_' + r.id + '">' + fmtShare(share) + '</span>' +
                '<input type="number" class="encw' + (isMod ? ' mod' : '') + '" id="encW_' + r.id + '" data-sp="' + r.id +
                '" step="any" min="0" value="' + r.w + '" title="' + hEsc(nameTxt + ' · ' + hint) + '"></div>';
        }).join('');
    }

    function syncInputs() {
        if (!ui) return;
        ui.capOn.checked = !!state.capOn;
        ui.fixedOn.checked = !!state.fixedOn;
        ui.xpOn.checked = !!state.xpOn;
        ui.dropOn.checked = !!state.dropOn;
        ui.encOn.checked = !!state.encOn;
        ui.shinyOn.checked = !!state.shinyOn;
        if (ui.tradeDupOn) ui.tradeDupOn.checked = !!state.tradeDupOn;
        if (ui.slotOn) ui.slotOn.checked = !!state.slotOn;
        var slotTgtSync = slotNormTarget(state.slotTarget);
        for (var slotIdxSync = 0; slotIdxSync < 3; slotIdxSync++) {
            if (ui['slotSym' + slotIdxSync]) ui['slotSym' + slotIdxSync].value = slotTgtSync[slotIdxSync];
        }
        if (ui.pachiFillOn) ui.pachiFillOn.checked = !!state.pachiFillOn;
        if (ui.pushOn) ui.pushOn.checked = !!state.pushOn;
        if (ui.pushMegaPityOn) ui.pushMegaPityOn.checked = state.pushMegaPityOn !== false;
        PUSH_PCT_KEYS.forEach(function (k) {
            if (ui[k]) ui[k].value = String(pushPctClamp(state[k], DEFAULTS[k]));
        });
        ui.farmOn.checked = !!state.farmOn;
        ui.farmHeal.checked = !!state.farmHeal;
        setCtrlValue(ui.farmHealEvery, farmHealEveryVal());
        if (ui.farmSpotForce) ui.farmSpotForce.checked = !!state.farmSpotForce;
        if (ui.farmStaticForce) ui.farmStaticForce.checked = !!state.farmStaticForce;
        if (ui.tasteOn) ui.tasteOn.checked = !!state.tasteOn;
        if (ui.tasteLike) ui.tasteLike.value = TASTE_STATS.indexOf(state.tasteLike) >= 0 ? state.tasteLike : DEFAULTS.tasteLike;
        if (ui.tasteHate) ui.tasteHate.value = state.tasteHate === '' || TASTE_STATS.indexOf(state.tasteHate) >= 0 ? state.tasteHate : '';
        if (ui.tasteBoostOn) ui.tasteBoostOn.checked = !!state.tasteBoostOn;
        if (ui.hatchOn) ui.hatchOn.checked = !!state.hatchOn;
        CASTFORM_FLAGS.forEach(function (cf) {
            if (ui[cf.key]) ui[cf.key].checked = hatchCastFlagOn(cf);
        });
        STATE_KEYS.forEach(function (k) {
            if (ui.inputs[k]) setCtrlValue(ui.inputs[k], state[k]);
        });
        COMBO_KEYS.forEach(function (k) {
            if (ui.xpPicks && ui.xpPicks[k]) setCtrlValue(ui.xpPicks[k], state[k]);
        });
        ugShownBand = ugBandOf(state.ugBand);
        if (ui.ugBand) ui.ugBand.value = String(ugShownBand);
        loadUgBandInputs();
        BOSS_GEMS.forEach(function (bg) {
            var el = ui.bossGemInputs[bg.key];
            if (el) el.value = bossGemInputText(bg.key);
        });
    }

    // 章节 Boss 单独掉率：右侧显示实际生效的 %（含全局/原版回退）
    function renderBossGems() {
        if (!ui || !ui.bossGemPct) return;
        var globalGem = cfg && cfg.MEGA_CHAPTER && typeof cfg.MEGA_CHAPTER.GEM === 'number'
            ? cfg.MEGA_CHAPTER.GEM : null;
        BOSS_GEMS.forEach(function (bg) {
            var pctEl = ui.bossGemPct[bg.key];
            var inp = ui.bossGemInputs[bg.key];
            var eff = null, fromBoss = false;
            if (megaChaptersMod && Array.isArray(megaChaptersMod.RAIDS)) {
                for (var i = 0; i < megaChaptersMod.RAIDS.length; i++) {
                    var boss = megaChaptersMod.RAIDS[i];
                    if (boss && boss.key === bg.key && typeof boss.gem === 'number') {
                        eff = boss.gem;
                        fromBoss = true;
                        break;
                    }
                }
            }
            if (eff == null) eff = globalGem;
            if (pctEl) {
                pctEl.textContent = eff == null ? '—' : pctText(eff) + '%';
                pctEl.title = fromBoss ? '已单独设置' : '跟随全局';
            }
            if (inp) {
                var rec = bossOrig && bossOrig[bg.key];
                var sv = state.bossGem ? state.bossGem[bg.key] : undefined;
                if (sv === null) {
                    inp.placeholder = globalGem == null ? '跟随' : '跟随 ' + pctText(globalGem) + '%';
                } else if (rec && rec.has && typeof rec.gem === 'number') {
                    inp.placeholder = '原版 ' + pctText(rec.gem) + '%';
                } else {
                    inp.placeholder = globalGem == null ? '跟随' : '跟随 ' + pctText(globalGem) + '%';
                }
                inp.title = rec && rec.has
                    ? '原版 ' + pctText(rec.gem) + '% · 选「跟随全局」用全局掉率'
                    : '原版跟随全局 · 选 100% 必掉';
                if (inp.options && inp.options.length && inp.options[0]) {
                    inp.options[0].textContent = globalGem == null ? '跟随全局' : '跟随 ' + pctText(globalGem) + '%';
                }
            }
        });
    }

    function pctText(v) {
        return v == null ? '?' : String(Math.round(v * 1000) / 10);
    }

    // 野生异色（闪光）：概率 → "1/N（x%）" 文本
    function shinyOddsText(r) {
        if (!(r > 0)) return '0%';
        if (r >= 1 - 1e-12) return '100%';
        var d = 1 / r;
        var ds = d >= 100 ? String(Math.round(d)) : String(Math.round(d * 10) / 10);
        var pct = r * 100;
        var ps = pct >= 1 ? String(Math.round(pct * 100) / 100) : String(Math.round(pct * 10000) / 10000);
        return '1/' + ds + '（' + ps + '%）';
    }

    // 刷新「异色（闪光）概率」说明：读 CONFIG.SHINY_RATE 当前实际值并推算图鉴 / 星星果 / 化石加成
    function renderShiny() {
        if (!ui) return;
        if (ui.ovShinyRate && base && typeof base.shinyRate === 'number') {
            var bd = base.shinyRate > 0 ? 1 / base.shinyRate : 0;
            ui.ovShinyRate.textContent = bd >= 100 ? String(Math.round(bd)) : String(Math.round(bd * 10) / 10);
        }
        if (!ui.shinyInfo) return;
        if (!cfg || typeof cfg.SHINY_RATE !== 'number') {
            ui.shinyInfo.textContent = '等待游戏配置';
            return;
        }
        var r = clamp01(cfg.SHINY_RATE);
        var t = '基础 ' + shinyOddsText(r);
        if (r < 1) {
            t += ' · 补齐图鉴 ' + shinyOddsText(clamp01(r * 2)) + ' · 星星果 ' + shinyOddsText(clamp01(r * 2)) + ' · 两者 ' + shinyOddsText(clamp01(r * 4));
            t += '。地下化石复活 ' + shinyOddsText(r) + '（图鉴完成的地区 ' + shinyOddsText(clamp01(r * 2)) + '，不吃星星果）';
        } else {
            t += ' · 必出（地下化石复活同样必出）';
        }
        ui.shinyInfo.textContent = t;
    }

    function render() {
        if (!ui) return;
        ui.capOn.checked = !!state.capOn;
        ui.fixedOn.checked = !!state.fixedOn;
        ui.xpOn.checked = !!state.xpOn;
        ui.dropOn.checked = !!state.dropOn;
        ui.encOn.checked = !!state.encOn;
        ui.shinyOn.checked = !!state.shinyOn;
        if (ui.tradeDupOn) ui.tradeDupOn.checked = !!state.tradeDupOn;
        if (ui.slotOn) ui.slotOn.checked = !!state.slotOn;
        ui.farmOn.checked = !!state.farmOn;
        ui.farmHeal.checked = !!state.farmHeal;
        ui.farmHealEvery.value = String(farmHealEveryVal());
        if (ui.farmSpotForce) ui.farmSpotForce.checked = !!state.farmSpotForce;
        if (ui.farmStaticForce) ui.farmStaticForce.checked = !!state.farmStaticForce;
        if (ui.hatchOn) ui.hatchOn.checked = !!state.hatchOn;
        CASTFORM_FLAGS.forEach(function (cf) {
            if (ui[cf.key]) ui[cf.key].checked = hatchCastFlagOn(cf);
        });
        // 用截获到的实际原值刷新说明
        if (base) {
            if (ui.ovWins) ui.ovWins.textContent = String(base.XP_WINS_PER_LEVEL);
            if (ui.ovScale) ui.ovScale.textContent = String(base.XP_SCALE);
            if (ui.ovBonus) {
                ui.ovBonus.textContent = base.XP_ACTIVE_BONUS + ' / ' + base.BUDDY_XP_MULT + ' / ' + base.OFFLINE_XP_MULT;
            }
            if (ui.xpInfo) {
                var xc = cfg || base;
                ui.xpInfo.textContent = '当前：每级击倒 ' + xc.XP_WINS_PER_LEVEL + ' 次 · 升级经验倍率 ' + xc.XP_SCALE
                    + '（XP_SCALE 同时缩放所有途径的升级门槛）。官方新版：重复捕获/家族经验按等级差与进化阶段另算（倍率项不走击倒数）；借用中的宝可梦不获得经验；联盟训练家经验加成仅在地区图鉴未完成时生效。';
            }
            if (ui.ovGeodeRate) ui.ovGeodeRate.textContent = pctText(base.megaStonesRate);
            if (ui.ovChapterRate) ui.ovChapterRate.textContent = pctText(base.megaChapterGem);
            if (ui.ovChapterShiny) ui.ovChapterShiny.textContent = pctText(base.megaChapterShiny);
            if (ui.ovRoam) ui.ovRoam.textContent = pctText(base.roamCatch);
            if (ui.ovWorld) ui.ovWorld.textContent = pctText(base.worldCatch);
            if (ui.ovRaid) ui.ovRaid.textContent = pctText(base.raidCatch);
            if (ui.ovPity) ui.ovPity.textContent = base.raidPity == null ? '?' : String(base.raidPity);
            if (ui.ovChroma) ui.ovChroma.textContent = pctText(base.chromaCatch);
            if (ui.ovUgLoot) ui.ovUgLoot.textContent = base.ugLootMult == null ? '?' : String(base.ugLootMult);
            if (ui.ovUgWall) ui.ovUgWall.textContent = base.ugWallRolls == null ? '?' : String(base.ugWallRolls);
            if (ui.ovUgGuard) ui.ovUgGuard.textContent = base.ugGuardRolls == null ? '?' : String(base.ugGuardRolls);
            if (ui.ovWild && baseDropRates) {
                var vals = [];
                baseDropRates.forEach(function (r) {
                    if (isFinite(r)) {
                        var s = pctText(r);
                        if (vals.indexOf(s) < 0) vals.push(s);
                    }
                });
                if (vals.length) ui.ovWild.textContent = vals.join('% / ') + '%';
            }
        }
        ui.swrowCap.classList.toggle('dis', !state.capOn);
        if (ui.swrowFixed) ui.swrowFixed.classList.toggle('dis', !state.capOn || !state.fixedOn);
        ui.swrowXp.classList.toggle('dis', !state.xpOn);
        ui.swrowDrop.classList.toggle('dis', !state.dropOn);
        if (ui.swrowEnc) ui.swrowEnc.classList.toggle('dis', !state.encOn);
        if (ui.swrowShiny) ui.swrowShiny.classList.toggle('dis', !state.shinyOn);
        var anyOn = state.capOn || state.xpOn || state.dropOn || state.encOn || state.shinyOn || state.farmOn || state.tasteOn || state.tasteBoostOn || state.hatchOn || state.slotOn || state.pachiFillOn || state.pushOn;

        if (cfg) {
            if (anyOn) {
                var onNames = [];
                if (state.capOn) onNames.push('捕捉');
                if (state.xpOn) onNames.push('经验');
                if (state.encOn) onNames.push('遭遇');
                if (state.shinyOn) onNames.push('异色');
                if (state.dropOn) onNames.push('掉落');
                if (state.farmOn) onNames.push('循环');
                if (state.tasteOn) onNames.push('口味');
                if (state.tasteBoostOn) onNames.push('方块增强');
                if (state.hatchOn) onNames.push('孵蛋');
                if (state.slotOn) onNames.push('老虎机');
                if (state.pachiFillOn) onNames.push('弹珠台进度');
                if (state.pushOn) onNames.push('推币机概率');
                ui.status.textContent = '运行中 · ' + (onNames.length ? onNames.join(' / ') : '无');
                ui.status.className = 'status ok';
            } else {
                ui.status.textContent = '已接管 · 全部关闭';
                ui.status.className = 'status';
            }
        } else if (missed) {
            ui.status.textContent = '未检测到配置对象';
            ui.status.className = 'status warn';
        } else {
            ui.status.textContent = '等待游戏配置';
            ui.status.className = 'status warn';
        }

        if (ui.diag) {
            ui.diag.textContent = '当前脚本: ' + (appFile || '检测中') +
                ' · 配置: ' + (cfg ? '已接管' : missed ? '未命中' : '等待中') +
                ' · Mega模块: ' + (megaMod ? '已捕获' : '等待中') +
                ' · 栖息地: ' + (habMod ? '已捕获 ' + Object.keys(habOrig || {}).length : '等待中') +
                ' · 口味模块: ' + (tasteInstalled() ? '已接管' : tasteMod ? '未接管' : '等待中') +
                ' · 老虎机: ' + (slotInstalled() ? '已接管' : (sealMod && sealMod.Game) ? '未接管' : '等待中') +
                ' · 弹珠台进度: ' + (pachiInstalled() ? '已接管' : (sealMod && sealMod.Game) ? '未接管' : '等待中') +
                ' · 推币机: ' + (pushInstalled() ? (pushMegaInstalled() ? '已接管（含超级石）' : '已接管（超级石未接管）') : (sealMod && sealMod.Game) ? '未接管' : '等待中') +
                ' · 孵蛋模块: ' + (hatchGame() && typeof hatchGame().hatchEgg === 'function' ? '已接管' : '等待中');
        }
        renderUgOdds();
        renderBossGems();
        renderShiny();
        renderEnc();
        renderFarm();
        renderTaste();
        renderCasino();
        renderHatch();
    }

    // 诊断：轮询找到页面加载的 app 文件名；10 秒后仍未截获配置则提示
    function watch() {
        appFile = detectAppFile();
        if (ui) render();
        if (!cfg && !appFile) setTimeout(watch, 250);
    }

    if (document.body || document.readyState !== 'loading') {
        mount();
    } else {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
})();
