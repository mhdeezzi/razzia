// Programme : les matchs des 7 prochains jours (heure de New York), en liste ou en grille, filtrés par statut.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { CaretRight, Check, Fire, FirstAid, ListBullets, SquaresFour, TrendDown, TrendUp, WarningCircle, X } from '@phosphor-icons/react';
import { dayLong, isToday, listSims, loadProgramme, programmeCached, programmeLive, simsCached, matchPath, odds, pct0, simKey, timeLocal, type Game, type Programme, type SimEntry } from './data.ts';
import { dismissBatch, isRunning, startBatch, useBatch, type Batch, type ItemState } from './batch.ts';
import { Empty, Link, PageHero, ProgressLine, Segmented, TeamMark, useEntryState } from './ui.tsx';
import { pillTier } from './picks.ts';
import { nbaHype } from './hype.ts';
import { PublicRecord } from './record.tsx';
import { usePrices } from './useodds.ts';
import { nbaTarget, withNbaPrices } from './oddsdata.ts';

type Status = 'pre' | 'in' | 'post';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type View = 'liste' | 'grille';

// Grille à chaque arrivée sur le site ; le choix Liste tient le temps de la visite (onglet ouvert), pas d'une fois sur l'autre.
const storedView = (): View => {
  try {
    return sessionStorage.getItem('vue') === 'liste' ? 'liste' : 'grille';
  } catch {
    return 'grille';
  }
};

