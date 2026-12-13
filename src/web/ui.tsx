import React from 'react';
import type { State } from './api';
import { t, tx, fmtDate, fmtTime, fmtDateTime } from './i18n';

export type View = 'home' | 'money' | 'plan' | 'family' | 'ledger' | 'profile' | 'chat' | 'assets' | 'library' | 'more';
export type Ctx = 'me' | string;
export type Act = (method: string, path: string, body?: unknown, ok?: string) => Promise<boolean>;
export type P = { s: State; ctx: Ctx; setCtx: (c: Ctx) => void; act: Act; go: (v: View, sub?: string) => void; sub: string; setSub: (sub: string) => void; openQuick: () => void; put: (s: State) => void; say: (m: string) => void };

export const day = (d: string) => fmtDate(new Date(d.slice(0, 10) + 'T12:00:00'), { weekday: 'short', day: 'numeric', month: 'short' });
export const nameOf = (s: State, id: string) => s.people.find(p => p.id === id)?.name ?? t('Someone');
export const roleIn = (s: State, fid: string) => s.memberships.find(m => m.personId === s.me.id && m.familyId === fid)?.role;
export const Icon = ({ d, size = 20 }: { d: string; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
export const I = {
  home: 'M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5', money: 'M2.5 6h19v13h-19zM2.5 10h19M16 15h2', family: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M17 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M2.5 20c0-3.3 2.5-6 5.5-6s5.5 2.7 5.5 6M14 20c0-2.6 1.4-5 3-5s4 1.6 4 5',
  ledger: 'M4 4h10l6 6v10H4zM14 4v6h6M8 14h8M8 17h5', chat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', plan: 'M4 20V10M10 20V4M16 20v-7M22 20H2', asset: 'M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6', doc: 'M6 3h8l5 5v13H6zM14 3v5h5', more: 'M5 12h.01M12 12h.01M19 12h.01', clip: 'M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7', plus: 'M12 5v14M5 12h14', lock: 'M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3', check: 'm5 12 4.5 4.5L19 7', close: 'M6 6l12 12M18 6 6 18', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-4 3.6-7 8-7s8 3 8 7',
};
export const Row = ({ title, sub, right }: { title: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode }) => <div className="row"><div className="grow"><div className="t">{title}</div>{sub && <div className="s">{sub}</div>}</div>{right}</div>;
export const Banner = ({ text }: { text: string }) => <div className="banner"><Icon d={I.lock} size={18} /><span>{text}</span></div>;
export const Bar = ({ pct, tone = 'blue' }: { pct: number; tone?: 'blue' | 'green' | 'warn' | 'over' }) => <div className="bar"><div className={tone} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></div>;
export const Err = ({ e }: { e: string }) => e ? <p className="err" role="alert">{e}</p> : null;


/** The Life & Family logo: three roofs in the style of imigongo, Rwanda's traditional geometric art (generations under one roof),
 * in the colours of the Rwandan flag, top to bottom: blue, yellow, green, on black. */
export const Logo = ({ size = 32 }: { size?: number }) => <svg className="logo" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
  <rect width="100" height="100" rx="24" fill="#000000" />
  <polyline points="18,54 50,26 82,54" fill="none" stroke="#00A1DE" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
  <polyline points="29,68 50,50 71,68" fill="none" stroke="#FAD201" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
  <polyline points="40,82 50,74 60,82" fill="none" stroke="#20603D" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
</svg>;