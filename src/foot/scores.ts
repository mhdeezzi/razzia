// Scores foot fiables : deux sources indépendantes croisées, Flashscore (le plus rapide) et ESPN (scores finaux
// officiels). FotMob n'est plus qu'un dernier recours, côté programme. Règles :
//   - un match terminé chez l'une des deux sources est terminé ; si les deux le donnent fini avec le même score, il est
//     « confirmé » ; en cas de désaccord, le score de la source qui le donne fini, ESPN d'abord si les deux le donnent fini ;
//   - en cours : Flashscore d'abord (plus frais), ESPN sinon ;
//   - jamais d'état « à venir » imposé : sans source, le programme garde ce qu'il a.
import { Flashscore, type Match as FsMatch } from '../live/flashscore.ts';
import { sameParticipant } from '../live/sources/matching.ts';

export interface ScoreTarget { id: string; lg: number; home: string; away: string; start: string }
/** `et` : match fini après prolongation (ou tirs au but après prolongation) ; le score donné n'est PAS celui des 90 minutes. */
export interface Live { state: 'in' | 'post'; score: [number, number]; minute?: string; src: string; confirmed?: boolean; et?: boolean }
export interface Row { home: string; away: string; start: string; state: 'pre' | 'in' | 'post'; score: [number, number] | null; minute?: string; et?: boolean }

/** Codes ESPN des compétitions affichées (src/foot/picks.ts, SHOWN_LEAGUES). */
export const ESPN_LEAGUE: Record<number, string> = { 47: 'eng.1', 87: 'esp.1', 53: 'fra.1', 42: 'uefa.champions', 73: 'uefa.europa', 55: 'ita.1', 54: 'ger.1', 138: 'esp.copa_del_rey', 133: 'eng.league_cup', 134: 'fra.coupe_de_france', 40: 'bel.1' };

/** Minute Flashscore : début de la période en cours (champ AO), 1re mi-temps (12), mi-temps (38), 2e mi-temps (13). */
export function fsMinute(m: Pick<FsMatch, 'stage' | 'fields'>, now = Date.now()): string | undefined {
  if (m.stage === '38') return 'MT';
  const ao = Number(m.fields.find(([k]) => k === 'AO')?.[1]);
  if (!Number.isFinite(ao) || (m.stage !== '12' && m.stage !== '13')) return undefined;
  const n = Math.max(1, Math.floor((now / 1000 - ao) / 60) + 1);
  if (m.stage === '12') return n > 45 ? "45+'" : `${n}'`;
  return n + 45 > 90 ? "90+'" : `${n + 45}'`;
}
export function fsRows(matches: FsMatch[], now = Date.now()): Row[] {
  return matches.filter((m) => m.start && m.state !== 'unknown').map((m) => ({
    home: m.home, away: m.away, start: m.start!, state: m.state as Row['state'],
    score: m.score[0] != null && m.score[1] != null ? [m.score[0], m.score[1]] : null,
    minute: m.state === 'in' ? fsMinute(m, now) : undefined,
  }));
}
export function espnRows(data: any): Row[] {
  const out: Row[] = [];
  for (const e of data?.events ?? []) {
    const c = e.competitions?.[0], st = e.status?.type ?? c?.status?.type;
    const h = c?.competitors?.find((x: any) => x.homeAway === 'home'), a = c?.competitors?.find((x: any) => x.homeAway === 'away');
    if (!h || !a || !e.date) continue;
    const state: Row['state'] = st?.completed || st?.state === 'post' ? 'post' : st?.state === 'in' ? 'in' : 'pre';
    // Match reporté ou annulé : pas un score.
    if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED/.test(st?.name ?? '')) continue;
    const sh = Number(h.score), sa = Number(a.score);
    out.push({
      home: h.team?.displayName ?? '', away: a.team?.displayName ?? '', start: new Date(e.date).toISOString(), state,
      score: state !== 'pre' && Number.isFinite(sh) && Number.isFinite(sa) ? [sh, sa] : null,
      minute: state === 'in' ? (st?.name === 'STATUS_HALFTIME' ? 'MT' : e.status?.displayClock?.replace(/'\+(\d+)'$/, "+$1'")) : undefined,
      // ESPN : STATUS_FINAL_AET (après prolongation), STATUS_FINAL_PEN (tirs au but, prolongation possible avant).
      ...(state === 'post' && /AET|PEN|EXTRA|SHOOTOUT|OVERTIME/.test(st?.name ?? '') ? { et: true } : {}),
    });
  }
  return out;
}

// Noms d'un même club selon les sources (FotMob, Flashscore, ESPN), en minuscules sans accents.
const ALIAS: Record<string, string> = {
  'stade rennais': 'rennes', 'fc cologne': 'koln', '1 fc koln': 'koln', 'cologne': 'koln', 'hamburg sv': 'hamburger sv', 'hamburg': 'hamburger sv',
  'deportivo': 'deportivo a coruna', 'hapoel be er': 'hapoel beer sheva', 'bayern munich': 'bayern munchen', 'inter milan': 'inter',
};
const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const club = (a: string, b: string) => sameParticipant(a, b, 'foot') || (ALIAS[plain(a)] ?? plain(a)) === (ALIAS[plain(b)] ?? plain(b));
const near = (r: Row, t: ScoreTarget, ms: number) => Math.abs(Date.parse(r.start) - Date.parse(t.start)) < ms;
/** Les deux clubs reconnus (coup d'envoi à 3 h près) ; sinon un seul club reconnu, même coup d'envoi (30 min), et une
 * seule rencontre possible. Ambigu : rien (on ne devine jamais). */
