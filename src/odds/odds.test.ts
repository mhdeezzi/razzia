import test from 'node:test';
import assert from 'node:assert/strict';
import { Flashscore } from '../live/flashscore.ts';
import { readOdds, type OddsQuote, type OddsSnapshot } from '../live/flashscore-odds.ts';
import { flashscoreBooks, withReference, type OddsGame, type OddsTarget } from './prices.ts';
import { FlashscoreOddsProvider } from './flashscore-provider.ts';
import { TheOddsProvider } from './the-odds-provider.ts';
import { oddsApi } from './api.ts';
import { currentBook, footMarket, nbaMarket, tennisMarket, withNbaPrices, withTennisPrices, withFootPrices, withinPriceHorizon } from '../../web/src/oddsdata.ts';
import type { Game } from '../../web/src/data.ts';

const NOW = Date.now(), at = new Date(NOW).toISOString(), start = new Date(NOW + 3600_000).toISOString();
const target: OddsTarget = { id: 'primary1', home: 'BOS', away: 'MIA', start, state: 'pre' };
const q = (side: 'home' | 'away' | 'draw', overrides: Partial<OddsQuote> = {}): OddsQuote => ({ kind: 'bookmaker', label: 'Cote', phase: 'prematch', bookmakerId: 16, bookmakerName: 'bet365', market: 'HOME_AWAY', scope: 'FULL_TIME_OVER_TIME', outcome: side, side, participantId: side, handicap: null, odds: side === 'home' ? 2 : 1.8, openingOdds: null, previousOdds: null, rawValue: '2.0', active: true, status: 'active', fetchedAt: at, ageSeconds: 0, feedKey: 'prematch', ...overrides });
const snap = (quotes: OddsQuote[]): OddsSnapshot => ({ source: 'flashscore', label: 'Cote', quotes, feeds: {}, errors: {}, complete: true, liveRequested: false, liveMarkets: 0, liveReads: 0, retryAfterMs: 0 });
const game = (quotes = [q('home'), q('away')], sport: OddsGame['sport'] = 'nba') => withReference({ ...target, sport, books: flashscoreBooks(snap(quotes), sport, false, NOW) }, NOW);
const spread = (side: 'home' | 'away', line: string, odds = 1.9, extra: Partial<OddsQuote> = {}) => q(side, { market: 'ASIAN_HANDICAP', handicap: { value: line, type: 'UNKNOWN' }, odds, ...extra });

