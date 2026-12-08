// Compte : connexion par e-mail avec Supabase, formule du compte et paiement Stripe (page /paiement). Page Abonnement en
// ligne avec VITE_BILLING=1.
import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase.ts';
import { endRecovery, useAuth } from './auth.ts';
import { isRefunded, ticketState, useTickets } from './suivi.ts';
import { TicketPill } from './suivipage.tsx';
import { WarpBg } from './shaders.tsx';
import {
  ChartLineUp, CreditCard, Envelope, GoogleLogo,
  Eye, EyeSlash, Lightning, ListChecks, LockKey, SignOut, Trophy,
} from '@phosphor-icons/react';
import { Link, navigate, Segmented } from './ui.tsx';
import { CONTACT } from './legal.tsx';
import { PlansV3 } from './landinghome.tsx';
import { FORMULE_NAME, stripeApi, usePlan } from './plan.ts';


/** Formules (page Abonnement) : les mêmes cartes que la page d'accueil, chaque bouton mène au paiement. */
export function PricingPage() {
  return (
    <div className="page lp-app">
      <header className="page-head center">
        <span className="caps">Abonnement</span>
        <h1>Choisis ta formule</h1>
        <p className="lede">Premium : 3 jours d’essai gratuit, sans engagement. Ou l’accès à vie, en un seul paiement.</p>
      </header>
      <PlansV3 />
    </div>
  );
}

type AuthMode = 'in' | 'up' | 'forgot' | 'reset';
const AUTH_FR: Record<string, string> = {
  'Invalid login credentials': 'E-mail ou mot de passe incorrect.',
  'Email not confirmed': "Confirme d'abord ton e-mail (lien reçu par mail).",
  'User already registered': 'Un compte existe déjà avec cet e-mail.',
};
const authError = (m: string) => AUTH_FR[m] ?? m;
// Après connexion, retour à la page demandée (ex. /suivi) ; seulement un chemin du site.
// (Google renvoie sur /compte : la page de retour est gardée le temps de l'aller-retour.)
const nextPath = () => {
  let n = new URLSearchParams(location.search).get('next');
  try {
    n ??= sessionStorage.getItem('razzia-next');
  } catch {
    /* stockage indisponible */
  }
  return n && n.startsWith('/') && !n.startsWith('//') ? n : null;
};
const forgetNext = () => {
  try {
    sessionStorage.removeItem('razzia-next');
  } catch {
    /* idem */
  }
};

/** Compte : connexion, création, mot de passe oublié (Supabase), puis l'espace du compte (formule, paiement Stripe). */
export function AccountPage() {
  const { ready, user, recovery } = useAuth();
  const [mode, setMode] = useState<AuthMode>(() => (new URLSearchParams(location.search).get('mode') === 'up' ? 'up' : 'in'));
  useEffect(() => {
    if (recovery) setMode('reset');
  }, [recovery]);
  // Connecté avec une page de retour : on y va directement.
  useEffect(() => {
    const n = nextPath();
    if (user && !recovery && n) {
      forgetNext();
      navigate(n);
    }
  }, [user, recovery]);
  if (!ready) return <div className="page"><span className="sk sk-hero" aria-busy="true" /></div>;
  if (user && mode !== 'reset') return <AccountSpace user={user} />;
  return <AuthScreen mode={mode} setMode={setMode} />;
}

