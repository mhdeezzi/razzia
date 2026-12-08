-- Accès à vie offert à tous les comptes déjà inscrits (à lancer UNE fois dans Supabase > SQL Editor).
-- Les comptes créés ensuite passent par l'essai Premium ou le paiement. Supprime d'abord les comptes de test
-- (Authentication > Users) pour ne pas leur donner l'accès.
insert into public.abonnements (user_id, plan, status, updated_at)
select id, 'vie', 'active', now() from auth.users
on conflict (user_id) do update set plan = 'vie', status = 'active', updated_at = now();

-- Vérification : nombre de comptes à vie.
select count(*) as comptes_a_vie from public.abonnements where plan = 'vie';
