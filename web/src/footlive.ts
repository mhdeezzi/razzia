// Scores foot fiables : /api/scores croise Flashscore et ESPN côté serveur (src/foot/scores.ts). Le programme et la
// fiche l'utilisent pour tout match commencé depuis moins de 3 jours ; FotMob (programme) ne sert qu'en dernier recours.
import { useEffect, useMemo, useState } from 'react';

export interface LiveScore { state: 'in' | 'post'; score: [number, number]; minute?: string; src?: string; confirmed?: boolean }
type Target = { id: string; lg: number; start: string; home: { name: string }; away: { name: string } };

// Scores déjà reçus (toute la session) : un score final ne repasse jamais à un score plus ancien.
const memory = new Map<string, LiveScore>();
const keep = (id: string, l: LiveScore) => {
  const old = memory.get(id);
  if (old?.state === 'post' && old.confirmed && l.state === 'in') return; // un match fini et confirmé reste fini
  memory.set(id, l);
};

/** Relu toutes les 20 s quand un match est en cours ou commence dans le quart d'heure, sinon une fois par chargement. */
export function useFootLive<T extends Target>(targets: T[]): Map<string, LiveScore> {
  const now = Date.now();
  const wanted = targets.filter((t) => Date.parse(t.start) < now + 15 * 60_000 && Date.parse(t.start) > now - 3 * 86_400_000);
  const key = JSON.stringify(wanted.map((t) => [t.id, t.lg, t.home.name, t.away.name, t.start]));
  const live = wanted.some((t) => Date.parse(t.start) > now - 3 * 3600_000);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const list = JSON.parse(key) as Array<[string, number, string, string, string]>;
    if (!list.length) return;
    let stopped = false, timer: number | undefined, failures = 0;
    const read = async () => {
      window.clearTimeout(timer);
      if (stopped) return;
      let next = live ? 20_000 : 0;
      if (document.visibilityState !== 'hidden') {
        try {
          const r = await fetch('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(20_000), body: JSON.stringify({ matches: list.map(([id, lg, home, away, start]) => ({ id, lg, home, away, start })) }) });
          const d = await r.json();
          if (!r.ok || !d?.scores) throw new Error(d?.error ?? 'Scores indisponibles');
          for (const [id, l] of Object.entries(d.scores as Record<string, LiveScore>)) keep(id, l);
          failures = 0;
          if (!stopped) setVersion((v) => v + 1);
        } catch {
          failures++;
          next = Math.min(20_000, 3000 * failures); // une lecture ratée est retentée vite, sans rien effacer
        }
      }
      if (!stopped && next) timer = window.setTimeout(read, next);
    };
    void read();
    const vis = () => { if (document.visibilityState === 'visible') void read(); };
    document.addEventListener('visibilitychange', vis);
    return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', vis); };
  }, [key, live]);
  return useMemo(() => {
    const out = new Map<string, LiveScore>();
    for (const t of targets) { const l = memory.get(t.id); if (l) out.set(t.id, l); }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);
}
