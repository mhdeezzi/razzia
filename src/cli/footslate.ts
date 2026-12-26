// Programme foot des prochains jours (hier à J+7) pour l'app : matchs affichés seulement (src/foot/picks.ts), avec les
// cotes du moment (football-data quand elles sont publiées, sinon moyenne des bookmakers lus sur Flashscore).
//   node src/cli/footslate.ts <fichier de sortie>
import { writeFileSync } from 'node:fs';
import { FD_CODE, fdDate, fdTeamId, loadGames, parseCsv, type Odds } from '../foot/data.ts';
import { DOMESTIC_CUPS, fixtures, LEAGUES } from '../foot/fotmob.ts';
import { EXTRA_LEAGUES, EXTRA_MATCHES, shown, SHOWN_LEAGUES } from '../foot/picks.ts';
import { oddsApi } from '../odds/api.ts';
import { mainLine, type MarketPrice, type OddsGame } from '../odds/prices.ts';

export interface SlateFoot {
  id: string; lg: number; league: string; round?: string; start: string;
  home: { id: number; name: string }; away: { id: number; name: string };
  state: 'pre' | 'in' | 'post'; score?: [number, number]; odds?: Odds;
}

const out = process.argv[2] ?? 'slate.json';
loadGames(); // noms football-data -> équipes FotMob
const odds = new Map<string, Odds>();
try {
  const r = await fetch('https://football-data.co.uk/fixtures.csv', { signal: AbortSignal.timeout(30_000) });
  for (const x of parseCsv(await r.text())) {
    const lg = Number(Object.entries(FD_CODE).find(([, c]) => c === x.Div)?.[0]);
    const h = lg && fdTeamId(lg, x.HomeTeam), a = lg && fdTeamId(lg, x.AwayTeam);
    const o = (k: string) => { const v = Number(x[k]); return v > 1 ? v : undefined; };
    const H = o('PSH') ?? o('AvgH'), D = o('PSD') ?? o('AvgD'), A = o('PSA') ?? o('AvgA');
    if (h && a && H && D && A) odds.set(`${h}|${a}|${fdDate(x.Date)}`, { h: H, d: D, a: A, over25: o('P>2.5') ?? o('Avg>2.5'), under25: o('P<2.5') ?? o('Avg<2.5'), src: o('PSH') ? 'pinnacle' : 'moyenne' });
  }
} catch (e) { console.log('cotes du moment indisponibles', String(e).slice(0, 100)); }
const now = Date.now(), from = now - 36 * 3600e3, to = now + 8 * 864e5;
const y = new Date().getUTCFullYear(), m = new Date().getUTCMonth();
const season = m >= 6 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
const list: SlateFoot[] = [];
// Clubs de LaLiga et de Premier League cette saison : en coupe nationale, seuls leurs matchs sont affichés.
const top = new Map<number, Set<number>>();
for (const lg of SHOWN_LEAGUES) {
  const fx = await fixtures(lg, season, true).catch((e) => { if (!DOMESTIC_CUPS[lg] && !EXTRA_LEAGUES.has(lg)) throw e; console.log(`calendrier ${lg} non relue`, String(e).slice(0, 100)); return undefined; });
  if (!fx) continue;
  if (Object.values(DOMESTIC_CUPS).includes(lg)) top.set(lg, new Set(fx.matches.flatMap((f) => [f.home.id, f.away.id])));
  for (const f of fx.matches) {
    const t = Date.parse(f.date);
    if (f.cancelled || !(t > from && t < to) || !shown(f, DOMESTIC_CUPS[lg] ? top.get(DOMESTIC_CUPS[lg]) ?? new Set() : undefined)) continue;
    const day = f.date.slice(0, 10);
    const od = odds.get(`${f.home.id}|${f.away.id}|${day}`) ?? odds.get(`${f.home.id}|${f.away.id}|${new Date(t - 864e5).toISOString().slice(0, 10)}`) ?? odds.get(`${f.home.id}|${f.away.id}|${new Date(t + 864e5).toISOString().slice(0, 10)}`);
    list.push({
      id: f.id, lg, league: LEAGUES.find((l) => l.id === lg)!.name, round: f.round, start: f.date, home: f.home, away: f.away,
      state: f.finished ? 'post' : t < now ? 'in' : 'pre', score: f.score, odds: od,
    });
  }
}
// 20 matchs au plus par jour (heure de Paris). La Ligue des Champions et les matchs ajoutés à la demande passent toujours ; les matchs
// de championnat complètent jusqu'à 20, les plus suivis d'abord : on écarte les affiches entre petites équipes.
const MAX_DAY = 20;
// Attrait de chaque club (identifiant FotMob) : 3 les géants, 2 les clubs très suivis, 1 les autres.
const POP: Record<number, number> = {
  9847: 3, 8633: 3, 8634: 3, 9823: 3, 8456: 3, 8650: 3, 9825: 3, 8455: 3, 10260: 3, 9885: 3, 8636: 3, 8564: 3,
  9906: 2, 8586: 2, 10261: 2, 9789: 2, 8592: 2, 9875: 2, 8686: 2, 9748: 2, 9829: 2, 10252: 2, 8524: 2, 8639: 2, 10171: 2,
  8302: 2, 8315: 2, 8560: 2, 10205: 2, 8588: 2, 9831: 2, 9773: 2, 9768: 2, 8637: 2, 8695: 2, 8640: 2, 10235: 2,
  178475: 2, 10269: 2, 9851: 2, 8543: 2, 8178: 2, 9810: 2, 10189: 2, 9790: 2,
};
// À attrait égal : Ligue 1, Premier League, LaLiga, Serie A puis Bundesliga.
const LG_W: Record<number, number> = { 53: 0.4, 47: 0.35, 87: 0.3, 55: 0.25, 54: 0.2 };
const pop = (id: number) => POP[id] ?? 1;
const hype = (m: SlateFoot) => pop(m.home.id) + pop(m.away.id) + (pop(m.home.id) >= 2 && pop(m.away.id) >= 2 ? 1 : 0) + (LG_W[m.lg] ?? 0);
const parisDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(iso));
const days = new Map<string, SlateFoot[]>();
for (const m of list) days.set(parisDay(m.start), [...(days.get(parisDay(m.start)) ?? []), m]);
const kept: SlateFoot[] = [];
let dropped = 0;
for (const [, ms] of days) {
  const always = (m: SlateFoot) => m.lg === 42 || EXTRA_MATCHES.has(m.id);
  const ucl = ms.filter(always);
  const rest = ms.filter((m) => !always(m)).sort((a, b) => hype(b) - hype(a) || a.start.localeCompare(b.start));
  const room = Math.max(0, MAX_DAY - ucl.length);
  kept.push(...ucl, ...rest.slice(0, room));
  dropped += Math.max(0, rest.length - room);
}
kept.sort((a, b) => a.start.localeCompare(b.start));
// Secours : cotes Flashscore (moyenne des bookmakers, comme la colonne « Avg » de football-data) pour les matchs à venir
// sans cote football-data. football-data ne publie les cotes du week-end que le vendredi après-midi et celles du milieu
// de semaine le mardi : sans ce secours, les simulations faites avant restaient sans marché.
const missing = kept.filter((m) => m.state === 'pre' && !m.odds);
if (missing.length) {
  try {
    const api = oddsApi();
    let got = 0;
    for (let i = 0; i < missing.length; i += 40) {
      const group = missing.slice(i, i + 40);
      const r = await api(new Request('https://razzia.me/api/cotes', { method: 'POST', body: JSON.stringify({ sport: 'foot', matches: group.map((m) => ({ id: m.id, home: m.home.name, away: m.away.name, start: m.start, state: 'pre' })) }) }));
      const d = (await r.json()) as { games?: OddsGame[] };
      for (const g of d.games ?? []) {
        const m = group.find((x) => x.id === g.id);
        const books = g.books.filter((b) => b.phase === 'prematch');
        const wins = books.map((b) => mainLine(b.markets, 'win')).filter((w): w is MarketPrice => !!(w?.home && w.draw && w.away));
        if (!m || !wins.length) continue;
        const tots = books.map((b) => b.markets.find((x) => x.kind === 'total' && x.line === 2.5 && x.over && x.under)).filter((x): x is MarketPrice => !!x);
        const avg = (xs: MarketPrice[], k: 'home' | 'draw' | 'away' | 'over' | 'under') => +(xs.reduce((t, x) => t + x[k]!, 0) / xs.length).toFixed(3);
        m.odds = { h: avg(wins, 'home'), d: avg(wins, 'draw'), a: avg(wins, 'away'), ...(tots.length ? { over25: avg(tots, 'over'), under25: avg(tots, 'under') } : {}), src: 'flashscore' };
        got++;
      }
    }
    console.log(`cotes Flashscore (secours) : ${got} matchs sur ${missing.length} sans cote football-data`);
  } catch (e) { console.log('cotes Flashscore indisponibles', String(e).slice(0, 100)); }
}
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), matches: kept }));
console.log(`programme foot : ${kept.length} matchs (${kept.filter((x) => x.odds).length} avec cotes), ${dropped} petits matchs écartés (plus de ${MAX_DAY} par jour)`);
