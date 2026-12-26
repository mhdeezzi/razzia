// Ce que Razzia affichera en foot, et le prono mis en avant.
//
// Affichage : Premier League, LaLiga, Ligue 1, Ligue des Champions, Ligue Europa, Bundesliga, Coupe du Roi et EFL Cup
// (matchs d'un club de l'élite seulement) ; la Serie A seulement quand un grand club joue
// (Juventus, Inter, Milan, Napoli, Roma, Atalanta, Como). Les autres championnats restent dans les données
// (forces des clubs croisés en coupe d'Europe) mais ne sont jamais affichés.
//
// Prono mis en avant : la double chance du favori (ou sa victoire à domicile). Un combiné ne la remplace que s'il est
// vraiment sûr ET qu'il rapporte vraiment plus : au moins 3 points au-dessus du seuil de sûreté, et au moins 6 points de
// probabilité en moins que la double chance seule (sinon la cote ne bouge presque pas : « + moins de 5,5 buts » ajouté à
// une double chance ne change quasiment rien). Rien si même la double chance n'atteint pas le seuil (match trop ouvert).
// Écartés après contrôle sur 2024-2026 car moins sûrs qu'annoncé : victoire du favori à l'extérieur, victoire ou double
// chance + plus de 1,5 but.

export const BIG_ITALY = new Set([9885, 8636, 8564, 9875, 8686, 8524, 10171]); // Juventus, Inter, Milan, Napoli, Roma, Atalanta, Como
export const SHOWN_LEAGUES = new Set([47, 87, 53, 42, 73, 55, 54, 138, 133, 134, 40]);
/** Matchs ajoutés un par un à la demande, dans un championnat suivi mais pas affiché (identifiants FotMob). Le reste de ce
 * championnat reste masqué. */
export const EXTRA_MATCHES = new Set([
  '5811846', // Club Brugge - Charleroi, 26 décembre 2026
]);
/** Championnats affichés seulement pour ces matchs. */
export const EXTRA_LEAGUES = new Set([40]);

/** `top` : clubs de l'élite (LaLiga, Premier League) ; en Coupe du Roi et en EFL Cup, seuls leurs matchs sont affichés. */
const SEVILLA = 8302;
/** Coupe de France : à partir des 16es de finale. */
const CDF_ROUNDS = new Set(['1/16', '1/8', '1/4', '1/2', 'final']);
export function shown(m: { id?: string; lg: number; round?: string; home: { id: number }; away: { id: number } }, top?: Set<number>): boolean {
  if (!SHOWN_LEAGUES.has(m.lg)) return false;
  if (EXTRA_LEAGUES.has(m.lg)) return !!m.id && EXTRA_MATCHES.has(m.id);
  if (m.lg === 55) return BIG_ITALY.has(m.home.id) || BIG_ITALY.has(m.away.id);
  // Coupes nationales : seulement les affiches entre deux clubs de l'élite, plus tous les matchs de Séville.
  // Coupe de France : seulement les affiches entre deux clubs de Ligue 1, à partir des 16es de finale.
  if (m.lg === 134) return CDF_ROUNDS.has(String(m.round ?? '')) && (!top || (top.has(m.home.id) && top.has(m.away.id)));
  if (m.lg === 138 || m.lg === 133) return !top || (top.has(m.home.id) && top.has(m.away.id)) || m.home.id === SEVILLA || m.away.id === SEVILLA;
  return true;
}

export const COMBO_MARGIN = 0.03;
export const COMBO_GAIN = 0.06;

export function featured(p: Map<string, number>, T: number): { id: string; p: number } | undefined {
  const fav = p.get('1')! >= p.get('2')! ? '1X' : 'X2';
  const dc = p.get(fav)!;
  const base = [...(fav === '1X' ? [{ id: '1', p: p.get('1')! }] : []), { id: fav, p: dc }].filter((c) => c.p >= T);
  const combos = [`${fav}+o0.5`, `${fav}+u4.5`, `${fav}+u5.5`, `${fav}+o0.5+u5.5`]
    .map((id) => ({ id, p: p.get(id)! }))
    .filter((c) => c.p >= T + COMBO_MARGIN && dc - c.p >= COMBO_GAIN);
  return [...base, ...combos].sort((a, b) => a.p - b.p)[0];
}

