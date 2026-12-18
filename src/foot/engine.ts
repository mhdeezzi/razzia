// Prévision d'un match de foot à venir : historique jusqu'à aujourd'hui, composition probable ou officielle et absents
// (FotMob), cotes du moment (football-data, matchs de championnat), réglages appris (model.json, écrit par le contrôle de
// justesse). Pas encore branché sur le site : le moteur foot reste interne tant qu'il n'a pas fait ses preuves.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adjusted, ZERO, type Coefs } from './adjust.ts';
import { loadGames, type Game, type Odds } from './data.ts';
import { CUP_IDS, DOMESTIC_CUPS, matchRaw, type Fixture } from './fotmob.ts';
import { probs, marketById } from './markets.ts';
import { DEFAULT_RATING, type RatingParams } from './ratings.ts';
import { gameState, outcome, reweight, simulateMatch } from './sim.ts';
import { walk } from './walk.ts';

/** T : seuil de sûreté du prono mis en avant quand on a les cotes du marché (84,7 % de réussite sur 2024-2026) ; Tcup :
 * sans cotes (coupes d'Europe, cotes pas encore publiées) : moteur seul, 87,9 % de réussite à 85 % en championnat, 85,3 %
 * en Ligue des Champions. */
export interface FootModel { params: RatingParams; coefs: Coefs; w: number; wCup: number; k: number; scale: number; T: number; Tcup: number; builtAt: string }
export function loadModel(): FootModel {
  // Réglages figés après le contrôle de justesse (copie versionnée de data/cache/foot/model.json).
  const f = join(import.meta.dirname, 'model.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { params: DEFAULT_RATING, coefs: ZERO, w: 0.8, wCup: 0, k: 0.4, scale: 1.03, T: 0.8, Tcup: 0.85, builtAt: '' };
}

const noVig = (o: Odds) => { const s = 1 / o.h + 1 / o.d + 1 / o.a; return { h: 1 / o.h / s, d: 1 / o.d / s, a: 1 / o.a / s }; };

/** Fiche « match à venir » au format des fiches jouées (score vide), à partir du détail FotMob d'avant-match. */
async function pending(f: Fixture): Promise<Game> {
  // FotMob bloqué : pas de composition, le moteur prend le onze habituel.
  const d = await matchRaw(f.id).catch(() => undefined);
  const lu = d?.content?.lineup ?? {};
  const side = (t: any) => ({
    formation: t?.formation, coach: t?.coach ? { id: Number(t.coach.id), name: t.coach.name } : undefined,
    starters: (t?.starters ?? []).map((p: any) => [Number(p.id), p.name, Number(p.positionId ?? p.usualPlayingPositionId ?? 0), Number(p.marketValue) || 0]),
    subs: [], unavailable: (t?.unavailable ?? []).map((p: any) => [Number(p.id), p.name, String(p.unavailability?.type ?? '')]),
  });
  return {
    id: f.id, key: f.id, lg: f.lg, season: f.season, date: f.date, round: f.round, home: f.home, away: f.away, score: [0, 0],
    stats: {}, shots: [], events: [], sides: [side(lu.homeTeam), side(lu.awayTeam)] as Game['sides'], players: {},
    lineupType: lu.lineupType, pending: true,
  } as Game & { lineupType?: string; pending?: boolean };
}

/** Prévisions de plusieurs matchs à venir en un seul passage sur l'historique. */
export async function predictMany(list: Array<{ f: Fixture; odds?: Odds }>, n = 25000) {
  const M = loadModel();
  const first = list.map((x) => x.f.date).sort()[0];
  const hist = loadGames().filter((g) => g.date < first);
  const pend: Game[] = [];
  for (const { f, odds } of list) { const g = await pending(f); if (odds) g.odds = odds; pend.push(g); }
  pend.sort((a, b) => a.date.localeCompare(b.date));
  // Déroulé lancé 10 semaines avant le premier match : la forme récente (écart aux xG attendus sur les 6 derniers
  // matchs) se remplit comme dans le contrôle de justesse ; sans cela elle restait vide pour les matchs à venir.
  const from = new Date(Date.parse(first) - 70 * 864e5).toISOString().slice(0, 10);
  const rows = walk([...hist, ...pend], from, M.params, new Set(list.map((x) => x.f.lg)), true);
  // Tireurs : chaque titulaire (hors gardien) avec sa part des xG de l'équipe, d'après ses xG par 90 minutes sur l'année
  // écoulée (a priori 0,08 sur 3 matchs) ; sert aux buteurs probables, pas aux probabilités du match.
  // Clubs suivis (championnat relu ces deux dernières années) : en coupe nationale, les autres sont la division inférieure.
  const since2 = Date.parse(first) - 730 * 864e5;
  const leagueTeams = new Set(hist.filter((g) => !CUP_IDS.has(g.lg) && Date.parse(g.date) >= since2).flatMap((g) => [g.home.id, g.away.id]));
  const per90 = new Map<number, [number, number]>();
  const since = Date.parse(first) - 365 * 864e5;
  for (const g of hist) {
    if (Date.parse(g.date) < since) continue;
    for (const [pid, v] of Object.entries(g.players)) { const a = per90.get(Number(pid)) ?? [0, 0]; a[0] += v[2] ?? 0; a[1] += v[1] ?? 0; per90.set(Number(pid), a); }
  }
  const shooters = (side: Game['sides'][number] | undefined) => {
    const xs = (side?.starters ?? []).filter((p) => p[2] !== 11).map((p) => { const a = per90.get(p[0]) ?? [0, 0]; return { id: p[0], name: p[1], x90: (a[0] + 0.08 * 3) / ((a[1] + 270) / 90) }; });
    const tot = xs.reduce((t, x) => t + x.x90, 0) || 1;
    return xs.map((x) => ({ id: x.id, name: x.name, share: x.x90 / tot, finish: 1 }));
  };
  return list.map(({ f, odds }) => {
    const r = rows.find((x) => x.g.id === f.id && (x.g as Game & { pending?: boolean }).pending)!;
    const [lh0, la0] = adjusted(r, M.coefs);
    const lh = lh0 * (M.scale ?? 1), la = la0 * (M.scale ?? 1);
    const g0 = pend.find((x) => x.id === f.id)!;
    const sh = [shooters(g0.sides[0]), shooters(g0.sides[1])];
    const sim = simulateMatch({ lambda: lh, shotQ: r.shotQ[0], redRate: r.red[0], shooters: sh[0] }, { lambda: la, shotQ: r.shotQ[1], redRate: r.red[1], shooters: sh[1] }, { n, gs: gameState(M.k) });
    const e = outcome(sim.grid);
    const cup = CUP_IDS.has(f.lg);
    const w = cup ? M.wCup : M.w;
    let grid = sim.grid;
    // Coupe nationale, club suivi contre division inférieure : sur 197 matchs (2024-2026), le club de l'élite gagne
    // ~79 % du temps quel que soit l'écart annoncé (rotations, terrain, enjeu) ; sa victoire est recalée
    // (logit(p') = 1 + 0,3 × logit(p) : 50 % → 73 %, 80 % → 81 %, 97 % → 89 %), nul et défaite gardent leur rapport.
    const tracked = (id: number) => leagueTeams.has(id);
    if (DOMESTIC_CUPS[f.lg] && tracked(f.home.id) !== tracked(f.away.id)) {
      const top = tracked(f.home.id) ? 'h' : 'a', low = top === 'h' ? 'a' : 'h';
      const pt = Math.min(0.995, Math.max(0.005, e[top])), lg = Math.log(pt / (1 - pt));
      const q = 1 / (1 + Math.exp(-(1 + 0.3 * lg))), rest = e.d + e[low] || 1;
      const z = { [top]: q, d: ((1 - q) * e.d) / rest, [low]: ((1 - q) * e[low]) / rest } as { h: number; d: number; a: number };
      grid = reweight(grid, z);
    }
    if (odds && w > 0) {
      // Mélange avec le marché, à partir de la grille déjà recalée (coupe nationale) s'il y a lieu.
      const m = noVig(odds), e1 = outcome(grid);
      const z = { h: Math.exp((1 - w) * Math.log(e1.h) + w * Math.log(m.h)), d: Math.exp((1 - w) * Math.log(e1.d) + w * Math.log(m.d)), a: Math.exp((1 - w) * Math.log(e1.a) + w * Math.log(m.a)) };
      const s = z.h + z.d + z.a;
      grid = reweight(grid, { h: z.h / s, d: z.d / s, a: z.a / s });
    }
    // Buts attendus de la grille finale (après recalage et mélange), pour rester cohérents avec les probabilités.
    const lambda = [0, 1].map((k) => grid.reduce((s, row, i) => s + row.reduce((t, x, j) => t + x * (k ? j : i), 0), 0)) as [number, number];
    const g = pend.find((x) => x.id === f.id) as Game & { lineupType?: string };
    // Sans cotes (coupe d'Europe, ou cotes pas encore publiées), seuil plus haut : moteur seul, 87,9 % de réussite à 85 %.
    return { f, row: r, lambda, engine: e, final: outcome(grid), grid, probs: probs(grid), sim, shooters: sh, T: cup || !odds ? M.Tcup : M.T, lineupType: g.lineupType, side: g.sides, label: (id: string) => marketById.get(id)!.label(f.home.name, f.away.name) };
  });
}
