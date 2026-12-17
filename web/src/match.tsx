// Fiche de match : bandeau, onglets Aperçu / Simulation, lancement et suivi de la simulation.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowSquareOut, Basketball, Check, Clock, FirstAidKit, MapPin, WarningCircle } from '@phosphor-icons/react';
import {
  dayLong, line, listSims, loadProgramme, programmeLive, odds, pending, simKey, simStatus, startSim, nbaPair, teamColor, timeLocal,
  type Game, type Injury, type Programme, type SimState,
} from './data.ts';
import { Results } from './results.tsx';
import { BookOdds } from './books.tsx';
import { Empty, FicheMarble, glow, Link, SimProgress, TeamMark, longestWord } from './ui.tsx';
import { WarpBg } from './shaders.tsx';
import { toast } from './toast.tsx';
import { usePrices } from './useodds.ts';
import { nbaTarget, withNbaPrices } from './oddsdata.ts';
import type { OddsGame } from '../../src/odds/prices.ts';

type Tab = 'apercu' | 'sim';

export function MatchPage({ date, away, home }: { date: string; away: string; home: string }) {
  const [prog, setProg] = useState<Programme>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    loadProgramme().then(setProg, (e: Error) => setError(e.message));
  }, []);
  // Match en cours : score et quart-temps relus toutes les 20 s.
  const live = programmeLive(prog);
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => { if (!document.hidden) loadProgramme(true).then(setProg, () => undefined); }, 20_000);
    return () => window.clearInterval(t);
  }, [live]);
  const baseGame = prog?.games.find((x) => x.date === date && x.away.tri === away && x.home.tri === home);
  const prices = usePrices('nba', baseGame ? [nbaTarget(baseGame)] : [], 5000);
  const g = baseGame && withNbaPrices(baseGame, prices.get(baseGame.id));

  return (
    <div className="page">
      <Link href={`/basket?jour=${date}`} back className="back">
        <ArrowLeft size={16} /> Programme
      </Link>
      {error && <Empty title="Le programme n'a pas pu être chargé.">{error}</Empty>}
      {!prog && !error && <span className="sk sk-hero" aria-busy="true" />}
      {prog && !g && <Empty title="Match introuvable dans les 7 prochains jours." />}
      {g && <Match g={g} injuries={prog!.injuries} prices={prices.get(g.id)} />}
    </div>
  );
}

