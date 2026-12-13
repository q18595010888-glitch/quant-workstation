# 量化工作台：给 GPT 修改软件用的说明

这份说明和旁边的源码是同一版。请先读完这份说明，再改代码。说明和代码冲突时，以代码为准，并在回复里指出冲突。

## 这一包是哪一版

- 软件名：量化工作台，工程名 `quant-workstation`，版本 `0.1.0`。
- 源码树：`62f287bc983667a278532f317a5bc0c56b015d11`，分支 `cursor/quant-workstation-21b8`。
- 对应安装包：`量化工作台-安装包-持仓表头与策略导入.exe`。
- 这一包已经包含：总览「当前持仓」表头自定义、策略实验室移除策略、声明式策略文件导入。
- 更早发出的源码包是「实盘和模拟盘分开」那一版，没有这三项。以这一包为准。
- 仓库根目录的 `README.md` 有几处已经落后于当前界面，见文末「README 里过时的地方」。

## 软件是什么

这是给 Windows 10/11 64 位用的桌面软件，技术栈是 Electron + React 18 + TypeScript + Vite。

它看币安 U 本位合约的公开行情，并在本机做模拟撮合。当前阶段是实战模拟，不是实盘。

界面是中文。默认深色。默认涨跌颜色在代码里是 `upColor: 'red'`，也就是红涨绿跌，并配合 ▲▼ 和 +/−。设置里可以改成浅色，也可以改成绿涨红跌。

页面：

- 总览
- 行情
- 策略实验室
- 复盘
- 交易台
- 风控日志
- 设置

顶栏把「模拟盘」和「实盘」分开。模拟盘是金色，实盘是冷蓝色。实盘页只说明实盘还没接入，不能从那里下单，也没有密钥输入框。

## 不能改掉的约束

这些是当前阶段的硬约束。修改软件时不要打开它们。

1. 不要向币安发送真实订单，也不要发送测试网订单。
2. 不要新增 API 密钥输入，不要把密钥当作开启实盘的条件。
3. `src/engine/live.ts` 里这三个开关必须保持 `false`：
   - `realOrders`
   - `testnetOrders`
   - `asksForApiKeys`
4. 网络只允许公开行情 GET。`electron/allowlist.cjs` 会拒绝路径里带 `order`、`batchorders`、`leverage`、`margintype`、`positionmargin`、`listenkey`、`userdata` 的地址。
5. 不要恢复旧软件 Signal Studio 的策略、风控或设置。这是从 2026-12-13 重新开始的软件。
6. 不要把回测或模拟结果写成已经能盈利，也不要承诺收益。
7. 新策略如果没有在未见过的样本上、扣除手续费、滑点和资金费之后仍然站得住，就只能观察，默认不要开模拟仓。
8. 不要执行外部代码。策略导入只接受声明式 JSON，格式见 `docs/import/策略文件格式.md`。脚本、函数和不认识的字段会被拒绝。

## 怎么跑

需要 Node.js 20 或更新。

```bash
npm install
npm test
npm run typecheck
npm run dev
```

浏览器地址是 `http://127.0.0.1:5173/`。

桌面窗口：

```bash
npm run dev:desktop
```

先构建再打开 Electron：

```bash
npm run build
npm start
```

Windows 安装包：先 `npm run pack:win`，再在装了 NSIS 的机器上执行：

```bash
makensis -INPUTCHARSET UTF8 build/installer.nsi
```

安装默认目录是 `%LOCALAPPDATA%\QuantWorkstation`。模拟账本在用户数据目录的 `paper-state.json`。这台电脑上的实际位置是：

`C:\Users\W\AppData\Roaming\quant-workstation\paper-state.json`

## 目录