export function SchedulePage({ day }: { day: string | null }) {
  // Dernières données connues tout de suite (retour sur la page sans écran vide), relues en arrière-plan.
  const [baseProg, setProg] = useState<Programme | undefined>(programmeCached);
  const oddsDay = day && baseProg?.dates.includes(day) ? day : baseProg?.dates.find(isToday) ?? baseProg?.dates[1] ?? baseProg?.dates[0];
  const prices = usePrices('nba', (baseProg?.games ?? []).filter((g) => g.date === oddsDay).map(nbaTarget));
  const prog = useMemo(() => baseProg && ({ ...baseProg, games: baseProg.games.map((g) => withNbaPrices(g, prices.get(g.id))) }), [baseProg, prices]);
  const [error, setError] = useState<string>();
  const [sims, setSims] = useState<Map<string, SimEntry>>(() => simsCached() ?? new Map());
  const [view, setView] = useState<View>(storedView);
  const [status, setStatus] = useEntryState<Status>('statut', 'pre');

  const batch = useBatch();
  useEffect(() => {
    loadProgramme().then(setProg, (e: Error) => setError(e.message));
    listSims(true).then(setSims);
  }, []);
  // Soirée en cours : scores, quart-temps et fins de match relus toutes les 20 s (et au retour sur l'onglet).
  const live = programmeLive(baseProg);
  useEffect(() => {
    if (!live) return;
    const tick = () => { if (!document.hidden) loadProgramme(true).then(setProg, () => undefined); };
    const t = window.setInterval(tick, 20_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [live]);
  // Chaque match publié par la soirée en cours rafraîchit les pastilles ; une seconde lecture passe après le cache du CDN.
  const published = batch?.items.filter((i) => i.state === 'done').length ?? 0;
  useEffect(() => {
    if (!published) return;
    listSims(true, true).then(setSims);
    const t = window.setTimeout(() => listSims(true, true).then(setSims), 25_000);
    return () => window.clearTimeout(t);
  }, [published]);
  const runOf = (g: Game): ItemState | undefined => batch?.items.find((i) => i.key === simKey(g))?.state;
  useEffect(() => {
    try {
      sessionStorage.setItem('vue', view);
    } catch {
      /* préférence non mémorisée */
    }
  }, [view]);

  const byDay = useMemo(() => {
    const m = new Map<string, Game[]>();
    for (const d of prog?.dates ?? []) m.set(d, []);
    for (const g of prog?.games ?? []) m.get(g.date)?.push(g);
    for (const list of m.values()) list.sort((a, b) => a.start.localeCompare(b.start));
    return m;
  }, [prog]);

  // Toujours aujourd'hui par défaut, même sans match (« Pas de match NBA aujourd'hui ») : ouvrir le lendemain tout seul
  // faisait croire que c'était le programme du jour.
  const today = prog?.dates.find(isToday) ?? prog?.dates[1] ?? prog?.dates[0];
  const current = day && byDay.has(day) ? day : today;
  const dayGames = current ? byDay.get(current) ?? [] : [];
  const count = (s: Status) => dayGames.filter((g) => g.state === s).length;
  // Le filtre suit le jour : on bascule sur un statut qui a des matchs.
  useEffect(() => {
    if (dayGames.length && !dayGames.some((g) => g.state === status)) setStatus((['in', 'pre', 'post'] as const).find((s) => dayGames.some((g) => g.state === s))!);
  }, [current, prog]);
  const games = dayGames.filter((g) => g.state === status);

  return (
    <div className="page">
      <PageHero sport="nba" title="Programme NBA" day={current ? cap(dayLong(current)) : undefined} count={current ? dayGames.length : undefined} feature={<Une games={dayGames} sims={sims} />}>
        <Segmented<View>
          tone="dark"
          ariaLabel="Affichage"
          value={view}
          onChange={setView}
          options={[
            { value: 'grille', label: <><SquaresFour size={16} /> Grille</> },
            { value: 'liste', label: <><ListBullets size={16} /> Liste</> },
          ]}
        />
      </PageHero>
      <PublicRecord sport="nba" />

      {error && (
        <Empty title="Le programme n'a pas pu être chargé.">
          <p>{error}</p>
          <button className="btn btn-ghost" onClick={() => location.reload()}>
            Réessayer
          </button>
        </Empty>
      )}

      {!prog && !error && <ScheduleSkeleton />}

      {prog && current && (
        <>
          <div className="filters">
            <Segmented<Status>
              ariaLabel="Statut"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'pre', label: <>À venir {count('pre') > 0 && <span className="mono">{count('pre')}</span>}</> },
                { value: 'in', label: <>{count('in') > 0 && <span className="live-dot" />}En direct {count('in') > 0 && <span className="mono">{count('in')}</span>}</>, disabled: !count('in') },
                { value: 'post', label: <>Terminés {count('post') > 0 && <span className="mono">{count('post')}</span>}</>, disabled: !count('post') },
              ]}
            />
          </div>

          <nav className="days" aria-label="Jours">
            {prog.dates.map((d, i) => {
              const n = byDay.get(d)?.length ?? 0;
              const ti = prog.dates.findIndex(isToday);
              const name = isToday(d) ? "Aujourd'hui" : ti >= 0 && i === ti + 1 ? 'Demain' : ti >= 0 && i === ti - 1 ? 'Hier' : new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short' });
              return (
                <Link key={d} href={`/basket?jour=${d}`} replace className={`day${d === current ? ' is-on' : ''}${n ? '' : ' is-empty'}`}>
                  <span className="day-name">{name}</span>
                  <span className="day-date">{new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
                  <span className="day-count">{n ? `${n} match${n > 1 ? 's' : ''}` : 'repos'}</span>
                </Link>
              );
            })}
          </nav>

          <SheetBar day={current} games={dayGames} batch={batch} sims={sims} />
          {batch?.date === current && <BatchTracker b={batch} />}

          {dayGames.length === 0 ? (
            <Empty title={current && isToday(current) ? "Aucun match NBA aujourd'hui." : 'Pas de match NBA ce soir-là.'}>{current && isToday(current) && <p>Choisis un autre jour dans le calendrier ci-dessus.</p>}</Empty>
          ) : view === 'liste' ? (
            <section className="league-card" key={`${current}-${status}`}>
              <div className="league-top">
                <h2>NBA</h2>
                <span className="badge-n">{games.length}</span>
                <span className="muted">Heures dans votre fuseau</span>
              </div>
              <div className="thead" aria-hidden="true">
                <span>Heure</span>
                <span className="c">Match</span>
                <span className="c">Cotes</span>
                <span className="c c-total">Forme</span>
                <span className="c">Simulation</span>
                <span />
              </div>
              <ol className="rows">
                {games.map((g, i) => (
                  <li key={g.id}>
                    <Row g={g} sim={sims.get(simKey(g))} run={runOf(g)} i={i} />
                  </li>
                ))}
              </ol>
            </section>
          ) : (
            <div className="cards" key={`${current}-${status}`} style={{ '--w': nameWidth(games).toFixed(2) } as CSSProperties}>
              {games.map((g, i) => (
                <Card key={g.id} g={g} sim={sims.get(simKey(g))} run={runOf(g)} i={i} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TimeTag({ g }: { g: Game }) {
  if (g.state === 'in')
    return (
      <span className="pill-tag live">
        <span className="live-dot" /> Direct
      </span>
    );
  if (g.state === 'post') return <span className="pill-tag final">Final</span>;
  const local = new Date(g.start).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
  const us = new Date(`${g.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
  return local !== us ? <span className="pill-tag">{local.replace('.', '')}</span> : <span className="pill-tag">À venir</span>;
}

/** Matchs joués par l'équipe qui en a le moins, d'après les bilans du programme (« 2-0 ») : pour les simulations indexées sans ce nombre. */
const recordGames = (g: Game) => Math.min(...[g.home.record, g.away.record].map((r) => (r ? r.split('-').reduce((n, x) => n + (Number(x) || 0), 0) : 99)));

function SimPill({ g, sim, run }: { g: Game; sim?: SimEntry; run?: ItemState }) {
  // Match pris dans la soirée en cours : son état passe avant l'ancienne simulation.
  if (run === 'sending' || run === 'queued')
    return (
      <span className="conf-pill wait">
        <span className="wait-dot" /> En file
      </span>
    );
  if (run === 'running')
    return (
      <span className="conf-pill run">
        <span className="spin spin-xs" /> Calcul
      </span>
    );
  if (run === 'failed')
    return (
      <span className="conf-pill fail">
        <WarningCircle size={13} weight="bold" /> Échec
      </span>
    );
  if (!sim && run === 'done')
    return (
      <span className="conf-pill sim">
        <Check size={13} weight="bold" /> Prêt
      </span>
    );
  // Match commencé ou fini sans simulation : plus rien à lancer (on ne simule jamais un match commencé).
  if (!sim && g.state !== 'pre') return <span className="conf-pill wait">Non simulé</span>;
  if (!sim) return <span className="conf-pill go">Simuler</span>;
  // Bouton mat, texte de la couleur du pari : ambre « Pile ou face », bleu sinon.
  const pt = pillText(g, sim);
  return (
    <span className={`pill-group${sim.cat ? ' has-cat' : ''}`} title={sim.cat ? `Chat noir pour ${sim.cat}` : undefined}>
      <span className={`conf-pill sim ${pt.tier.trim()}`}>
        {pt.text} <b>{pct0(pt.p)}</b>
      </span>
    </span>
  );
}

/** Texte de la pastille du programme selon sa couleur : rouge « BOS +8,5 » (gros handicap, 80 % des simulations),
 * orange « BOS +4,5 » (handicap plus léger, 75 %), vert « BOS » (victoire). Sans ligne de handicap : la victoire. */
function pillText(g: Game, sim: SimEntry) {
  const home = sim.pHome >= sim.pAway;
  const p = Math.max(sim.pHome, sim.pAway);
  const tier = pillTier(p, sim.gp ?? recordGames(g));
  const tri = home ? g.home.tri : g.away.tri;
  const h = tier === ' flip' ? sim.hc?.big ?? sim.hc?.small : tier === ' risky' ? sim.hc?.small ?? sim.hc?.big : undefined;
  return h ? { text: `${tri} +${String(h[0]).replace('.', ',')}`, p: h[1], tier } : { text: tri, p, tier };
}

/** Forme, sans texte : l'équipe en pleine montée ou en baisse (logo + flèche en diagonale), sinon le joueur le plus
 *  chaud (photo + flamme). Vide tant que le match n'est pas simulé. */
function FormMark({ g, sim }: { g: Game; sim?: SimEntry }) {
  // Star du cinq de départ absente : passe avant la forme (logo de l'équipe touchée, croix rouge).
  const hurt = [...new Set((sim?.injured ?? []).map((x) => x.side))];
  if (hurt.length)
    return (
      <span className={`forme${hurt.length === 2 ? ' duo' : ''}`} title={(sim?.injured ?? []).map((x) => `${x.name} (${g[x.side].name}) absent`).join(' · ')}>
        {hurt.map((k) => (
          <span key={k} className="forme-item hurt">
            <TeamMark team={g[k]} size="sm" />
            <span className="forme-chip">
              <FirstAid size={10} weight="fill" />
            </span>
          </span>
        ))}
      </span>
    );
  const t = sim?.trend;
  const sides = t ? (['away', 'home'] as const).filter((k) => t[k]) : [];
  if (t && sides.length)
    return (
      <span className={`forme${sides.length === 2 ? ' duo' : ''}`} title={sides.map((k) => `${g[k].name} ${t[k] === 'up' ? 'en pleine montée' : 'en baisse'}`).join(' · ')}>
        {sides.map((k) => (
          <span key={k} className={`forme-item ${t[k]}`}>
            <TeamMark team={g[k]} size="sm" />
            <span className="forme-chip">{t[k] === 'up' ? <TrendUp size={10} weight="bold" /> : <TrendDown size={10} weight="bold" />}</span>
          </span>
        ))}
      </span>
    );
  if (sim?.hot) {
    const team = sim.hot.side === 0 ? g.home : g.away;
    return (
      <span className="forme" title={`${sim.hot.name} en feu ce soir`}>
        <span className="forme-item hot">
          <HotFace id={sim.hot.id} team={team} />
          <span className="forme-chip">
            <Fire size={10} weight="bold" />
          </span>
        </span>
      </span>
    );
  }
  return <span className="forme-none">-</span>;
}

function HotFace({ id, team }: { id: number; team: Game['home'] }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <TeamMark team={team} size="sm" />
  ) : (
    <span className="forme-face">
      <img src={`https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png`} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
    </span>
  );
}

function Row({ g, sim, run, i }: { g: Game; sim?: SimEntry; run?: ItemState; i: number }) {
  const o = g.odds;
  return (
    <Link href={matchPath(g)} className="row" style={{ '--i': i } as CSSProperties}>
      <div className="row-time">
        <span className="t">{g.state === 'pre' ? timeLocal(g.start) : `${g.away.score ?? '-'}-${g.home.score ?? '-'}`}</span>
        <TimeTag g={g} />
      </div>
      <div className="vs-line">
        <div className="vs-team away">
          <span>
            <span className="vs-name">{g.away.name}</span>
            <span className="vs-rec">{g.away.record ?? ''}</span>
          </span>
          <TeamMark team={g.away} size="md" />
        </div>
        <span className="vs-at">@</span>
        <div className="vs-team">
          <TeamMark team={g.home} size="md" />
          <span>
            <span className="vs-name">{g.home.name}</span>
            <span className="vs-rec">{g.home.record ?? ''}</span>
          </span>
        </div>
      </div>
      <span className="cell-odds">{mlOf(g, sim) ? `${odds(mlOf(g, sim)![0])} / ${odds(mlOf(g, sim)![1])}` : '-'}</span>
      <span className="cell-total">
        <FormMark g={g} sim={sim} />
      </span>
      <span style={{ textAlign: 'center' }}>
        <SimPill g={g} sim={sim} run={run} />
      </span>
      <CaretRight size={16} className="row-caret" />
    </Link>
  );
}

/**
 * Largeur en em du nom le plus long de la grille (police étroite en capitales, « @ » compris) : une seule taille de
 * noms pour toutes les cartes, choisie pour que le plus long tienne.
 */
const nameWidth = (games: Game[]) => Math.max(5, ...games.flatMap((g) => [g.away.name.length * 0.6, g.home.name.length * 0.6 + 0.95]));

/** Cotes (extérieur, domicile) : celles du programme, sinon celles notées à la simulation (ESPN les retire au coup d'envoi). */
const mlOf = (g: Game, sim?: SimEntry): [number, number] | undefined =>
  g.odds?.mlAway != null && g.odds?.mlHome != null ? [g.odds.mlAway, g.odds.mlHome] : sim?.ml;

/** Carte de la grille : noms en gros avec les logos, heure et salle en haut, favori et cotes en pied. */
function Card({ g, sim, run, i }: { g: Game; sim?: SimEntry; run?: ItemState; i: number }) {
  const o = g.odds;
  const busy = run === 'sending' || run === 'queued' || run === 'running' || run === 'failed';
  const p = sim && Math.max(sim.pHome, sim.pAway);
  const fav = sim && (sim.pHome >= sim.pAway ? g.home : g.away);
  const team = (side: 'away' | 'home') => (
    <p className="card-a-team">
      <TeamMark team={g[side]} size="md" />
      <span className="card-a-name">
        {side === 'home' && <i>@</i>}
        {g[side].name}
      </span>
      {g.state !== 'pre' && <span className="card-a-score mono">{g[side].score ?? ''}</span>}
    </p>
  );
  return (
    <Link href={matchPath(g)} className="card card-a" style={{ '--i': i } as CSSProperties}>
      <CaretRight size={16} weight="bold" className="card-a-go" aria-hidden="true" />
      <span className="card-a-top mono">
        {g.state === 'pre' ? timeLocal(g.start) : g.detail}
        {g.venue ? ` · ${g.venue}` : ''}
      </span>
      <div className="card-a-t">
        {team('away')}
        {team('home')}
      </div>
      <div className="card-a-f">
        {sim && p != null && fav && !busy ? (
          <span className={`card-a-p${pillText(g, sim).tier}`}>
            {pillText(g, sim).text} {pct0(pillText(g, sim).p)}
          </span>
        ) : (
          <SimPill g={g} sim={sim} run={run} />
        )}
        <span className="mono muted">{mlOf(g, sim) ? `${odds(mlOf(g, sim)![0])} / ${odds(mlOf(g, sim)![1])}` : g.state === 'pre' ? 'Cotes à venir' : ''}</span>
      </div>
    </Link>
  );
}

/** « À la une » : le match le plus suivi du jour (pas encore fini de préférence), avec le favori s'il est simulé. */
function Une({ games, sims }: { games: Game[]; sims: Map<string, SimEntry> }) {
  const open = games.filter((g) => g.state !== 'post');
  const g = [...(open.length ? open : games)].sort((a, b) => nbaHype(b) - nbaHype(a))[0];
  if (!g) return null;
  const sim = sims.get(simKey(g));
  const p = sim && Math.max(sim.pHome, sim.pAway);
  const fav = sim && (sim.pHome >= sim.pAway ? g.home : g.away);
  return (
    <Link href={matchPath(g)} className="hb-une">
      <span className="hb-une-k">À la une</span>
      <span className="hb-une-m">
        <TeamMark team={g.away} size="sm" />
        <b>
          {g.away.name} <i>@</i> {g.home.name}
        </b>
        <TeamMark team={g.home} size="sm" />
      </span>
      <span className="hb-une-t mono">{g.state === 'pre' ? timeLocal(g.start) : g.state === 'in' ? g.detail : `${g.away.score ?? '-'}-${g.home.score ?? '-'}`}</span>
      {sim && p != null && fav && (
        <span className={`card-a-p${pillText(g, sim).tier}`}>
          {pillText(g, sim).text} {pct0(pillText(g, sim).p)}
        </span>
      )}
      <CaretRight size={15} className="hb-une-go" />
    </Link>
  );
}

/** Les cinq de départ tombent environ 30 minutes avant le coup d'envoi. */
const COMPOS_BEFORE = 30 * 60e3;
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' });

/** Au-dessus de la feuille, à droite : simuler tous les matchs à venir du jour. Une seule soirée à la fois. */
function SheetBar({ day, games, batch, sims }: { day: string; games: Game[]; batch?: Batch; sims: Map<string, SimEntry> }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  // À simuler : les matchs à venir sans simulation, et ceux simulés avant les compos une fois les compos tombées
  // (environ 30 minutes avant le coup d'envoi). Soirée déjà faite : le bouton disparaît jusqu'aux compos.
  const compos = (g: Game) => now >= Date.parse(g.start) - COMPOS_BEFORE;
  const rerun = (g: Game) => { const sim = sims.get(simKey(g)); return !!sim && compos(g) && Date.parse(sim.at) < Date.parse(g.start) - COMPOS_BEFORE; };
  const todo = games.filter((g) => g.state === 'pre' && (!sims.get(simKey(g)) || rerun(g)));
  const withCompos = todo.some(rerun);
  const running = isRunning(batch);
  const mine = running && batch.date === day;
  const elsewhere = running && batch.date !== day;
  if (!todo.length && !mine) return null;
  const done = batch?.items.filter((i) => i.state === 'done').length ?? 0;
  return (
    <div className="sheet-bar">
      {elsewhere && (
        <p className="sheet-hint">
          Une soirée est déjà en calcul ({shortDay(batch.date)}).{' '}
          <Link href={`/basket?jour=${batch.date}`} replace>
            Voir
          </Link>
        </p>
      )}
      <button
        className="btn-soiree"
        disabled={running}
        onClick={() => void startBatch(day, todo)}
        title={elsewhere ? undefined : `Simule les ${todo.length} matchs à venir de ce jour, en parallèle`}
      >
        {mine ? 'Soirée en cours' : withCompos ? 'Simuler toute la soirée avec les compos' : 'Simuler toute la soirée'}
        <span className="n">{mine ? `${done}/${batch.items.length}` : `${todo.length} match${todo.length > 1 ? 's' : ''}`}</span>
      </button>
    </div>
  );
}

/** Suivi de la soirée : une ligne remplie au fil des matchs publiés, le chrono et la légende (publiés, en calcul, en file, échecs). */
function BatchTracker({ b }: { b: Batch }) {
  const running = isRunning(b);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  const n = b.items.length;
  const count = (f: (s: ItemState) => boolean) => b.items.filter((i) => f(i.state)).length;
  const done = count((s) => s === 'done');
  const failed = count((s) => s === 'failed');
  const calc = count((s) => s === 'running');
  const wait = count((s) => s === 'queued' || s === 'sending');
  const s = Math.max(0, Math.round(((b.endedAt ?? now) - b.at) / 1000));
  const first = b.items.find((i) => i.state === 'failed' && i.error)?.error;
  // Soirée finie : le suivi se ferme seul (un peu plus tard s'il y a des échecs, le temps de les voir).
  useEffect(() => {
    if (running) return;
    const t = window.setTimeout(dismissBatch, failed ? 10000 : 4000);
    return () => window.clearTimeout(t);
  }, [running, failed]);
  return (
    <section className="batch" aria-live="polite">
      <div className="batch-head">
        <p className="batch-title">
          {running ? 'Simulation de la soirée' : failed ? 'Soirée simulée, avec des échecs' : 'Soirée simulée'} <span>· {shortDay(b.date)}</span>
        </p>
        <span className="batch-clock mono">
          {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
        </span>
        {!running && (
          <button className="batch-x" onClick={dismissBatch} aria-label="Fermer le suivi">
            <X size={14} weight="bold" />
          </button>
        )}
      </div>
      <ProgressLine done={done} failed={running ? 0 : failed} n={n} running={running} />
      <div className="batch-legend">
        <span>
          <i className="lg-done" /> {done}/{n} publiés
        </span>
        {calc > 0 && (
          <span>
            <i className="lg-run" /> {calc} en calcul
          </span>
        )}
        {wait > 0 && (
          <span>
            <i /> {wait} en file
          </span>
        )}
        {failed > 0 && (
          <span>
            <i className="lg-fail" /> {failed} en échec{first ? ` : ${first}` : ''}
          </span>
        )}
        <span className="muted">{running ? 'Compter 3 à 6 minutes ; le calcul continue si vous quittez la page.' : 'Ouvrez un match pour voir sa simulation.'}</span>
      </div>
    </section>
  );
}

function ScheduleSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement du programme">
      <div className="days">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="sk sk-day" />
        ))}
      </div>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className="sk sk-row" />
      ))}
    </div>
  );
}
