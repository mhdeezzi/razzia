// Catégories de pronostics du foot, partagées par la fiche (foot.tsx) et le bilan (src/cli/footbilan.ts) : le bilan
// compte exactement le premier onglet affiché (orderCats). La fiche ajoute seulement l'habillage (logos, couleurs).
import { fairScore } from './fairscore.ts';
import { orderCats, UNPLAYABLE } from './picks.ts';
import { marketById } from '../../src/foot/markets.ts';
import type { Category, Outcome } from './picks.ts';
import type { FootResult } from './foot.tsx';

/** Vainqueur seul : déconseillé sous 60 %, risqué de 60 à 70 % (pastilles rouge et orange, comme au basket et au tennis). */
export const WIN_FLIP = 0.6, WIN_RISKY = 0.7;
export const LDEM_MIN = 0.65;
export const BIG_FAV_ODDS = 1.25;
/** Nouveaux paris (matchs à venir seulement, bilans passés inchangés) : « +0,5 but » d'une équipe et, en coupe nationale,
 * « se qualifie ». */
export const NEW_BETS_FROM = '2026-12-15T12:00:00Z';
/** « Équipe +0,5 but » : affiché seulement quand le moteur est confiant (75 % ou plus : sur nos matchs simulés, annoncé
 * 77 %, réel 79 % ; annoncé 83 %, réel 83 %) et que la cote Razzia vaut au moins 1,20 (au-delà de 83,3 %, trop peu à
 * gagner). */
export const SCORE_MIN = 0.75, SCORE_ODDS_MIN = 1.2;
/** « Se qualifie » (Coupe du Roi, EFL Cup, Coupe de France) : à partir de 80 %, tant que la cote reste jouable (1,10). */
export const QUAL_MIN = 0.8;
const pois = (l: number, k: number) => { let f = 1; for (let i = 2; i <= k; i++) f *= i; return (Math.exp(-l) * l ** k) / f; };
/** Chance de qualification sur un match sec : victoire en 90 minutes, ou nul puis prolongation (Coupe du Roi : 30 minutes
 * au rythme du match) et tirs au but à pile ou face (EFL Cup et Coupe de France : tirs au but directement). Rien pour
 * une finale, ni pour une demi-finale en aller-retour (Coupe du Roi, EFL Cup ; en Coupe de France, match sec). */
export function qualify(r: Pick<FootResult, 'lg' | 'round' | 'final' | 'lambda'>): { side: 'home' | 'away'; p: number } | undefined {
  if (r.lg !== 138 && r.lg !== 133 && r.lg !== 134) return undefined;
  const round = String(r.round ?? '');
  if (r.lg === 134 ? round === 'final' : /semi|1\/2|final/i.test(round) && !/16th|1\/8|1\/4|quarter/i.test(round)) return undefined;
  let et = 0.5;
  if (r.lg === 138) {
    const [lh, la] = r.lambda.map((l) => l / 3);
    let w = 0, d = 0;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const q = pois(lh, i) * pois(la, j); if (i > j) w += q; else if (i === j) d += q; }
    et = w + d * 0.5;
  }
  const h = r.final.h + r.final.d * et;
  return h >= 0.5 ? { side: 'home', p: h } : { side: 'away', p: 1 - h };
}

/** Matchs à partir de cette date : règles de la pastille (fiche et bilan). Avant : règles d'avant, bilan inchangé. */
export const PILL_RULES_FROM = '2026-12-10T12:00:00Z';
/** Pastille verte (Razzia assuré ou normal) : le programme affiche la victoire du favori. */
export const greenPill = (r: Pick<FootResult, 'tier'>) => r.tier === 'sure' || r.tier === 'normal';
const isDouble = (id: string | undefined) => !!id && /^(1X|X2)(\+|$)/.test(id);
/** Favori de la pastille : celui du pronostic Razzia, sinon le plus probable. */
export const pillSide = (r: Pick<FootResult, 'pick' | 'final'>): '1' | '2' => {
  const b = (r.pick?.id ?? '').split('+')[0];
  return b === '1' || b === '1X' ? '1' : b === '2' || b === 'X2' ? '2' : r.final.h >= r.final.a ? '1' : '2';
};
/** Pari compté au bilan, d'après la pastille : verte la victoire seule, orange la double chance (« ou nul »), rouge
 * le +1 (premier onglet de la fiche). Seulement pour les matchs à partir de PILL_RULES_FROM. */