- `src/components`：页面。`Shell.tsx` 是外壳和模拟盘/实盘切换。`Overview.tsx` 是总览。`Lab.tsx` 是策略实验室。`LiveDesk.tsx` 是实盘说明页。`PaperParams.tsx` 是模拟盘参数。`TradeDesk.tsx` 是交易台。`ChartPage.tsx` 是行情。`Review.tsx` 是复盘。`RiskPage.tsx` 是风控日志。`SettingsPage.tsx` 是设置。
- `src/engine`：策略、回测、模拟撮合、风控、行情。`declarative.ts` 是导入格式。`columns.ts` 是持仓列。`liquidation.ts` 是模拟强平估算。
- `docs/import`：策略文件格式和示例。
- `src/state/store.ts`：界面状态、模拟账本、策略运行模式。
- `electron`：桌面外壳、公开行情白名单、本地状态读写。
- `public/snapshot`：随包行情快照。断网时用它。`klines-1m.json` 大约 18.7 MB，是数据，不是策略逻辑。
- `tests`：回测、模拟盘、风控、短线规则、行情流。
- `scripts`：校验和 1 分钟规则测量。
- `build/installer.nsi`：Windows 安装脚本。

## 行情

- 优先用币安 U 本位公开 WebSocket：`wss://fstream.binance.com/ws`。
- REST 先请求 `https://fapi.binance.com`。这个地址曾经返回 451。被拦住时改走 `https://www.binance.com` 的公开行情。
- 不需要 API 密钥。
- 两边都不通时，使用 `public/snapshot`。

## 模拟盘参数

模拟盘里可以改这些，只影响之后的模拟开仓，不改已经记下的持仓和成交：

- 模拟资金。新账户默认 10,000 USDT，常量是 `STARTING_WALLET`。
- 单笔开仓最大保证金。默认 10,000 USDT。
- 杠杆区间。默认 1 倍到合约允许的范围，界面上限按 150 倍夹紧。
- 滑点。默认 2 bp，也就是 `DEFAULT_SLIPPAGE = 0.0002`。
- 吃单手续费。默认 5 bp，也就是 `TAKER_FEE = 0.0005`。挂单费 `MAKER_FEE = 0.0002`。

这些默认值是软件假设，不是用户账户页面上的真实费率。账户真实费率如果未知，应标成「待我从账户页面填写」。

计划亏损默认仍是权益的 0.5%，在 `src/engine/risk.ts` 的 `RISK.riskFraction`。

## 当前风控

写在 `src/engine/risk.ts`。不要把旧软件的仓位上限加回来。

- 先定计划亏损，默认权益的 0.5%，再按止损距离算数量。
- 杠杆只为放下这个数量，并且不超过合约上限，同时落在模拟盘设置的杠杆区间里。
- 浮亏不加仓。
- BTC 与 ETH、海力士与三星，同向时计划亏损合并，合计不超过单笔的 2 倍。相关系数达到 0.8 的其他同向仓位同样合并。
- 界面标注的是逐仓。
- 暂停开新仓之后，新开仓直接拒绝。

## 策略放在哪里

策略接口在 `src/engine/strategies.ts` 的 `Strategy`。一条策略至少有：

- `id`、`name`、`detail`、`source`
- `symbols`、`timeframe`
- `defaultMode`：`running` 或 `observe`
- `params`、`neighbors`
- `decide(ctx)`：根据已有 K 线给出入场或离场

内置列表是：

```ts
export const STRATEGIES: Strategy[] = [rangeVa, twoB, rule123, fundingFilter, breakout40, breakout1h, laoemo, m1Break, ...SHORT_RULES];
```

| id | 名称 | 默认 |
| --- | --- | --- |
| `range_va` | 区间 VAL/VAH 反转 | 运行 |
| `two_b` | 2B + 吞没 | 运行 |
| `rule_123` | 123 反转 | 运行 |
| `funding_filter` | 资金费率过滤 | 运行，过滤，不单独开仓 |
| `breakout_40d` | 40 日突破 | 运行 |
| `breakout_1h` | 1 小时趋势突破 | 运行 |
| `laoemo_trend` | 老恶魔中线趋势 | 运行，只做 BTC 和 ETH |
| `m1_break` | 1 分钟高低突破 | 观察 |
| `s1_flow` | 1小时方向+放量突破 | 观察，已标放弃 |
| `s2_flow` | 1小时方向+主动买卖失衡 | 观察，已标放弃 |
| `s3_flow` | 结构+放量+主动资金共振 | 观察，已标放弃 |

研究结论，改策略时不要推翻，除非有新的、带价格的成交记录并且复算通过：

