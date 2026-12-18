// Bilan des simulations publiées, façon parieur pro : pour chaque match terminé, la cote au moment de la simulation
// contre la cote de clôture (la ligne a-t-elle bougé dans le sens de Razzia ?) et le résultat.
//   node src/cli/bilan.ts <dossier sims de la branche resultats>   -> écrit <dossier>/bilan.json
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getMarket, getScoreboard, noVig } from '../data/espn.ts';
import { buildCategories, OLD_VALUE_BEFORE, orderCats } from '../../web/src/picks.ts';

const dir = process.argv[2];
if (!dir) throw new Error('Usage : node src/cli/bilan.ts <dossier sims>');

const decimal = (a: number) => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
const VALUE = 0.04; // écart moteur / marché à partir duquel Razzia signale une valeur
const HEDGE_FIRST = 0.66; // favori sous 66 % (pile ou face) : le vainqueur est déconseillé, c'est le handicap qui compte
const SAFE_COVER = 0.8; // handicap « plus sûr » : la ligne la plus exigeante qui passe dans 80 % des simulations
const MIN_ODDS = 1.15; // handicap « plus sûr » proposé seulement si sa cote juste dépasse 1,15

type Pick = { kind: 'vainqueur' | 'handicap'; label?: string; won: boolean };
type Rung = { line: number; pHomeCover: number };

const erf = (x: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
};
/**
 * Lignes de handicap simulées, prolongées de 13 points de chaque côté (comme sur la fiche) : les anciennes simulations ne
 * couvrent que 12 points autour de l'écart médian. Au-delà : loi normale de l'écart simulé, sans jamais redescendre.
 */
function ladder(s: any): Rung[] {
  const lad: Rung[] = [...(s.spreadLadder ?? [])].sort((a: Rung, b: Rung) => a.line - b.line);
  const mean: number | undefined = s.margin?.mean != null ? s.margin.mean + (s.market?.capShift ?? 0) : undefined, sd: number | undefined = s.margin?.sd;
  if (!lad.length || mean == null || !(sd! > 0)) return lad;
  const cdf = (line: number) => 0.5 * (1 + erf((mean + line) / sd! / Math.SQRT2));
  const lo: Rung[] = [], hi: Rung[] = [];
  for (let k = 1, c = lad[0].pHomeCover; k <= 13; k++) lo.unshift({ line: lad[0].line - k, pHomeCover: (c = Math.min(c, cdf(lad[0].line - k))) });
  for (let k = 1, c = lad.at(-1)!.pHomeCover; k <= 13; k++) hi.push({ line: lad.at(-1)!.line + k, pHomeCover: (c = Math.max(c, cdf(lad.at(-1)!.line + k))) });
  return [...lo, ...lad, ...hi];
}
/**
 * Pronostic retenu, celui que la fiche met en avant : le vainqueur, ou pour un favori sous 66 % (pourcentage
 * affiché, une décimale) le handicap « plus sûr » (le favori avec des points d'avance, à 80 % des simulations).
 */
/**
 * Pronostic compté : exactement le premier onglet de la fiche (mêmes catégories, même ordre : value d'abord, puis du
 * plus probable au moins probable, cotes de 1,20 ou moins masquées ; favori pile ou face : le handicap devant). Le pari
 * Marqueur (points d'un joueur) n'est pas réglable ici : c'est alors l'onglet suivant qui compte.
 */
function firstPick(s: any, home: string, away: string, hs: number, as: number, day = ''): Pick | undefined {
  try {
    const g = { id: '', home: s.home, away: s.away, odds: { mlHome: s.market?.mlHome, mlAway: s.market?.mlAway, spreadHome: s.market?.spreadHome } };
    for (const c of orderCats(buildCategories(s, g as any), { oldValue: day < OLD_VALUE_BEFORE })) {
      const it = c.items[0], b = it?.bet;
      if (!b || b.kind === 'pts') continue;
      const m = b.side === 'home' ? hs - as : as - hs;
      if (b.kind === 'win') return { kind: 'vainqueur', label: it.title, won: m > 0 };
      if (b.kind === 'spread') return { kind: 'handicap', label: it.title, won: m + (b.line ?? 0) > 0 };
    }
  } catch {
    /* ancienne simulation incomplète : règle d'avant */
  }
  return undefined;
}

