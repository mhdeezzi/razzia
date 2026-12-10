// Relance tennis d'avant-match : matchs qui commencent dans 20 à 75 minutes et pas encore simulés (programme du site,
// /api/tennis?slate=1, déjà dédoublonné). Écrit « ids jours » (listes séparées par des virgules) pour un seul passage
// de simulate-tennis.yml, ou rien s'il n'y a aucun match à lancer.
//   node src/cli/tennispregame.ts [url du programme] [identifiants déjà en cours, séparés par des virgules]
const url = process.argv[2] || 'https://razzia.me/api/tennis?slate=1';
const busy = new Set((process.argv[3] ?? '').split(/[\s,]+/).filter(Boolean));
const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
if (!r.ok) throw new Error(`programme tennis illisible : ${r.status}`);
const { matches = [], sims = [] } = (await r.json()) as { matches: any[]; sims: Array<{ id: string }> };
const done = new Set(sims.map((s) => String(s.id)));
const now = Date.now();
const due = matches.filter((m) => {
  const min = (Date.parse(m.start) - now) / 60_000;
  return min >= 20 && min <= 75 && !done.has(String(m.id)) && !busy.has(String(m.id)) && (!m.live || m.live.state === 'pre');
});
for (const m of due) console.error(`à simuler : ${m.home} - ${m.away} (${m.start}, ${m.id})`);
if (due.length) console.log(`${due.map((m) => m.id).join(',')} ${due.map((m) => m.day).join(',')}`);