- `m1_break` 只观察，不当成开仓策略。
- 三套多依据短线在扣成本后接近亏光，保持观察。
- 后来研究的分钟规则，以及用一个合约的信号去交易另一个合约的规则，扣完手续费、滑点和资金费后没有一组平均净值为正。不要把它们改成模拟开仓。
- 1 小时内成交 1 到 4 次是上限，不是必须凑满的次数。

信号口径：收盘确认的规则，要等这根 K 线收盘。回测里，信号在收盘确认，下一根开盘成交。同一根 K 线既碰到止损又碰到止盈，算止损。

## 导入策略

`src/components/Lab.tsx` 读取 JSON。现在接受声明式文件，格式名 `quant-workstation.strategy`，版本 `1`。解析在 `src/engine/declarative.ts`。

完整字段、允许的比较和止损止盈写法在 `docs/import/策略文件格式.md`。示例在 `docs/import/示例-收盘站上均线.json`。给 GPT 生成策略文件时，把那份格式说明一起给它，并要求只输出一个 JSON。

要点：

- `id` 以 `imp_` 开头。
- 条件只能用开高低收、SMA、EMA、前 N 根最高或最低，比较只能是 `gt`、`gte`、`lt`、`lte`、`crossesAbove`、`crossesBelow`。
- 导入后默认观察：只记观察信号，不开模拟仓，也不发真实或测试网订单。
- 实验室里仍可把状态改成运行。没有在扣成本后的未见样本上验证之前，不要改成运行。
- `1m` 可以导入，但界面里不会重跑长样本。

## 持仓表头和移除策略

总览「当前持仓」右上角有「列」。合约始终显示。默认仍是原来的九列：合约、策略、方向、杠杆、开仓价、标记价、止损、计划损失、浮盈亏。还可以打开数量、名义价值、保证金、保证金率、止盈、强平价格、距强平、资金费、开仓时间。选择保存在原来的模拟账户里。

强平价格是模拟估算，表头标了「估」。逐仓，按这笔仓位的保证金被浮亏打到 0 来算：多单是开仓价 − 保证金 / 数量，空单是开仓价 + 保证金 / 数量。不含维持保证金，也不含强平手续费。多单算出来不大于 0 时显示「打不穿」。代码在 `src/engine/liquidation.ts`。

策略实验室每一行可以「移除」。移除后不再盯盘，也不再开新仓。已有模拟持仓留下，止损和止盈仍按价格执行。历史成交不删。列表底部「已移除」可以放回，放回后先是观察。

## 修改时请遵守

1. 先说明要改哪些文件、为什么改。
2. 保持中文界面，以及深色、红涨绿跌这一套已确认的视觉方向。用户是 UI 设计师，界面改动要照顾美感和交互。
3. 改完运行 `npm test` 和 `npm run typecheck`，把结果写出来。没跑就不要说通过。
4. 不要提交 `node_modules`、`dist`、`release`、安装包、日志、密钥或 `paper-state.json`。
5. 不要把旧仓库 `q18595010888-glitch/send-to-grok` 里的 Signal Studio 代码合并进来。
6. 交付时给出：改动说明、改过的文件、测试结果、仍然没做的事。如果能上传 GitHub，请开一个单独分支或 Pull Request，不要直接覆盖别人正在改的内容。

## README 里过时的地方

- README 写「测试网和实盘密钥可以填」。当前设置页和实盘页写的是：没有实盘单、没有测试网单、不在界面里收取 API 密钥。主进程里还留着保存密钥的代码，但这一阶段不要把它做成入口。
- README 里的安装包文件名 `QuantWorkstation-m1-setup.exe` 是更早的名字。
- README 没有写清顶栏已经分成模拟盘和实盘。

## 和另一边怎么交接

GPT 和负责这套软件的助手不能直接聊天。可以用 GitHub 当交接处：

1. 把这一包源码放到一个新的私有仓库。不要放进 `send-to-grok`。
2. GPT 在新分支上改，并写清改了什么。
3. 把仓库地址或 Pull Request 发给负责这套软件的助手。它读取改动，核对上面的约束，再决定是否采用。
4. 助手的复核意见写回同一个 Pull Request 或 Issue。GPT 下一轮从那里读。

如果暂时没有仓库，也可以把 GPT 改过的源码压缩包直接发回对话。效果一样，只是少了提交记录。
