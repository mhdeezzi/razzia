// Signature des requêtes FotMob. Depuis début décembre 2026, leur API (/api/data/…) répond 401 sans l'en-tête
// « x-mas » que calcule leur site : base64 de {body, signature}, où body = {url, code, foo, buildTime} et
// signature = MD5(JSON(body) + clé), en majuscules. url = chemin + paramètres, code = heure en millisecondes.
// foo, buildTime et la clé changent à chaque mise en ligne de leur site : on part des dernières valeurs connues et,
// si FotMob les refuse (motif dans l'en-tête « x-mas-rejected »), on relit les nouvelles dans le script principal de
// leur page d'accueil (_app-*.js). Un refus « code-expired » vient d'une horloge décalée : on se cale sur la leur.
import { createHash } from 'node:crypto';

const ORIGIN = 'https://www.fotmob.com';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

let keys = {
  foo: 'production:edf0a35fc44505537e6c0141bc19582a03ffb240',
  buildTime: '1796391363542',
  secret: 'b0373f4d0743707732472d658ccc12ff7577eca80b90710e21b9b814883c99ea',
};
let skew = 0; // heure de FotMob moins la nôtre
let lastRefresh = 0;

/** En-tête x-mas pour une adresse FotMob (absolue ou chemin). */
export function xmas(url: string): string {
  const u = new URL(url, ORIGIN);
  const body = { url: u.pathname + u.search, code: Date.now() + skew, foo: keys.foo, buildTime: keys.buildTime };
  const signature = createHash('md5').update(JSON.stringify(body) + keys.secret).digest('hex').toUpperCase();
  return Buffer.from(JSON.stringify({ body, signature })).toString('base64');
}

/** Relit foo, buildTime et la clé sur le site de FotMob (au plus une fois toutes les 10 minutes). */
export async function refreshKeys(): Promise<boolean> {
  if (Date.now() - lastRefresh < 600_000) return false;
  lastRefresh = Date.now();
  try {
    const get = async (u: string) => {
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    };
    const path = (await get(ORIGIN + '/')).match(/\/_next\/static\/chunks\/pages\/_app-[\w-]+\.js/)?.[0];
    if (!path) return false;
    const js = await get(ORIGIN + path);
    const m = js.match(/foo:"([^"]+)",buildTime:"(\d+)"/);
    const s = js.match(/\$\{JSON\.stringify\(\w+\)\}([0-9a-f]{16,})`/);
    if (!m || !s) return false;
    const changed = m[1] !== keys.foo || m[2] !== keys.buildTime || s[1] !== keys.secret;
    keys = { foo: m[1], buildTime: m[2], secret: s[1] };
    return changed;
  } catch {
    return false;
  }
}

/** Page publique FotMob qui porte les mêmes données que l'appel demandé (Next.js les écrit dans __NEXT_DATA__) :
 * calendrier d'une compétition, fiche d'un match. Depuis le 15 décembre 2026, l'API répond « TURNSTILE » aux serveurs,
 * les pages restent servies normalement. */
export function pageUrl(url: string): string | undefined {
  const u = new URL(url);
  if (u.pathname === '/api/data/matchDetails') return `${ORIGIN}/match/${encodeURIComponent(u.searchParams.get('matchId') ?? '')}`;
  if (u.pathname === '/api/data/leagues') {
    const season = u.searchParams.get('season');
    return `${ORIGIN}/leagues/${encodeURIComponent(u.searchParams.get('id') ?? '')}/overview/x${season ? `?season=${encodeURIComponent(season)}` : ''}`;
  }
  return undefined;
}
export function nextData(html: string): any {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1])?.props?.pageProps : undefined;
}
async function fromPage(url: string, timeoutMs: number): Promise<Response> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) return new Response('{}', { status: r.status, headers: { 'content-type': 'application/json' } });
  const d = nextData(await r.text());
  // Page sans données (match inconnu : FotMob renvoie la page d'accueil) : comme l'API, « introuvable ».
  const ok = d && (d.content || d.header || d.fixtures || d.allAvailableSeasons);
  return new Response(ok ? JSON.stringify(d) : '{}', { status: ok ? 200 : 404, headers: { 'content-type': 'application/json' } });
}

/** GET vers FotMob : page publique quand elle porte les données, sinon appel signé (en cas de refus de la signature,
 * une seconde tentative après correction). */
export async function fotmobFetch(url: string, timeoutMs: number): Promise<Response> {
  const page = pageUrl(url);
  if (page) return fromPage(page, Math.max(timeoutMs, 20_000));
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', 'x-mas': xmas(url) }, signal: AbortSignal.timeout(timeoutMs) });
    if (r.status !== 401 || i > 0) return r;
    const why = r.headers.get('x-mas-rejected') ?? '';
    const theirs = Date.parse(r.headers.get('date') ?? '');
    if (why.includes('expired') && Number.isFinite(theirs) && Math.abs(theirs - Date.now() - skew) > 5_000) skew = theirs - Date.now();
    else if (!(await refreshKeys())) return r;
  }
}
