// Résultats des 25 000 simulations : verdict et niveau de confiance d'abord, puis les paris, et le détail (signaux,
// joueurs à suivre, match typique, duel statistique, profil de tir, joueurs).
import { useContext, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { SideColors } from './flags.ts';
import { ArrowsLeftRight, Check, FirstAid, Plus, Coins, ShieldCheck } from '@phosphor-icons/react';
import { starsOut } from './stars.ts';
import type { Leg } from './suivi.ts';
import { FollowBtn } from './follow.tsx';
import { MoneyFlow } from './money.tsx';
import { line, matchPath, n1, noVig, pct, pct0, nbaPair, teamColor, type Game, type Result } from './data.ts';
import { buildCategories, calOT, EARLY_GAMES, gamesPlayed, isFlip, ladder, MIN_ODDS, orderCats, SAFE_COVER, SURE, type Category, type Outcome } from './picks.ts';
import { TypicalGame } from './typical.tsx';
import { ShotProfile } from './court.tsx';
import { Signals } from './signals.tsx';
import { Callout, glow, Link, Ring, Segmented, TeamMark } from './ui.tsx';
import { HotStrip, LineupNotice } from './hot.tsx';

type Dist = Result['margin'];
const range = (d: Dist) => `${Math.round(d.p10)}-${Math.round(d.p90)}`;
const pctInt = (v: number) => `${Math.round(v * 100)} %`;

/** Variables CSS des couleurs des deux camps (équipes ou joueurs) : marbre des ronds, barres, graphiques, cartes de tir. */
/** Lignes de stats des fiches : toujours bleu pour le domicile, rouge pour l'extérieur (les ronds et l'affiche gardent
 * les couleurs des clubs, passées à part). */
const HOME_BAR = '#2272e0', AWAY_BAR = '#e2232b';
export const marbleVars = (_c: { home: string; away: string }, homeFav: boolean) =>
  ({ '--team-a': AWAY_BAR, '--team-h': HOME_BAR, '--fav': homeFav ? HOME_BAR : AWAY_BAR }) as CSSProperties;

export function Results({ r, g, onRelaunch, busy }: { r: Result; g: Game; onRelaunch: () => void; busy: boolean }) {
  // Couleurs des équipes, comme le marbre de l'en-tête : barres de stats et ronds animés aux couleurs des camps.
  const pH = r.market?.blendedHome ?? r.pHome;
  const sides = useMemo(() => { const c = nbaPair(g.away, g.home); return { home: glow(c.home), away: glow(c.away) }; }, [g]);
  return (
    <SideColors.Provider value={sides}>
    <div className="results team-marble" style={marbleVars(sides, pH >= 0.5)}>
      <div className="res-head">
        <span className="slash">{r.n.toLocaleString('fr-FR')} matchs simulés</span>
      </div>
      {/* Pas de « Relancer » : une simulation faite reste ; seul l'avis des compos propose « Relancer avec les compos ». */}
      <LineupNotice r={r} g={g} onRelaunch={onRelaunch} busy={busy} />
      <Verdict r={r} g={g} />
      <Section i={0} title="Pronostics par catégorie" tag="issue la plus fréquente">
        <Categories r={r} g={g} />
      </Section>
      <NbaMoney r={r} g={g} />
      <Signals r={r} g={g} />
      <HotStrip r={r} g={g} />
      {r.typical && (
        <Section i={1} title="Le match typique" tag="déroulé le plus probable">
          <TypicalGame t={r.typical} g={g} />
        </Section>
      )}
      <Section i={2} title="Duel statistique" tag="match moyen simulé">
        <Duel r={r} g={g} />
      </Section>
      {r.shotProfile && (
        <Section i={2} title="Profil de tir" tag="zones, défense, contre-attaque">
          <ShotProfile r={r} g={g} />
        </Section>
      )}
      <Section i={3} title="Joueurs" tag="projections">
        <Players r={r} g={g} />
      </Section>
      <H2H r={r} g={g} />
      <p className="footnote">
        {r.meta ? `Données jusqu'au ${new Date(r.meta.dataThrough).toLocaleDateString('fr-FR')}, ${r.meta.gamesUsed.toLocaleString('fr-FR')} matchs analysés. ` : ''}
        Les probabilités décrivent le modèle, pas une certitude : à confronter aux annonces de dernière minute. Jouer comporte des risques.
      </p>
    </div>
    </SideColors.Provider>
  );
}

// Niveaux de confiance, mesurés sur toute la saison 2025-26 (1 230 matchs) : à 77 % ou plus (un match sur quatre), le
// moteur voit juste 84,6 % du temps. Sous 66 % (65,9 % compris) : pile ou face, le handicap passe devant.
// Gros désaccord avec le marché en début de saison (octobre-novembre) : le marché voit l'autre équipe favorite, avec au
// moins 20 points d'écart. Saison 2025-26 : le moteur n'a eu raison que 5 fois sur 10 sur ces matchs. Le favori ne change pas.
const DISAGREE = 0.2;

interface Confidence {
  side: 'home' | 'away';
  p: number; // probabilité Razzia du favori
  engine: number; // probabilité du moteur seul
  book?: number; // marché sans marge
  tier: 'sure' | 'flip' | 'normal';
  disagree: boolean;
  hedge?: { title: string; p: number }; // handicap qui passe dans au moins 80 % des simulations
  early: boolean; // une équipe a joué moins de 5 matchs cette saison
}

function confidenceOf(r: Result, g: Game): Confidence {
  const pHome = r.market?.blendedHome ?? r.pHome;
  const side = pHome >= 0.5 ? 'home' : 'away';
  const p = side === 'home' ? pHome : 1 - pHome;
  const tier = isFlip(r, p) ? 'flip' : p >= SURE ? 'sure' : 'normal';
  const early = gamesPlayed(r) < EARLY_GAMES;
  // Match serré : le favori avec des points d'avance (gagne, ou perd de peu), la ligne la plus exigeante à 80 % ou plus.
  const cover = (x: { line: number; pHomeCover: number }) => (side === 'home' ? x.pHomeCover : 1 - x.pHomeCover);
  const lineOf = (x: { line: number }) => (side === 'home' ? x.line : -x.line);
  const h = ladder(r).filter((x) => cover(x) >= SAFE_COVER && cover(x) > p && cover(x) <= 1 / MIN_ODDS && lineOf(x) > 0).sort((a, b) => cover(a) - cover(b))[0];
  const hedge = h ? { title: `${g[side].name} +${line(lineOf(h))}`, p: cover(h) } : undefined;
  const book = r.market?.bookHome != null ? (side === 'home' ? r.market.bookHome : 1 - r.market.bookHome) : undefined;
  const month = Number(g.date.slice(5, 7));
  const disagree = book != null && book < 0.5 && p - book >= DISAGREE && (month === 10 || month === 11);
  return { side, p, engine: side === 'home' ? r.pHome : r.pAway, book, tier, disagree, hedge, early };
}

function ConfidenceBadge({ c, g }: { c: Confidence; g: Game }) {
  if (c.tier === 'sure')
    return (
      <Callout tone="badge-sure" icon={<ShieldCheck size={19} weight="light" />} title="Razzia assuré">
        <p>Quand le moteur est aussi sûr de lui, il a vu juste 85 % du temps sur la saison passée (un match sur quatre).</p>
      </Callout>
    );
  if (c.tier === 'flip')
    return (
      <Callout tone="badge-flip" icon={<Coins size={20} weight="fill" />} title="Pile ou face">
        <p>
          {c.early && c.p >= 0.66
            ? `Début de saison : moins de 5 matchs joués, les équipes repartent de zéro. ${g[c.side].name} reste favori, mais rien n'est sûr.`
            : `${g[c.side].name} reste favori, mais d'un rien : match imprévisible.`}
          {c.hedge ? (
            <>
              {' '}Plus sûr : <b>{c.hedge.title}</b> (passe dans {pct(c.hedge.p)} des simulations).
            </>
          ) : (
            ' Mieux vaut passer ce match.'
          )}
        </p>
      </Callout>
    );
  return null;
}

/** Star du cinq de départ absente : simple avertissement, ne change pas le pronostic. */
function StarOutBadge({ r, g }: { r: Result; g: Game }) {
  const out = starsOut(r);
  if (!out.length) return null;
  const sides = [...new Set(out.map((x) => x.side))];
  return (
    <Callout tone="badge-hurt" icon={<FirstAid size={19} weight="fill" />} title={out.length > 1 ? 'Stars absentes' : 'Star absente'}>
      <p>
        {sides
          .map((k) => {
            const names = out.filter((x) => x.side === k).map((x) => x.name);
            return `${names.join(' et ')} (${g[k].name}), ${names.length > 1 ? 'titulaires absents' : 'titulaire absent'} ce soir`;
          })
          .join(' ; ')}
        . Le moteur en tient compte ; c'est un avertissement.
      </p>
    </Callout>
  );
}

function MarketBadge({ c, g }: { c: Confidence; g: Game }) {
  if (!c.disagree || c.book == null) return null;
  const other = g[c.side === 'home' ? 'away' : 'home'];
  return (
    <Callout tone="badge-market" icon={<ArrowsLeftRight size={19} weight="light" />} title="Désaccord avec le marché">
      <p>
        Le marché voit <b>{other.name}</b> favori ({pct(1 - c.book)}). En début de saison, sur des écarts aussi grands, le moteur
        n'a eu raison que 5 fois sur 10 la saison passée : prudence.
      </p>
    </Callout>
  );
}

function Section({ title, tag, i = 0, right, children }: { title: string; tag?: string; i?: number; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="section" style={{ '--i': i } as CSSProperties}>
      <div className="section-head">
        <h3>{title}</h3>
        {right ?? (tag && <span className="slash">{tag}</span>)}
      </div>
      {children}
    </section>
  );
}

function Verdict({ r, g }: { r: Result; g: Game }) {
  const c = confidenceOf(r, g);
  const fav = g[c.side];
  const pFav = c.p;
  const bookFav = c.book;
  // La barre reprend la probabilité Razzia affichée (moteur, cote d'ouverture et mouvement de cote).
  const pH = r.market?.blendedHome ?? r.pHome;
  const win = useMemo(() => buildCategories(r, g).flatMap((c) => c.items).find((o) => o.id === 'win'), [r, g]);
  return (
    <section className={`verdict verdict-${c.tier}`}>
      {win?.warn && <span className={`odds-warn verdict-warn${win.warn === 'Risqué' ? ' risky' : ''}`}>{win.warn}</span>}
      <div className="verdict-ring">
        <Ring value={pFav} format={pctInt} label="Victoire" marble={glow(teamColor(fav))} />
      </div>
      <div>
        <span className="caps">Favori Razzia</span>
        <p className="verdict-team">
          <TeamMark team={fav} size="md" /> {fav.city} {fav.name}
        </p>
        <p className="verdict-sub">
          Probabilité de victoire <b className="num">{pct(pFav)}</b>
.
        </p>
        <PickOdds o={win} />
        <ConfidenceBadge c={c} g={g} />
        <MarketBadge c={c} g={g} />
        <StarOutBadge r={r} g={g} />
        {c.tier !== 'flip' && c.hedge && (
          // Fin de match serrée : le favori avec des points d'avance couvre aussi une défaite de peu.
          <p className="hedge-line">
            Plus sûr : <b>{c.hedge.title}</b>, passe dans {pct(c.hedge.p)} des simulations (couvre une défaite de peu).
          </p>
        )}
        <div className="split" role="img" aria-label={`${g.away.tri} ${pct(1 - pH)}, ${g.home.tri} ${pct(pH)}`}>
          {/* Le favori en clair, l'autre équipe éteinte : même lecture que le cercle. */}
          <div className="split-bar">
            <span className={`a${c.side === 'away' ? ' is-fav' : ''}`} style={{ flexGrow: 1 - pH }} />
            <span className={`h${c.side === 'home' ? ' is-fav' : ''}`} style={{ flexGrow: pH }} />
          </div>
          <div className="split-legend">
            <span className={c.side === 'away' ? 'is-fav' : ''}>
              {g.away.tri} {pct(1 - pH)}
            </span>
            <span className={c.side === 'home' ? 'is-fav' : ''}>
              {pct(pH)} {g.home.tri}
            </span>
          </div>
        </div>
      </div>
      <dl className="verdict-side">
        {bookFav != null && (
          <div>
            <dt>Marché sans marge</dt>
            <dd>
              {pct(bookFav)} <Delta v={pFav - bookFav} />
            </dd>
          </div>
        )}
        <div>
          <dt>Prolongation</dt>
          <dd>{pct(calOT(r.pOT))}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Où va l'argent : cote sans marge du favori Razzia à l'ouverture, au moment de la simulation, et maintenant. */
function NbaMoney({ r, g }: { r: Result; g: Game }) {
  const pH = r.market?.blendedHome ?? r.pHome;
  const side = pH >= 0.5 ? 'home' : 'away';
  const fav = (p?: number) => (p == null ? undefined : side === 'home' ? p : 1 - p);
  const now = noVig(g.odds?.mlHome, g.odds?.mlAway)?.[0];
  const pts = [
    { label: 'Ouverture', p: fav(r.market?.bookHomeOpen) },
    { label: 'Simulation', p: fav(r.market?.bookHome) },
    ...(g.state === 'pre' ? [{ label: 'Maintenant', p: fav(now) }] : []),
  ].filter((x): x is { label: string; p: number } => x.p != null && x.p > 0);
  if (pts.length < 2) return null;
  return (
    <Section i={1} title="Où va l'argent" tag="cote du favori, sans marge">
      <MoneyFlow fav={g[side].name} other={g[side === 'home' ? 'away' : 'home'].name} points={pts.map((x) => ({ label: x.label, odds: 1 / x.p }))} />
    </Section>
  );
}

/** Confrontations des deux dernières saisons, comme au tennis : vainqueur, score, favori d'avant-match, date. */
function H2H({ r, g }: { r: Result; g: Game }) {
  const list = [...(r.h2h?.meetings ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) return null;
  const other = (tri: string) => (tri === g.home.tri ? g.away.tri : g.home.tri);
  const name = (tri: string) => (tri === g.home.tri ? g.home.name : g.away.name);
  const winOf = (m: (typeof list)[number]) => (m.hs > m.as ? m.homeTri : other(m.homeTri));
  const homeWins = list.filter((m) => winOf(m) === g.home.tri).length;
  return (
    <Section i={3} title="Confrontations" tag={`${homeWins}-${list.length - homeWins} pour ${g.home.name}`}>
      <ul className="t-list h2h-list">
        {list.map((m) => {
          const w = winOf(m);
          const fav = m.expHome >= 0 ? m.homeTri : other(m.homeTri);
          return (
            <li key={m.date}>
              <span className={`t-res ${w === g.home.tri ? 'w' : 'l'}`}>{name(w)}</span>
              <span>
                {other(m.homeTri)} @ {m.homeTri} <span className="mono">{m.as}-{m.hs}</span>
              </span>
              <span className="muted">{w === fav ? `favori : ${name(fav)}` : `surprise, favori : ${name(fav)}`}</span>
              <span className="mono muted">{new Date(m.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Delta({ v }: { v: number }) {
  const pts = v * 100;
  return <span className={`delta ${pts > 0 ? 'up' : ''}`}>{`${pts > 0 ? '+' : pts < 0 ? '-' : ''}${n1(Math.abs(pts))} pt`}</span>;
}

function Categories({ r, g }: { r: Result; g: Game }) {
  const cats = useMemo(() => buildCategories(r, g), [r, g]);
  const ctx: MatchCtx = {
    sport: 'nba', date: g.date, start: g.start, path: matchPath(g),
    match: { home: g.home.tri, away: g.away.tri, homeName: g.home.name, awayName: g.away.name },
  };
  return <PickTabs cats={cats} n={r.n} ctx={ctx} />;
}

/** Onglets de pronostics et la carte de l'issue retenue : NBA, tennis et foot. */
/** Le match d'un pari, pour l'ajouter au suivi. */
export type MatchCtx = Pick<Leg, 'sport' | 'date' | 'start' | 'match' | 'path'>;

export function PickTabs({ cats: raw, n, ctx, keepOrder }: { cats: Category[]; n: number; ctx?: MatchCtx; keepOrder?: boolean }) {
  const cats = useMemo(() => orderCats(raw, { keepOrder }), [raw, keepOrder]);
  const [id, setId] = useState(cats[0]?.id);
  const cat = cats.find((c) => c.id === id) ?? cats[0];
  if (!cat) return null;
  return (
    <>
      <div className="cat-tabs">
        <Segmented<string>
          ariaLabel="Catégorie de pari"
          value={cat.id}
          onChange={setId}
          options={cats.map((c) => ({
            value: c.id,
            // Pas de point sur les onglets : les pastilles (Déconseillé, Risqué, Safe) restent sur les pronostics.
            label: c.label,
          }))}
        />
      </div>
      <p className="note">Pour chaque pari, l'issue qui se produit le plus souvent sur les {n.toLocaleString('fr-FR')} matchs simulés. La cote est affichée pour comparaison.</p>
      <div key={cat.id} className="cat-body">
        {cat.items.map((o) => (
          <OutcomeCard key={o.id} o={o} n={n} ctx={ctx} />
        ))}
      </div>
    </>
  );
}

const dec = (v: number, n = 2) => v.toFixed(n).replace('.', ',');

/** Sous « Probabilité de victoire » : la cote du bookmaker, sinon la cote calculée par Razzia, marquée « Cote Razzia ». */
export function PickOdds({ o }: { o?: Outcome }) {
  const v = o?.odds ?? o?.fair;
  if (!o || v == null) return null;
  return (
    <p className="ring-odds">
      {o.odds != null ? 'Cote' : 'Cote Razzia'} <b>{dec(v)}</b>
    </p>
  );
}

/** À gauche du titre d'un pari : logo de l'équipe, ou photo du joueur (initiales si elle manque). */
function PickWho({ who }: { who: NonNullable<Outcome['who']> }) {
  const [failed, setFailed] = useState(0);
  if (who.tri) return <TeamMark team={{ tri: who.tri, color: who.color, logo: who.logo }} size="md" />;
  const srcs = [who.photo, who.alt].filter((x): x is string => !!x);
  return (
    <span className="t-ava t-ava-md" aria-hidden="true">
      {failed < srcs.length ? <img key={srcs[failed]} src={srcs[failed]} alt="" loading="lazy" onError={() => setFailed(failed + 1)} /> : (who.name ?? '').split(' ').map((x) => x[0]).slice(0, 2).join('')}
    </span>
  );
}

/** « Suivre » : ajoute ce pari au ticket en préparation (page Suivi), ou l'en retire ; complète un ticket au besoin. */
function FollowButton({ o, ctx }: { o: Outcome; ctx: MatchCtx }) {
  const key = `${ctx.sport}:${ctx.date}:${ctx.match.id ?? `${ctx.match.away}@${ctx.match.home}`}:${o.id}`;
  return <FollowBtn leg={() => ({ ...ctx, key, oid: o.id, title: o.title, odds: o.odds ?? o.mkt ?? o.fair, fair: (o.odds ?? o.mkt) == null, p: o.p, bet: o.bet!, at: '', ...(o.dist ? { dist: o.dist } : {}) })} />;
}

/** Règle des cotes : la cote juste Razzia (1 / fréquence) au-dessus, la cote du bookmaker en dessous. Écart vert quand
 * le pari est une Value au sens de Razzia (65 % ou plus, cote d'au moins 1,35), gris sinon. */
function OddsRuler({ fair, odds, p, value }: { fair: number; odds: number; p: number; value?: boolean }) {
  const lo = Math.max(1, Math.floor((Math.min(fair, odds) - 0.12) * 10) / 10), span = Math.max(0.6, Math.ceil((Math.max(fair, odds) + 0.12 - lo) * 10) / 10);
  const X = (v: number) => `${((v - lo) / span) * 100}%`;
  const edge = odds / fair - 1;
  const ticks = Array.from({ length: Math.round(span * 10) + 1 }, (_, i) => lo + i / 10).filter((_, i, a) => a.length <= 8 || i % 2 === 0);
  return (
    <div className="ruler" role="img" aria-label={`Cote Razzia ${dec(fair)}, cote du marché ${dec(odds)}`}>
      <div className="ruler-track">
        <span className={`ruler-gap ${value ? 'up' : ''}`} style={{ left: X(Math.min(fair, odds)), width: `${(Math.abs(odds - fair) / span) * 100}%` }} />
        {ticks.map((t) => <span key={t} className="ruler-tick" style={{ left: X(t) }}><i>{dec(t, 1)}</i></span>)}
        <span className="ruler-mk me" style={{ left: X(fair) }}><b><small>Razzia</small>{dec(fair)}</b></span>
        <span className="ruler-mk mkt" style={{ left: X(odds) }}><b><small>Marché</small>{dec(odds)}</b></span>
      </div>
      <p className="ruler-say">
        {value ? <><b className="up">Value</b> : passe dans {pct(p)} des simulations, à une cote de {dec(odds)}</> : <>Écart avec le marché : {edge > 0 ? '+' : ''}{(edge * 100).toFixed(1).replace('.', ',')} %</>}
      </p>
    </div>
  );
}

function OutcomeCard({ o, n, ctx }: { o: Outcome; n: number; ctx?: MatchCtx }) {
  const sides = useContext(SideColors);
  return (
    <article className="pick">
      {o.warn && <span className={`pick-warn${o.warn === 'Risqué' ? ' risky' : ''}`}>{o.warn}</span>}
      {!o.warn && o.value && <span className="pick-warn value">Value</span>}
      {!o.warn && !o.value && o.safe && <span className="pick-warn safe">{o.safe}</span>}
      <Ring value={o.p} format={pctInt} label="Fréquence" marble={o.marble ?? (o.bet && sides?.[o.bet.side]) ?? (o.who?.tri ? glow(teamColor({ tri: o.who.tri, color: o.who.color })) : undefined)} marble2={o.marble2} />
      <div>
        <h4>
          {o.who && <PickWho who={o.who} />}
          <span>{o.title}</span>
        </h4>
        {(o.odds ?? o.mkt) != null && <OddsRuler fair={1 / o.p} odds={(o.odds ?? o.mkt)!} p={o.p} value={o.value} />}
        {o.odds == null && o.mkt == null && o.fair != null && (
          <span className="odds-pill">
            Cote Razzia <b>{dec(o.fair)}</b>
          </span>
        )}
        {ctx && o.bet && <FollowButton o={o} ctx={ctx} />}
        {o.text && <p>{o.text}</p>}
        <div className="pick-stats">
          <div>
            <span>Sur {n.toLocaleString('fr-FR')} matchs</span>
            <b>{Math.round(o.p * n).toLocaleString('fr-FR')}</b>
          </div>
          {o.implied != null && (
            <div>
              <span>Probabilité de la cote</span>
              <b>{pct(o.implied)}</b>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

const DUEL: Array<{ k: string; label: string; f: (t: Record<string, number>) => number; fmt: (v: number) => string; lowerBetter?: boolean }> = [
  { k: 'pts', label: 'Points', f: (t) => t.pts, fmt: n1 },
  { k: 'fg', label: 'Réussite au tir', f: (t) => t.fgm / t.fga, fmt: pct0 },
  { k: 'fg3', label: 'Réussite à 3 points', f: (t) => t.fg3m / t.fg3a, fmt: pct0 },
  { k: 'fg3a', label: 'Tirs à 3 points tentés', f: (t) => t.fg3a, fmt: n1 },
  { k: 'fta', label: 'Lancers francs tentés', f: (t) => t.fta, fmt: n1 },
  { k: 'reb', label: 'Rebonds', f: (t) => t.reb, fmt: n1 },
  { k: 'oreb', label: 'Rebonds offensifs', f: (t) => t.oreb, fmt: n1 },
  { k: 'ast', label: 'Passes décisives', f: (t) => t.ast, fmt: n1 },
  { k: 'tov', label: 'Balles perdues', f: (t) => t.tov, fmt: n1, lowerBetter: true },
  { k: 'stl', label: 'Interceptions', f: (t) => t.stl, fmt: n1 },
  { k: 'blk', label: 'Contres', f: (t) => t.blk, fmt: n1 },
];

function Duel({ r, g }: { r: Result; g: Game }) {
  return (
    <div className="duel">
      <div className="duel-legend">
        <span>
          <TeamMark team={g.away} size="sm" /> {g.away.name}
        </span>
        <span>
          {g.home.name} <TeamMark team={g.home} size="sm" />
        </span>
      </div>
      {DUEL.map((d, i) => {
        const a = d.f(r.teamStats.away);
        const h = d.f(r.teamStats.home);
        const share = a + h > 0 ? a / (a + h) : 0.5;
        const awayLeads = d.lowerBetter ? a < h : a > h;
        return (
          <div className="duel-row" key={d.k} style={{ '--i': i } as CSSProperties}>
            <div className="duel-top">
              <span className={`v mono ${awayLeads ? 'lead' : ''}`}>{d.fmt(a)}</span>
              <span className="k">{d.label}</span>
              <span className={`v mono ${!awayLeads ? 'lead' : ''}`}>{d.fmt(h)}</span>
            </div>
            <div className="duel-bar">
              <span className={`a ${awayLeads ? '' : 'dim'}`} style={{ flexBasis: `${share * 100}%` }} />
              <span className={`h ${awayLeads ? 'dim' : ''}`} style={{ flexBasis: `${(1 - share) * 100}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const STATS: Array<[string, string]> = [
  ['min', 'MIN'],
  ['pts', 'PTS'],
  ['reb', 'REB'],
  ['ast', 'PD'],
  ['fg3m', '3PM'],
  ['pra', 'P+R+A'],
];

function Players({ r, g }: { r: Result; g: Game }) {
  const [side, setSide] = useState<0 | 1>(1); // 1 = extérieur, 0 = domicile (convention du moteur)
  const list = useMemo(
    () => r.players.filter((p) => p.side === side && p.playRate > 0.02).sort((a, b) => b.stats.min.mean - a.stats.min.mean),
    [r, side],
  );
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Segmented<0 | 1>
          ariaLabel="Équipe"
          value={side}
          onChange={setSide}
          options={[
            { value: 1, label: <><TeamMark team={g.away} size="sm" /> {g.away.name}</> },
            { value: 0, label: <><TeamMark team={g.home} size="sm" /> {g.home.name}</> },
          ]}
        />
        <p className="note">Moyenne des simulations, et fourchette où tombent 80 % d'entre elles.</p>
      </div>
      <div className="scroll-x" key={side}>
        <table className="grid-table">
          <thead>
            <tr>
              <th className="sticky">Joueur</th>
              <th>Joue</th>
              {STATS.map(([, l]) => (
                <th key={l}>{l}</th>
              ))}
              <th>Double-double</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const st = p.status.toLowerCase();
              return (
                <tr key={p.id}>
                  <th scope="row" className="sticky">
                    <span className="pl-name">{p.name}</span>
                    {p.starter && <span className="tag">Titulaire</span>}
                    {!st.startsWith('active') && st && <span className="tag tag-warn">{p.status}</span>}
                  </th>
                  <td className="mono">{pct0(p.playRate)}</td>
                  {STATS.map(([k]) => (
                    <td key={k} className="stat">
                      <span className="mono">{n1(p.stats[k].mean)}</span>
                      <span className="rng mono">{range(p.stats[k])}</span>
                    </td>
                  ))}
                  <td className="mono">{pct0(p.dd)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
