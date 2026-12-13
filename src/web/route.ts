// Screen addresses: each screen has its own path, so Back, refresh and bookmarks work.
// /plan/savings?family=<id> opens the Savings tab of that family's plan.
import type { View } from './ui';

const PATHS: Record<View, string> = { home: '/', money: '/money', plan: '/plan', chat: '/messages', assets: '/assets', library: '/documents', family: '/family', ledger: '/ledger', profile: '/profile', more: '/more' };
const BY_PATH = new Map(Object.entries(PATHS).map(([v, p]) => [p, v as View]));

export interface Route { view: View; sub: string; family: string }

export function readRoute(): Route {
  const [, first = '', second = ''] = location.pathname.split('/');
  const view = BY_PATH.get(`/${first}`) || 'home';
  const family = new URLSearchParams(location.search).get('family') || '';
  return { view, sub: /^[a-z-]{1,20}$/.test(second) ? second : '', family: /^[A-Za-z0-9-]{1,64}$/.test(family) ? family : '' };
}

export function routeUrl(r: Route) {
  const path = PATHS[r.view] + (r.sub && r.view !== 'home' ? `/${r.sub}` : '');
  return path + (r.family ? `?family=${encodeURIComponent(r.family)}` : '');
}