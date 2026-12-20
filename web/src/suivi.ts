// Suivi des paris, comme un ticket de bookmaker : depuis une fiche, « Suivre » ajoute un pari au ticket en préparation
// (gardé dans le navigateur) ; sur la page Suivi, le ticket se valide en simple ou en combiné avec une mise, et part
// dans le compte (table Supabase « tickets »). Les tickets se règlent seuls d'après les scores : chaque sélection passe
// gagnée ou perdue, puis le ticket ; l'app le signale (message et pastille sur Suivi).
import { useEffect, useState } from 'react';
import type { Outcome } from './picks.ts';
import { supabase } from './supabase.ts';
import { marketById } from '../../src/foot/markets.ts';

// void : pari remboursé (joueur qui n'a pas joué), compté à la cote 1 dans le ticket.
export type LegStatus = 'pending' | 'live' | 'won' | 'lost' | 'void';
/** Issue définitive d'un pari. */
export const final = (s?: LegStatus): s is 'won' | 'lost' | 'void' => s === 'won' || s === 'lost' || s === 'void';

export interface Leg {
  key: string; // match + pari : un même pari n'est qu'une fois dans le ticket
  sport: 'nba' | 'atp' | 'foot';
  date: string; // jour du match (NBA : date à New York ; tennis : jour du programme)
  start: string; // heure du match (ISO)
  match: { id?: string; lg?: number; home: string; away: string; homeName: string; awayName: string };
  title: string;
  odds?: number; // cote du bookmaker au moment de l'ajout (modifiable dans le ticket), sinon cote juste
  fair: boolean; // true : cote juste (aucune cote publiée)
  p: number; // fréquence dans les simulations
  bet: NonNullable<Outcome['bet']>;
  path: string; // lien vers la fiche
  at: string;
  status?: LegStatus; // dans un ticket validé : issue figée une fois le match fini
  oid?: string; // identifiant du pari dans la fiche (win, spread, hedge, sets, straight), pour relire sa cote
  was?: number; // ticket en préparation : cote d'avant, quand elle vient de bouger
  note?: string; // pari remboursé au tennis : « Abandon · X qualifié », « Forfait · X qualifié »
  dist?: { mean: number; sd: number; p10: number; p25: number; p50: number; p75: number; p90: number }; // points d'un joueur : de quoi régler la ligne dans le ticket
}

/** Identifiant du pari dans la fiche (les anciens paris l'ont seulement à la fin de leur clé). */
export const oidOf = (l: Leg) => l.oid ?? l.key.split(':').slice(3).join(':');

/** Identifiant du match d'un pari : deux paris du même match ne se combinent pas. */
export const matchKey = (l: Pick<Leg, 'sport' | 'date' | 'match'>) => `${l.sport}:${l.date}:${l.match.id ?? `${l.match.away}@${l.match.home}`}`;

/** Cote totale d'un combiné (produit des cotes). */
export const comboOdds = (legs: Leg[]) => legs.reduce((x, l) => x * (l.odds ?? 1), 1);

// ——— Ticket en préparation (navigateur) ———

const KEY = 'razzia-suivi';
const EVENT = 'razzia-suivi';

// Copie en mémoire : si le navigateur refuse d'écrire (navigation privée, stockage plein), le ticket reste le temps
// de la page au lieu de perdre la sélection.
let mem: Leg[] | undefined;
/** Sélection valide seulement : une valeur abîmée (objet, liste de n'importe quoi) faisait planter la page Suivi. */
const valid = (x: unknown): Leg[] =>
  Array.isArray(x) ? x.filter((l): l is Leg => !!l && typeof l === 'object' && typeof (l as Leg).key === 'string' && typeof (l as Leg).title === 'string' && !!(l as Leg).bet) : [];
function read(): Leg[] {
  if (mem) return mem;
  try {
    return valid(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
  } catch {
    return [];
  }
}
function write(legs: Leg[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(legs));
    mem = undefined;
  } catch {
    mem = legs; /* stockage indisponible : le ticket reste le temps de la page */
  }
  dispatchEvent(new Event(EVENT));
}

export const slip = {
  list: read,
  add(leg: Leg) {
    write([...read().filter((l) => l.key !== leg.key), leg]);
  },
  remove(key: string) {
    write(read().filter((l) => l.key !== key));
  },
  update(key: string, patch: Partial<Leg>) {
    write(read().map((l) => (l.key === key ? { ...l, ...patch } : l)));
  },
  clear() {
    write([]);
  },
};

