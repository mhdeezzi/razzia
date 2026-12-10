import { useEffect, useMemo, useState } from 'react';
import type { Sport } from '../../src/live/flashscore.ts';
import type { OddsGame, OddsTarget } from '../../src/odds/prices.ts';
import { readPrices, withinPriceHorizon } from './oddsdata.ts';

// Dernières cotes reçues, par sport : affichées tout de suite au retour sur la page (et après un rechargement), gardées
// pendant qu'on relit et si une lecture échoue. Chaque fiche refiltre ensuite les cotes trop anciennes (currentBook).
const STORE = 'razzia-cotes-v1';
const memory: Partial<Record<Sport, Map<string, OddsGame>>> = {};
function remembered(sport: Sport): Map<string, OddsGame> {
  let m = memory[sport];
  if (!m) {
    m = new Map();
    try {
      const saved = JSON.parse(localStorage.getItem(`${STORE}:${sport}`) ?? '[]') as OddsGame[];
      for (const g of saved) if (Date.parse(g.start) > Date.now()) m.set(g.id, g);
    } catch { /* stockage indisponible */ }
    memory[sport] = m;
  }
  return m;
}
function remember(sport: Sport, games: Map<string, OddsGame>) {
  const m = remembered(sport);
  for (const [id, g] of games) m.set(id, g);
  for (const [id, g] of m) if (Date.parse(g.start) < Date.now() - 6 * 3600_000) m.delete(id);
  while (m.size > 300) m.delete(m.keys().next().value!);
  try {
    localStorage.setItem(`${STORE}:${sport}`, JSON.stringify([...m.values()].filter((g) => g.state === 'pre' && g.books.length && Date.parse(g.start) > Date.now()).slice(-80)));
  } catch { /* stockage plein ou indisponible */ }
}

/** Après la fin de chaque appel, sans chevauchement ; en pause quand l'onglet est masqué. Une lecture ratée est retentée
 * vite, sans effacer les cotes déjà affichées. */
export function usePrices(sport: Sport, targets: OddsTarget[], interval = 15_000): Map<string, OddsGame> {
  const wanted = targets.filter((t) => withinPriceHorizon(t));
  const key = JSON.stringify(wanted);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let stopped = false, busy = false, timer: number | undefined, failures = 0;
    const matches = JSON.parse(key) as OddsTarget[];
    const poll = async () => {
      window.clearTimeout(timer);
      if (stopped || busy || document.visibilityState === 'hidden' || !matches.length) return;
      busy = true;
      // Que des matchs d'avant-match pas encore imminents : une relecture par minute suffit.
      let next = matches.every((t) => t.state === 'pre' && Date.parse(t.start) - Date.now() > 30 * 60_000) ? Math.max(interval, 60_000) : interval;
      try {
        const games = await readPrices(sport, matches);
        failures = 0;
        remember(sport, games);
        if (!stopped) setVersion((v) => v + 1);
      } catch {
        failures++;
        next = Math.min(next, 2000 * failures);
      } finally {
        busy = false;
        if (!stopped) timer = window.setTimeout(poll, next);
      }
    };
    const visible = () => { if (document.visibilityState === 'visible') void poll(); else window.clearTimeout(timer); };
    void poll();
    document.addEventListener('visibilitychange', visible);
    return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [sport, key, interval]);
  return useMemo(() => {
    const m = remembered(sport), out = new Map<string, OddsGame>();
    for (const t of JSON.parse(key) as OddsTarget[]) { const g = m.get(t.id); if (g) out.set(t.id, g); }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sport, key, version]);
}