function pickOf(s: any, home: string, away: string, hs: number, as: number, day = ''): Pick {
  const first = firstPick(s, home, away, hs, as, day);
  if (first) return first;
  const p: number = s.market?.blendedHome ?? s.pHome;
  const fav = p >= 0.5 ? 'home' : 'away';
  const winP = Math.max(p, 1 - p);
  const favMargin = fav === 'home' ? hs - as : as - hs;
  // Début de saison (une équipe a joué moins de 5 matchs) : pile ou face d'office sous 70 %.
  const gp = Math.min(s.gamesPlayed?.home ?? s.momentum?.home?.nCur ?? 99, s.gamesPlayed?.away ?? s.momentum?.away?.nCur ?? 99);
  if (Math.round(winP * 1000) / 1000 < (gp < 5 ? 0.7 : HEDGE_FIRST)) {
    const cover = (x: { pHomeCover: number }) => (fav === 'home' ? x.pHomeCover : 1 - x.pHomeCover);
    const h = ladder(s)
      .filter((x) => (fav === 'home' ? x.line : -x.line) > 0 && cover(x) >= SAFE_COVER && cover(x) > winP && cover(x) <= 1 / MIN_ODDS)
      .sort((a, b) => cover(a) - cover(b))[0];
    // Même choix que la fiche (web/src/picks.ts) : entre le handicap du bookmaker (s'il passe plus souvent que la
    // victoire) et le handicap « plus sûr », celui qui passe le plus souvent. Avant, le bilan ne comptait que le second :
    // la fiche pouvait conseiller +7,5 et le bilan compter +5,5.
    const cands: Array<{ l: number; p: number }> = [];
    const mk = s.market;
    if (mk?.spreadHome != null && mk.pHomeCover != null) {
      const pFav = fav === 'home' ? mk.pHomeCover : 1 - mk.pHomeCover;
      if (pFav > winP) cands.push({ l: fav === 'home' ? mk.spreadHome : -mk.spreadHome, p: pFav });
    }
    if (h) cands.push({ l: fav === 'home' ? h.line : -h.line, p: cover(h) });
    const best = cands.sort((a, b) => b.p - a.p)[0];
    if (best) {
      const l = best.l;
      return { kind: 'handicap', label: `${fav === 'home' ? home : away} ${l > 0 ? '+' : ''}${String(l).replace('.', ',')}`, won: favMargin + l > 0 };
    }
  }
  return { kind: 'vainqueur', won: favMargin > 0 };
}

/**
 * Dernière version d'une simulation publiée avant le coup d'envoi, dans l'historique git de la branche resultats : une
 * relance partie en retard (file d'attente GitHub) remplace la fiche après le début du match ; le pronostic d'avant-match
 * reste celui qui compte. Rien sans historique : le match reste alors hors du bilan.
 */
