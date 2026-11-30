-- FIADO CERTO v11: tranca o banco. Só contas liberadas acessam.
-- RODE SÓ DEPOIS de entrar no app novo com o seu email e senha.

-- 1) Lista de quem pode usar o app
create table if not exists acesso (email text primary key);
insert into acesso (email) values ('mindm8322@gmail.com') on conflict do nothing;
alter table acesso enable row level security;

-- 2) Função que responde: quem está logado tem acesso?
create or replace function public.tem_acesso() returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.acesso
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
grant execute on function public.tem_acesso() to anon, authenticated;

-- 3) Troca o "Permitir tudo" por "só quem tem acesso", em todas as tabelas do app
do $$
declare
  t text;
  pol record;
begin
  foreach t in array array['clientes','vendas','venda_parcelas','gastos','produtos',
                           'push_subscriptions','notificacoes_vendas',
                           'emprestimos','parcelas','fotos_cliente','notificacoes_enviadas']
  loop
    if to_regclass('public.' || t) is not null then
      for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
        execute format('drop policy %I on public.%I', pol.policyname, t);
      end loop;
      execute format('alter table public.%I enable row level security', t);
      execute format('create policy "So quem tem acesso" on public.%I for all to authenticated using (public.tem_acesso()) with check (public.tem_acesso())', t);
    end if;
  end loop;
end $$;

-- Conferência: todas as tabelas devem aparecer com a regra nova
select tablename, policyname from pg_policies where schemaname = 'public' order by tablename;