export function pillBet(r: Pick<FootResult, 'tier' | 'pick' | 'final' | 'start'>): string | undefined {
  if (r.start < PILL_RULES_FROM) return undefined;
  const w = pillSide(r);
  if (greenPill(r)) return w;
  if (r.tier === 'risky') return w === '1' ? '1X' : 'X2';
  return undefined;
}

export interface FootDeco {
  /** Habillage d'un pari (logo, marbre) ; `id` est l'identifiant du marché. */
  item?: (id: string, out: Outcome) => Outcome;
  /** Habillage du score exact. */
  exact?: (sc: { h: number; a: number; p: number }, out: Outcome) => Outcome;
}

/** Cote du marché d'un pronostic mis en avant (victoire, ou double chance déduite des cotes victoire et nul). */
export function marketOdds(r: Pick<FootResult, 'market'>, id: string | undefined): number | undefined {
  const o = r.market?.odds;
  if (!o || !id) return undefined;
  const m: Record<string, number> = { '1': o.h, X: o.d, '2': o.a, '1X': 1 / (1 / o.h + 1 / o.d), X2: 1 / (1 / o.a + 1 / o.d), '12': 1 / (1 / o.h + 1 / o.a) };
  return m[id];
}
/** Pronostic Razzia injouable (cote du marché sous 1,10, ex. « Juventus ou nul » à 1,01) : remplacé par le combiné
 * rattaché s'il est sûr, sinon aucun pronostic (pastille orange). Appliqué à la fiche, au programme et au bilan. */
export function playable<T extends Pick<FootResult, 'market' | 'pick' | 'combo' | 'tier'>>(r: T): T {
  if (!r.pick) return r;
  const c = marketOdds(r, r.pick.id) ?? 1 / r.pick.p;
  if (c >= UNPLAYABLE) return r;
  if (!r.combo.risky && 1 / r.combo.p >= UNPLAYABLE) return { ...r, pick: { id: r.combo.id, label: r.combo.label, p: r.combo.p }, tier: r.combo.p >= 0.85 ? 'sure' : 'normal' };
  return { ...r, pick: null, tier: 'risky' };
}