function beforeTip(name: string, tip: number): any | undefined {
  const repo = join(dir, '..'), path = `sims/${name}/summary.json`;
  try {
    const log = execFileSync('git', ['-C', repo, 'log', '--format=%H', '--', path], { encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const h of log) {
      const v = JSON.parse(execFileSync('git', ['-C', repo, 'show', `${h}:${path}`], { encoding: 'utf8', maxBuffer: 256 << 20 }));
      if (v.meta?.builtAt && Date.parse(v.meta.builtAt) < tip) return v;
    }
  } catch {
    /* pas de dépôt git ou version illisible */
  }
  return undefined;
}

/**
 * Toutes les versions publiées d'une simulation avant le coup d'envoi (historique git) : heure, compositions confirmées,
 * probabilité Razzia, et joueur de rotation incertain (questionable, day-to-day...). Sert à comparer la prévision du
 * matin à celle d'après l'annonce des cinq de départ.
 */
function versionsBefore(name: string, tip: number): Array<{ at: number; lineups: boolean; p: number; doubt: boolean }> {
  const repo = join(dir, '..'), path = `sims/${name}/summary.json`;
  const out: Array<{ at: number; lineups: boolean; p: number; doubt: boolean }> = [];
  try {
    const log = execFileSync('git', ['-C', repo, 'log', '--format=%H', '--', path], { encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const h of log) {
      const v = JSON.parse(execFileSync('git', ['-C', repo, 'show', `${h}:${path}`], { encoding: 'utf8', maxBuffer: 256 << 20 }));
      const at = Date.parse(v.meta?.builtAt ?? '');
      if (!(at < tip)) continue;
      const doubt = (v.players ?? []).some((x: any) => /questionable|day-to-day|doubtful/i.test(String(x.status ?? '')) && (x.form?.minL10 ?? 0) >= 20);
      out.push({ at, lineups: !!v.meta?.lineupsConfirmed, p: v.market?.blendedHome ?? v.pHome, doubt });
    }
  } catch {
    /* pas d'historique */
  }
  return out.sort((a, b) => a.at - b.at);
}

interface Row {
  dir: string;
  date: string;
  away: string;
  home: string;
  pModel: number; // probabilité domicile du moteur
  pBlend?: number; // moteur + marché
  pBook?: number; // marché sans marge au moment de la simulation
  pClose?: number; // marché sans marge à la clôture
  homeWon: boolean;
  score: string;
  pick: Pick;
  value?: { side: 'home' | 'away'; edge: number; clv?: number; odds?: number; won: boolean; profit?: number };
  // Prévision du matin (plus d'une heure avant) et d'après les compositions (moins de 35 min avant), si les deux existent.
  compos?: { early: number; late: number; lineups: boolean; doubt: boolean };
}

const rows: Row[] = [];
const finals = new Map<string, any[] | undefined>();
// Bilan précédent : un jour dont ESPN ne répond pas garde ses lignes au lieu de sortir du bilan (un raté réseau faisait
// disparaître toute une soirée, et ses « Razzia assuré » avec).
const prevRows = new Map<string, Row>();
try {
  for (const r of JSON.parse(readFileSync(join(dir, 'bilan.json'), 'utf8')).rows ?? []) prevRows.set(r.dir, r);
} catch {
  /* pas encore de bilan */
}
// Matchs terminés écartés exprès, avec la raison (lu par le robot de veille pour ne signaler que les vrais oublis).
const skipped: Record<string, string> = {};
for (const d of readdirSync(dir, { withFileTypes: true })) {
  const f = join(dir, d.name, 'summary.json');
  if (!d.isDirectory() || !existsSync(f)) continue;
  const m = /^(\d{4}-\d{2}-\d{2})_([A-Z]{3})@([A-Z]{3})$/.exec(d.name);
  if (!m) continue;
  const [, date, away, home] = m;
  if (Date.parse(`${date}T12:00:00Z`) > Date.now() - 86_400_000 / 2) continue; // trop récent pour être terminé
  let s = JSON.parse(readFileSync(f, 'utf8'));
  if (!finals.has(date)) finals.set(date, await getScoreboard(date, 6).catch(() => undefined));
  const board = finals.get(date);
  if (!board) {
    const old = prevRows.get(d.name);
    if (old && !(old.dir >= '2026-11-07' || old.dir === '2026-11-06_OKC@MEM') || (old && Math.round(Math.max(old.pBlend ?? old.pModel, 1 - (old.pBlend ?? old.pModel)) * 100) !== 50)) rows.push(old);
    continue;
  }
  const norm = (t: string) => ({ GS: 'GSW', NY: 'NYK', SA: 'SAS', NO: 'NOP', UTAH: 'UTA', WSH: 'WAS', PHO: 'PHX' } as Record<string, string>)[t] ?? t;
  const ev = board.find((e) => {
    const c = e.competitions?.[0]?.competitors ?? [];
    return norm(c.find((x: any) => x.homeAway === 'home')?.team?.abbreviation ?? '') === home && norm(c.find((x: any) => x.homeAway === 'away')?.team?.abbreviation ?? '') === away;
  });
  const comp = ev?.competitions?.[0];
  if (!comp?.status?.type?.completed) continue;
  // Seules les prévisions faites avant le coup d'envoi comptent dans le bilan.
  if (s.meta?.builtAt && ev.date && Date.parse(s.meta.builtAt) >= Date.parse(ev.date)) {
    const prev = beforeTip(d.name, Date.parse(ev.date));
    if (!prev) { skipped[d.name] = 'simulé après le début'; continue; }
    s = prev;
  }
  // Pile ou face parfait (le favori affiché à 50 %, après la simulation d'avant-match) : hors bilan, gagné ou perdu.
  // Règle en place à partir du 7 novembre 2026 (les matchs d'avant gardent leur résultat), plus Thunder @ Grizzlies du 6.
  const coin = (p: number) => Math.round(Math.max(p, 1 - p) * 100) === 50;
  const ruled = (dir: string, day: string) => day >= '2026-11-07' || dir === '2026-11-06_OKC@MEM';
  if (ruled(d.name, date) && coin(s.market?.blendedHome ?? s.pHome)) { skipped[d.name] = 'pile ou face parfait'; continue; }
  const hs = Number(comp.competitors.find((x: any) => x.homeAway === 'home').score);
  const as = Number(comp.competitors.find((x: any) => x.homeAway === 'away').score);
  const close = await getMarket(date, home, away).catch(() => undefined);
  const pClose = close?.mlHome != null && close.mlAway != null ? noVig(close.mlHome, close.mlAway)[0] : undefined;
  const pBook = s.market?.bookHome as number | undefined;
  const row: Row = { dir: d.name, date, away, home, pModel: s.pHome, pBlend: s.market?.blendedHome, pBook, pClose, homeWon: hs > as, score: `${as}-${hs}`, pick: pickOf(s, home, away, hs, as, date) };
  if (pBook != null && Math.abs(s.pHome - pBook) >= VALUE) {
    const side = s.pHome > pBook ? 'home' : 'away';
    const won = side === 'home' ? hs > as : as > hs;
    const ml = side === 'home' ? s.market?.mlHome : s.market?.mlAway;
    row.value = {
      side, edge: Math.abs(s.pHome - pBook), won,
      clv: pClose != null ? (side === 'home' ? pClose - pBook : pBook - pClose) : undefined,
      odds: ml != null ? decimal(ml) : undefined,
      profit: ml != null ? (won ? decimal(ml) - 1 : -1) : undefined,
    };
  }
  if (ev.date) {
    const tip = Date.parse(ev.date);
    const vs = versionsBefore(d.name, tip);
    const early = vs.filter((v) => v.at < tip - 60 * 60_000).at(-1);
    const late = vs.filter((v) => v.at >= tip - 35 * 60_000).at(-1);
    if (early && late) row.compos = { early: early.p, late: late.p, lineups: late.lineups, doubt: early.doubt };
  }
  rows.push(row);
}
rows.sort((a, b) => b.date.localeCompare(a.date));

const brier = (k: 'pModel' | 'pBlend' | 'pBook' | 'pClose') => {
  const r = rows.filter((x) => x[k] != null);
  return r.length ? r.reduce((s, x) => s + ((x[k] as number) - (x.homeWon ? 1 : 0)) ** 2, 0) / r.length : undefined;
};
const hit = (k: 'pModel' | 'pBlend' | 'pBook') => {
  const r = rows.filter((x) => x[k] != null);
  return r.length ? r.filter((x) => ((x[k] as number) >= 0.5) === x.homeWon).length / r.length : undefined;
};
const vals = rows.filter((x) => x.value);
const withClv = vals.filter((x) => x.value!.clv != null);
const withOdds = vals.filter((x) => x.value!.profit != null);
const out = {
  at: new Date().toISOString(),
  games: rows.length,
  skipped,
  brier: { model: brier('pModel'), blend: brier('pBlend'), book: brier('pBook'), close: brier('pClose') },
  accuracy: { model: hit('pModel'), blend: hit('pBlend'), book: hit('pBook'), pick: rows.length ? rows.filter((x) => x.pick.won).length / rows.length : undefined },
  // Favoris sous 66 % comptés comme leur handicap « plus sûr » (le pronostic affiché à la place du vainqueur).
  handicaps: { n: rows.filter((x) => x.pick.kind === 'handicap').length, won: rows.filter((x) => x.pick.kind === 'handicap' && x.pick.won).length },
  value: {
    n: vals.length,
    won: vals.filter((x) => x.value!.won).length,
    clvMean: withClv.length ? withClv.reduce((s, x) => s + x.value!.clv!, 0) / withClv.length : undefined,
    clvPositive: withClv.length ? withClv.filter((x) => x.value!.clv! > 0).length / withClv.length : undefined,
    roi: withOdds.length ? withOdds.reduce((s, x) => s + x.value!.profit!, 0) / withOdds.length : undefined,
    nOdds: withOdds.length,
  },
  // Matin contre après les compositions, sur les mêmes matchs : bons vainqueurs et log-perte (plus bas = mieux).
  compos: (() => {
    const c = rows.filter((x) => x.compos);
    const score = (l: Row[], k: 'early' | 'late') => ({
      ok: l.filter((x) => (x.compos![k] >= 0.5) === x.homeWon).length,
      ll: l.length ? -l.reduce((a, x) => a + Math.log(Math.max(1e-6, x.homeWon ? x.compos![k] : 1 - x.compos![k])), 0) / l.length : undefined,
    });
    const d = c.filter((x) => x.compos!.doubt);
    return { n: c.length, early: score(c, 'early'), late: score(c, 'late'), doubtN: d.length, doubtEarly: score(d, 'early'), doubtLate: score(d, 'late') };
  })(),
  rows: rows.slice(0, 2500), // toute la saison (le bandeau public calcule son bilan sur l'ensemble)
};
writeFileSync(join(dir, 'bilan.json'), JSON.stringify(out));
console.log(`bilan : ${rows.length} matchs, ${vals.length} valeurs signalées ; matin / compos : ${JSON.stringify(out.compos)}`);
