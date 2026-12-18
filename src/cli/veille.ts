// Robot de veille : toutes les 15 minutes, vérifie que rien ne manque sur le site (pages, programmes, cotes,
// simulations d'avant-match, scores, données, tâches GitHub). Un problème vu à deux passages de suite (au moins 10 min
// d'écart) est signalé dans une issue GitHub « Veille Razzia » avec une mention, donc une notification (e-mail et
// appli GitHub). Les problèmes réglés y sont notés ; l'issue est fermée quand tout est rentré dans l'ordre.
//
//   node src/cli/veille.ts <fichier d'état> [--dry]
//
// Variables : GH_TOKEN (issues), REPO, SITE, VEILLE_MENTION (compte à prévenir), TICK_KEY (santé, si réglée dans Vercel).
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const SITE = process.env.SITE ?? 'https://razzia.me';
const REPO = process.env.REPO ?? 'mhdeezzi/razzia';
const MENTION = process.env.VEILLE_MENTION ?? 'mhdeezzi';
const STATE = process.argv[2] ?? 'etat.json';
const DRY = process.argv.includes('--dry');
const MIN = 60_000, H = 3_600_000, now = Number(process.env.VEILLE_NOW ? Date.parse(process.env.VEILLE_NOW) : Date.now());
const TITLE = 'Veille Razzia';

interface Problem { key: string; msg: string }
interface State { problems: Record<string, { msg: string; first: string }>; alerted: string[]; issue?: number }
const problems = new Map<string, string>();
const add = (key: string, msg: string) => { if (!problems.has(key)) problems.set(key, msg); };
const seen: string[] = []; // ce qui a été contrôlé, pour le résumé

