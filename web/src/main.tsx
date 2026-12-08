// Point d'entrée : en-tête, routes (programme, fiche de match, simulations), pied de page.
import { Component, lazy, StrictMode, Suspense, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist'; // texte, menus et badges
import '@fontsource-variable/geist-mono'; // heures, cotes, scores
import '@fontsource-variable/archivo/wdth.css'; // titres très gras et serrés de l'affiche RAZZIA, cote sous le rond
import '@fontsource-variable/host-grotesk'; // chiffres des cercles de probabilité
import { CaretRight } from '@phosphor-icons/react';
import './styles.css';
import './reveal.ts'; // les blocs des fiches s'animent en arrivant à l'écran
import { listSims, loadProgramme, matchPath, type Programme, type SimEntry } from './data.ts';
import { MatchPage } from './match.tsx';
import { SchedulePage } from './schedule.tsx';
import { GuestBar, TopBar } from './topbar.tsx';
import { SlipBar, SuiviPage, TicketWatcher } from './suivipage.tsx';
import { Toasts } from './toast.tsx';
import { TennisMatchPage, TennisSchedulePage } from './tennis.tsx';
import { FootMatchPage, FootSchedulePage } from './foot.tsx';
import { Empty, LIVE, Link, TeamMark, useLocation } from './ui.tsx';
import { AccountPage, PricingPage } from './billing.tsx';
import { PaymentPage } from './paiement.tsx';
import { Paywall } from './abonnement.tsx';
import { useAuth } from './auth.ts';
import { usePlan } from './plan.ts';
import { Landing, landingPage } from './landing.tsx';
import { LEGAL, LegalLinks, LegalPage, NotFound } from './legal.tsx';
import { Logo } from './logo.tsx';

// Simulation en direct : chargée à part, pour ne pas alourdir les programmes.
const LivePage = lazy(() => import('./live.tsx').then((m) => ({ default: m.LivePage })));
const LiveMatchPage = lazy(() => import('./live.tsx').then((m) => ({ default: m.LiveMatchPage })));
// Nouveau site d'accueil en construction (/nvsite) : chargé à part, ne remplace rien.
const NvSite = lazy(() => import('./nvsite.tsx').then((m) => ({ default: m.NvSite })));
const isNv = (p: string) => p.replace(/\/$/, '') === '/nvsite';

// Dernier sport ouvert : à l'ouverture du site ou de l'appli (adresse « / »), on revient sur son programme.
const LAST_SPORT = 'razzia-sport';
const sportOf = (p: string) => (p === '/tennis' || p.startsWith('/tennis/') ? 'tennis' : p === '/basket' || p.startsWith('/match/') ? 'basket' : p === '/foot' || p.startsWith('/foot/') ? 'foot' : undefined);
try {
  const last = localStorage.getItem(LAST_SPORT);
  if (location.pathname === '/' && (last === 'tennis' || last === 'basket')) history.replaceState(history.state, '', `/${last}${location.search}${location.hash}`);
} catch {
  /* stockage indisponible : programme foot par défaut */
}

// Compte (connexion) en ligne, sans paiement branché ; abonnement prêt, activé seulement par VITE_BILLING=1 au build.
const BILLING = import.meta.env.VITE_BILLING === '1';

/** Filet de sécurité : si une page plante (réponse inattendue d'un serveur…), message et bouton plutôt qu'une page
 * blanche ; la barre du haut et le pied de page restent. Remis à zéro à chaque changement de page (key). */
class PageGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page">
        <Empty title="Cette page n'a pas pu s'afficher.">
          <p>Un service a répondu de façon inattendue. Réessayez dans un instant.</p>
          <button className="btn btn-ghost" onClick={() => location.reload()}>
            Recharger
          </button>
        </Empty>
      </div>
    );
  }
}