/** Combiné rattaché à chaque match (toujours affiché, catégorie « Combiné ») : le plus intéressant qui reste au-dessus du
 * seuil de sûreté, en partant de la double chance du favori (sans « + plus de 1,5 but » : 82 % réels pour 85,5 % annoncés
 * sur 2024-2026). « + moins de 5,5 buts » ne sert qu'en dernier recours (il ne
 * change presque rien à la cote). Si aucun n'atteint le seuil, le plus sûr, marqué risqué. */
/** Gros favori (victoire à 80 % ou plus, cote sous 1,25) : la double chance ne sert à rien, le combiné va chercher la
 * valeur. Sur 2024-2026 (106 matchs) : le favori gagne 90,6 % du temps, « victoire + plus de 1,5 but » 77 %, « gagne par
 * 2 buts ou plus » 64 %. On prend le plus probable de ces paris à 82 % ou moins (cote juste de 1,22 et plus), risqué
 * sous 70 %. Gros favori : cote de sa victoire sous 1,25 quand elle est connue (bigFav), sinon victoire à 80 % ou plus. */
export const BIG_FAV = 0.8;
export const BIG_FAV_ODDS = 1.25;
export const VALUE_MAX = 0.82;
export function combo(p: Map<string, number>, T: number, bigFav?: boolean): { id: string; p: number; risky: boolean } {
  const homeFav = p.get('1')! >= p.get('2')!;
  const w = homeFav ? '1' : '2', s = homeFav ? 'h' : 'a';
  if ((bigFav ?? p.get(w)! >= BIG_FAV) && p.has(`${s}-1.5`)) {
    const value = [`${w}+o1.5`, `${s}-1.5`, `${w}+o2.5`].map((id) => ({ id, p: p.get(id)! })).filter((c) => c.p <= VALUE_MAX).sort((a, b) => b.p - a.p)[0];
    if (value) return { ...value, risky: value.p < 0.7 };
  }
  const fav = homeFav ? '1X' : 'X2';
  // Double chance + buts, ou handicap +1,5 + buts (le favori peut perdre d'un but) : pas seulement « + le favori marque »,
  // qui rate souvent dans les matchs serrés où le favori reste muet. On garde le moins probable au-dessus du seuil (la
  // meilleure cote encore sûre) ; sinon le plus sûr de tous, marqué risqué.
  const hcp = [`${s}+1.5+${s}05`, `${s}+1.5+o0.5`, `${s}+1.5+u4.5`, `${s}+1.5+o0.5+u4.5`].filter((id) => p.has(id));
  const main = [`${fav}+o0.5`, `${fav}+u3.5`, `${fav}+u4.5`, `${fav}+o0.5+u4.5`, ...hcp].map((id) => ({ id, p: p.get(id)! }));
  const last = [`${fav}+o0.5+u5.5`, `${fav}+u5.5`].map((id) => ({ id, p: p.get(id)! }));
  const ok = main.filter((c) => c.p >= T).sort((a, b) => a.p - b.p)[0] ?? last.filter((c) => c.p >= T).sort((a, b) => a.p - b.p)[0];
  if (ok) return { ...ok, risky: false };
  const safest = [...main, ...last].sort((a, b) => b.p - a.p)[0];
  return { ...safest, risky: true };
}

/** Bilan Razzia foot (comme basket et tennis) : seuls les pronos non risqués comptent — le prono mis en avant, et le
 * combiné rattaché quand il est jugé sûr. Un combiné « Risqué » n'entre jamais dans le bilan. */
export const countsInBilan = (pick: { risky?: boolean } | undefined) => !!pick && !pick.risky;

/** Niveau d'un match (pastille), à partir des probabilités Razzia (pas de la cote) : le favori est celui de Razzia, même
 * si le marché voit l'autre équipe devant. Vert « assuré » : prono mis en avant à 85 % et plus (91,8 % réussis sur
 * 2024-2026) ; normal : prono mis en avant sous 85 % ; orange « risqué » : pas de prono mis en avant mais double chance
 * du favori à 70 % ou plus (combiné rattaché ~71 %) ; rouge « pile ou face » : double chance du favori sous 70 %
 * (combiné rattaché 52 à 65 %). Seuls vert et normal comptent au bilan. */
export const T_SURE_FOOT = 0.85;
export const T_FLIP_FOOT = 0.7;
export function tier(p: Map<string, number>, best: { p: number } | undefined): 'sure' | 'normal' | 'risky' | 'flip' {
  if (best) return best.p >= T_SURE_FOOT ? 'sure' : 'normal';
  const dc = Math.max(p.get('1X')!, p.get('X2')!);
  return dc >= T_FLIP_FOOT ? 'risky' : 'flip';
}
