// Paiement : le formulaire Stripe (carte, Apple Pay, Google Pay) dans notre page, à nos couleurs, à côté du récapitulatif en
// marbre. Premium : 3 jours d'essai, carte enregistrée, rien de prélevé avant la fin. À vie : paiement unique, sans essai.
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowLeft, Check, CheckCircle, LockKey } from '@phosphor-icons/react';
import { useAuth } from './auth.ts';
import { FORMULE_NAME, stripeApi, usePlan } from './plan.ts';
import { WarpBg } from './shaders.tsx';
import { Link, navigate } from './ui.tsx';
import { PLANS } from './landinghome.tsx';

const PK = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
type F = 'premium' | 'vie';
const MARBRE: Record<F, [string, string]> = { premium: ['#2a4f9a', '#7a3a6e'], vie: ['#8a6a24', '#3a2a5e'] };
const PRIX: Record<F, number> = { premium: 14.99, vie: 89 };
const eur = (v: number) => `${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const day = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });

// Stripe.js chargé une seule fois, depuis Stripe (obligatoire pour la sécurité des cartes).
let stripeJs: Promise<any> | undefined;
export function loadStripe(): Promise<any> {
  stripeJs ??= new Promise((ok, ko) => {
    if ((window as any).Stripe) return ok((window as any).Stripe(PK, { locale: 'fr' }));
    const s = document.createElement('script');
    s.src = 'https://js.stripe.com/v3';
    s.onload = () => ok((window as any).Stripe(PK, { locale: 'fr' }));
    s.onerror = () => ((stripeJs = undefined), ko(new Error('Stripe ne répond pas : vérifie ta connexion.')));
    document.head.appendChild(s);
  });
  return stripeJs;
}

// Le formulaire Stripe habillé comme le reste du site : fond sombre, vert Razzia, Geist, coins arrondis.
export const APPEARANCE = {
  theme: 'night',
  labels: 'above',
  variables: {
    colorPrimary: '#2fb57c', colorBackground: '#141416', colorText: '#f4f4f2', colorTextSecondary: '#a3a3a8', colorTextPlaceholder: '#74747a',
    colorDanger: '#ff5a5f', colorIcon: '#a3a3a8', fontFamily: 'Geist, ui-sans-serif, system-ui, sans-serif', fontSizeBase: '15px', borderRadius: '14px', spacingUnit: '4px',
  },
  rules: {
    '.Input': { border: '1px solid rgba(255, 255, 255, 0.09)', boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.4)', padding: '13px 14px' },
    '.Input:focus': { border: '1px solid #2fb57c', boxShadow: '0 0 0 3px rgba(47, 181, 124, 0.18)' },
    '.Label': { color: '#a3a3a8', fontWeight: '500', fontSize: '13px' },
    '.Tab': { border: '1px solid rgba(255, 255, 255, 0.09)', backgroundColor: '#141416', boxShadow: 'none' },
    '.Tab:hover': { color: '#f4f4f2' },
    '.Tab--selected': { border: '1px solid #2fb57c', backgroundColor: 'rgba(47, 181, 124, 0.1)', boxShadow: 'none' },
    '.Block': { backgroundColor: '#141416', border: '1px solid rgba(255, 255, 255, 0.09)' },
  },
};
export const FONTS = [{ cssSrc: 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap' }];

export function PaymentPage() {
  const q = new URLSearchParams(location.search);
  const f: F = q.get('formule') === 'vie' ? 'vie' : 'premium';
  const back = q.get('ok') === '1';
  const { user, ready } = useAuth();
  const plan = usePlan();
  const [secret, setSecret] = useState<{ secret: string; mode: 'setup' | 'payment'; trialEnd?: number }>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const [done, setDone] = useState(back);
  const box = useRef<HTMLDivElement>(null);
  const els = useRef<{ stripe: any; elements: any }>();

  // Pas connecté : création de compte d'abord, puis retour ici.
  useEffect(() => {
    if (ready && !user) navigate(`/compte?mode=up&next=${encodeURIComponent(`/paiement?formule=${f}`)}`);
  }, [ready, user, f]);

  // Le paiement est préparé côté serveur (essai ou non), puis le formulaire Stripe est monté.
  const already = plan.formule === 'vie' || (f === 'premium' && plan.premium);
  // Formule achetée bien enregistrée (Stripe a prévenu le serveur) : pour l'accès à vie, un essai en cours ne compte pas.
  const active = f === 'vie' ? plan.formule === 'vie' : plan.premium;
  useEffect(() => {
    if (!user || !plan.ready || already || done || secret || !PK) return;
    let live = true;
    stripeApi(f)
      .then((s) => live && setSecret(s))
      .catch((e) => live && setErr(e.message));
    return () => void (live = false);
  }, [user, plan.ready, already, done, secret, f]);

  useEffect(() => {
    if (!secret || !box.current) return;
    let el: any;
    void loadStripe()
      .then((stripe) => {
        const elements = stripe.elements({ clientSecret: secret.secret, appearance: APPEARANCE, fonts: FONTS, locale: 'fr' });
        el = elements.create('payment', { layout: { type: 'tabs' }, business: { name: 'Razzia' } });
        el.mount(box.current);
        els.current = { stripe, elements };
      })
      .catch((e) => setErr(e.message));
    return () => el?.destroy();
  }, [secret]);

  // Après paiement : Stripe prévient le serveur, la formule passe à jour en quelques secondes.
  useEffect(() => {
    if (!done || active) return;
    const t = setInterval(() => void plan.reload(), 2000);
    return () => clearInterval(t);
  }, [done, active, plan.reload]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!els.current || !secret || busy) return;
    setBusy(true);
    setErr(undefined);
    const { stripe, elements } = els.current;
    const opts = { elements, confirmParams: { return_url: `${location.origin}/paiement?formule=${f}&ok=1` }, redirect: 'if_required' };
    const r = secret.mode === 'setup' ? await stripe.confirmSetup(opts) : await stripe.confirmPayment(opts);
    setBusy(false);
    if (r.error) return setErr(r.error.message);
    setDone(true);
  };

  const trial = f === 'premium' && (secret ? secret.mode === 'setup' : !plan.row?.essai_utilise);
  const end = secret?.trialEnd ? new Date(secret.trialEnd * 1000) : new Date(Date.now() + 3 * 86_400_000);
  const info = PLANS.find((p) => p.id === (f === 'vie' ? 'life' : 'premium'))!;

  return (
    <div className="page pay">
      <Link href="/accueil/tarifs" className="pay-back">
        <ArrowLeft size={16} /> Formules
      </Link>
      <div className="pay-grid">
        <aside className="pay-recap mesh has-shader">
          <div className="pay-dim">
            <WarpBg c1={MARBRE[f][0]} c2={MARBRE[f][1]} />
          </div>
          <span className="caps">{f === 'vie' ? 'Razzia Lifetime' : 'Razzia Premium'}</span>
          {trial ? (
            <>
              <p className="pay-big">3 jours gratuits</p>
              <p className="pay-then">puis {eur(PRIX.premium)} par mois · sans engagement</p>
            </>
          ) : (
            <>
              <p className="pay-big">{f === 'vie' ? '89 €' : <>14,99 €<small>/mois</small></>}</p>
              <p className="pay-then">{f === 'vie' ? 'Un seul paiement, jamais d’abonnement' : 'Sans engagement, résiliable en un clic'}</p>
            </>
          )}
          <dl className="pay-lines">
            <div>
              <dt>Aujourd’hui</dt>
              <dd>{eur(trial ? 0 : PRIX[f])}</dd>
            </div>
            {f === 'premium' && (
              <div>
                <dt>{trial ? `Le ${day(end)}` : 'Chaque mois'}</dt>
                <dd>{eur(PRIX.premium)}</dd>
              </div>
            )}
          </dl>
          <ul className="pay-feats">
            {info.items.slice(0, f === 'vie' ? 5 : 6).map(([, t], i) => (
              <li key={i}>
                <Check size={15} weight="bold" /> <span>{t}</span>
              </li>
            ))}
          </ul>
          {trial && <p className="pay-note">Résilie avant le {day(end)} en un clic depuis ton compte : rien ne sera prélevé.</p>}
          {f === 'vie' && (
            <p className="pay-note">
              Paiement unique, sans essai gratuit. Pour essayer d’abord : <Link href="/paiement?formule=premium">3 jours de Premium offerts</Link>.
            </p>
          )}
        </aside>

        <section className="pay-form panel">
          {done ? (
            <div className="pay-done" role="status">
              <CheckCircle size={44} weight="fill" />
              <h1>{active ? `Bienvenue dans ${FORMULE_NAME[plan.formule]}` : 'Paiement reçu'}</h1>
              <p className="muted">
                {active
                  ? trial || plan.formule === 'essai'
                    ? `Tout Razzia est ouvert. Rien ne sera prélevé avant le ${day(end)}.`
                    : 'Tout Razzia est ouvert.'
                  : 'On active ta formule, ça prend quelques secondes…'}
              </p>
              <div className="account-actions">
                <Link href="/" className="btn btn-primary btn-lg">
                  Voir les matchs du jour
                </Link>
                <Link href="/compte" className="btn glass btn-lg">
                  Mon compte
                </Link>
              </div>
            </div>
          ) : already ? (
            <div className="pay-done">
              <CheckCircle size={44} weight="fill" />
              <h1>Tu es déjà {FORMULE_NAME[plan.formule]}</h1>
              <Link href="/compte" className="btn glass btn-lg">
                Mon compte
              </Link>
            </div>
          ) : !PK ? (
            <p className="muted">Le paiement arrive très bientôt.</p>
          ) : (
            <form onSubmit={submit}>
              <h1 className="pay-title">{trial ? 'Démarre ton essai' : f === 'vie' ? 'Paiement' : 'Abonnement'}</h1>
              <p className="muted small pay-who">Compte : {user?.email}</p>
              <div ref={box} className={`pay-element${secret ? '' : ' is-loading'}`} style={{ '--h': '230px' } as CSSProperties}>
                {!secret && !err && <span className="spin" />}
              </div>
              <label className="pay-agree">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} required />
                <span>
                  J’accepte les <Link href="/cgv">conditions de vente</Link> et que l’accès commence tout de suite, ce qui met fin au droit de rétractation pour la
                  période entamée.
                </span>
              </label>
              {err && <p className="auth-msg" role="alert">{err}</p>}
              <button type="submit" className="btn btn-primary btn-lg pay-go" disabled={!secret || !agree || busy}>
                {busy && <span className="spin" />}
                {trial ? 'Démarrer mes 3 jours gratuits' : `Payer ${eur(PRIX[f])}`}
              </button>
              <p className="pay-secure">
                <LockKey size={14} /> Paiement sécurisé par Stripe · Razzia ne voit jamais ta carte
              </p>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
