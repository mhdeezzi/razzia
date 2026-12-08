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

export const FORMULE_NAME: Record<Formule, string> = { gratuit: 'Gratuit', essai: 'Premium · essai', premium: 'Premium', vie: 'Lifetime' };

/** Session Supabase pour les appels à /api/stripe. */
export async function token(): Promise<string | undefined> {
  return (await supabase?.auth.getSession())?.data.session?.access_token;
}

// Une seule lecture partagée par toute l'appli (verrou des pages, Compte, paiement) : un paiement ou une résiliation
// met tout le monde à jour d'un coup.
let shared: { uid: string | null; row: Abonnement | null | undefined } = { uid: null, row: undefined };
const listeners = new Set<() => void>();
async function fetchRow(uid: string | null): Promise<Abonnement | null> {
  if (!supabase || !uid) return null;
  const { data } = await supabase.from('abonnements').select('*').eq('user_id', uid).maybeSingle();
  return (data as Abonnement | null) ?? null;
}
async function refresh(uid: string | null): Promise<Abonnement | null> {
  const row = await fetchRow(uid);
  shared = { uid, row };
  listeners.forEach((f) => f());
  return row;
}

export function usePlan() {
  const { user, ready } = useAuth();
  const uid = user?.id ?? null;
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  useEffect(() => {
    if (ready && (shared.uid !== uid || shared.row === undefined)) {
      shared = { uid, row: undefined };
      void refresh(uid);
    }
  }, [ready, uid]);
  const reload = useCallback(() => refresh(uid), [uid]);
  const row = shared.uid === uid ? shared.row : undefined;
  const formule = formuleOf(row);
  return { ready: ready && row !== undefined, row, formule, premium: formule !== 'gratuit', reload };
}

/** Appel à /api/stripe avec la session du compte. */
export type StripeAction = 'premium' | 'vie' | 'gestion' | 'annuler' | 'reprendre' | 'carte' | 'carte-ok';
export async function stripeApi(formule: StripeAction, extra?: Record<string, string>): Promise<any> {
  const t = await token();
  const r = await fetch('/api/stripe', { method: 'POST', headers: { 'content-type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify({ formule, ...extra }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'Paiement indisponible pour le moment.');
  return j;
}
