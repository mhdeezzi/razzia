// POST /api/scores {matches:[{id, lg, home, away, start}]} -> {scores: {id: {state, score, minute, src, confirmed}}}
// Scores foot croisés Flashscore + ESPN (src/foot/scores.ts). Fichier regroupé dans api/scores.js.
import { ScoreSources, type ScoreTarget } from './scores.ts';

const sources = new ScoreSources();
const headers = { 'Cache-Control': 'no-store' };
const valid = (m: any): m is ScoreTarget => m && /^\d{4,12}$/.test(String(m.id)) && Number.isInteger(m.lg) && typeof m.home === 'string' && typeof m.away === 'string' && m.home.length < 80 && m.away.length < 80 && Number.isFinite(Date.parse(m.start));

export async function POST(request: Request): Promise<Response> {
  const text = await request.text();
  if (text.length > 30_000) return Response.json({ error: 'Demande trop volumineuse' }, { status: 413, headers });
  let body: any;
  try { body = JSON.parse(text); } catch { return Response.json({ error: 'JSON invalide' }, { status: 400, headers }); }
  const matches = body?.matches;
  if (!Array.isArray(matches) || matches.length > 80 || !matches.every(valid)) return Response.json({ error: 'Jusqu’à 80 matchs {id, lg, home, away, start}' }, { status: 400, headers });
  const { scores, errors } = await sources.scores(matches.map((m: ScoreTarget) => ({ id: String(m.id), lg: m.lg, home: m.home, away: m.away, start: m.start })));
  return Response.json({ at: new Date().toISOString(), scores, errors }, { headers });
}