const find = (t: ScoreTarget, rows: Row[]) => {
  const both = rows.filter((r) => near(r, t, 3 * 3600_000) && club(t.home, r.home) && club(t.away, r.away));
  if (both.length) return both.length === 1 ? both[0] : undefined;
  const one = rows.filter((r) => near(r, t, 30 * 60_000) && (club(t.home, r.home) || club(t.away, r.away)));
  return one.length === 1 ? one[0] : undefined;
};
const same = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];

export function resolve(t: ScoreTarget, fs: Row[], espn: Row[]): Live | undefined {
  const f = find(t, fs), e = find(t, espn);
  const F = f?.score && f.state !== 'pre' ? f : undefined, E = e?.score && e.state !== 'pre' ? e : undefined;
  if (!F && !E) return undefined;
  const et = E?.et ? { et: true } : {};
  if (F?.state === 'post' && E?.state === 'post') return same(F.score!, E.score!) ? { state: 'post', score: F.score!, src: 'flashscore+espn', confirmed: true, ...et } : { state: 'post', score: E.score!, src: 'espn', ...et };
  if (E?.state === 'post') return { state: 'post', score: E.score!, src: 'espn', confirmed: !!F && same(F.score!, E.score!), ...et };
  if (F?.state === 'post') return { state: 'post', score: F.score!, src: 'flashscore', confirmed: !!E && same(F.score!, E.score!) };
  if (F) return { state: 'in', score: F.score!, minute: F.minute ?? E?.minute, src: 'flashscore', confirmed: !!E && same(F.score!, E.score!) };
  return { state: 'in', score: E!.score!, minute: E!.minute, src: 'espn' };
}

/** Date ESPN d'un match (ESPN range ses journées à l'heure de New York). */
export const espnDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).replaceAll('-', '');

export class ScoreSources {
  private fs: Flashscore;
  private fetcher: typeof fetch;
  private cache = new Map<string, { at: number; rows: Promise<Row[]> }>();
  constructor(fetcher: typeof fetch = fetch, fs?: Flashscore) { this.fetcher = fetcher; this.fs = fs ?? new Flashscore({ ttlMs: 10_000 }); }
  private memo(key: string, ttl: number, load: () => Promise<Row[]>): Promise<Row[]> {
    const c = this.cache.get(key);
    if (c && Date.now() - c.at < ttl) return c.rows;
    const rows = load().catch((e) => { this.cache.delete(key); throw e; });
    this.cache.set(key, { at: Date.now(), rows });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return rows;
  }
  flashscore(day: number): Promise<Row[]> {
    return this.memo(`fs:${day}`, day < 0 ? 120_000 : 10_000, async () => fsRows((await this.fs.board('foot', day)).matches));
  }
  espn(league: string, day: string): Promise<Row[]> {
    const old = day < espnDay(new Date(Date.now() - 86_400_000).toISOString());
    return this.memo(`espn:${league}:${day}`, old ? 600_000 : 15_000, async () => {
      const r = await this.fetcher(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`ESPN ${r.status}`);
      return espnRows(await r.json());
    });
  }
  /** Scores des matchs demandés ; une source en panne n'empêche pas l'autre de répondre. */
  async scores(targets: ScoreTarget[], now = Date.now()): Promise<{ scores: Record<string, Live>; errors: string[] }> {
    const errors: string[] = [];
    const started = targets.filter((t) => Date.parse(t.start) < now + 10 * 60_000);
    const fsDays = [...new Set(started.flatMap((t) => { const d = Math.floor(Date.parse(t.start) / 86_400_000) - Math.floor(now / 86_400_000); return [d - 1, d, d + 1].filter((x) => x >= -1 && x <= 0); }))];
    const espnKeys = [...new Set(started.filter((t) => ESPN_LEAGUE[t.lg]).map((t) => `${ESPN_LEAGUE[t.lg]}|${espnDay(t.start)}`))];
    const [fsAll, espnAll] = await Promise.all([
      Promise.all(fsDays.map((d) => this.flashscore(d).catch((e) => { errors.push(`flashscore ${d} : ${(e as Error).message}`); return [] as Row[]; }))),
      Promise.all(espnKeys.map((k) => { const [lg, d] = k.split('|'); return this.espn(lg, d).catch((e) => { errors.push(`espn ${k} : ${(e as Error).message}`); return [] as Row[]; }); })),
    ]);
    const fs = fsAll.flat(), espn = espnAll.flat();
    const scores: Record<string, Live> = {};
    for (const t of started) { const l = resolve(t, fs, espn); if (l) scores[t.id] = l; }
    return { scores, errors };
  }
}
