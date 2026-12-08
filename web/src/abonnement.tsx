// Abonnement dans la page Compte, à nos couleurs : état (point vert actif, point rouge résilié ou refusé), résiliation et
// reprise, changement de carte (formulaire Stripe habillé comme le paiement), reçus. Plus de passage par l'espace Stripe.
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowUpRight, CreditCard, Lightning, Receipt } from '@phosphor-icons/react';
import { FORMULE_NAME, stripeApi, usePlan, type Abonnement, type Formule } from './plan.ts';
import { APPEARANCE, FONTS, loadStripe } from './paiement.tsx';
import { WarpBg } from './shaders.tsx';
import { Link } from './ui.tsx';

const PAY = !!import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
const dayFr = (d: string | number) => new Date(typeof d === 'number' ? d * 1000 : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const eur = (cents: number) => `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const BRAND: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', cartes_bancaires: 'CB' };
const MARBRE: Record<Formule, [string, string]> = { vie: ['#8a6a24', '#3a2a5e'], essai: ['#2a4f9a', '#7a3a6e'], premium: ['#2a4f9a', '#7a3a6e'], gratuit: ['#2f9a68', '#1f3f6e'] };

type Tone = 'on' | 'off' | 'wait';
/** État lisible : pastille (vert actif, rouge résilié, refusé ou terminé) et phrase. */
function stateOf(f: Formule, a?: Abonnement | null): { tone: Tone; label: string; line: string } {
  if (f === 'vie') return { tone: 'on', label: 'Actif · Lifetime', line: 'Tout Razzia, pour toujours. Aucun prélèvement.' };
  const end = a?.status === 'trialing' ? a?.trial_end : a?.period_end;
  if (a?.status === 'past_due') return { tone: 'off', label: 'Paiement refusé', line: 'Le dernier prélèvement n’est pas passé : change de carte pour garder Premium.' };
  if ((f === 'essai' || f === 'premium') && a?.cancel_at_period_end && end)
    return { tone: 'off', label: 'Résilié', line: `${f === 'essai' ? 'Ton essai' : 'Ton abonnement'} s’arrête le ${dayFr(end)}. Rien ne sera prélevé.` };
  if (f === 'essai' && a?.trial_end) return { tone: 'on', label: 'Essai en cours', line: `Gratuit jusqu’au ${dayFr(a.trial_end)}, puis 14,99 € par mois.` };
  if (f === 'premium') return { tone: 'on', label: 'Actif', line: a?.period_end ? `14,99 € par mois · prochain prélèvement le ${dayFr(a.period_end)}.` : '14,99 € par mois.' };
  if (a?.status === 'canceled' || a?.status === 'incomplete_expired' || a?.status === 'unpaid')
    return { tone: 'off', label: 'Terminé', line: `Ton abonnement est terminé${a.period_end ? ` depuis le ${dayFr(a.period_end)}` : ''}.` };
  return { tone: 'wait', label: 'Aucun abonnement', line: 'Razzia est réservé aux abonnés : essaie Premium 3 jours gratuitement.' };
}

interface Gestion {
  card: { brand: string; last4: string; exp: string; wallet: string | null } | null;
  paiements: Array<{ id: string; date: number; amount: number; refunded: boolean; url: string; label: string }>;
}

export function PlanCard() {
  const { row, formule, ready, reload } = usePlan();
  const [g, setG] = useState<Gestion>();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const [card, setCard] = useState(false);
  const st = stateOf(formule, row);
  const sub = formule === 'essai' || formule === 'premium' || row?.status === 'past_due';
  const end = row?.status === 'trialing' ? row?.trial_end : row?.period_end;

  const loadG = () => row?.customer && stripeApi('gestion').then(setG).catch(() => setG({ card: null, paiements: [] }));
  useEffect(() => void loadG(), [row?.customer]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (a: 'annuler' | 'reprendre') => {
    setBusy(a);
    setErr(undefined);
    try {
      await stripeApi(a);
      await reload();
      setAsk(false);
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(undefined);
  };

  return (
    <section className="panel account-card wide sub-card">
      <div className="sub-head mesh has-shader">
        <div className="sub-dim">
          <WarpBg c1={MARBRE[formule][0]} c2={MARBRE[formule][1]} />
        </div>
        <span className="caps">Mon abonnement</span>
        <p className="sub-name">
          <Lightning size={20} weight="fill" /> {ready ? (formule === 'gratuit' ? 'Razzia' : FORMULE_NAME[formule].replace(' · essai', '')) : '…'}
        </p>
        {ready && (
          <span className={`sub-pill is-${st.tone}`}>
            <i aria-hidden="true" /> {st.label}
          </span>
        )}
      </div>
      <div className="sub-body">
        <p className="sub-line">{ready ? st.line : ' '}</p>

        {g?.card && formule !== 'vie' && (
          <p className="sub-cardline">
            <CreditCard size={17} /> {BRAND[g.card.brand] ?? g.card.brand} •••• {g.card.last4} <span className="muted">· expire {g.card.exp}</span>
          </p>
        )}

        {ask ? (
          <div className="sub-confirm" role="alertdialog" aria-label="Résilier">
            <p>
              <b>Résilier {formule === 'essai' ? 'ton essai' : 'ton abonnement'} ?</b> Tout reste ouvert jusqu’au {end ? dayFr(end) : 'bout de la période'}, puis l’accès s’arrête. Rien
              ne sera plus prélevé.
            </p>
            <div className="account-actions">
              <button className="btn sub-danger" onClick={() => void act('annuler')} disabled={!!busy}>
                {busy === 'annuler' && <span className="spin" />} Oui, résilier
              </button>
              <button className="btn glass" onClick={() => setAsk(false)} disabled={!!busy}>
                Garder Premium
              </button>
            </div>
          </div>
        ) : (
          <div className="account-actions">
            {PAY && (formule === 'gratuit') && (
              <>
                <Link href="/paiement?formule=premium" className="btn btn-primary">
                  {row?.essai_utilise ? 'Reprendre Premium' : 'Essayer Premium 3 jours'}
                </Link>
                <Link href="/paiement?formule=vie" className="btn glass">
                  Lifetime
                </Link>
              </>
            )}
            {sub && row?.cancel_at_period_end && (
              <button className="btn btn-primary" onClick={() => void act('reprendre')} disabled={!!busy}>
                {busy === 'reprendre' && <span className="spin" />} Reprendre l’abonnement
              </button>
            )}
            {sub && row?.customer && (
              <button className="btn glass" onClick={() => setCard(!card)}>
                <CreditCard size={16} /> Changer de carte
              </button>
            )}
            {PAY && sub && (
              <Link href="/paiement?formule=vie" className="btn glass">
                Passer à Lifetime
              </Link>
            )}
            {sub && !row?.cancel_at_period_end && row?.status !== 'past_due' && (
              <button className="btn glass sub-quiet" onClick={() => setAsk(true)}>
                Résilier
              </button>
            )}
          </div>
        )}
        {err && <p className="auth-msg" role="alert">{err}</p>}

        {card && (
          <NewCard
            onDone={async () => {
              setCard(false);
              await reload();
              void loadG();
            }}
          />
        )}

        {g && g.paiements.length > 0 && (
          <div className="sub-receipts">
            <span className="caps">
              <Receipt size={14} /> Mes paiements
            </span>
            <ul>
              {g.paiements.map((p) => (
                <li key={p.id}>
                  <span className="mono muted">{dayFr(p.date)}</span>
                  <span>{p.label}</span>
                  <span className="mono">{p.refunded ? 'Remboursé' : eur(p.amount)}</span>
                  {p.url && (
                    <a href={p.url} target="_blank" rel="noreferrer" className="sub-rcpt">
                      Reçu <ArrowUpRight size={13} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** Nouvelle carte : le même formulaire Stripe que le paiement, à nos couleurs ; elle devient la carte de l'abonnement. */
function NewCard({ onDone }: { onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const els = useRef<{ stripe: any; elements: any }>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  useEffect(() => {
    let el: any;
    let live = true;
    void stripeApi('carte')
      .then(async ({ secret }) => {
        const stripe = await loadStripe();
        if (!live || !box.current) return;
        const elements = stripe.elements({ clientSecret: secret, appearance: APPEARANCE, fonts: FONTS, locale: 'fr' });
        el = elements.create('payment', { layout: { type: 'tabs' } });
        el.mount(box.current);
        el.on('ready', () => setReady(true));
        els.current = { stripe, elements };
      })
      .catch((e) => setErr(e.message));
    return () => {
      live = false;
      el?.destroy();
    };
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!els.current || busy) return;
    setBusy(true);
    setErr(undefined);
    const { stripe, elements } = els.current;
    const r = await stripe.confirmSetup({ elements, confirmParams: { return_url: `${location.origin}/compte` }, redirect: 'if_required' });
    if (r.error) {
      setBusy(false);
      return setErr(r.error.message);
    }
    try {
      await stripeApi('carte-ok', { setup: r.setupIntent.id });
      onDone();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <form className="sub-newcard" onSubmit={submit}>
      <div ref={box} className={`pay-element${ready ? '' : ' is-loading'}`} style={{ '--h': '180px' } as CSSProperties}>
        {!ready && !err && <span className="spin" />}
      </div>
      {err && <p className="auth-msg" role="alert">{err}</p>}
      <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
        {busy && <span className="spin" />} Enregistrer cette carte
      </button>
    </form>
  );
}

/** Compte connecté sans abonnement : le site est réservé aux abonnés. */
export function Paywall() {
  const { row } = usePlan();
  const back = !!row?.essai_utilise;
  return (
    <div className="page">
      <section className="paywall mesh has-shader">
        <div className="sub-dim">
          <WarpBg c1="#2a4f9a" c2="#7a3a6e" />
        </div>
        <span className="caps">Razzia Premium</span>
        <h1>Réservé aux abonnés.</h1>
        <p>
          {back
            ? 'Ton abonnement est terminé. Reprends Premium pour retrouver tous les matchs, tous les paris et ton suivi.'
            : 'Tous les matchs des trois sports, tous les paris, le suivi de tes tickets et la simulation en direct. Essaie 3 jours, rien n’est prélevé avant la fin.'}
        </p>
        <div className="account-actions">
          <Link href="/paiement?formule=premium" className="btn btn-primary btn-lg">
            {back ? 'Reprendre Premium' : 'Essayer 3 jours gratuits'}
          </Link>
          <Link href="/paiement?formule=vie" className="btn glass btn-lg">
            Lifetime · 89 €
          </Link>
        </div>
        <Link href="/accueil/tarifs" className="paywall-more">
          Comparer les formules <ArrowUpRight size={14} />
        </Link>
      </section>
    </div>
  );
}
