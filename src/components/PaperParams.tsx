import { useEffect, useState } from 'react';
import { setPaperCapital, updateSettings } from '../state/store';
import { useApp } from './ui';

export function PaperParams() {
  const app = useApp();
  const settings = app.settings;
  const [capital, setCapital] = useState(String(app.account.wallet));
  const [margin, setMargin] = useState(String(settings.maxMargin));
  const [levMin, setLevMin] = useState(String(settings.leverageMin));
  const [levMax, setLevMax] = useState(String(settings.leverageMax));
  const [slip, setSlip] = useState(String(settings.slippageBps));
  const [fee, setFee] = useState(String(settings.takerFeeBps));

  useEffect(() => {
    setCapital(String(roundCash(app.account.wallet)));
    setMargin(String(settings.maxMargin));
    setLevMin(String(settings.leverageMin));
    setLevMax(String(settings.leverageMax));
    setSlip(String(settings.slippageBps));
    setFee(String(settings.takerFeeBps));
  }, [app.account.wallet, settings.maxMargin, settings.leverageMin, settings.leverageMax, settings.slippageBps, settings.takerFeeBps]);

  const commitCapital = () => {
    const next = Number(capital);
    if (!Number.isFinite(next) || Math.abs(next - app.account.wallet) < 0.005) return;
    setPaperCapital(next);
  };
  const commitLimits = () => {
    const leverageMin = clampInt(levMin, 1, 150);
    let leverageMax = clampInt(levMax, 1, 150);
    if (leverageMax < leverageMin) leverageMax = leverageMin;
    updateSettings({
      maxMargin: Math.max(0, Number(margin) || 0),
      leverageMin,
      leverageMax,
      slippageBps: clampInt(slip, 0, 50),
      takerFeeBps: clampInt(fee, 0, 50),
    });
  };

  return (
    <div className="card pad paperparams">
      <div className="paperparams-head">
        <h3>模拟参数</h3>
        <span className="dim">改完即用于之后的模拟开仓，持仓和成交记录保留</span>
      </div>
      <div className="papergrid">
        <Field label="模拟资金" suffix="USDT 可用" value={capital} onChange={setCapital} onCommit={commitCapital} />
        <Field label="单笔最大保证金" suffix="USDT" value={margin} onChange={setMargin} onCommit={commitLimits} />
        <Field label="杠杆下限" suffix="x" value={levMin} onChange={setLevMin} onCommit={commitLimits} />
        <Field label="杠杆上限" suffix="x" value={levMax} onChange={setLevMax} onCommit={commitLimits} />
        <Field label="滑点" suffix="bp" value={slip} onChange={setSlip} onCommit={commitLimits} />
        <Field label="吃单费" suffix="bp" value={fee} onChange={setFee} onCommit={commitLimits} />
      </div>
      <p className="dim" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.55 }}>
        计划亏损仍按权益的 0.5% 计算。保证金和杠杆只限制这一笔能用多少。杠杆还会再受合约上限约束。
      </p>
    </div>
  );
}

function Field({ label, suffix, value, onChange, onCommit }: { label: string; suffix: string; value: string; onChange: (v: string) => void; onCommit: () => void }) {
  return (
    <label className="paperfield">
      <span className="lbl">{label}</span>
      <span className="paperfield-row">
        <input
          className="field num"
          type="number"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onCommit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="dim">{suffix}</span>
      </span>
    </label>
  );
}

function roundCash(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampInt(value: string, min: number, max: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}