/** Paris du ticket en préparation, à jour quand un autre composant (ou un autre onglet) le modifie. */
export function useSlip(): Leg[] {
  const [legs, setLegs] = useState<Leg[]>(read);
  useEffect(() => {
    const on = () => setLegs(read());
    addEventListener(EVENT, on);
    addEventListener('storage', on);
    return () => {
      removeEventListener(EVENT, on);
      removeEventListener('storage', on);
    };
  }, []);
  return legs;
}

// ——— Tickets validés (compte) ———

export type TicketStatus = 'pending' | 'won' | 'lost';
export interface Ticket {
  id: string;
  created_at: string;
  kind: 'simple' | 'combine';
  stake: number;
  odds: number;
  legs: Leg[];
  status: TicketStatus;
  settled_at: string | null;
  seen: boolean; // false : ticket réglé que l'utilisateur n'a pas encore vu
}

type Store = { tickets?: Ticket[]; error?: string; owner?: string };
let store: Store = {};
const subs = new Set<(s: Store) => void>();
const setStore = (s: Store) => {
  store = s;
  subs.forEach((f) => f(store));
};
const num = (t: Ticket): Ticket => ({ ...t, stake: Number(t.stake), odds: Number(t.odds) });
// Table pas encore créée dans Supabase : message clair plutôt que l'erreur brute.
const tableError = (e: { code?: string; message: string }) =>
  e.code === '42P01' || e.code === 'PGRST205'
    ? "La table des tickets n'existe pas encore dans Supabase (voir supabase/tickets.sql)."
    : e.code === '42501'
      ? 'Accès aux tickets refusé : lance la ligne « grant » de supabase/tickets.sql dans Supabase.'
      : e.message;

/** Relit les tickets du compte connecté (une seule lecture à la fois par compte quand plusieurs composants la demandent). */
let inflight: { owner: string; p: Promise<void>; tok: object } | undefined;
export async function loadTickets(owner: string, fresh = false): Promise<void> {
  if (!supabase) return;
  const sb = supabase;
  // Après un ajout ou une suppression, une lecture déjà partie peut être périmée : on en relance une après elle.
  if (fresh && inflight) await inflight.p;
  if (inflight?.owner === owner) return inflight.p;
  const tok = {};
  const p = (async () => {
    // Tous les tickets, par pages de 1 000 (limite d'une réponse Supabase) : le bilan porte sur tout l'historique.
    const all: Ticket[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('tickets').select('*').order('created_at', { ascending: false }).range(from, from + 999);
      if (error) return void (inflight?.tok === tok && setStore({ ...store, owner, error: tableError(error) }));
      all.push(...(data as Ticket[]));
      if (data.length < 1000) break;
    }
    // Compte changé pendant la lecture : la réponse de l'ancien compte est ignorée.
    if (inflight?.tok === tok) setStore({ owner, tickets: all.map(num) });
  })().finally(() => {
    if (inflight?.tok === tok) inflight = undefined;
  });
  inflight = { owner, p, tok };
  return p;
}

/** Tickets du compte (undefined pendant le chargement) ; vidés à la déconnexion. */
export function useTickets(owner: string | undefined): Store {
  const [s, setS] = useState(store);
  useEffect(() => {
    subs.add(setS);
    if (!owner) setStore({});
    else if (store.owner !== owner) void loadTickets(owner);
    else setS(store);
    return () => void subs.delete(setS);
  }, [owner]);
  return s.owner === owner ? s : {};
}

/** Valide le ticket : un ticket par pari en simple (même mise chacun), un seul en combiné. */
export async function placeTickets(owner: string, kind: Ticket['kind'], stake: number, legs: Leg[]) {
  if (!supabase) throw new Error('Comptes non configurés.');
  const clean = legs.map(({ status: _s, was: _w, ...l }) => l);
  const rows: Array<Pick<Ticket, 'kind' | 'stake' | 'odds' | 'legs'>> = kind === 'combine' ? [{ kind, stake, odds: round(comboOdds(clean), 3), legs: clean }] : clean.map((l) => ({ kind, stake, odds: l.odds ?? 1, legs: [l] }));
  const { error } = await supabase.from('tickets').insert(rows);
  if (error) throw new Error(tableError(error));
  await loadTickets(owner, true);
}