function fixture() {
  const state = { now: NOW, calls: 0, comparisons: 0, fail: false, boardState: '1', price: '2.10' };
  const client = new Flashscore({ now: () => state.now, ttlMs: 0, fetch: async (url) => {
    const u = new URL(String(url)); state.calls++;
    if (state.fail) return new Response('', { status: 403 });
    if (u.hostname === 'www.flashscore.com') return new Response('window.environment = {"config":{"app":{"feed_sign":"test"}}};');
    if (u.hostname.endsWith('flashscore.ninja')) {
      assert.match(u.pathname, /\/f_/); // aucune lecture de stats/chronologie pour actualiser une cote
      return new Response(`ZA÷USA: NBA¬~AA÷test0001¬AB÷${state.boardState}¬AE÷Boston Celtics¬AF÷Miami Heat¬JA÷home0001¬JB÷away0001¬AD÷${Math.floor(Date.parse(start) / 1000)}¬~`);
    }
    if (u.searchParams.get('_hash') === 'oce') {
      state.comparisons++;
      return Response.json({ data: { findOddsByEventId: { eventId: 'test0001', settings: { bookmakers: [{ bookmaker: { id: 16, name: 'bet365' } }] }, odds: [{ bookmakerId: 16, bettingType: 'HOME_AWAY', bettingScope: 'FULL_TIME_OVER_TIME', odds: [{ eventParticipantId: 'home0001', value: state.price, active: true }, { eventParticipantId: 'away0001', value: '1.80', active: true }] }] } } });
    }
    return Response.json({ data: { getLiveOddsBettingTypeMenu: { items: [] } } });
  } });
  return { state, client, provider: new FlashscoreOddsProvider({ client, now: () => state.now }) };
}
const post = (matches: OddsTarget[] = [target], sport = 'nba') => new Request('https://razzia.me/api/cotes', { method: 'POST', body: JSON.stringify({ sport, matches }) });
const baseData = (updated = at) => [{ id: 'legacy1', home_team: 'Boston Celtics', away_team: 'Miami Heat', commence_time: start, bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', last_update: updated, markets: [{ key: 'h2h', last_update: updated, outcomes: [{ name: 'Boston Celtics', price: 2.2 }, { name: 'Miami Heat', price: 1.7 }] }] }] }];

function futureFixture(sport: 'nba' | 'foot' | 'tennis' = 'nba', targetDay = 3, nativeDays = [targetDay]) {
  const future = new Date((Math.floor(NOW / 86_400_000) + targetDay) * 86_400_000 + 12 * 3600_000).toISOString();
  const state = { now: NOW, published: true, days: [] as number[], comparisons: 0, failedDays: new Set<number>() };
  const names = sport === 'nba' ? ['Boston Celtics', 'Miami Heat'] : sport === 'tennis' ? ['Sinner J.', 'Alcaraz C.'] : ['Paris SG', 'Nantes'];
  const client = new Flashscore({ now: () => state.now, ttlMs: 0, fetch: async (url) => {
    const u = new URL(String(url));
    if (u.hostname === 'www.flashscore.com') return new Response('window.environment = {"config":{"app":{"feed_sign":"test"}}};');
    if (u.hostname.endsWith('flashscore.ninja')) {
      const m = u.pathname.match(/\/f_\d_(\d)_3_en_1/);
      assert.ok(m, 'Une lecture de cotes futures ne demande pas les statistiques du match');
      const day = Number(m[1]); state.days.push(day);
      if (state.failedDays.has(day)) return new Response('', { status: 500 });
      return new Response(nativeDays.includes(day) ? `ZA÷${sport === 'nba' ? 'USA: NBA' : 'Test'}¬~AA÷future01¬AB÷1¬AE÷${names[0]}¬AF÷${names[1]}¬JA÷home0001¬JB÷away0001¬AD÷${Date.parse(future) / 1000}¬~` : 'A1÷version¬~');
    }
    assert.equal(u.searchParams.get('_hash'), 'oce'); state.comparisons++;
    return Response.json({ data: { findOddsByEventId: { eventId: 'future01', settings: { bookmakers: [{ bookmaker: { id: 16, name: 'bet365' } }] }, odds: state.published ? [{ bookmakerId: 16, bettingType: sport === 'foot' ? 'HOME_DRAW_AWAY' : 'HOME_AWAY', bettingScope: sport === 'nba' ? 'FULL_TIME_OVER_TIME' : 'FULL_TIME', odds: [{ eventParticipantId: 'home0001', value: '2.10', active: true }, ...(sport === 'foot' ? [{ eventParticipantId: null, value: '3.50', active: true }] : []), { eventParticipantId: 'away0001', value: '1.80', active: true }] }] : [] } } });
  } });
  const wanted = { ...target, start: future, ...(sport === 'tennis' ? { home: 'Jannik Sinner', away: 'Carlos Alcaraz' } : sport === 'foot' ? { home: 'Paris Saint-Germain', away: 'Nantes' } : {}) };
  const provider = new FlashscoreOddsProvider({ client, now: () => state.now });
  const api = oddsApi({ flashscore: provider, existing: new TheOddsProvider({ key: '' }), now: () => state.now });
  return { state, provider, wanted, api, client };
}

test('un marché exige deux côtés actifs du même bookmaker et de la même période', () => {
  assert.equal(game().books.length, 1);
  for (const quotes of [[q('home')], [q('home'), q('away', { bookmakerId: 5 })], [q('home'), q('away', { scope: 'FIRST_HALF' })], [q('home'), q('away', { status: 'suspended' })], [q('home'), q('away'), q('away')]]) assert.equal(game(quotes).books.length, 0);
});
test('âge du cache source : une relecture récente ne rajeunit pas la cote', () => {
  const g = game([q('home', { ageSeconds: 300 }), q('away', { ageSeconds: 300 })]);
  assert.equal(Date.parse(g.books[0].updated), NOW - 300_000);
  assert.equal(game([q('home', { ageSeconds: 10_801 }), q('away', { ageSeconds: 10_801 })]).books.length, 0);
  assert.equal(game([q('home', { phase: 'live', ageSeconds: 31 }), q('away', { phase: 'live', ageSeconds: 31 })]).books.length, 0);
  assert.equal(game([q('home', { status: 'stale' }), q('away', { status: 'stale' })]).books.length, 0);
});
test('handicap : côtés opposés à la même ligne, inversion vérifiée, total inchangé', () => {
  const quotes = [q('home'), q('away'), spread('home', '-3.5'), spread('away', '3.5'), spread('home', '-4.5', 2.1), spread('away', '4.5', 1.7)];
  const b = flashscoreBooks(snap(quotes), 'nba', true, NOW)[0];
  assert.deepEqual(b.spread, { point: 3.5, home: 1.9, away: 1.9 });
  assert.equal(b.home, 1.8); assert.equal(b.away, 2);
  assert.equal(b.markets.filter((m) => m.kind === 'spread').length, 2);
  const unmatched = game([q('home'), q('away'), spread('home', '-3.5'), spread('away', '4.5')]);
  assert.equal(unmatched.books[0].spread, undefined);
});
test('NBA : prolongation requise ; un marché de temps réglementaire reste distinct', () => {
  assert.equal(game([q('home', { scope: 'FULL_TIME' }), q('away', { scope: 'FULL_TIME' })]).books.length, 0);
  assert.equal(game().books[0].markets[0].scope, 'FULL_TIME_OVER_TIME');
});
test('tennis : ne confond pas handicap en jeux et en sets, ni match et premier set', () => {
  const quotes = [q('home', { scope: 'FULL_TIME' }), q('away', { scope: 'FULL_TIME' }), ...(['SETS', 'GAMES'] as const).flatMap((type) => [spread('home', '-1.5', 1.8, { scope: 'FULL_TIME', handicap: { value: '-1.5', type } }), spread('away', '1.5', 2, { scope: 'FULL_TIME', handicap: { value: '1.5', type } })])];
  const b = game(quotes, 'tennis').books[0];
  assert.equal(b.markets.filter((m) => m.kind === 'sets').length, 1);
  assert.equal(b.markets.filter((m) => m.kind === 'games').length, 1);
  assert.deepEqual(tennisMarket(game(quotes, 'tennis'))?.sets, [{ line: -1.5, home: 1.8, away: 2 }]);
});
test('foot : les trois issues sont requises et le total 2,5 est séparé des autres lignes', () => {
  const quotes = [q('home'), q('away'), q('draw', { odds: 3.2 })].map((p) => ({ ...p, market: 'HOME_DRAW_AWAY', scope: 'FULL_TIME' }));
  assert.equal(game(quotes.slice(0, 2), 'foot').books.length, 0);
  const o = footMarket(game(quotes, 'foot'));
  assert.equal(o?.d, 3.2); assert.equal(o?.over25, undefined);
});
test('sélection : source la plus récente, sans prétendre qu’Unibet global est français', () => {
  const g = game([q('home', { bookmakerName: 'Unibet' }), q('away', { bookmakerName: 'Unibet' }), q('home', { bookmakerId: 5, bookmakerName: 'Pinnacle', ageSeconds: 10 }), q('away', { bookmakerId: 5, bookmakerName: 'Pinnacle', ageSeconds: 10 })]);
  assert.equal(g.selected, 'flashscore:16:prematch');
  assert.equal(g.books.find((b) => b.key === g.selected)?.french, false);
  assert.ok(g.ref);
});
test('régression capture Indiana : Betclic.fr 1,59/2,17 remplace William Hill 1,67/2,20', () => {
  const quotes = [q('home', { bookmakerId: 15, bookmakerName: 'William Hill', odds: 1.67 }), q('away', { bookmakerId: 15, bookmakerName: 'William Hill', odds: 2.2 }), q('home', { bookmakerId: 141, bookmakerName: 'Betclic.fr', odds: 1.59, ageSeconds: 30 }), q('away', { bookmakerId: 141, bookmakerName: 'Betclic.fr', odds: 2.17, ageSeconds: 30 })];
  const g = withReference({ ...target, sport: 'nba', books: flashscoreBooks({ ...snap(quotes), projectId: 16, countryCode: 'FR' }, 'nba', false, NOW) }, NOW);
  assert.equal(g.selected, 'flashscore:141:prematch');
  assert.deepEqual(g.selection, { preferred: 'betclic_fr', bookmaker: 'betclic_fr', source: 'flashscore', reason: 'preferred' });
  const b = currentBook(g, at, NOW)!;
  assert.equal(b.home, 1.59); assert.equal(b.away, 2.17); assert.equal(b.countryCode, 'FR');
  assert.equal(b.projectId, 16); assert.ok(b.french);
});
test('même référence Betclic : Flashscore prioritaire sur l’autre service, même si ses dates diffèrent', () => {
  const quotes = [q('home', { bookmakerId: 141, bookmakerName: 'Betclic.fr', odds: 1.59, ageSeconds: 20 }), q('away', { bookmakerId: 141, bookmakerName: 'Betclic.fr', odds: 2.17, ageSeconds: 20 })];
  const b = flashscoreBooks({ ...snap(quotes), countryCode: 'FR', projectId: 16 }, 'nba', false, NOW)[0];
  const old = { ...game().books[0], key: 'betclic_fr', title: 'Betclic (FR)', french: true, source: 'the-odds-api' as const };
  const g = withReference({ ...target, sport: 'nba', books: [old, b] }, NOW);
  assert.equal(g.selected, b.key); assert.equal(g.selection?.reason, 'preferred');
  const fallback = withReference({ ...g, books: [old] }, NOW);
  assert.equal(fallback.selected, 'betclic_fr'); assert.equal(fallback.selection?.source, 'the-odds-api');
});
test('référence configurable et provenance française de Winamax, sans fusion des versions internationales', () => {
  const quotes = [q('home', { bookmakerId: 141, bookmakerName: 'Betclic.fr' }), q('away', { bookmakerId: 141, bookmakerName: 'Betclic.fr' }), q('home', { bookmakerId: 264, bookmakerName: 'Winamax' }), q('away', { bookmakerId: 264, bookmakerName: 'Winamax' })];
  const books = flashscoreBooks({ ...snap(quotes), countryCode: 'FR', projectId: 16 }, 'nba', false, NOW);
  const g = withReference({ ...target, sport: 'nba', books }, NOW, 'winamax_fr');
  assert.equal(g.selected, 'flashscore:264:prematch'); assert.equal(g.selection?.bookmaker, 'winamax_fr');
  const international = game();
  assert.equal(international.selection?.reason, 'fallback');
  assert.equal(international.books[0].french, false);
});
test('fiches : cotes live, retirées, trop anciennes ou antérieures à la cote existante rejetées', () => {
  const g = game();
  assert.ok(currentBook(g));
  assert.equal(currentBook(g, new Date(NOW + 1000).toISOString()), undefined);
  assert.equal(currentBook({ ...g, state: 'in' }), undefined);
  assert.equal(currentBook({ ...g, selected: undefined }), undefined);
  assert.equal(currentBook(g, undefined, NOW + 10_801_000), undefined);
});
test('conversion NBA décimale/américaine sans confusion, ni relance/changement des probabilités', () => {
  const g = game([q('home', { odds: 2.5 }), q('away', { odds: 1.5 })]);
  assert.equal(nbaMarket(g)?.mlHome, 150); assert.equal(nbaMarket(g)?.mlAway, -200);
  const original = { ...target, home: { tri: 'BOS' }, away: { tri: 'MIA' }, odds: { provider: 'ESPN', mlHome: 100, mlAway: -110 } } as Game;
  assert.equal(withNbaPrices(original).odds, original.odds);
  assert.equal(withNbaPrices(original, g).odds?.provider, 'bet365 · Flashscore');
  const t = { ...target, pHome: 0.62, market: { pHome: 0.64, odds: { ml: [2, 1.8] as [number, number] } }, sim: { n: 25000 }, home: { name: 'A' }, away: { name: 'B' } };
  const tr = withTennisPrices(t, game([q('home', { scope: 'FULL_TIME' }), q('away', { scope: 'FULL_TIME' })], 'tennis'));
  assert.equal(tr.pHome, t.pHome); assert.equal(tr.sim, t.sim); assert.equal(tr.market.pHome, t.market.pHome);
  const f = { ...target, final: { h: 0.6, d: 0.25, a: 0.15 }, market: { odds: { h: 2, d: 3, a: 4 }, src: 'pinnacle' } };
  assert.equal(withFootPrices(f).final, f.final);
});
test('fournisseur rapide : un seul appel de cotes partagé, avant-match coté rafraîchi après une minute', async () => {
  const { state, provider } = fixture();
  const [a, b] = await Promise.all([provider.read('nba', [target]), provider.read('nba', [target])]);
  assert.equal(state.comparisons, 1); assert.equal(a[0].books[0].home, 2.1); assert.equal(b[0].sourceId, 'test0001');
  state.now += 59_999; state.price = '2.60';
  assert.equal((await provider.read('nba', [target]))[0].books[0].home, 2.1);
  state.now += 2;
  assert.equal((await provider.read('nba', [target]))[0].books[0].home, 2.6);
  assert.equal(state.comparisons, 2);
});
test('Flashscore en pause : les dernières cotes d’avant-match restent servies', async () => {
  const { state, provider } = fixture();
  assert.equal((await provider.read('nba', [target]))[0].books[0].home, 2.1);
  state.now += 60_001; state.price = '';
  assert.equal((await provider.read('nba', [target]))[0].books[0].home, 2.1);
});
test('source : inversion des équipes et rencontre d’un autre jour exclue', async () => {
  const { provider } = fixture();
  const a = await provider.read('nba', [{ ...target, home: 'MIA', away: 'BOS' }]);
  assert.equal(a[0].books[0].home, 1.8);
  const b = await provider.read('nba', [{ ...target, start: new Date(NOW + 3 * 86400_000).toISOString() }]);
  assert.equal(b[0].books.length, 0);
});
for (const sport of ['nba', 'foot', 'tennis'] as const) test(`${sport} : cote à J+3 absente des anciens fournisseurs, récupérée sur le bon tableau Flashscore`, async () => {
  const { wanted, api, state } = futureFixture(sport);
  assert.ok(withinPriceHorizon(wanted, NOW));
  const response = await api(post([wanted], sport));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.games[0].sourceId, 'future01');
  assert.equal(data.games[0].books[0].home, 2.1);
  assert.ok(data.games[0].selected);
  assert.deepEqual([...new Set(state.days)].sort(), [0, 2, 3, 4]);
});
test('horizon : J+7 reste coté, le jour suivant et les matchs terminés sont exclus', async () => {
  const { wanted, provider } = futureFixture('nba', 7);
  assert.ok(withinPriceHorizon(wanted, NOW));
  assert.equal((await provider.read('nba', [wanted]))[0].books[0].home, 2.1);
  assert.equal(withinPriceHorizon({ ...wanted, start: new Date(Date.parse(wanted.start) + 86_400_000).toISOString() }, NOW), false);
  assert.equal(withinPriceHorizon({ ...wanted, state: 'post' }, NOW), false);
});
test('nouvelle publication : cote future trouvée au passage suivant, sans attendre le cache du calendrier', async () => {
  const { wanted, provider, state } = futureFixture(); state.published = false;
  assert.equal((await provider.read('nba', [wanted]))[0].books.length, 0);
  const calendarCalls = state.days.filter((d) => d > 0).length;
  state.now += 5001; state.published = true;
  assert.equal((await provider.read('nba', [wanted]))[0].books[0].home, 2.1);
  assert.equal(state.comparisons, 2);
  assert.equal(state.days.filter((d) => d > 0).length, calendarCalls);
});
test('dates voisines : même identifiant dédupliqué et tournoi publié sur le jour adjacent reconnu', async () => {
  const { provider, wanted, state } = futureFixture('tennis', 3, [2, 4]);
  const data = await provider.read('tennis', [wanted]);
  assert.equal(data[0].sourceId, 'future01'); assert.equal(data[0].books.length, 1); assert.equal(state.comparisons, 1);
});
test('panne d’un jour futur : les autres jours restent utilisables et un calendrier manquant est signalé', async () => {
  const { provider, wanted, state } = futureFixture(); state.failedDays.add(2);
  assert.equal((await provider.read('nba', [wanted]))[0].books.length, 1);
  const unavailable = futureFixture(); unavailable.state.failedDays.add(3);
  const data = await unavailable.provider.read('nba', [unavailable.wanted]);
  assert.equal(data[0].books.length, 0); assert.ok(data[0].errors?.calendar);
});
test('API : accès direct à un identifiant Flashscore futur sans le confondre avec un 404 du jour', async () => {
  const { api } = futureFixture();
  const response = await api(new Request('https://razzia.me/api/cotes?sport=nba&id=future01'));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).games[0].books[0].home, 2.1);
});
test('jour de calendrier invalide rejeté avant toute requête', async () => {
  const { client, state } = futureFixture();
  for (const day of [-2, 8, 1.5, NaN]) await assert.rejects(client.board('nba', day), /Jour Flashscore/);
  assert.equal(state.days.length, 0);
});
test('état du match : pas de retour du live au pré-match, ni cote après la fin', async () => {
  const { provider, state } = fixture();
  const a = await provider.read('nba', [{ ...target, state: 'in' }]);
  assert.equal(a[0].state, 'in'); assert.equal(a[0].books.length, 0); assert.equal(state.comparisons, 0);
  state.boardState = '3';
  const b = await provider.read('nba', [target]);
  assert.equal(b[0].state, 'post'); assert.equal(b[0].books.length, 0); assert.equal(state.comparisons, 0);
});
test('The Odds API : crédits préservés pendant dix minutes et requêtes simultanées regroupées', async () => {
  let calls = 0, now = NOW;
  const provider = new TheOddsProvider({ key: 'fixture', now: () => now, fetch: async () => { calls++; await new Promise((r) => setImmediate(r)); return Response.json(baseData(), { headers: { 'x-requests-remaining': '123' } }); } });
  const [a] = await Promise.all([provider.read(), provider.read()]);
  assert.equal(calls, 1); assert.equal(a.creditsLeft, 123);
  now += 599_999; await provider.read(); assert.equal(calls, 1);
  now++; await provider.read(); assert.equal(calls, 2);
});
test('The Odds API : Retry-After est respecté, sans multiplier les appels payants', async () => {
  let calls = 0, now = NOW;
  const provider = new TheOddsProvider({ key: 'fixture', now: () => now, fetch: async () => { calls++; return new Response('', { status: 429, headers: { 'Retry-After': '120' } }); } });
  assert.ok((await provider.read()).error);
  now += 119_999; await provider.read(); assert.equal(calls, 1);
  now++; await provider.read(); assert.equal(calls, 2);
});
test('cache CDN payant indépendant : dix minutes, sans appeler Flashscore', async () => {
  const { provider, state } = fixture();
  const existing = new TheOddsProvider({ key: 'fixture', now: () => NOW, fetch: async () => Response.json(baseData()) });
  const api = oddsApi({ flashscore: provider, existing });
  const r = await api(new Request('https://razzia.me/api/cotes?provider=the-odds-api'));
  assert.equal(r.headers.get('cache-control'), 'public, s-maxage=600');
  assert.equal((await r.json()).games.length, 1);
  assert.equal(state.calls, 0);
});
test('Vercel : secours via la variante CDN publique, sans transmettre la clé payante', async () => {
  const previousFetch = globalThis.fetch, previousVercel = process.env.VERCEL, previousKey = process.env.ODDS_API_KEY;
  const { provider, state } = fixture();
  const value = await new TheOddsProvider({ key: 'fixture', now: () => NOW, fetch: async () => Response.json(baseData()) }).read();
  let calls = 0;
  try {
    process.env.VERCEL = '1'; process.env.ODDS_API_KEY = 'private-fixture';
    globalThis.fetch = async (url, init) => {
      calls++; assert.equal(String(url), 'https://razzia.me/api/cotes?provider=the-odds-api');
      assert.equal(new Headers(init?.headers).get('authorization'), null);
      return Response.json(value);
    };
    const api = oddsApi({ flashscore: provider, now: () => NOW });
    const ok = await api(post());
    assert.equal(ok.status, 200); assert.equal((await ok.json()).games[0].books.length, 1); assert.equal(calls, 0);
    state.fail = true;
    const r = await api(post());
    assert.equal(r.status, 200); assert.equal((await r.json()).games[0].selected, 'pinnacle'); assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousVercel == null) delete process.env.VERCEL; else process.env.VERCEL = previousVercel;
    if (previousKey == null) delete process.env.ODDS_API_KEY; else process.env.ODDS_API_KEY = previousKey;
  }
});
test('API : Flashscore d’abord, The Odds API seulement pour le match que Flashscore ne cote pas', async () => {
  const { provider } = fixture();
  let paid = 0;
  const other = { id: 'legacy2', home_team: 'Los Angeles Lakers', away_team: 'Denver Nuggets', commence_time: start, bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', last_update: at, markets: [{ key: 'h2h', last_update: at, outcomes: [{ name: 'Los Angeles Lakers', price: 1.9 }, { name: 'Denver Nuggets', price: 1.95 }] }] }] };
  const existing = new TheOddsProvider({ key: 'fixture', now: () => NOW, fetch: async () => { paid++; return Response.json([...baseData(), other]); } });
  const api = oddsApi({ flashscore: provider, existing, now: () => NOW });
  const r = await api(post()); const data = await r.json();
  assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(data.games[0].books.length, 1); assert.equal(data.games[0].selected, 'flashscore:16:prematch');
  assert.equal(data.games[0].ref, undefined); assert.equal(paid, 0); assert.equal(data.creditsLeft, undefined);
  const both = await (await api(post([target, { id: 'other1', home: 'LAL', away: 'DEN', start, state: 'pre' }]))).json();
  assert.equal(paid, 1);
  assert.equal(both.games[0].selected, 'flashscore:16:prematch'); assert.equal(both.games[0].books.length, 1);
  assert.equal(both.games[1].selected, 'pinnacle'); assert.equal(both.games[1].books.length, 1);
  const withoutKey = oddsApi({ flashscore: provider, existing: new TheOddsProvider({ key: '' }), now: () => NOW });
  assert.equal((await withoutKey(post())).status, 200);
});
test('API : panne Flashscore, le fournisseur actuel continue ; panne totale signalée', async () => {
  const { provider, state } = fixture(); state.fail = true;
  const existing = new TheOddsProvider({ key: 'fixture', now: () => NOW, fetch: async () => Response.json(baseData()) });
  const data = await (await oddsApi({ flashscore: provider, existing, now: () => NOW })(post())).json();
  assert.equal(data.games[0].selected, 'pinnacle'); assert.ok(data.errors.flashscore);
  const r = await oddsApi({ flashscore: provider, existing: new TheOddsProvider({ key: '' }), now: () => NOW })(post());
  assert.equal(r.status, 503);
});
test('API : la raison exacte de la panne Flashscore est donnée, pause comprise', async () => {
  const reason = async (fetcher: () => Promise<Response>, reads = 1) => {
    const client = new Flashscore({ fetch: fetcher as typeof fetch, now: () => NOW });
    const api = oddsApi({ flashscore: new FlashscoreOddsProvider({ client, now: () => NOW }), existing: new TheOddsProvider({ key: '' }), now: () => NOW });
    let out = '';
    for (let i = 0; i < reads; i++) out = (await (await api(post())).json()).errors.flashscore;
    return out;
  };
  const http = (status: number) => async () => new Response('', { status });
  assert.match(await reason(http(429)), /^Cotes Flashscore indisponibles : trop de demandes.*HTTP 429/);
  assert.match(await reason(http(403)), /accès refusé.*HTTP 403/);
  assert.match(await reason(http(403), 2), /accès refusé.*HTTP 403/);
  assert.match(await reason(http(503)), /panne du côté de Flashscore.*HTTP 503/);
  assert.match(await reason(async () => { throw new DOMException('x', 'TimeoutError'); }), /pas de réponse de Flashscore/);
  assert.match(await reason(async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); }), /connexion à Flashscore impossible \(ECONNRESET\)/);
  assert.match(await reason(async () => new Response('<html></html>')), /Configuration publique Flashscore introuvable/);
});
test('référence : Pinnacle si présent, sinon moyenne sans marge d’au moins deux bookmakers', () => {
  const two = [q('home', { odds: 2.0 }), q('away', { odds: 1.8 }), q('home', { bookmakerId: 264, bookmakerName: 'Winamax', odds: 2.2 }), q('away', { bookmakerId: 264, bookmakerName: 'Winamax', odds: 1.7 })];
  const g = withReference({ ...target, sport: 'nba', books: flashscoreBooks(snap(two), 'nba', false, NOW) }, NOW);
  assert.equal(g.refSource, 'consensus'); assert.equal(g.refBooks, 2);
  const a = (1 / 2.0) / (1 / 2.0 + 1 / 1.8), b = (1 / 2.2) / (1 / 2.2 + 1 / 1.7);
  assert.ok(Math.abs(g.ref!.home - (a + b) / 2) < 1e-9);
  assert.equal(game().ref, undefined);
});
test('NBA : handicap et total absents du bookmaker retenu repris d’un autre bookmaker du match', () => {
  const quotes = [q('home', { bookmakerId: 141, bookmakerName: 'Betclic.fr' }), q('away', { bookmakerId: 141, bookmakerName: 'Betclic.fr' }), spread('home', '-4.5', 1.91), spread('away', '4.5', 1.89),
    q('home', { market: 'OVER_UNDER', handicap: { value: '221.5', type: 'UNKNOWN' }, outcome: 'over', odds: 1.87 }), q('away', { market: 'OVER_UNDER', handicap: { value: '221.5', type: 'UNKNOWN' }, outcome: 'under', odds: 1.93 })];
  const g = withReference({ ...target, sport: 'nba', books: flashscoreBooks({ ...snap(quotes), countryCode: 'FR', projectId: 16 }, 'nba', false, NOW) }, NOW);
  assert.match(String(g.selected), /:141:/);
  const o = nbaMarket(g)!;
  assert.equal(o.spreadHome, -4.5); assert.ok(o.spreadOddsHome != null && o.spreadOddsAway != null);
  assert.equal(o.mlHome, 100);
});
test('API : validation avant tout appel, limite des lots et identifiants répétés', async () => {
  const { state, provider } = fixture();
  const api = oddsApi({ flashscore: provider, existing: new TheOddsProvider({ key: '' }), now: () => NOW });
  assert.equal((await api(post([target, target]))).status, 400);
  assert.equal((await api(post([target], 'baseball'))).status, 400);
  assert.equal((await api(post([{ ...target, start: 'invalid' }]))).status, 400);
  assert.equal((await api(post(Array.from({ length: 41 }, (_, i) => ({ ...target, id: String(i) }))))).status, 400);
  assert.equal((await api(new Request('https://razzia.me/api/cotes?sport=foot'))).status, 400);
  assert.equal(state.calls, 0);
});
test('filtrage live : le collecteur complet reste intact, le comparateur ignore les marchés annexes', async () => {
  const match = { id: 'test0001', sport: 'nba' as const, league: '', start, state: 'in' as const, stage: '', home: 'H', away: 'A', fields: [], leagueFields: [], score: [0, 0] as [number, number] };
  const calls: string[] = [];
  const read = await readOdds(match, async (q) => {
    calls.push(q.market ?? q.hash);
    const data = q.hash === 'oce' ? { findOddsByEventId: { eventId: match.id, odds: [] } } : q.hash === 'lobtm' ? { getLiveOddsBettingTypeMenu: { items: ['HOME_AWAY', 'NEXT_GOAL'].map((bettingType) => ({ bettingType, bettingScope: 'FULL_TIME_OVER_TIME', types: ['LIVE'], bookmakerIds: [16], isActive: true })) } } : { findLiveOddsForBookmaker: { eventOddsOverview: null } };
    return { raw: JSON.stringify({ data }), fetchedAt: at, sourceDate: null, ageSeconds: 0 };
  }, { liveMarkets: ['HOME_AWAY'], liveScopes: ['FULL_TIME_OVER_TIME'] });
  assert.equal(read.liveMarkets, 1); assert.equal(calls.includes('NEXT_GOAL'), false);
});
