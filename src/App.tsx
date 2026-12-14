import {watch} from './suite/watch240'
import './desk200.css';import {ForwardDesk,monitor} from './components/Forward';
import { Research } from './components/Research';
import { useEffect } from 'react';
import { ChartPage } from './components/ChartPage';
import { Evidence } from './components/Evidence';
import { Overview } from './components/Overview';
import { Review } from './components/Review';
import { RiskPage } from './components/RiskPage';
import { SettingsPage } from './components/SettingsPage';
import { Shell } from './components/Shell';
import { TradeDesk } from './components/TradeDesk';
import { useApp } from './components/ui';
import { boot } from './state/store';

export function App() {
  const app = useApp();useEffect(monitor,[]);useEffect(watch,[]);
  useEffect(() => {
    void boot();
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const theme =
        app.settings.theme === 'system'
          ? window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : app.settings.theme;
      root.dataset.theme = theme;
      root.dataset.up = app.settings.upColor;
      root.dataset.density = app.settings.density;
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [app.settings.theme, app.settings.upColor, app.settings.density]);

  const page = {
    overview: <Overview />,
    research: <Research />,
    suite:<ForwardDesk/>,
    chart: <ChartPage />,
    lab: <Evidence />,
    review: <Review />,
    trade: <TradeDesk />,
    risk: <RiskPage />,
    settings: <SettingsPage />,
  }[app.view];

  return <Shell>{app.ready ? page : <section className="screen"><div className="pagehead"><div><h2>正在载入</h2><p>先读本地快照，再尝试币安公开行情。</p></div></div></section>}</Shell>;
}
