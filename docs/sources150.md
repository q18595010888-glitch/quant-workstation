# 方法与源码入口核查 · 2026-12-14
仅参考思路，未合并这些项目代码，非全仓审计。许可证以各仓库使用时的具体版本为准。

- [freqtrade/freqtrade](https://github.com/freqtrade/freqtrade) · GPL v3 · [源码入口](https://github.com/freqtrade/freqtrade/blob/develop/freqtrade/optimize/backtesting.py) · 逐时回测与成交时点
- [freqtrade/freqtrade-strategies](https://github.com/freqtrade/freqtrade-strategies) · GPL v3 · [源码入口](https://github.com/freqtrade/freqtrade-strategies/blob/main/user_data/strategies/Strategy001.py) · 候选信号单独复核
- [polakowo/vectorbt](https://github.com/polakowo/vectorbt) · Apache 2.0 + Commons Clause，注意额外限制 · [源码入口](https://github.com/polakowo/vectorbt/blob/master/vectorbt/portfolio/base.py) · 批量参数与组合评估
- [QuantConnect/Lean](https://github.com/QuantConnect/Lean) · Apache 2.0 · [源码入口](https://github.com/QuantConnect/Lean/blob/master/Algorithm/QCAlgorithm.cs) · 按资产分别处理行情和持仓
- [microsoft/qlib](https://github.com/microsoft/qlib) · MIT · [源码入口](https://github.com/microsoft/qlib/blob/main/qlib/workflow/record_temp.py) · 研究记录与评估分离
- [finlab-python/finlab_crypto](https://github.com/finlab-python/finlab_crypto) · GPL v3 · [源码入口](https://github.com/finlab-python/finlab_crypto/blob/master/finlab_crypto/strategy.py) · 过滤器与参数化规则
- [nkaz001/hftbacktest](https://github.com/nkaz001/hftbacktest) · MIT · [源码入口](https://github.com/nkaz001/hftbacktest/blob/master/hftbacktest/src/backtest/mod.rs) · 订单排队与延迟模拟需要逐笔数据
- [ranaroussi/quantstats](https://github.com/ranaroussi/quantstats) · Apache 2.0 · [源码入口](https://github.com/ranaroussi/quantstats/blob/main/quantstats/stats.py) · 绩效指标统一口径

- [BIS Crypto carry](https://www.bis.org/publ/work1087.htm) 用于提出期现成本和风险问题，不直接套用年化收益。
- [Risks and Returns of Cryptocurrency](https://www.nber.org/papers/w24877) 与 [Time series momentum](https://www.sciencedirect.com/science/article/pii/S0304405X11002613) 提供方向研究背景，不构成此处周期选择的盈利证据。
- [Sharpe 原文](https://web.stanford.edu/~wfsharpe/art/sr/sr.htm) 与 [交叉验证说明](https://scikit-learn.org/stable/modules/cross_validation.html) 用于区分波动调整表现与泛化验证。
- 新增历史数据来自 https://data.binance.vision/ ，完整归档路径见 tools/archive150.py、mark150.py、repair150.py。旧数据沿用研究02、03。
