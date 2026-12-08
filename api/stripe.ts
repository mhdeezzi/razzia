// Paiement Stripe : formule Premium (14,99 €/mois, 3 jours d'essai, carte demandée au début) et accès à vie (89 €, une fois).
//   POST /api/stripe {formule: 'premium' | 'vie'}  (connecté) : prépare le paiement, renvoie le secret du formulaire Stripe
//   POST /api/stripe {formule: 'gestion' | 'annuler' | 'reprendre' | 'carte' | 'carte-ok'} (connecté) : abonnement géré
//     dans notre page Compte (carte, reçus, résiliation, reprise, nouvelle carte)
//   POST /api/stripe (en-tête Stripe-Signature)              : événements Stripe → table abonnements de Supabase
// Clés dans Vercel : STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY (+ VITE_SUPABASE_URL et
// VITE_SUPABASE_ANON_KEY, déjà là). Les prix sont créés dans Stripe au premier paiement (clés razzia_premium_mois, razzia_vie).
import { createHmac, timingSafeEqual } from 'node:crypto';

const SK = process.env.STRIPE_SECRET_KEY ?? '';
const WH = process.env.STRIPE_WEBHOOK_SECRET ?? '';
const SB = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';
const ANON = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const SITE = 'https://razzia.me';
// Clé de service Supabase : ancienne (JWT, aussi en Authorization) ou nouvelle (sb_secret_…, seulement en apikey).
const SB_HEAD: Record<string, string> = SERVICE.startsWith('sb_') ? { apikey: SERVICE } : { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
const TRIAL_DAYS = 3;

const PRICES = {
  premium: { key: 'razzia_premium_mois', name: 'Razzia Premium', amount: 1499, recurring: true },
  vie: { key: 'razzia_vie', name: 'Razzia Lifetime', amount: 8900, recurring: false },
} as const;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const bad = (error: string, status = 400) => json({ error }, status);

/** Corps de formulaire Stripe : objets et listes en notation a[b][0]=c. */
function form(o: Record<string, unknown>, pre = '', out = new URLSearchParams()): URLSearchParams {
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const key = pre ? `${pre}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === 'object' ? form(x as Record<string, unknown>, `${key}[${i}]`, out) : out.append(`${key}[]`, String(x))));
    else if (typeof v === 'object') form(v as Record<string, unknown>, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function stripe(path: string, body?: Record<string, unknown>, method = body ? 'POST' : 'GET'): Promise<any> {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${SK}`, 'Stripe-Version': '2024-06-20', ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: body ? form(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j?.error?.message ?? `Stripe ${r.status}`), { stripe: j?.error });
  return j;
}