/** Catégories de paris : combiné, vainqueur, double chance, score exact, LDEM (l'ordre affiché vient d'orderCats). */
export function footCategories(input: FootResult, deco: FootDeco = {}): Category[] {
  // Pastille verte (matchs à venir) : la double chance n'est jamais en tête, le combiné reste visible même sous 1,20, et
  // le pari compté est la victoire (pillBet) ; pas de pronostic de remplacement. Sinon, pronostic injouable remplacé.
  const fresh = input.start >= PILL_RULES_FROM, green = fresh && greenPill(input);
  const r = green ? input : playable(input);
  const P = r.probs, L = r.labels;
  const o = r.market?.odds;
  const homeFav = r.final.h >= r.final.a;
  const nv = o ? (() => { const s = 1 / o.h + 1 / o.d + 1 / o.a; return { '1': 1 / o.h / s, X: 1 / o.d / s, '2': 1 / o.a / s } as Record<string, number>; })() : undefined;
  const oddsOf: Record<string, number | undefined> = { '1': o?.h, X: o?.d, '2': o?.a, 'o2.5': o?.over25, 'u2.5': o?.under25 };
  // Double chance : pas de cote publiée ; cote du marché déduite des cotes victoire et nul (affichée sur la règle seulement).
  const mktOf: Record<string, number | undefined> = o ? { '1X': 1 / (1 / o.h + 1 / o.d), X2: 1 / (1 / o.a + 1 / o.d), '12': 1 / (1 / o.h + 1 / o.a) } : {};
  const item = (id: string): Outcome | undefined => {
    const p = P[id];
    if (p == null || !L[id]) return undefined;
    let out: Outcome = { id, title: L[id], p, fair: p > 0 ? 1 / p : undefined, odds: oddsOf[id], implied: nv?.[id], mkt: mktOf[id], ...(r.tier === 'flip' ? { noValue: true } : {}) };
    if (deco.item) out = deco.item(id, out);
    if (r.pick?.id === id) if (r.tier === 'sure' && !(r.start >= PILL_RULES_FROM && isDouble(id))) out.safe = 'Razzia assuré';
    if (r.combo.id === id) {
      if (r.combo.risky) out.warn = 'Risqué';
      else if (!out.safe) out.safe = 'Combiné rattaché';
    }
    return out;
  };
  const list = (ids: string[]) => ids.map(item).filter((x): x is Outcome => !!x);
  // Un seul choix par catégorie, celui qui tombe le plus souvent.
  const top = (ids: string[]) => ids.reduce((a, b) => ((P[b] ?? 0) > (P[a] ?? 0) ? b : a));
  const winner = list([top(homeFav ? ['1', '2', 'X'] : ['2', '1', 'X'])]);
  const wp = winner[0]?.p ?? 0;
  const winWarn = wp < WIN_FLIP ? 'Déconseillé' : wp < WIN_RISKY ? 'Risqué' : undefined;
  // Pastille verte : la victoire perd son étiquette Risqué seulement quand Razzia la voit plus probable que le marché.
  const winValue = green && !!winner[0] && winWarn === 'Risqué' && nv?.[winner[0].id] != null && winner[0].p > nv[winner[0].id];
  if (winner[0] && winWarn && !winner[0].warn && !winValue) winner[0] = { ...winner[0], warn: winWarn, safe: undefined };
  // Double chance du favori (« Leeds ou nul »), comme le pronostic du verdict : « Leeds ou Tottenham » (pas de nul)
  // contredisait le scénario du match quand il finit sur un nul.
  const double = list([homeFav ? '1X' : 'X2']);
  const combos = list([r.combo.id]);
  // Gros favori (cote de la victoire sous 1,25, ou 80 % sans cote) : pas de double chance.
  const favOdds = o ? (homeFav ? o.h : o.a) : undefined;
  const bigFav = favOdds != null ? favOdds < BIG_FAV_ODDS : (homeFav ? r.final.h : r.final.a) >= 0.8;
  // Match rouge : le combiné à handicap passe devant seulement s'il passe plus souvent que la double chance du favori
  // (Málaga : 76 % contre 66 %) ; sinon c'est la double chance (Espanyol : 68 % contre plus pour « Espanyol ou nul »).
  const flipHandicap = r.tier === 'flip' && /[ha][+-]1\.5/.test(r.combo.id) && r.combo.p > (P[homeFav ? '1X' : 'X2'] ?? 1);
  // Match pile ou face (rouge) dont le combiné contient un handicap : en tête, le handicap seul (« Como +1 » du programme :
  // ne perd pas, ou d'un seul but), sans le reste du combiné. C'est lui qui compte au bilan.
  const hcap = flipHandicap ? list([`${r.combo.id[0]}+1.5`]) : [];
  const cats: Category[] = [
    ...(hcap.length ? [{ id: 'pick', label: 'Razzia', items: [{ ...hcap[0], warn: undefined }], first: true }] : []),
    { id: 'combo', label: 'Combiné', items: combos, risky: r.combo.risky, ...(flipHandicap && !hcap.length ? { first: true } : {}), ...(green ? { keep: true } : {}) },
    { id: 'win', label: 'Vainqueur', items: winner, warn: winWarn === 'Déconseillé', risky: winWarn === 'Risqué' && !winValue },
    ...(bigFav ? [] : [{ id: 'double', label: 'Double chance', items: double, ...(green ? { notFirst: true } : {}) }]),
  ];
  // LDEM (les deux équipes marquent) : seulement à plus de 65 %.
  if ((P.btts ?? 0) > LDEM_MIN) cats.push({ id: 'btts', label: 'LDEM', items: list(['btts']) });
  if (r.start >= NEW_BETS_FROM) {
    // « Équipe +0,5 but » : celle qui a le plus de chances de marquer, dans la fenêtre « confiant et cote d'au moins 1,20 ».
    const sid = (['h05', 'a05'] as const).filter((id) => (P[id] ?? 0) >= SCORE_MIN && (P[id] ?? 1) <= 1 / SCORE_ODDS_MIN + 1e-9).sort((a, b) => P[b] - P[a])[0];
    const it = sid && item(sid);
    if (it) cats.push({ id: 'scores', label: '+0,5 but', keep: true, items: [{ ...it, title: `${sid === 'h05' ? r.home.name : r.away.name} +0,5 but` }] });
    // Coupe : « se qualifie » (jamais en tête : le bilan ne connaît que le score des 90 minutes).
    const q = qualify(r);
    if (q && q.p >= QUAL_MIN) {
      let out: Outcome = { id: `qual-${q.side}`, title: `${q.side === 'home' ? r.home.name : r.away.name} se qualifie`, p: q.p, fair: 1 / q.p, text: 'Victoire dans le temps réglementaire, ou après prolongation et tirs au but.' };
      if (deco.item) out = deco.item(q.side === 'home' ? '1' : '2', out);
      cats.push({ id: 'qual', label: 'Qualification', keep: true, notFirst: true, items: [out] });
    }
  }
  // Pronostic Razzia (celui du grand cercle) : toujours le premier onglet, jamais masqué même sous 1,20, et c'est lui qui
  // compte au bilan. Avant, il pouvait disparaître (cote juste 1,19) et le bilan comptait le combiné risqué.
  if (r.pick && !flipHandicap && !(green && isDouble(r.pick.id))) {
    const dup = cats.find((c) => c.items[0]?.id === r.pick!.id);
    if (dup) dup.first = true;
    else { const it = item(r.pick.id); if (it) cats.unshift({ id: 'pick', label: 'Razzia', items: [{ ...it, warn: undefined }], first: true }); }
  }
  // Score exact : le plus juste, pas le plus prudent ; toujours « Déconseillé ». Jamais en contradiction avec le premier
  // pronostic affiché ni avec le pronostic Razzia du verdict (ex. « Leeds ou Tottenham » en tête et un 1-1 retenu).
  const lead = orderCats(cats.filter((c) => c.items.length))[0]?.items[0];
  const wins = (id: string | undefined, h: number, a: number) => { const m = id ? marketById.get(id) : undefined; return !m || m.win(Math.min(h, 10), Math.min(a, 10)); };
  const sc = fairScore(r.scores, r.final, (h, a) => wins(lead?.id, h, a) && wins(r.pick?.id, h, a));
  if (sc) {
    let out: Outcome = { id: `exact-${sc.h}-${sc.a}`, title: `${r.home.name} ${sc.h}-${sc.a} ${r.away.name}`, p: sc.p, fair: 1 / sc.p, warn: 'Déconseillé', text: 'Le score qui colle le mieux à la physionomie du match (buts attendus de chaque équipe), pas le plus prudent.' };
    if (deco.exact) out = deco.exact(sc, out);
    cats.push({ id: 'exact', label: 'Score exact', warn: true, items: [out] });
  }
  // Suivi de paris : chaque pari réglable d'après le score des 90 minutes (« se qualifie » ne l'est pas).
  for (const c of cats) c.items = c.items.map((it) => (marketById.has(it.id) || /^exact-\d+-\d+$/.test(it.id) ? { ...it, bet: { kind: 'foot', side: 'home', market: it.id } } : it));
  return cats.filter((c) => c.items.length);
}

/** Score retenu pour le déroulé du match (le même que l'onglet Score exact). */
export function footScenario(r: FootResult): { h: number; a: number; p: number } | undefined {
  const it = footCategories(r).find((c) => c.id === 'exact')?.items[0];
  const m = it && /^exact-(\d+)-(\d+)$/.exec(it.id);
  return m ? { h: +m[1], a: +m[2], p: it!.p } : undefined;
}
