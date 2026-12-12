// Scores foot en direct lus sur Flashscore (/api/flashscore), plus frais que FotMob : état, score et minute. Rapprochés
// des matchs du programme par les noms des clubs et l'heure du coup d'envoi.
import { useEffect, useMemo, useState } from 'react';
import { sameParticipant } from '../../src/live/sources/matching.ts';

export interface LiveScore { state: 'in' | 'post'; score: [number, number]; minute?: string }
interface FsMatch { id: string; start: string | null; state: 'pre' | 'in' | 'post' | 'unknown'; stage: string; home: string; away: string; score: [number | null, number | null]; fields: Array<[string, string]> }
type Target = { id: string; start: string; state: string; home: { name: string }; away: { name: string } };

/** Minute affichée : début de la période en cours (champ AO), 1re mi-temps (12), mi-temps (38), 2e mi-temps (13). */
export function fsMinute(m: Pick<FsMatch, 'stage' | 'fields'>, now = Date.now()): string | undefined {
  if (m.stage === '38') return 'MT';
  const ao = Number(m.fields.find(([k]) => k === 'AO')?.[1]);
  if (!Number.isFinite(ao) || (m.stage !== '12' && m.stage !== '13')) return undefined;
  const n = Math.max(1, Math.floor((now / 1000 - ao) / 60) + 1);
  if (m.stage === '12') return n > 45 ? "45+'" : `${n}'`;
  return n + 45 > 90 ? "90+'" : `${n + 45}'`;
}

/** Correspondance d'un match Flashscore avec un match du programme (mêmes clubs, coup d'envoi à 3 h près). */
export function liveFor(t: Target, board: FsMatch[], now = Date.now()): LiveScore | undefined {
  const m = board.find((x) => x.start && Math.abs(Date.parse(x.start) - Date.parse(t.start)) < 3 * 3600_000 && sameParticipant(t.home.name, x.home, 'foot') && sameParticipant(t.away.name, x.away, 'foot'));
  if (!m || (m.state !== 'in' && m.state !== 'post') || m.score[0] == null || m.score[1] == null) return undefined;
  return { state: m.state, score: [m.score[0], m.score[1]], minute: m.state === 'in' ? fsMinute(m, now) : undefined };
}

let last: { at: number; matches: FsMatch[] } | undefined;
/** Relu toutes les 20 s tant qu'un match a commencé dans les 12 dernières heures ou commence dans le quart d'heure (onglet
 * visible) : un match terminé garde son score final Flashscore, sans retomber sur un score FotMob figé. */
export function useFootLive<T extends Target>(targets: T[]): Map<string, LiveScore> {
  const now = Date.now();
  const wanted = targets.filter((t) => Date.parse(t.start) < now + 15 * 60_000 && Date.parse(t.start) > now - 12 * 3600_000);
  const on = wanted.length > 0;
  const [board, setBoard] = useState<FsMatch[]>(() => last?.matches ?? []);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let stopped = false;
    const read = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const r = await fetch('/api/flashscore?sport=foot&tous=1', { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
        const d = await r.json();
        const matches = d?.boards?.foot?.matches as FsMatch[] | undefined;
        if (!stopped && Array.isArray(matches) && matches.length) { last = { at: Date.now(), matches }; setBoard(matches); }
      } catch { /* Flashscore indisponible : FotMob reste affiché */ }
    };
    void read();
    const t = window.setInterval(read, 20_000), m = window.setInterval(() => setTick((x) => x + 1), 30_000);
    const vis = () => { if (document.visibilityState === 'visible') void read(); };
    document.addEventListener('visibilitychange', vis);
    return () => { stopped = true; window.clearInterval(t); window.clearInterval(m); document.removeEventListener('visibilitychange', vis); };
  }, [on]);
  const key = targets.map((t) => t.id).join(',');
  return useMemo(() => {
    const out = new Map<string, LiveScore>();
    for (const t of targets) { const l = liveFor(t, board); if (l) out.set(t.id, l); }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, board, tick]);
}