function AuthScreen({ mode, setMode }: { mode: AuthMode; setMode: (m: AuthMode) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  // Connexion Google (activée dans Supabase, Authentication, Providers).
  const oauth = async (provider: 'google') => {
    if (!supabase) return;
    const n = nextPath();
    try {
      if (n) sessionStorage.setItem('razzia-next', n);
    } catch {
      /* stockage indisponible */
    }
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/compte` } });
    if (error) setMsg({ ok: false, text: /not enabled|unsupported provider/i.test(error.message) ? "La connexion Google n'est pas encore activée." : authError(error.message) });
  };
  const go = (m: AuthMode) => {
    setMode(m);
    setMsg(undefined);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMsg(undefined);
    const back = `${location.origin}/compte${nextPath() ? `?next=${encodeURIComponent(nextPath()!)}` : ''}`;
    const r =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password })
        : mode === 'up'
          ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: back } })
          : mode === 'forgot'
            ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: back })
            : await supabase.auth.updateUser({ password });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: authError(r.error.message) });
    if (mode === 'up' && !('session' in r.data && r.data.session)) setMsg({ ok: true, text: 'Compte créé : clique sur le lien reçu par e-mail pour le confirmer.' });
    if (mode === 'forgot') setMsg({ ok: true, text: 'Si un compte existe, un lien pour changer le mot de passe vient de partir par e-mail.' });
    if (mode === 'reset') {
      endRecovery();
      setMsg({ ok: true, text: 'Mot de passe changé.' });
      setMode('in');
    }
    setPassword('');
  };
  const titles: Record<AuthMode, [string, string, string]> = {
    in: ['Bon retour', 'Connecte-toi pour retrouver ton suivi et ton bilan.', 'Se connecter'],
    up: ['Créer un compte', 'Gratuit. Ton suivi de paris et ton bilan, sur tous tes appareils.', 'Créer mon compte'],
    forgot: ['Mot de passe oublié', 'On t’envoie un lien par e-mail pour le changer.', 'Envoyer le lien'],
    reset: ['Nouveau mot de passe', 'Choisis ton nouveau mot de passe.', 'Enregistrer'],
  };
  const [title, lede, cta] = titles[mode];
  const strength = mode === 'up' || mode === 'reset' ? Math.min(3, (password.length >= 8 ? 1 : 0) + (/\d/.test(password) ? 1 : 0) + (/[^A-Za-z0-9]/.test(password) || /[A-Z]/.test(password) ? 1 : 0)) : -1;
  return (
    <div className="page">
      <div className="auth2">
        <aside className="auth-side mesh has-shader">
          <WarpBg c1="#2f9a68" c2="#1f3f6e" />
          <span className="caps">Razzia · compte gratuit</span>
          <h2>
            Simule.
            <br />
            Suis.
            <br />
            <em>Fais le bilan.</em>
          </h2>
          <ul className="auth-perks">
            <li>
              <span><ChartLineUp size={18} /></span>
              <div>
                <b>25 000 simulations par match</b>
                <p>NBA et ATP, avec les compos et les cotes du moment.</p>
              </div>
            </li>
            <li>
              <span><ListChecks size={18} /></span>
              <div>
                <b>Ton suivi de paris</b>
                <p>Simples et combinés, validés tout seuls après chaque match.</p>
              </div>
            </li>
            <li>
              <span><Trophy size={18} /></span>
              <div>
                <b>Ton bilan</b>
                <p>Mises, gains, taux de réussite : tout est compté pour toi.</p>
              </div>
            </li>
          </ul>
        </aside>
        <form className="auth-card2" onSubmit={submit}>
          {(mode === 'in' || mode === 'up') && (
            <Segmented<AuthMode>
              ariaLabel="Connexion ou création de compte"
              value={mode}
              onChange={go}
              options={[
                { value: 'in', label: 'Connexion' },
                { value: 'up', label: 'Créer un compte' },
              ]}
            />
          )}
          <div className="auth-head">
            <h1>{title}</h1>
            <p className="muted">{lede}</p>
          </div>
          {!supabase && <p className="auth-msg">Les comptes ne sont pas encore configurés sur ce site.</p>}
          {(mode === 'in' || mode === 'up') && (
            <>
              <div className="auth-social">
                <button type="button" className="btn glass btn-lg" onClick={() => void oauth('google')} disabled={!supabase}>
                  <GoogleLogo size={18} weight="bold" /> Continuer avec Google
                </button>
              </div>
              <p className="auth-or">ou par e-mail</p>
            </>
          )}
          {mode !== 'reset' && (
            <label className="field">
              <span>E-mail</span>
              <span className="field-in">
                <Envelope size={18} />
                <input type="email" required autoComplete="email" placeholder="ton@email.fr" value={email} onChange={(e) => setEmail(e.target.value)} />
              </span>
            </label>
          )}
          {mode !== 'forgot' && (
            <label className="field">
              <span>Mot de passe</span>
              <span className="field-in">
                <LockKey size={18} />
                <input type={show ? 'text' : 'password'} required minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} placeholder="8 caractères minimum" value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="field-eye" onClick={() => setShow(!show)} aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>
                  {show ? <EyeSlash size={18} /> : <Eye size={18} />}
                </button>
              </span>
            </label>
          )}
          {strength >= 0 && password && (
            <div className={`pw-meter s${strength}`} aria-label="Solidité du mot de passe">
              <span />
              <span />
              <span />
              <em>{['Trop court', 'Faible', 'Correct', 'Solide'][strength]}</em>
            </div>
          )}
          {mode === 'in' && (
            <button type="button" className="auth-link" onClick={() => go('forgot')}>
              Mot de passe oublié ?
            </button>
          )}
          {msg && <p className={`auth-msg${msg.ok ? ' ok' : ''}`} role="status">{msg.text}</p>}
          <button type="submit" className="btn btn-primary btn-lg auth-go" disabled={busy || !supabase}>
            {busy && <span className="spin" />}
            {cta}
          </button>
          {mode === 'up' && <p className="auth-legal">En créant un compte, tu confirmes avoir 18 ans ou plus. Jouer comporte des risques.</p>}
          {(mode === 'forgot' || mode === 'reset') && (
            <button type="button" className="auth-link center" onClick={() => go('in')}>
              Retour à la connexion
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

const eur = (v: number) => `${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Espace du compte : en-tête avec initiale, bilan du suivi, derniers tickets, formule, sécurité. */
function AccountSpace({ user }: { user: User }) {
  const { tickets } = useTickets(user.id);
  const { formule } = usePlan();
  const [sent, setSent] = useState<string>();
  const name = (user.email ?? '').split('@')[0];
  const done = (tickets ?? []).filter((t) => t.status !== 'pending');
  const won = done.filter((t) => t.status === 'won');
  const staked = done.reduce((x, t) => x + t.stake, 0);
  const profit = won.reduce((x, t) => x + t.stake * t.odds, 0) - staked;
  const open = (tickets ?? []).filter((t) => t.status === 'pending');
  const resetPw = async () => {
    if (!supabase || !user.email) return;
    const { error } = await supabase.auth.resetPasswordForEmail(user.email, { redirectTo: `${location.origin}/compte` });
    setSent(error ? authError(error.message) : `Lien envoyé à ${user.email}.`);
  };
  return (
    <div className="page">
      <header className="acct-hero mesh has-shader">
        <WarpBg c1="#2f9a68" c2="#1f3f6e" />
        <span className="acct-ava" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
        <div className="acct-id">
          <span className="caps">Mon compte</span>
          <h1>{name}</h1>
          <p>
            {user.email} · membre depuis {new Date(user.created_at).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}
          </p>
        </div>
        <span className="acct-plan-tag">
          <Lightning size={14} weight="fill" /> {FORMULE_NAME[formule]}
        </span>
      </header>
      <dl className="acct-stats">
        <div>
          <dt>Tickets joués</dt>
          <dd>{tickets ? tickets.length : '-'}</dd>
        </div>
        <div>
          <dt>Réussite</dt>
          {/* Même règle que la page Suivi : un ticket remboursé ne compte ni gagné ni perdu. */}
          <dd>{(() => { const n = done.filter((t) => !isRefunded(t)).length, w = won.filter((t) => !isRefunded(t)).length; return n ? `${Math.round((w / n) * 100)} %` : '-'; })()}</dd>
        </div>
        <div>
          <dt>Bilan</dt>
          <dd className={profit > 0 ? 'up' : profit < 0 ? 'down' : ''}>{done.length ? `${profit > 0 ? '+' : profit < 0 ? '−' : ''}${eur(Math.abs(profit))}` : '-'}</dd>
        </div>
        <div>
          <dt>En cours</dt>
          <dd>{open.length}</dd>
        </div>
      </dl>
      <div className="account-grid">
        <section className="panel account-card wide">
          <div className="acct-row-head">
            <span className="caps">Derniers tickets</span>
            <Link href="/suivi" className="btn glass">
              <ListChecks size={16} /> Ouvrir mon suivi
            </Link>
          </div>
          {tickets && tickets.length === 0 && <p className="muted small">Aucun ticket pour l’instant. Ajoute des paris depuis une fiche de match avec « Suivre ».</p>}
          <ul className="acct-tk">
            {(tickets ?? []).slice(0, 4).map((t) => (
              <li key={t.id}>
                {/* Même pastille que le Suivi (pouce vert, pouce rouge, horloge jaune). */}
                <TicketPill state={t.status === 'won' || t.status === 'lost' ? t.status : ticketState(t.legs.map((l) => l.status ?? 'pending'))} ls={t.legs.map((l) => l.status ?? 'pending')} />
                <span className="acct-tk-t">{t.kind === 'combine' ? `Combiné · ${t.legs.length} sélections` : t.legs[0]?.title}</span>
                <span className="mono muted">{t.odds.toFixed(2).replace('.', ',')}</span>
                <span className="mono">{eur(t.stake)}</span>
              </li>
            ))}
          </ul>
        </section>
        <PlanCard />
        <section className="panel account-card">
          <span className="caps">Sécurité</span>
          <p className="muted small">Connecté avec {user.email}.</p>
          <div className="account-actions">
            <button className="btn glass" onClick={() => void resetPw()}>
              <LockKey size={16} /> Changer le mot de passe
            </button>
            <a className="btn glass" href={`mailto:${CONTACT}`}>
              <Envelope size={16} /> Contact
            </a>
            <button className="btn glass" onClick={() => void supabase?.auth.signOut()}>
              <SignOut size={16} /> Se déconnecter
            </button>
          </div>
          {sent && <p className="auth-msg ok" role="status">{sent}</p>}
        </section>
      </div>
    </div>
  );
}

// Boutons de paiement seulement une fois la clé Stripe mise dans Vercel.
const PAY = !!import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
const dayFr = (d: string) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** Formule du compte : Gratuit (liens vers Premium et À vie), essai, Premium ou À vie ; gestion dans l'espace Stripe. */
function PlanCard() {
  const { row, formule, ready } = usePlan();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const manage = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      location.href = (await stripeApi('portail')).url;
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };
  const line =
    formule === 'vie' ? 'Accès à vie : tout Razzia, pour toujours.'
    : formule === 'essai' && row?.trial_end ? row.cancel_at_period_end ? `Essai gratuit jusqu’au ${dayFr(row.trial_end)}, puis arrêt (rien ne sera prélevé).` : `Essai gratuit jusqu’au ${dayFr(row.trial_end)}, puis 14,99 € par mois.`
    : formule === 'premium' && row?.period_end ? row.cancel_at_period_end ? `Premium jusqu’au ${dayFr(row.period_end)}, puis arrêt.` : `14,99 € par mois · prochain prélèvement le ${dayFr(row.period_end)}.`
    : row?.status === 'past_due' ? 'Le dernier paiement n’est pas passé : mets ta carte à jour pour garder Premium.'
    : 'Un match par sport et par jour, le bilan public.';
  return (
    <section className="panel account-card">
      <span className="caps">Formule</span>
      <p className="account-plan">
        <Lightning size={18} weight="fill" /> {ready ? FORMULE_NAME[formule] : '…'}
      </p>
      <p className="muted small">{line}</p>
      <div className="account-actions">
        {PAY && formule === 'gratuit' && (
          <>
            <Link href="/paiement?formule=premium" className="btn btn-primary">
              {row?.essai_utilise ? 'Passer Premium' : 'Essayer Premium 3 jours'}
            </Link>
            <Link href="/paiement?formule=vie" className="btn glass">
              Accès à vie
            </Link>
          </>
        )}
        {PAY && formule !== 'gratuit' && formule !== 'vie' && (
          <Link href="/paiement?formule=vie" className="btn glass">
            Passer à vie
          </Link>
        )}
        {row?.customer && (
          <button className="btn glass" onClick={() => void manage()} disabled={busy}>
            {busy && <span className="spin" />}
            <CreditCard size={16} /> {formule === 'gratuit' || formule === 'vie' ? 'Factures' : 'Gérer ou résilier'}
          </button>
        )}
      </div>
      {err && <p className="auth-msg" role="alert">{err}</p>}
    </section>
  );
}
