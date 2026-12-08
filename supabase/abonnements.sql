-- Formule de chaque compte (Gratuit, Premium, À vie), tenue à jour par Stripe via /api/stripe.
-- À lancer une fois dans Supabase > SQL Editor. Chaque compte lit sa propre ligne ; seul le serveur (clé de service) écrit.

create table if not exists public.abonnements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  customer text unique,
  plan text check (plan in ('premium', 'vie')),
  status text,
  has_pm boolean not null default false,
  subscription text,
  trial_end timestamptz,
  period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  essai_utilise boolean not null default false,
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.abonnements enable row level security;

drop policy if exists "abonnements lecture" on public.abonnements;
create policy "abonnements lecture" on public.abonnements for select to authenticated using (auth.uid() = user_id);

revoke all on public.abonnements from anon, authenticated;
grant select on public.abonnements to authenticated;

-- Le serveur (clé secrète) lit et écrit : les projets Supabase récents ne donnent plus ce droit tout seuls.
grant select, insert, update, delete on public.abonnements to service_role;
