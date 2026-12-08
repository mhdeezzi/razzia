// Formule du compte connecté (Gratuit, Premium, À vie), lue dans la table abonnements que Stripe tient à jour.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase.ts';
import { useAuth } from './auth.ts';

export interface Abonnement {
  plan: 'premium' | 'vie' | null;
  status: string | null;
  has_pm: boolean;
  trial_end: string | null;
  period_end: string | null;
  cancel_at_period_end: boolean;
  essai_utilise: boolean;
  customer: string | null;
}

export type Formule = 'gratuit' | 'essai' | 'premium' | 'vie';

/** Ce que donne une ligne : un essai sans carte ou un paiement en attente ne donnent rien. */
export function formuleOf(a?: Abonnement | null): Formule {
  if (!a) return 'gratuit';
  if (a.plan === 'vie') return 'vie';
  if (a.status === 'trialing' && a.has_pm) return 'essai';
  if (a.status === 'active') return 'premium';
  return 'gratuit';
}

export const FORMULE_NAME: Record<Formule, string> = { gratuit: 'Gratuit', essai: 'Premium · essai', premium: 'Premium', vie: 'À vie' };

/** Session Supabase pour les appels à /api/stripe. */
export async function token(): Promise<string | undefined> {
  return (await supabase?.auth.getSession())?.data.session?.access_token;
}

export function usePlan() {
  const { user, ready } = useAuth();
  const [row, setRow] = useState<Abonnement | null>();
  const load = useCallback(async () => {
    if (!supabase || !user) return setRow(null);
    const { data } = await supabase.from('abonnements').select('*').eq('user_id', user.id).maybeSingle();
    setRow((data as Abonnement | null) ?? null);
    return data as Abonnement | null;
  }, [user]);
  useEffect(() => {
    if (ready) void load();
  }, [ready, load]);
  const formule = formuleOf(row);
  return { ready: ready && row !== undefined, row, formule, premium: formule !== 'gratuit', reload: load };
}

/** Appel à /api/stripe avec la session du compte. */
export async function stripeApi(formule: 'premium' | 'vie' | 'portail'): Promise<any> {
  const t = await token();
  const r = await fetch('/api/stripe', { method: 'POST', headers: { 'content-type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify({ formule }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'Paiement indisponible pour le moment.');
  return j;
}