function App() {
  const { path, search } = useLocation();
  const auth = useAuth();
  const plan = usePlan();
  const m = path.match(/^\/match\/(\d{4}-\d{2}-\d{2})\/([A-Z]{3})-([A-Z]{3})\/?$/);
  const t = path.match(/^\/tennis\/match\/(\d{4}-\d{2}-\d{2})\/(\d+)\/?$/);
  const f = path.match(/^\/foot\/match\/(\d{4}-\d{2}-\d{2})\/(\d+)\/?$/);
  const l = LIVE && path.match(/^\/live\/([a-z0-9-]+)\/?$/);
  const page = m ? (
    <MatchPage key={path} date={m[1]} away={m[2]} home={m[3]} />
  ) : t ? (
    <TennisMatchPage key={path} day={t[1]} id={t[2]} />
  ) : f ? (
    <FootMatchPage key={path} id={f[2]} />
  ) : l ? (
    <LiveMatchPage key={path} id={l[1]} />
  ) : LIVE && path === '/live' ? (
    <LivePage />
  ) : path === '/' || path === '/foot' ? (
    <FootSchedulePage day={search.get('jour')} />
  ) : path === '/tennis' ? (
    <TennisSchedulePage day={search.get('jour')} />
  ) : path === '/simulations' ? (
    <SimsPage />
  ) : BILLING && path === '/abonnement' ? (
    <PricingPage />
  ) : path === '/paiement' ? (
    <PaymentPage />
  ) : path === '/compte' ? (
    <AccountPage />
  ) : path === '/suivi' ? (
    <SuiviPage />
  ) : LEGAL[path] ? (
    <LegalPage path={path} />
  ) : path === '/basket' ? (
    <SchedulePage day={search.get('jour')} />
  ) : (
    <NotFound />
  );
  useEffect(() => {
    const sp = path === '/' ? 'foot' : sportOf(path);
    if (sp) try { localStorage.setItem(LAST_SPORT, sp); } catch { /* stockage indisponible */ }
  }, [path]);
  useEffect(() => {
    document.title = m ? `${m[2]} @ ${m[3]} | Razzia` : LIVE && path.startsWith('/live') ? 'Razzia | Simulation en direct' : path.startsWith('/tennis') ? 'Razzia | Tennis ATP' : path === '/' || path.startsWith('/foot') ? 'Razzia | Football' : path === '/simulations' ? 'Simulations | Razzia' : BILLING && path === '/abonnement' ? 'Abonnement | Razzia' : path === '/paiement' ? 'Paiement | Razzia' : path === '/compte' ? 'Compte | Razzia' : path === '/suivi' ? 'Suivi | Razzia' : landingPage(path) || isNv(path) ? 'Razzia | Simule avant de parier' : LEGAL[path] ? `${LEGAL[path].title} | Razzia` : 'Razzia | Simulations NBA';
  }, [path]);
  // Site réservé aux abonnés (essai, Premium, à vie). Restent ouverts : la page d'accueil, le compte, le paiement, les
  // formules et les pages légales. Visiteur non connecté : la page d'accueil ; connecté sans abonnement : l'offre.
  const open = !BILLING || path === '/compte' || path === '/paiement' || path === '/abonnement' || !!LEGAL[path] || !!landingPage(path) || isNv(path);
  const gate = open ? 'ok' : !auth.ready || (auth.user && !plan.ready) ? 'wait' : !auth.user ? 'landing' : plan.premium ? 'ok' : 'paywall';
  useEffect(() => {
    if (gate === 'landing' && path !== '/') history.replaceState(history.state, '', '/');
  }, [gate, path]);
  if (gate === 'landing')
    return (
      <>
        <Landing path="/accueil" />
        <Toasts />
      </>
    );
  // Barre du dashboard (sports, Suivi, Compte) pour les abonnés seulement ; les autres ont la barre simple.
  const member = !BILLING || (!!auth.user && plan.ready && plan.premium);
  if (isNv(path))
    return (
      <>
        <Suspense fallback={null}>
          <NvSite />
        </Suspense>
        <Toasts />
      </>
    );
  if (landingPage(path))
    return (
      <>
        <Landing path={path} />
        <Toasts />
      </>
    );
  return (
    <>
      {member ? <TopBar /> : <GuestBar signedIn={!!auth.user} />}
      {member && <TicketWatcher />}
      <main>
        <PageGuard key={path}>
          <Suspense fallback={<div className="page"><span className="sk sk-hero" aria-busy="true" /></div>}>
            {gate === 'wait' ? <div className="page"><span className="sk sk-hero" aria-busy="true" /></div> : gate === 'paywall' ? <Paywall /> : page}
          </Suspense>
        </PageGuard>
      </main>
      {member && <SlipBar path={path} />}
      <Toasts />
      <footer className="foot">
        <div className="foot-brand">
          <Logo size={26} className="logo-foot" />
        </div>
        <div className="foot-text">
          <p>
            <b>Razzia</b> analyse les matchs, il ne prend pas de paris.
          </p>
          <p>Jouer comporte des risques : endettement, dépendance. Appelez le 09 74 75 13 13 (appel non surtaxé).</p>
          <LegalLinks />
          <p className="foot-legal">© {new Date().getFullYear()} RAZZIA</p>
        </div>
      </footer>
    </>
  );
}

