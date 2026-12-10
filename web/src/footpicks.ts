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
/** Pronostic Razzia injouable (cote du marché sous 1,10, ex. « Juventus ou nul » à 1,03) : remplacé par la victoire du
 * favori, celle qu'affiche la pastille du programme, si elle est jouable ; sinon par le combiné rattaché s'il est sûr ;
 * sinon plus de pronostic (pastille orange). Appliqué à la fiche, à son grand rond et au bilan. */
export function playable<T extends Pick<FootResult, 'market' | 'pick' | 'combo' | 'tier' | 'probs' | 'labels'>>(r: T): T {
  if (!r.pick) return r;
  const c = marketOdds(r, r.pick.id) ?? 1 / r.pick.p;
  if (c >= UNPLAYABLE) return r;
  const w = r.pick.id.startsWith('1') ? '1' : '2', pw = r.probs[w];
  if (pw && r.labels[w] && (marketOdds(r, w) ?? 1 / pw) >= UNPLAYABLE) return { ...r, pick: { id: w, label: r.labels[w], p: pw }, tier: pw >= 0.85 ? 'sure' : 'normal' };
  if (!r.combo.risky && 1 / r.combo.p >= UNPLAYABLE) return { ...r, pick: { id: r.combo.id, label: r.combo.label, p: r.combo.p }, tier: r.combo.p >= 0.85 ? 'sure' : 'normal' };
  return { ...r, pick: null, tier: 'risky' };
}

/** Catégories de paris : combiné, vainqueur, double chance, score exact, LDEM (l'ordre affiché vient d'orderCats). */
export function footCategories(input: FootResult, deco: FootDeco = {}): Category[] {
  const r = playable(input);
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
    if (r.pick?.id === id) if (r.tier === 'sure') out.safe = 'Razzia assuré';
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
  // Victoire devenue le pronostic Razzia (double chance injouable) : mise en avant, sans étiquette Risqué.
  const winPick = !!winner[0] && r.pick?.id === winner[0].id;
  if (winner[0] && winWarn && !winner[0].warn && !winPick) winner[0] = { ...winner[0], warn: winWarn, safe: undefined };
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
    { id: 'combo', label: 'Combiné', items: combos, risky: r.combo.risky, ...(flipHandicap && !hcap.length ? { first: true } : {}) },
    { id: 'win', label: 'Vainqueur', items: winner, warn: !winPick && winWarn === 'Déconseillé', risky: !winPick && winWarn === 'Risqué' },
    ...(bigFav ? [] : [{ id: 'double', label: 'Double chance', items: double }]),
  ];
  // LDEM (les deux équipes marquent) : seulement à plus de 65 %.
  if ((P.btts ?? 0) > LDEM_MIN) cats.push({ id: 'btts', label: 'LDEM', items: list(['btts']) });
  // Pronostic Razzia (celui du grand cercle) : toujours le premier onglet, jamais masqué même sous 1,20, et c'est lui qui
  // compte au bilan. Avant, il pouvait disparaître (cote juste 1,19) et le bilan comptait le combiné risqué.
  if (r.pick && !flipHandicap) {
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
  return cats.filter((c) => c.items.length);
}

/** Score retenu pour le déroulé du match (le même que l'onglet Score exact). */
export function footScenario(r: FootResult): { h: number; a: number; p: number } | undefined {
  const it = footCategories(r).find((c) => c.id === 'exact')?.items[0];
  const m = it && /^exact-(\d+)-(\d+)$/.exec(it.id);
  return m ? { h: +m[1], a: +m[2], p: it!.p } : undefined;
}