/** Table abonnements (une ligne par compte), écrite seulement ici avec la clé de service. */
async function row(uid: string): Promise<any | undefined> {
  const r = await fetch(`${SB}/rest/v1/abonnements?user_id=eq.${uid}&select=*`, { headers: SB_HEAD });
  if (!r.ok) throw Object.assign(new Error(`Supabase ${r.status}`), { shown: `Base de données : ${r.status === 401 ? 'clé SUPABASE_SERVICE_ROLE_KEY refusée' : r.status === 403 ? 'droits manquants sur la table abonnements (grant … to service_role)' : r.status === 404 ? 'table abonnements absente' : `erreur ${r.status}`}.` });
  return (await r.json())[0];
}
async function save(uid: string, patch: Record<string, unknown>): Promise<void> {
  const r = await fetch(`${SB}/rest/v1/abonnements?on_conflict=user_id`, {
    method: 'POST',
    headers: { ...SB_HEAD, 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: uid, ...patch, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) throw Object.assign(new Error(`Supabase ${r.status} : ${await r.text()}`), { shown: `Base de données : ${r.status === 401 ? 'clé SUPABASE_SERVICE_ROLE_KEY refusée' : `erreur ${r.status}`}.` });
}

/** Compte Razzia d'après le jeton de session envoyé par le site. */
async function who(request: Request): Promise<{ id: string; email?: string } | undefined> {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return;
  const r = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  if (!r.ok) return;
  const u = await r.json();
  return u?.id ? { id: u.id, email: u.email } : undefined;
}

/** Prix Stripe d'une formule : retrouvé par sa clé, créé (avec son produit) la première fois. */
async function price(f: keyof typeof PRICES): Promise<{ id: string; amount: number }> {
  const p = PRICES[f];
  const found = await stripe(`prices?active=true&lookup_keys[]=${p.key}`);
  const old = found.data?.[0];
  if (old && old.unit_amount === p.amount) return { id: old.id, amount: old.unit_amount };
  // Prix changé dans le code : un nouveau prix Stripe reprend la clé (même produit), l'ancien est archivé. Les
  // abonnements déjà en cours gardent leur prix.
  const product = old ? { id: typeof old.product === 'string' ? old.product : old.product.id } : await stripe('products', { name: p.name, metadata: { formule: f } });
  const created = await stripe('prices', {
    product: product.id, currency: 'eur', unit_amount: p.amount, lookup_key: p.key, tax_behavior: 'inclusive',
    ...(old ? { transfer_lookup_key: true } : {}),
    ...(p.recurring ? { recurring: { interval: 'month' } } : {}),
  });
  if (old) await stripe(`prices/${old.id}`, { active: false }).catch(() => undefined);
  return { id: created.id, amount: created.unit_amount };
}

async function customer(user: { id: string; email?: string }, r: any): Promise<string> {
  if (r?.customer) return r.customer;
  const c = await stripe('customers', { email: user.email, metadata: { uid: user.id } });
  await save(user.id, { customer: c.id });
  return c.id;
}

const premiumNow = (r: any) => r?.plan === 'vie' || r?.status === 'active' || (r?.status === 'trialing' && r?.has_pm);

async function checkout(user: { id: string; email?: string }, f: 'premium' | 'vie'): Promise<Response> {
  const r = await row(user.id);
  if (r?.plan === 'vie') return bad('Tu as déjà Lifetime.', 409);
  if (f === 'premium' && premiumNow(r)) return bad('Tu es déjà Premium.', 409);
  const cus = await customer(user, r);
  const p = await price(f);
  if (f === 'vie') {
    const pi = await stripe('payment_intents', {
      amount: p.amount, currency: 'eur', customer: cus, automatic_payment_methods: { enabled: true },
      description: 'Razzia Lifetime', receipt_email: user.email, metadata: { uid: user.id, formule: 'vie' },
    });
    return json({ secret: pi.client_secret, mode: 'payment', amount: p.amount });
  }
  // Paniers abandonnés : un essai ou un abonnement sans carte ne donne rien, on l'annule avant d'en créer un autre.
  const subs = await stripe(`subscriptions?customer=${cus}&status=all&limit=20`);
  for (const s of subs.data ?? []) if (['incomplete', 'trialing'].includes(s.status) && !s.default_payment_method) await stripe(`subscriptions/${s.id}`, undefined, 'DELETE').catch(() => {});
  const trial = !r?.essai_utilise;
  const s = await stripe('subscriptions', {
    customer: cus, items: [{ price: p.id }], metadata: { uid: user.id, formule: 'premium' },
    payment_behavior: 'default_incomplete', payment_settings: { save_default_payment_method: 'on_subscription' },
    expand: ['pending_setup_intent', 'latest_invoice.payment_intent'],
    ...(trial ? { trial_period_days: TRIAL_DAYS, trial_settings: { end_behavior: { missing_payment_method: 'cancel' } } } : {}),
  });
  const secret = trial ? s.pending_setup_intent?.client_secret : s.latest_invoice?.payment_intent?.client_secret;
  if (!secret) return bad('Stripe n’a pas préparé le paiement : réessaie dans un instant.', 502);
  return json({ secret, mode: trial ? 'setup' : 'payment', amount: p.amount, trialEnd: s.trial_end ?? undefined });
}

/** Gestion de l'abonnement dans notre page Compte (plus de passage par l'espace Stripe) : carte, reçus, résiliation,
 * reprise, changement de carte. */
async function manage(user: { id: string; email?: string }, action: string, setup?: string): Promise<Response> {
  const r = await row(user.id);
  if (!r?.customer) return bad('Aucun paiement sur ce compte.', 404);
  if (action === 'gestion') {
    const [cus, charges] = await Promise.all([stripe(`customers/${r.customer}`), stripe(`charges?customer=${r.customer}&limit=12`)]);
    let pmId = cus.invoice_settings?.default_payment_method;
    if (!pmId && r.subscription) pmId = (await stripe(`subscriptions/${r.subscription}`).catch(() => ({}))).default_payment_method;
    const pm = pmId ? await stripe(`payment_methods/${pmId}`).catch(() => undefined) : undefined;
    return json({
      card: pm?.card ? { brand: pm.card.brand, last4: pm.card.last4, exp: `${String(pm.card.exp_month).padStart(2, '0')}/${String(pm.card.exp_year).slice(2)}`, wallet: pm.card.wallet?.type ?? null } : null,
      paiements: (charges.data ?? []).filter((c: any) => c.paid).map((c: any) => ({ id: c.id, date: c.created, amount: c.amount, refunded: c.refunded, url: c.receipt_url, label: c.description || (c.amount === PRICES.vie.amount ? 'Razzia Lifetime' : 'Razzia Premium') })),
    });
  }
  if (action === 'annuler' || action === 'reprendre') {
    if (!r.subscription || !['active', 'trialing', 'past_due'].includes(r.status)) return bad('Aucun abonnement en cours.', 409);
    await stripe(`subscriptions/${r.subscription}`, { cancel_at_period_end: action === 'annuler' });
    await syncSub(r.subscription);
    return json({ ok: true });
  }
  if (action === 'carte') {
    const si = await stripe('setup_intents', { customer: r.customer, usage: 'off_session', automatic_payment_methods: { enabled: true }, metadata: { uid: user.id } });
    return json({ secret: si.client_secret, mode: 'setup' });
  }
  if (action === 'carte-ok') {
    const si = setup ? await stripe(`setup_intents/${encodeURIComponent(setup)}`) : undefined;
    if (!si || si.customer !== r.customer || si.status !== 'succeeded' || !si.payment_method) return bad('Carte non enregistrée.', 400);
    await stripe(`customers/${r.customer}`, { invoice_settings: { default_payment_method: si.payment_method } });
    if (r.subscription && r.status !== 'canceled') {
      await stripe(`subscriptions/${r.subscription}`, { default_payment_method: si.payment_method });
      // Paiement en retard : nouvel essai tout de suite avec la nouvelle carte.
      if (r.status === 'past_due') {
        const inv = await stripe(`invoices?subscription=${r.subscription}&status=open&limit=1`);
        if (inv.data?.[0]) await stripe(`invoices/${inv.data[0].id}/pay`, {}).catch(() => {});
      }
      await syncSub(r.subscription);
    }
    return json({ ok: true });
  }
  return bad('Action inconnue.');
}

/** Signature Stripe : HMAC-SHA256 de « t.corps », moins de 5 minutes. */
function signed(body: string, header: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((x) => x.split('=') as [string, string]).filter((x) => x[0] === 't'));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const want = createHmac('sha256', WH).update(`${t}.${body}`).digest();
  return header.split(',').filter((x) => x.startsWith('v1=')).some((x) => {
    const got = Buffer.from(x.slice(3), 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

const iso = (s?: number | null) => (s ? new Date(s * 1000).toISOString() : null);

/** État d'un abonnement relu chez Stripe (les événements peuvent arriver dans le désordre). */
async function syncSub(id: string): Promise<void> {
  const s = await stripe(`subscriptions/${id}`);
  const cus = typeof s.customer === 'string' ? s.customer : s.customer.id;
  const uid = s.metadata?.uid || (await stripe(`customers/${cus}`)).metadata?.uid;
  if (!uid) return;
  const r = await row(uid);
  // Un abonnement plus ancien, annulé, n'écrase pas celui en cours.
  if (r?.subscription && r.subscription !== id && s.status === 'canceled') return;
  const hasPm = !!s.default_payment_method;
  await save(uid, {
    customer: cus, subscription: id, status: s.status, has_pm: hasPm,
    trial_end: iso(s.trial_end), period_end: iso(s.current_period_end), cancel_at_period_end: !!s.cancel_at_period_end,
    ...(r?.plan === 'vie' ? {} : { plan: 'premium' }),
    ...(hasPm && s.trial_end ? { essai_utilise: true } : {}),
  });
}

async function webhook(request: Request): Promise<Response> {
  const body = await request.text();
  if (!WH || !signed(body, request.headers.get('stripe-signature') ?? '')) return bad('Signature Stripe invalide.', 400);
  const ev = JSON.parse(body);
  const o = ev.data?.object ?? {};
  if (ev.type.startsWith('customer.subscription.')) await syncSub(o.id);
  else if (ev.type === 'invoice.paid' && o.subscription) await syncSub(o.subscription);
  else if (ev.type === 'payment_intent.succeeded' && o.metadata?.formule === 'vie' && o.metadata?.uid) {
    const r = await row(o.metadata.uid);
    await save(o.metadata.uid, { customer: o.customer, plan: 'vie', status: 'active', paid_at: iso(o.created) });
    // Accès à vie : l'abonnement Premium en cours s'arrête, sans remboursement automatique du mois entamé.
    if (r?.subscription && ['active', 'trialing', 'past_due'].includes(r.status)) await stripe(`subscriptions/${r.subscription}`, undefined, 'DELETE').catch(() => {});
  } else if (ev.type === 'charge.refunded' && o.refunded && o.payment_intent) {
    const pi = await stripe(`payment_intents/${o.payment_intent}`);
    if (pi.metadata?.formule === 'vie' && pi.metadata?.uid) await save(pi.metadata.uid, { plan: null, status: 'refunded' });
  }
  return json({ ok: true });
}

export async function POST(request: Request): Promise<Response> {
  // Seuls les noms des clés absentes sont donnés, jamais leurs valeurs.
  const missing = Object.entries({ STRIPE_SECRET_KEY: SK, VITE_SUPABASE_URL: SB, VITE_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, STRIPE_WEBHOOK_SECRET: WH }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length && (!SK || !SB || !SERVICE)) return bad(`Paiement pas encore branché (absent : ${missing.join(', ')}).`, 503);
  try {
    if (request.headers.get('stripe-signature')) return await webhook(request);
    const user = await who(request);
    if (!user) return bad('Connecte-toi pour continuer.', 401);
    const { formule, setup } = (await request.json().catch(() => ({}))) as { formule?: string; setup?: string };
    if (formule === 'premium' || formule === 'vie') return await checkout(user, formule);
    if (formule && ['gestion', 'annuler', 'reprendre', 'carte', 'carte-ok'].includes(formule)) return await manage(user, formule, setup);
    return bad('Formule inconnue.');
  } catch (e: any) {
    console.error('stripe', e);
    return bad(e?.stripe?.message ?? e?.shown ?? 'Paiement indisponible pour le moment : réessaie dans un instant.', 502);
  }
}