/** État de la simulation d'un match, avec reprise du suivi après rechargement. */
function useSim(g: Game) {
  const key = simKey(g);
  const [state, setState] = useState<SimState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const poll = useCallback(async () => {
    window.clearTimeout(timer.current);
    const p = pending.get(key);
    try {
      const s = await simStatus(g, p?.req);
      setState(s);
      // Calcul lancé ailleurs (autre appareil, autre visiteur, relance d'avant-match) : suivi ici aussi.
      if (!p && (s.status === 'queued' || s.status === 'running') && s.req) pending.set(key, { req: s.req, at: s.startedAt ? Date.parse(s.startedAt) : Date.now() });
      if (s.status === 'queued' || s.status === 'running') timer.current = window.setTimeout(poll, 5000);
      else if (p) {
        if (s.status === 'done' && s.relaunchFailed)
          toast({ tone: 'bad', title: 'La relance a échoué', text: 'Les résultats affichés sont ceux de la simulation précédente.' });
        pending.clear(key);
        void listSims(true);
      }
    } catch (e) {
      setState({ status: 'failed', error: (e as Error).message });
    }
  }, [key]); // Les nouvelles cotes ne relisent pas la simulation existante.

  useEffect(() => {
    void poll();
    return () => window.clearTimeout(timer.current);
  }, [poll]);

  const launch = async () => {
    setBusy(true);
    // Suivi affiché dès le clic, sans attendre la réponse du serveur.
    setState((s) => ({ status: 'queued', previous: s.status === 'done' ? s.result : undefined }));
    try {
      const req = await startSim(g);
      pending.set(key, { req, at: Date.now() });
      timer.current = window.setTimeout(poll, 4000);
    } catch (e) {
      setState({ status: 'failed', error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return { state, busy, launch, since: pending.get(key)?.at };
}

function Match({ g, injuries, prices }: { g: Game; injuries: Record<string, Injury[]>; prices?: OddsGame }) {
  const sim = useSim(g);
  const [tab, setTab] = useState<Tab | undefined>();
  const s = sim.state.status;
  // Onglet par défaut : la simulation (on la lance depuis cet onglet si elle n'existe pas encore).
  const current: Tab = tab ?? 'sim';

  return (
    // Ronds de la fiche : marbre à la couleur de l'en-tête (équipe à domicile).
    <FicheMarble.Provider value={glow(teamColor(g.home))}>
      <Hero g={g} />
      <div className="tabs-row" role="tablist">
        <button role="tab" aria-selected={current === 'apercu'} className={`tab-big${current === 'apercu' ? ' is-on' : ''}`} onClick={() => setTab('apercu')}>
          Aperçu
        </button>
        <button role="tab" aria-selected={current === 'sim'} className={`tab-big glow${current === 'sim' ? ' is-on' : ''}`} onClick={() => setTab('sim')}>
          Simulation
          {(s === 'queued' || s === 'running') && <span className="dot" aria-label="en cours" />}
        </button>
      </div>

      <div className="tab-panel" key={current}>
        {current === 'apercu' ? <Overview g={g} injuries={injuries} prices={prices} /> : <SimPanel g={g} {...sim} />}
      </div>
    </FicheMarble.Provider>
  );
}

function Hero({ g }: { g: Game }) {
  const pair = nbaPair(g.away, g.home);
  const team = (side: 'away' | 'home') => (
    <div className={`hero-team ${side}`}>
      <TeamMark team={g[side]} size="xl" />
      <div>
        <p className="hero-name" style={{ '--w': longestWord(g[side].name) } as CSSProperties}>{g[side].name}</p>
        <p className="hero-rec">
          <span>{g[side].city}</span>
          {g[side].record && (
            <>
              <span className="hero-rec-sep"> | </span>
              <span>{g[side].record}</span>
            </>
          )}
        </p>
      </div>
    </div>
  );
  return (
    <header className="hero mesh mesh-teams has-shader" style={{ '--away': pair.away, '--home': pair.home } as CSSProperties}>
      <WarpBg c1={glow(teamColor(g.home))} mono />
      <div className="hero-meta">
        <span>
          <Basketball size={15} /> NBA
        </span>
        {g.venue && (
          <>
            <i />
            <span>
              <MapPin size={15} /> {g.venue}
            </span>
          </>
        )}
      </div>
      <div className="hero-grid">
        {team('away')}
        <div className="hero-mid">
          {g.state === 'pre' ? (
            <>
              <span className="hero-vs" aria-hidden="true">
                VS
              </span>
              <span className="hero-time">{timeLocal(g.start)}</span>
            </>
          ) : (
            <>
              <span className="hero-score">
                {g.away.score ?? '-'}
                <span className="muted">:</span>
                {g.home.score ?? '-'}
              </span>
              <span className="hero-time">{g.state === 'in' ? g.detail : 'Final'}</span>
            </>
          )}
        </div>
        {team('home')}
      </div>
      <p className="hero-date">{dayLong(g.date)}</p>
    </header>
  );
}

function Overview({ g, injuries, prices }: { g: Game; injuries: Record<string, Injury[]>; prices?: OddsGame }) {
  return (
    <div className="results">
      <section className="box">
        <div className="box-head">
          <span className="box-icon">
            <Clock size={18} />
          </span>
          Informations du match
        </div>
        <dl className="info3">
          <div>
            <dt>Salle</dt>
            <dd>{[g.venue, g.city].filter(Boolean).join(', ') || 'Non communiquée'}</dd>
          </div>
          <div>
            <dt>Coup d'envoi</dt>
            <dd>
              {new Date(g.start).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' })} à {timeLocal(g.start)}
            </dd>
          </div>
          <div>
            <dt>Diffusion (US)</dt>
            <dd>{g.tv.join(', ') || 'Non communiquée'}</dd>
          </div>
        </dl>
      </section>

      <div className="aside" style={{ position: 'static', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <OddsBox g={g} />
        <Absences g={g} injuries={injuries} />
        {g.state === 'pre' && <BookOdds g={g} current={prices} />}
      </div>
    </div>
  );
}

function OddsBox({ g }: { g: Game }) {
  const o = g.odds;
  const sp = (v: number) => (v > 0 ? `+${line(v)}` : v === 0 ? 'PK' : line(v));
  return (
    <section className="box">
      <div className="box-head">
        <span className="box-icon">
          <Basketball size={18} />
        </span>
        Cotes{o?.provider ? ` ${o.provider}` : ''}
      </div>
      <div className="box-body">
        {!o ? (
          <p className="muted">Cotes pas encore publiées.</p>
        ) : (
          <table className="odds-t">
            <thead>
              <tr>
                <th />
                <th>Handicap</th>
                <th>Vainqueur</th>
              </tr>
            </thead>
            <tbody>
              {(['away', 'home'] as const).map((side) => (
                <tr key={side}>
                  <td>
                    <span>
                      <TeamMark team={g[side]} size="sm" /> {g[side].name}
                    </span>
                  </td>
                  <td className="mono">
                    {o.spreadHome != null ? sp(side === 'home' ? o.spreadHome : -o.spreadHome) : '-'}{' '}
                    <span className="muted">{odds((side === 'home' ? o.spreadOddsHome : o.spreadOddsAway) ?? undefined)}</span>
                  </td>
                  <td className="mono strong">{odds(side === 'home' ? o.mlHome : o.mlAway)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total de points</td>
                <td className="mono" colSpan={2}>
                  {o.total != null ? line(o.total) : '-'}
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </section>
  );
}

function Absences({ g, injuries }: { g: Game; injuries: Record<string, Injury[]> }) {
  const rank = (s: string) => (/out/i.test(s) ? 0 : /doubt/i.test(s) ? 1 : /question/i.test(s) ? 2 : 3);
  return (
    <section className="box">
      <div className="box-head">
        <span className="box-icon">
          <FirstAidKit size={18} />
        </span>
        Absences et incertitudes
      </div>
      <div className="box-body">
        {(['away', 'home'] as const).map((side) => {
          const t = g[side];
          const list = [...(injuries[t.tri] ?? [])].sort((a, b) => rank(a.status) - rank(b.status));
          return (
            <div key={side} className="inj-team">
              <p className="inj-head">
                <TeamMark team={t} size="sm" /> {t.name}
              </p>
              {list.length === 0 ? (
                <p className="muted small">Aucun joueur signalé.</p>
              ) : (
                <ul className="inj">
                  {list.map((i) => (
                    <li key={i.name} title={i.detail}>
                      <span>{i.name}</span>
                      <span className={`inj-st inj-${rank(i.status)}`}>{frStatus(i.status)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <p className="muted small">Absent : exclu des simulations. Incertain ou douteux : joue dans une partie des simulations seulement.</p>
      </div>
    </section>
  );
}
const frStatus = (s: string) =>
  ({ Out: 'Absent', Doubtful: 'Douteux', Questionable: 'Incertain', 'Day-To-Day': 'Au jour le jour', Probable: 'Probable' } as Record<string, string>)[s] ?? s;

function SimPanel({ g, state, busy, launch, since }: { g: Game } & ReturnType<typeof useSim>) {
  if (state.status === 'loading') return <span className="sk sk-panel" aria-busy="true" />;
  if (state.status === 'done') return <Results r={state.result} g={g} onRelaunch={launch} busy={busy} />;
  if (state.status === 'queued' || state.status === 'running') return <Progress state={state} since={since} />;
  // Match déjà commencé sans simulation : on ne simule jamais un match commencé.
  if (state.status === 'none' && g.state !== 'pre')
    return (
      <section className="launch">
        <h2>
          Match commencé, <em>pas de simulation.</em>
        </h2>
        <p className="lede">Ce match n'a pas été simulé avant le coup d'envoi. Razzia ne simule jamais un match déjà commencé.</p>
      </section>
    );

  return (
    <section className="launch">
      {state.status === 'failed' && (
        <div className="alert" role="alert">
          <WarningCircle size={20} weight="bold" />
          <div>
            <p>La simulation n'a pas abouti.</p>
            {state.error && <p className="small muted">{state.error}</p>}
            {state.url && (
              <a className="small" href={state.url} target="_blank" rel="noreferrer">
                Voir le détail <ArrowSquareOut size={12} />
              </a>
            )}
          </div>
        </div>
      )}
      <h2>
        {g.away.name} contre {g.home.name}, <em>joué 25 000 fois.</em>
      </h2>
      <p className="lede">
        Possession par possession : rotations, fautes, fins de match, adresse par zone et défenseurs probables. Il en sort les probabilités de victoire, du
        handicap, du total et les stats de chaque joueur.
      </p>
      <div className="launch-facts">
        <div>
          <b>25 000</b>
          <span>matchs simulés</span>
        </div>
        <div>
          <b>2 600+</b>
          <span>matchs de play-by-play</span>
        </div>
        <div>
          <b>3-6 min</b>
          <span>pour le résultat</span>
        </div>
      </div>
      <button className="btn btn-primary btn-blue btn-lg" onClick={launch} disabled={busy || g.state === 'post'}>
        {busy && <span className="spin" />}{busy ? 'Lancement' : 'Lancer la simulation'}
      </button>
      {g.state === 'post' && <p className="small muted">Match terminé.</p>}
    </section>
  );
}

function Progress({ state, since }: { state: Extract<SimState, { status: 'queued' | 'running' }>; since?: number }) {
  return (
    <SimProgress
      queued={state.status === 'queued'}
      start={since ?? (state.startedAt ? Date.parse(state.startedAt) : undefined)}
      title="On joue le match."
      steps={['Demande envoyée', 'Données du jour : effectifs, absences, cotes', '25 000 simulations', 'Publication des résultats']}
      prep={70}
      note="Compter 3 à 6 minutes, un peu plus pour la toute première simulation. La page se met à jour seule, et la simulation continue si vous la quittez."
    />
  );
}