const paris = (t: number | string) => new Date(t).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (t: number) => (t < H ? `${Math.round(t / MIN)} min` : `${(t / H).toFixed(1).replace('.', ',')} h`);
async function call(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  try {
    const r = await fetch(path.startsWith('http') ? path : `${SITE}${path}`, { ...init, signal: AbortSignal.timeout(45_000) });
    const text = await r.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* page HTML */ }
    return { status: r.status, body };
  } catch (e) {
    return { status: 0, body: String((e as Error).message ?? e) };
  }
}
const post = (path: string, data: unknown) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
async function gh(path: string, init: RequestInit = {}) {
  if (!process.env.GH_TOKEN) return { status: 0, body: undefined as any };
  return call(`https://api.github.com/repos/${REPO}${path}`, { ...init, headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
}
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// 1. Pages et services du site.
const pages: Record<string, { status: number; body: any }> = {};
for (const [path, name] of [['/', 'Site'], ['/api/foot?slate=1', 'Programme foot'], ['/api/games?days=2', 'Programme NBA'], ['/api/tennis?slate=1', 'Programme tennis'], ['/api/sim?list=1', 'Liste des simulations NBA']] as const) {
  const r = await call(path);
  pages[path] = r;
  if (r.status !== 200) add(`site:${path}`, `${name} (${path}) ne répond pas : ${r.status || 'pas de réponse'}`);
}

// 2. Contrôle de santé existant : âge des données, bilans, calculs bloqués ou en échec.
{
  const r = await call(`/api/sim?sante=1${process.env.TICK_KEY ? `&key=${encodeURIComponent(process.env.TICK_KEY)}` : ''}`);
  if (r.status === 403) add('sante:cle', 'Contrôle de santé refusé : réglez le secret TICK_KEY du dépôt comme dans Vercel');
  else if (!r.body?.checks) add('sante:indisponible', `Contrôle de santé indisponible (${r.status || 'pas de réponse'})`);
  else for (const c of r.body.checks as Array<{ name: string; ok: boolean; detail: string }>) if (!c.ok) add(`sante:${c.name}`, `${c.name} : ${c.detail}`);
}

// Cotes : même lecture que le site (Flashscore, The Odds API en secours pour la NBA).
const errors = new Set<string>();
let credits: number | undefined;
async function priced(sport: 'foot' | 'nba' | 'tennis', targets: Array<{ id: string; home: string; away: string; start: string }>) {
  const ok = new Set<string>();
  for (const group of chunks(targets, 40)) {
    const r = await post('/api/cotes', { sport, matches: group.map((t) => ({ ...t, state: 'pre' })) });
    if (r.status !== 200 && r.status !== 503) { add(`cotes:${sport}:api`, `Service de cotes (${sport}) en erreur : ${r.status || 'pas de réponse'}`); continue; }
    for (const [k, v] of Object.entries(r.body?.errors ?? {})) errors.add(`${k} : ${v}`);
    if (Number.isFinite(r.body?.creditsLeft)) credits = Math.min(credits ?? Infinity, r.body.creditsLeft);
    for (const g of r.body?.games ?? []) if (g.selected) ok.add(String(g.id));
  }
  return ok;
}
const soon = (start: string) => { const t = Date.parse(start) - now; return t >= 5 * MIN && t <= 12 * H; };
const started = (start: string) => { const t = now - Date.parse(start); return t >= 3 * MIN && t <= 150 * MIN; };

// 3. Foot : cotes des matchs des 12 prochaines heures, simulation d'avant-match, score final.
{
  const d = pages['/api/foot?slate=1'].body;
  const matches: any[] = Array.isArray(d?.matches) ? d.matches : [];
  const sims = new Map<string, any>((Array.isArray(d?.sims) ? d.sims : []).map((s: any) => [String(s.id), s]));
  const name = (m: any) => `${m.home?.name} - ${m.away?.name}`;
  const next = matches.filter((m) => m.state !== 'post' && soon(m.start));
  const ok = await priced('foot', next.map((m) => ({ id: String(m.id), home: m.home.name, away: m.away.name, start: m.start })));
  seen.push(`foot : ${matches.length} matchs, ${next.length} à coter (${ok.size} cotés par le service)`);
  for (const m of next) if (!ok.has(String(m.id)) && !m.odds) add(`foot:cote:${m.id}`, `Foot : pas de cote pour ${name(m)} (${paris(m.start)})`);
  for (const m of matches.filter((m) => started(m.start))) {
    const s = sims.get(String(m.id)), t = Date.parse(m.start);
    if (!s) add(`foot:sim:${m.id}`, `Foot : ${name(m)} (${paris(m.start)}) n'a aucune simulation`);
    else if (Date.parse(s.at) < t - 60 * MIN) add(`foot:sim:${m.id}`, `Foot : ${name(m)} (${paris(m.start)}) pas relancé avant le match (dernière simulation ${ago(t - Date.parse(s.at))} avant)`);
  }
  // Score final : un match commencé depuis plus de 3 h 30 (prolongation comprise) doit être terminé.
  const ended = matches.filter((m) => { const t = now - Date.parse(m.start); return t >= 3.5 * H && t <= 12 * H; });
  for (const group of chunks(ended, 80)) {
    const r = await post('/api/scores', { matches: group.map((m) => ({ id: String(m.id), lg: m.lg, home: m.home.name, away: m.away.name, start: m.start })) });
    if (r.status !== 200) { add('foot:scores:api', `Service des scores foot en erreur : ${r.status || 'pas de réponse'}`); continue; }
    for (const m of group) if (r.body?.scores?.[m.id]?.state !== 'post') add(`foot:score:${m.id}`, `Foot : pas de score final pour ${name(m)} (${paris(m.start)})`);
  }
}

// 4. NBA : cotes, simulation d'avant-match (relancée 5 à 15 min avant), score final.
{
  const etDay = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const yesterday = await call(`/api/games?days=1&from=${etDay(now - 24 * H)}`);
  const games: any[] = [...(yesterday.body?.games ?? []), ...(pages['/api/games?days=2'].body?.games ?? [])].filter((g, i, a) => a.findIndex((x) => x.id === g.id) === i);
  const sims = new Map<string, any>((pages['/api/sim?list=1'].body?.sims ?? []).map((s: any) => [s.dir, s]));
  const name = (g: any) => `${g.away.tri} @ ${g.home.tri}`;
  const next = games.filter((g) => g.state === 'pre' && soon(g.start));
  const ok = await priced('nba', next.map((g) => ({ id: String(g.id), home: g.home.tri, away: g.away.tri, start: g.start })));
  seen.push(`NBA : ${games.length} matchs, ${next.length} à coter (${ok.size} cotés par le service), ${sims.size} simulations`);
  for (const g of next) if (!ok.has(String(g.id)) && g.odds?.mlHome == null) add(`nba:cote:${g.id}`, `NBA : pas de cote pour ${name(g)} (${paris(g.start)})`);
  for (const g of games.filter((g) => g.state !== 'pre' && started(g.start))) {
    const s = sims.get(`${g.date}_${g.away.tri}@${g.home.tri}`), t = Date.parse(g.start);
    if (!s) add(`nba:sim:${g.id}`, `NBA : ${name(g)} (${paris(g.start)}) n'a aucune simulation`);
    else if (Date.parse(s.at) < t - 25 * MIN) add(`nba:sim:${g.id}`, `NBA : ${name(g)} (${paris(g.start)}) pas relancé avant le match (dernière simulation ${ago(t - Date.parse(s.at))} avant)`);
  }
  for (const g of games) { const t = now - Date.parse(g.start); if (t >= 4 * H && t <= 14 * H && g.state !== 'post') add(`nba:score:${g.id}`, `NBA : pas de score final pour ${name(g)} (${paris(g.start)})`); }
}

// 5. Tennis : cotes, simulation (lancée 20 à 75 min avant pour un match qui n'en a pas).
{
  const d = pages['/api/tennis?slate=1'].body;
  const matches: any[] = Array.isArray(d?.matches) ? d.matches : [];
  const sims = new Set<string>((Array.isArray(d?.sims) ? d.sims : []).map((s: any) => String(s.id)));
  const name = (m: any) => `${m.home} - ${m.away}`;
  const next = matches.filter((m) => m.live?.state !== 'post' && m.live?.state !== 'in' && soon(m.start));
  const ok = await priced('tennis', next.map((m) => ({ id: String(m.id), home: m.home, away: m.away, start: m.start })));
  seen.push(`tennis : ${matches.length} matchs, ${next.length} à coter (${ok.size} cotés par le service)`);
  for (const m of next) if (!ok.has(String(m.id)) && !m.odds?.ml) add(`tennis:cote:${m.id}`, `Tennis : pas de cote pour ${name(m)} (${paris(m.start)})`);
  for (const m of matches.filter((m) => started(m.start) && m.live?.ended !== 'walkover')) if (!sims.has(String(m.id))) add(`tennis:sim:${m.id}`, `Tennis : ${name(m)} (${paris(m.start)}) n'a aucune simulation`);
}

// Essai (lancement manuel) : fausse alerte signalée tout de suite, réglée au passage suivant (issue fermée).
const ESSAI = !!process.env.VEILLE_ESSAI;
if (ESSAI) add('essai', 'Alerte d’essai du robot de veille (rien à faire : elle disparaît au prochain contrôle)');

// 6. Sources de cotes.
for (const e of errors) add(`cotes:source:${e.split(' : ')[0]}`, `Cotes : ${e}`);
if (credits != null && credits < 40) add('cotes:credits', `The Odds API : plus que ${credits} crédits (secours des cotes NBA)`);

// 7. Tâches planifiées GitHub : deux échecs de suite.
for (const [wf, label] of [['donnees-foot.yml', 'Données foot'], ['cotes-tennis.yml', 'Cotes ATP'], ['avant-match.yml', "Relance d'avant-match NBA"], ['avant-match-tennis.yml', "Relance d'avant-match tennis"], ['bilan.yml', 'Bilan NBA'], ['bilan-foot.yml', 'Bilan foot'], ['bilan-tennis.yml', 'Bilan tennis']] as const) {
  const r = await gh(`/actions/workflows/${wf}/runs?status=completed&per_page=2`);
  const runs: any[] = r.body?.workflow_runs ?? [];
  if (runs.length === 2 && runs.every((w) => w.conclusion === 'failure')) add(`gh:${wf}`, `${label} : deux échecs de suite (${runs[0].html_url})`);
}

// Alertes : un problème n'est signalé qu'au deuxième passage (au moins 10 min), pour ignorer les ratés passagers.
const prev: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { problems: {}, alerted: [] };
const state: State = { problems: {}, alerted: [], issue: prev.issue };
for (const [key, msg] of problems) state.problems[key] = { msg, first: prev.problems[key]?.first ?? new Date(now).toISOString() };
const confirmed = [...problems.keys()].filter((k) => (ESSAI && k === 'essai') || now - Date.parse(state.problems[k].first) >= 10 * MIN);
const fresh = confirmed.filter((k) => !prev.alerted.includes(k));
const fixed = prev.alerted.filter((k) => !problems.has(k));
const list = (keys: string[], src: Record<string, { msg: string }>) => keys.map((k) => `- ${src[k].msg}`).join('\n');
const body = () => `${confirmed.length ? `**${confirmed.length} problème(s) en cours** (relevé du ${paris(now)}) :\n\n${list(confirmed, state.problems)}` : `Aucun problème (relevé du ${paris(now)}).`}\n\n_Robot de veille : contrôle toutes les 15 minutes (site, cotes, simulations d'avant-match, scores, données, tâches GitHub). Cette issue se ferme seule quand tout est réglé._`;

let issue: any;
if (state.issue) { const r = await gh(`/issues/${state.issue}`); if (r.body?.state === 'open') issue = r.body; }
if (!issue && !DRY) {
  const r = await gh(`/issues?state=open&labels=veille&per_page=5`);
  issue = (r.body ?? []).find?.((i: any) => i.title.startsWith(TITLE));
}
const title = () => `${TITLE} : ${confirmed.length} problème${confirmed.length > 1 ? 's' : ''}`;
if (!DRY && process.env.GH_TOKEN) {
  if (fresh.length) {
    if (!issue) {
      const r = await gh('/issues', { method: 'POST', body: JSON.stringify({ title: title(), body: `@${MENTION}\n\n${body()}`, labels: ['veille'] }) });
      issue = r.body?.number ? r.body : undefined;
    } else {
      await gh(`/issues/${issue.number}/comments`, { method: 'POST', body: JSON.stringify({ body: `@${MENTION} Nouveau :\n\n${list(fresh, state.problems)}` }) });
    }
  }
  if (issue && fixed.length) {
    await gh(`/issues/${issue.number}/comments`, { method: 'POST', body: JSON.stringify({ body: `Réglé :\n\n${list(fixed, prev.problems)}${confirmed.length ? '' : '\n\nTout est rentré dans l’ordre.'}` }) });
  }
  if (issue) await gh(`/issues/${issue.number}`, { method: 'PATCH', body: JSON.stringify({ title: title(), body: `@${MENTION}\n\n${body()}`, ...(confirmed.length ? {} : { state: 'closed' }) }) });
  state.issue = confirmed.length && issue ? issue.number : undefined;
  state.alerted = issue || !fresh.length ? confirmed : [];
} else state.alerted = prev.alerted.filter((k) => problems.has(k));

// Fichier d'état réécrit seulement s'il change (clés, alertes, issue) : la branche « veille » ne reçoit un commit qu'à chaque changement.
const shape = (s: State) => JSON.stringify({ k: Object.entries(s.problems).map(([k, v]) => [k, v.first]).sort(), a: [...s.alerted].sort(), i: s.issue ?? null });
const changed = shape(prev) !== shape(state) || !existsSync(STATE);
if (changed) writeFileSync(STATE, JSON.stringify(state, null, 1) + '\n');
const report = `${seen.join('\n')}\n${problems.size} problème(s) relevé(s), ${confirmed.length} confirmé(s), ${fresh.length} nouveau(x), ${fixed.length} réglé(s)${issue ? ` — issue #${issue.number}` : ''}\n${[...problems].map(([k, m]) => `${confirmed.includes(k) ? '!' : '?'} ${m}`).join('\n')}`;
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Veille\n\n\`\`\`\n${report}\n\`\`\`\n`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
