import { test } from 'node:test';
import assert from 'node:assert/strict';
import { espnRows, resolve, type Row } from './scores.ts';

const t = { id: '1', lg: 47, home: 'Manchester City', away: 'Chelsea', start: '2026-12-12T17:30:00Z' };
const row = (state: Row['state'], score: [number, number] | null, extra: Partial<Row> = {}): Row => ({ home: 'Manchester City', away: 'Chelsea', start: t.start, state, score, ...extra });

test('deux sources d’accord : score final confirmé', () => {
  assert.deepEqual(resolve(t, [row('post', [3, 3])], [row('post', [3, 3])]), { state: 'post', score: [3, 3], src: 'flashscore+espn', confirmed: true });
});
test('désaccord sur un match fini : ESPN, non confirmé', () => {
  const r = resolve(t, [row('post', [2, 1])], [row('post', [3, 3])]);
  assert.equal(r?.src, 'espn'); assert.deepEqual(r?.score, [3, 3]); assert.equal(r?.confirmed, undefined);
});
test('fini chez une source, en cours chez l’autre : fini', () => {
  assert.equal(resolve(t, [row('in', [2, 1])], [row('post', [3, 3])])?.state, 'post');
  assert.equal(resolve(t, [row('post', [3, 3])], [row('in', [2, 1])])?.state, 'post');
});
test('en cours : Flashscore d’abord, minute comprise', () => {
  const r = resolve(t, [row('in', [1, 0], { minute: "38'" })], [row('in', [0, 0], { minute: "37'" })]);
  assert.deepEqual(r, { state: 'in', score: [1, 0], minute: "38'", src: 'flashscore', confirmed: false });
});
test('jamais d’état à venir imposé, ni de match deviné', () => {
  assert.equal(resolve(t, [row('pre', null)], []), undefined);
  assert.equal(resolve(t, [], []), undefined);
  // Autre rencontre au même moment sans club commun : rien.
  assert.equal(resolve(t, [row('post', [1, 0], { home: 'Arsenal', away: 'Everton' })], []), undefined);
});
test('noms différents selon les sources : alias et un seul club reconnu au même coup d’envoi', () => {
  const k = { ...t, lg: 54, home: '1. FC Köln', away: 'RB Leipzig', start: '2026-12-12T14:30:00Z' };
  assert.deepEqual(resolve(k, [], [{ home: 'FC Cologne', away: 'RB Leipzig', start: k.start, state: 'post', score: [4, 1] }])?.score, [4, 1]);
  const r = { ...t, lg: 53, home: 'Rennes', away: 'Lille', start: '2026-11-08T14:00:00Z' };
  assert.equal(resolve(r, [], [{ home: 'Stade Rennais', away: 'Lille', start: r.start, state: 'post', score: [1, 1] }])?.state, 'post');
  // Un seul club reconnu mais deux rencontres possibles : on ne devine pas.
  const two: Row[] = [{ home: 'Xyz', away: 'Lille', start: r.start, state: 'post', score: [0, 0] }, { home: 'Abc', away: 'Lille', start: r.start, state: 'post', score: [2, 0] }];
  assert.equal(resolve({ ...r, home: 'Inconnu FC' }, [], two), undefined);
});

test('ESPN, match fini après prolongation ou tirs au but : marqué et (pas le score des 90 minutes)', () => {
  const ev = (name: string, h: string, a: string) => ({ date: '2026-12-17T20:00Z', status: { type: { name, state: 'post', completed: true } }, competitions: [{ competitors: [{ homeAway: 'home', score: h, team: { displayName: 'Cádiz' } }, { homeAway: 'away', score: a, team: { displayName: 'Sporting Gijón' } }] }] });
  const rows = espnRows({ events: [ev('STATUS_FINAL_AET', '2', '4'), ev('STATUS_FINAL_PEN', '1', '1'), ev('STATUS_FULL_TIME', '0', '1')] });
  assert.deepEqual(rows.map((r) => !!r.et), [true, true, false]);
  const tc = { id: '1', lg: 138, home: 'Cádiz', away: 'Sporting Gijón', start: '2026-12-17T20:00:00Z' };
  assert.equal(resolve(tc, [], [rows[0]])?.et, true);
  assert.equal(resolve(tc, [], [rows[2]])?.et, undefined);
});