export async function deleteTicket(owner: string, id: string) {
  if (!supabase) return;
  const { error } = await supabase.from('tickets').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await loadTickets(owner, true);
}

/** Tickets réglés vus : la pastille de Suivi s'éteint. */
export async function markSeen(owner: string, ids: string[]) {
  if (!supabase || !ids.length) return;
  await supabase.from('tickets').update({ seen: true }).in('id', ids);
  if (store.owner === owner && store.tickets) setStore({ ...store, tickets: store.tickets.map((t) => (ids.includes(t.id) ? { ...t, seen: true } : t)) });
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Issue d'un ticket à partir de ses sélections : perdu dès une sélection perdue, gagné quand toutes le sont (un pari
 * remboursé compte comme passé, à la cote 1). */
export function ticketState(s: LegStatus[]): LegStatus {
  if (s.includes('lost')) return 'lost';
  if (s.length && s.every((x) => x === 'won' || x === 'void')) return 'won';
  return s.includes('live') || s.includes('won') || s.includes('void') ? 'live' : 'pending';
}

/** Ticket entièrement remboursé (tous ses paris annulés) : enregistré « gagné » à la cote 1, mais ce n'est ni une victoire
 * ni une défaite. Il est affiché « Remboursé » et ne compte pas dans le taux de réussite. */
export const isRefunded = (t: Pick<Ticket, 'status' | 'legs'>) => t.status === 'won' && t.legs.length > 0 && t.legs.every((l) => l.status === 'void');

/** Cote d'un ticket réglé : les paris remboursés comptent à 1. */
export const settledOdds = (legs: Leg[]) => round(legs.reduce((x, l) => x * (l.status === 'void' ? 1 : (l.odds ?? 1)), 1), 3);

/**
 * Compléter un ticket simple en cours avec un pari d'un autre match pas encore commencé : il devient un combiné, la mise
 * ne bouge pas, la cote est multipliée.
 */
export async function completeTicket(owner: string, t: Ticket, leg: Leg) {
  if (!supabase) throw new Error('Comptes non configurés.');
  if (t.status !== 'pending') throw new Error('Ce ticket est déjà réglé.');
  if (t.legs.some((l) => matchKey(l) === matchKey(leg))) throw new Error('Ce match est déjà dans le ticket.');
  if (Date.parse(leg.start) <= Date.now()) throw new Error('Ce match a déjà commencé.');
  const { status: _s, was: _w, ...clean } = leg;
  const legs = [...t.legs, clean];
  // Seulement si le ticket n'a pas bougé depuis sa lecture : la cote change à chaque pari ajouté et sert de numéro de
  // version. Deux ajouts en même temps (deux onglets, deux appareils) ne s'écrasent plus : le second est refusé.
  const { data, error } = await supabase.from('tickets').update({ legs, kind: 'combine', odds: round(comboOdds(legs), 3) }).eq('id', t.id).eq('status', 'pending').eq('odds', t.odds).select('id');
  if (error) throw new Error(tableError(error));
  if (!data?.length) {
    await loadTickets(owner, true);
    throw new Error('Ce ticket a changé entre-temps (réglé, ou complété ailleurs). Il a été rechargé : réessayez.');
  }
  await loadTickets(owner, true);
}

// ——— Compléter un ticket : choix d'un pari dans les fiches ———