/** Simulations déjà calculées (branche resultats), reliées aux matchs du programme. */
function SimsPage() {
  const [sims, setSims] = useState<SimEntry[]>();
  const [prog, setProg] = useState<Programme>();
  useEffect(() => {
    listSims(true).then((s) => setSims([...s.values()].sort((a, b) => b.at.localeCompare(a.at))));
    loadProgramme().then(setProg, () => undefined);
  }, []);
  return (
    <div className="page">
      <header className="page-head">
        <h1>Simulations</h1>
        <p className="lede">Les matchs déjà simulés, du plus récent au plus ancien.</p>
      </header>
      {!sims && <span className="sk sk-panel" aria-busy="true" />}
      {sims && sims.length === 0 && (
        <Empty title="Aucune simulation pour l'instant.">
          <Link href="/" className="btn btn-primary">
            Choisir un match
          </Link>
        </Empty>
      )}
      {sims && sims.length > 0 && (
        <section className="league-card">
          <ol className="rows">
            {sims.map((e, i) => {
              const [date, teams] = e.dir.split('_');
              const [away, home] = teams.split('@');
              const g = prog?.games.find((x) => x.date === date && x.away.tri === away && x.home.tri === home);
              const homeFav = e.pHome >= e.pAway;
              return (
                <li key={e.dir}>
                  <Link href={g ? matchPath(g) : `/match/${date}/${away}-${home}`} className="row row-sim" style={{ '--i': i } as CSSProperties}>
                    <div className="row-time">
                      <span className="t">{new Date(`${date}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
                      <span className="pill-tag final">{new Date(e.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="vs-line">
                      <div className="vs-team away">
                        <span className="vs-name">{g?.away.name ?? away}</span>
                        <TeamMark team={g?.away ?? { tri: away }} size="md" />
                      </div>
                      <span className="vs-at">@</span>
                      <div className="vs-team">
                        <TeamMark team={g?.home ?? { tri: home }} size="md" />
                        <span className="vs-name">{g?.home.name ?? home}</span>
                      </div>
                    </div>
                    <span style={{ textAlign: 'center' }}>
                      <span className="conf-pill sim">
                        {homeFav ? home : away} {Math.round(Math.max(e.pHome, e.pAway) * 100)} %
                      </span>
                    </span>
                    <CaretRight size={16} className="row-caret" />
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {sims && sims.length > 0 && <p className="note" style={{ marginTop: 14 }}>Seuls les matchs des 7 prochains jours s'ouvrent avec leur fiche complète.</p>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
