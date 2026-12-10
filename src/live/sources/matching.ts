// Rapprochement prudent des noms. Foot : FotMob, Flashscore et The Odds API n'écrivent pas les clubs pareil
// (« Newcastle United » / « Newcastle », « Milan » / « AC Milan », « Atlético Madrid » / « Atl. Madrid ») ; on accepte un
// nom contenu dans l'autre, mots dans l'ordre, abréviations courtes comprises, s'il partage au moins un vrai nom (pas
// seulement « United », « Real »…) et jamais entre équipes première, femmes ou jeunes. Le match entier n'est reconnu
// que si les deux équipes le sont, à la même date : deux clubs voisins (Paris FC, PSG) ne se confondent donc pas.
import type { Sport } from '../stats/catalog.ts';

const translit = (s: string) => s.replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/ß/g, 'ss').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').replace(/ı/g, 'i');
const words = (s: string) => translit(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
const norm = (s: string) => words(s).join(' ');

const NBA: Record<string, string[]> = {
  ATL: ['Atlanta Hawks'], BOS: ['Boston Celtics'], BKN: ['Brooklyn Nets', 'BRK'], CHA: ['Charlotte Hornets'],
  CHI: ['Chicago Bulls'], CLE: ['Cleveland Cavaliers'], DAL: ['Dallas Mavericks'], DEN: ['Denver Nuggets'],
  DET: ['Detroit Pistons'], GSW: ['Golden State Warriors', 'GS'], HOU: ['Houston Rockets'], IND: ['Indiana Pacers'],
  LAC: ['Los Angeles Clippers', 'LA Clippers'], LAL: ['Los Angeles Lakers', 'LA Lakers'], MEM: ['Memphis Grizzlies'],
  MIA: ['Miami Heat'], MIL: ['Milwaukee Bucks'], MIN: ['Minnesota Timberwolves'], NOP: ['New Orleans Pelicans', 'NO'],
  NYK: ['New York Knicks', 'NY'], OKC: ['Oklahoma City Thunder'], ORL: ['Orlando Magic'], PHI: ['Philadelphia 76ers'],
  PHX: ['Phoenix Suns', 'PHO'], POR: ['Portland Trail Blazers'], SAC: ['Sacramento Kings'], SAS: ['San Antonio Spurs', 'SA'],
  TOR: ['Toronto Raptors'], UTA: ['Utah Jazz', 'UTAH'], WAS: ['Washington Wizards', 'WSH'],
};
const nbaNames = new Map(Object.entries(NBA).flatMap(([tri, names]) => [tri, ...names].map((name) => [norm(name), tri] as const)));
const footballAliases: Record<string, string> = {
  psg: 'paris saint germain', 'paris sg': 'paris saint germain',
  'man utd': 'manchester united', 'manchester utd': 'manchester united', 'man city': 'manchester city',
  // « Internazionale » et non « Inter Milan » : « Milan » seul ne doit pas s'y retrouver.
  inter: 'internazionale', 'inter milan': 'internazionale', 'internazionale milano': 'internazionale',
  'athletic club': 'athletic bilbao', 'bayern munchen': 'bayern munich', 'royale union sg': 'union saint gilloise',
};
// Noms gardés tels quels : sans « FC », « Paris FC » se retrouverait dans « Paris Saint-Germain ».
const KEEP = new Set(['paris fc', 'dundee fc']);
const club = (s: string) => {
  if (KEEP.has(norm(s))) return norm(s);
  const name = words(s).filter((w) => !['fc', 'cf', 'afc', 'sc', 'fk', 'kv'].includes(w))
    .map((w) => ['w', 'women', 'feminin', 'feminines'].includes(w) ? 'women' : w === 'st' ? 'saint' : w).join(' ');
  return footballAliases[name] ?? name;
};
// Équipe femmes, jeunes ou réserve : doit être la même des deux côtés.
const marker = (w: string, i: number, all: string[]) => /^(women|u\d{2}|ii|iii|reserves|youth)$/.test(w) || (w === 'b' && i > 0 && i === all.length - 1);
// Mots qui ne suffisent pas à reconnaître un club à eux seuls.
const GENERIC = new Set(['real', 'united', 'city', 'athletic', 'atletico', 'sporting', 'inter', 'club', 'union', 'dinamo', 'dynamo', 'olympique', 'racing', 'borussia', 'deportivo', 'sport', 'saint', 'town', 'county', 'rovers', 'albion', 'hotspur', 'royal', 'royale', 'the', 'del', 'de', 'la', 'le']);
/** Chaque mot de `short` retrouvé dans l'ordre dans `long` (égal, ou abréviation de 3 lettres au plus), avec au moins
 * un vrai nom en commun. */
function covers(short: string[], long: string[]): boolean {
  let j = 0, real = false;
  for (const t of short) {
    while (j < long.length && long[j] !== t && !(t.length <= 3 && long[j].length > t.length && long[j].startsWith(t))) j++;
    if (j === long.length) return false;
    if (long[j] === t && t.length >= 3 && !GENERIC.has(t)) real = true;
    j++;
  }
  return real;
}
function sameClub(a: string, b: string): boolean {
  const x = club(a), y = club(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const X = x.split(' '), Y = y.split(' ');
  const marks = (t: string[]) => t.filter(marker).sort().join(' ');
  if (marks(X) !== marks(Y)) return false;
  const xs = X.filter((w, i, all) => !marker(w, i, all)), ys = Y.filter((w, i, all) => !marker(w, i, all));
  return covers(xs, ys) || covers(ys, xs);
}

function player(s: string): { surnames: string[]; initial?: string; firstName?: string; prefix?: string } {
  // Prénom abrégé sur plusieurs lettres quand deux joueurs portent le même nom : « Blanch Dar. » (Darwin, pas Dali).
  const abbr = s.trim().match(/^(.+?)\s+([\p{L}'-]{2,}\.)$/u);
  if (abbr) {
    const surname = words(abbr[1]).join(' '), prefix = words(abbr[2]).join('');
    if (surname && prefix) return { surnames: [surname], initial: prefix[0], prefix };
  }
  const tokens = words(s);
  if (!tokens.length) return { surnames: [] };
  const tail = tokens.findIndex((w) => w.length === 1);
  if (tail > 0 && tokens.slice(tail).every((w) => w.length === 1)) return { surnames: [tokens.slice(0, tail).join(' ')], initial: tokens[tail] };
  let first = 0;
  while (tokens[first]?.length === 1) first++;
  if (first) return { surnames: [tokens.slice(first).join(' ')].filter(Boolean), initial: tokens[0] };
  if (tokens.length === 1) return { surnames: tokens };
  // Un nom composé peut comporter plusieurs mots : Bautista Agut R. / Roberto Bautista Agut.
  return { surnames: tokens.slice(1).map((_, i) => tokens.slice(i + 1).join(' ')), initial: tokens[0][0], firstName: tokens[0] };
}

export function sameParticipant(a: string, b: string, sport: Sport): boolean {
  if (!norm(a) || !norm(b)) return false;
  if (norm(a) === norm(b)) return true;
  if (sport === 'nba') {
    const x = nbaNames.get(norm(a)), y = nbaNames.get(norm(b));
    return x != null && x === y;
  }
  if (sport === 'foot') return sameClub(a, b);
  if (a.includes('/') || b.includes('/')) return false; // doubles : pas d'inférence depuis un seul nom
  const x = player(a), y = player(b);
  if (x.firstName && y.firstName && x.firstName !== y.firstName) return false;
  const short = x.prefix ? x : y.prefix ? y : undefined, full = short === x ? y : x;
  if (short?.prefix && (full.prefix ? full.prefix !== short.prefix : full.firstName && !full.firstName.startsWith(short.prefix))) return false;
  return !!x.initial && x.initial === y.initial && x.surnames.some((name) => y.surnames.includes(name));
}