const DONE_KEY = 'razzia-completer';
export interface Completing { id: string; stake: number; odds: number; matches: string[] }
export const completing = {
  get(): Completing | null {
    try {
      return JSON.parse(sessionStorage.getItem(DONE_KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  set(c: Completing | null) {
    try {
      if (c) sessionStorage.setItem(DONE_KEY, JSON.stringify(c));
      else sessionStorage.removeItem(DONE_KEY);
    } catch {
      /* stockage indisponible */
    }
    dispatchEvent(new Event(DONE_KEY));
  },
};
/** Ticket en train d'être complété (null sinon). */
export function useCompleting(): Completing | null {
  const [c, setC] = useState(completing.get);
  useEffect(() => {
    const on = () => setC(completing.get());
    addEventListener(DONE_KEY, on);
    return () => removeEventListener(DONE_KEY, on);
  }, []);
  return c;
}

// ——— Résultats ———

interface NbaFinal { state: 'pre' | 'in' | 'post'; home: number; away: number }
interface BoxLine { name: string; pts: number; min: number; dnp: boolean }
/** « Luka Dončić » et « Luka Doncic » : même joueur. */
const plain = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z ]/g, '').replace(/\s+(jr|sr|ii|iii|iv)$/i, '').trim().toLowerCase();

/** Pari sur les points d'un joueur, d'après la feuille de match : remboursé s'il n'a pas joué. */
function ptsStatus(leg: Leg, nba?: NbaFinal, box?: BoxLine[]): LegStatus {
  if (!nba || nba.state === 'pre') return 'pending';
  if (nba.state === 'in' || !box) return 'live';
  const p = box.find((x) => plain(x.name) === plain(leg.bet.player ?? ''));
  if (!p || p.dnp || p.min <= 0) return 'void';
  if (p.pts === (leg.bet.line ?? 0)) return 'void'; // ligne entière atteinte pile : remboursé
  const over = p.pts > (leg.bet.line ?? 0);
  return over === (leg.bet.over ?? true) ? 'won' : 'lost';
}
interface AtpFinal { state: 'pre' | 'in' | 'post'; sets: { home: number; away: number }; winner?: 'home' | 'away'; ended?: 'final' | 'retired' | 'walkover'; games?: number }

interface FootFinal { state: 'pre' | 'in' | 'post'; score?: [number, number]; et?: boolean }
/** Pari foot, d'après le score des 90 minutes. Match allé en prolongation : le score des 90 minutes était un nul, mais
 * lequel ? Le pari est réglé s'il gagne (ou perd) quel que soit le nul, sinon remboursé. */
export function footStatus(leg: Leg, f?: FootFinal): LegStatus {
  if (!f || f.state === 'pre') return 'pending';
  if (f.state !== 'post' || !f.score) return 'live';
  const id = leg.bet.market ?? '';
  const ex = /^exact-(\d+)-(\d+)$/.exec(id);
  const wins = (h: number, a: number) => (ex ? +ex[1] === h && +ex[2] === a : !!marketById.get(id)?.win(Math.min(h, 10), Math.min(a, 10)));
  if (!ex && !marketById.has(id)) return 'void';
  if (!f.et) return wins(f.score[0], f.score[1]) ? 'won' : 'lost';
  const draws = Array.from({ length: 8 }, (_, k) => wins(k, k));
  return draws.every(Boolean) ? 'won' : draws.every((x) => !x) ? 'lost' : 'void';
}

/** Issue d'un pari d'après le score : gagné, perdu, ou pas encore joué / en cours. */
export function statusOf(leg: Leg, nba?: NbaFinal, atp?: AtpFinal): LegStatus {
  const other = leg.bet.side === 'home' ? 'away' : 'home';
  if (leg.sport === 'nba') {
    if (!nba || nba.state === 'pre') return 'pending';
    if (nba.state === 'in') return 'live';
    const margin = nba[leg.bet.side] - nba[other];
    if (leg.bet.kind === 'spread') {
      const m = margin + (leg.bet.line ?? 0);
      return m > 0 ? 'won' : m < 0 ? 'lost' : 'void'; // handicap entier à égalité : remboursé
    }
    return margin > 0 ? 'won' : 'lost';
  }
  if (!atp || atp.state === 'pre') return 'pending';
  // Abandon ou forfait : pari annulé (remboursé), quel que soit le joueur qui passe au tour suivant.
  if (atp.ended === 'retired' || atp.ended === 'walkover') return 'void';
  if (atp.state !== 'post' || !atp.winner) return 'live';
  const mine = atp.sets[leg.bet.side], theirs = atp.sets[other];
  // Combiné « + plus / moins de N jeux » : la condition sur les jeux du match s'ajoute au pari de base.
  const g = leg.bet.games;
  if (g && (atp.games == null || (g.over ? !(atp.games > g.line) : !(atp.games < g.line)))) return atp.games == null ? 'live' : 'lost';
  if (leg.bet.kind === 'win') return atp.winner === leg.bet.side ? 'won' : 'lost';
  if (leg.bet.kind === 'sets') return atp.winner === leg.bet.side || mine >= (leg.bet.need ?? 1) ? 'won' : 'lost';
  return atp.winner === leg.bet.side && theirs === 0 ? 'won' : 'lost';
}

/** Statut de chaque pari (clé du pari) d'après les scores : programme NBA du jour du match, programme tennis récent. */
/** Explication d'un pari tennis remboursé (abandon, forfait), par clé de pari : remplie par fetchStatuses. */
export const legNotes = new Map<string, string>();

export async function fetchStatuses(legs: Leg[]): Promise<Record<string, LegStatus>> {
  const res: Record<string, LegStatus> = {};
  const nbaDays = [...new Set(legs.filter((l) => l.sport === 'nba').map((l) => l.date))];
  const nbaGames = new Map<string, NbaFinal>();
  await Promise.all(
    nbaDays.map(async (d) => {
      try {
        const r = await fetch(`/api/games?days=1&from=${d}`).then((x) => x.json());
        for (const g of r.games ?? []) nbaGames.set(`${g.date}_${g.away.tri}@${g.home.tri}`, { state: g.state, home: g.home.score ?? 0, away: g.away.score ?? 0 });
      } catch {
        /* réseau : on garde « à venir » */
      }
    }),
  );
  const atpGames = new Map<string, AtpFinal>();
  if (legs.some((l) => l.sport === 'atp')) {
    try {
      const r = await fetch('/api/tennis?slate=1').then((x) => x.json());
      for (const m of r.matches ?? []) {
        const l = m.live;
        const won = (side: 'home' | 'away') => (l?.[side] ?? []).filter((x: { w?: boolean }) => x.w).length;
        const games = (['home', 'away'] as const).reduce((t, side) => t + (l?.[side] ?? []).reduce((u: number, x: { g?: number }) => u + (x.g ?? 0), 0), 0);
        atpGames.set(String(m.id), { state: l?.state ?? 'pre', sets: { home: won('home'), away: won('away') }, winner: l?.winner, ended: l?.ended, ...(l?.state === 'post' ? { games } : {}) });
      }
    } catch {
      /* idem */
    }
  }
  // Foot : scores croisés Flashscore et ESPN (service des scores), pour les matchs commencés.
  const footGames = new Map<string, FootFinal>();
  const foot = legs.filter((l) => l.sport === 'foot' && l.match.id && l.match.lg != null && Date.parse(l.start) <= Date.now());
  if (foot.length) {
    try {
      const matches = [...new Map(foot.map((l) => [l.match.id!, { id: l.match.id!, lg: l.match.lg!, home: l.match.home, away: l.match.away, start: l.start }])).values()];
      const r = await fetch('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matches }) }).then((x) => x.json());
      for (const [id, v] of Object.entries((r.scores ?? {}) as Record<string, FootFinal>)) footGames.set(id, v);
    } catch {
      /* idem */
    }
  }
  // Paris joueurs : feuille de match une fois le match fini.
  const boxes = new Map<string, BoxLine[]>();
  const events = [...new Set(legs.filter((l) => l.bet.kind === 'pts' && l.bet.event && nbaGames.get(`${l.date}_${l.match.away}@${l.match.home}`)?.state === 'post').map((l) => l.bet.event!))];
  await Promise.all(
    events.map(async (id) => {
      try {
        const r = await fetch(`/api/games?box=${id}`).then((x) => x.json());
        if (r.state === 'post') boxes.set(id, r.players ?? []);
      } catch {
        /* idem */
      }
    }),
  );
  for (const l of legs) {
    const atp = l.sport === 'atp' ? atpGames.get(l.match.id ?? '') : undefined;
    if (l.sport === 'foot') {
      const f = footGames.get(l.match.id ?? '');
      res[l.key] = footStatus(l, f ?? (Date.parse(l.start) <= Date.now() ? { state: 'in' } : undefined));
      if (res[l.key] === 'void' && f?.et) legNotes.set(l.key, 'Prolongation · score des 90 minutes inconnu');
      continue;
    }
    res[l.key] = l.bet.kind === 'pts' ? ptsStatus(l, nbaGames.get(`${l.date}_${l.match.away}@${l.match.home}`), boxes.get(l.bet.event ?? '')) : statusOf(l, l.sport === 'nba' ? nbaGames.get(`${l.date}_${l.match.away}@${l.match.home}`) : undefined, atp);
    if (atp?.ended === 'retired' || atp?.ended === 'walkover') {
      const q = atp.winner ? (atp.winner === 'home' ? l.match.homeName : l.match.awayName) : undefined;
      legNotes.set(l.key, `${atp.ended === 'retired' ? 'Abandon' : 'Forfait'}${q ? ` · ${q} qualifié` : ''}`);
    }
  }
  return res;
}

/** Statuts en direct des paris affichés (relus chaque minute tant qu'un match est en cours). */
export function useResults(legs: Leg[]): Record<string, LegStatus> {
  const [out, setOut] = useState<Record<string, LegStatus>>({});
  const todo = legs.filter((l) => !final(l.status));
  const sig = todo.map((l) => l.key).join('|');
  useEffect(() => {
    if (!todo.length) return;
    let alive = true;
    const run = () => fetchStatuses(todo).then((r) => alive && setOut(r));
    void run();
    const t = window.setInterval(run, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [sig]);
  return out;
}

export interface SettleEvent { kind: 'leg' | 'ticket'; status: 'won' | 'lost' | 'void'; ticket: Ticket; leg?: Leg }

/**
 * Règle les tickets en attente du compte : fige l'issue des sélections terminées, puis celle du ticket. Renvoie ce qui
 * vient de changer (sélection validée, ticket gagné ou perdu) pour le signaler.
 */
// Un seul règlement à la fois, et chaque nouvelle n'est annoncée qu'une fois (plusieurs relectures peuvent se croiser).
let settling = false;
const told = new Set<string>();
export async function settleTickets(owner: string, tickets: Ticket[]): Promise<SettleEvent[]> {
  if (!supabase || settling) return [];
  settling = true;
  try {
    return await settle(owner, tickets);
  } finally {
    settling = false;
  }
}

async function settle(owner: string, tickets: Ticket[]): Promise<SettleEvent[]> {
  if (!supabase) return [];
  const now = Date.now();
  // Tickets en attente, et combinés déjà perdus dont d'autres paris ne sont pas encore réglés : on suit ces paris jusqu'au
  // bout (le ticket reste perdu, mais chaque pari affiche son vrai résultat).
  const open = tickets.filter((t) => (t.status === 'pending' || t.status === 'lost') && t.legs.some((l) => !final(l.status) && Date.parse(l.start) < now));
  if (!open.length) return [];
  const st = await fetchStatuses(open.flatMap((t) => t.legs.filter((l) => !final(l.status))));
  const events: SettleEvent[] = [];
  const tell = (k: string, e: SettleEvent) => {
    if (told.has(k)) return;
    told.add(k);
    events.push(e);
  };
  for (const t of open) {
    const fresh: Leg[] = [];
    const legs = t.legs.map((l) => {
      const s = st[l.key];
      if (final(l.status) || !final(s)) return l;
      const note = s === 'void' ? legNotes.get(l.key) : undefined;
      fresh.push({ ...l, status: s, ...(note ? { note } : {}) });
      return { ...l, status: s, ...(note ? { note } : {}) };
    });
    if (!fresh.length) continue;
    if (t.status === 'lost') {
      // Combiné déjà perdu : seuls les paris restants sont mis à jour, sans nouvelle annonce du ticket.
      const { error } = await supabase.from('tickets').update({ legs }).eq('id', t.id).eq('status', 'lost').eq('odds', t.odds);
      if (!error) for (const l of fresh) told.add(`${t.id}:${l.key}`);
      continue;
    }
    const fin = ticketState(legs.map((l) => l.status ?? 'pending'));
    const status: TicketStatus = fin === 'won' || fin === 'lost' ? fin : 'pending';
    const patch = status === 'pending' ? { legs } : { legs, status, odds: status === 'won' ? settledOdds(legs) : t.odds, settled_at: new Date().toISOString(), seen: false };
    // Seulement si le ticket n'a pas bougé (encore en attente, même cote : pas complété ni réglé ailleurs entre-temps).
    const { data, error } = await supabase.from('tickets').update(patch).eq('id', t.id).eq('status', 'pending').eq('odds', t.odds).select('id');
    if (error || !data?.length) continue;
    const next = { ...t, ...patch } as Ticket;
    if (t.legs.length > 1) for (const l of fresh) tell(`${t.id}:${l.key}`, { kind: 'leg', status: l.status as 'won' | 'lost' | 'void', ticket: next, leg: l });
    if (status !== 'pending') tell(t.id, { kind: 'ticket', status, ticket: next });
  }
  if (events.length) await loadTickets(owner, true);
  return events;
}
