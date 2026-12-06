-- FIADO CERTO v12: cada usuário com os próprios dados, lixeira e empréstimos
-- Pode rodar inteiro de uma vez. Não apaga nada. O app atual continua funcionando depois.

-- 1) Cada linha passa a ter dono. Tudo que já existe vira do Alcapone.
do $$
declare
  t text;
  dono uuid := (select id from auth.users where lower(email) = 'mindm8322@gmail.com');
begin
  if dono is null then raise exception 'Usuário mindm8322@gmail.com não encontrado em Authentication'; end if;
  foreach t in array array['clientes','vendas','venda_parcelas','gastos','produtos','push_subscriptions'] loop
    execute format('alter table public.%I add column if not exists user_id uuid references auth.users(id) on delete cascade', t);
    execute format('alter table public.%I alter column user_id set default auth.uid()', t);
    execute format('update public.%I set user_id = %L where user_id is null', t, dono);
    execute format('create index if not exists %I on public.%I (user_id)', 'idx_' || t || '_user', t);
  end loop;
end $$;

-- 2) Lixeira: excluir só marca a data, dá pra restaurar
alter table vendas   add column if not exists excluido_em timestamptz;
alter table clientes add column if not exists excluido_em timestamptz;
alter table produtos add column if not exists excluido_em timestamptz;
alter table gastos   add column if not exists excluido_em timestamptz;

-- 3) Venda ou empréstimo
alter table vendas add column if not exists tipo text not null default 'venda';

-- 4) Perfil de cada usuário (nome e o que ele usa no app)
create table if not exists perfis (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique default auth.uid() references auth.users(id) on delete cascade,
  nome text,
  modulos jsonb not null default '{"vendas": true, "emprestimos": true}',
  criado_em timestamptz default now()
);

-- 5) Regras: cada um só vê e mexe no que é seu (e precisa estar na lista de acesso)
do $$
declare
  t text;
  pol record;
begin
  foreach t in array array['clientes','vendas','venda_parcelas','gastos','produtos','push_subscriptions','perfis'] loop
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "So o dono" on public.%I for all to authenticated using (user_id = auth.uid() and public.tem_acesso()) with check (user_id = auth.uid() and public.tem_acesso())', t);
  end loop;
  -- tabelas antigas e internas: ninguém acessa pelo app (o servidor usa a chave própria)
  foreach t in array array['emprestimos','parcelas','fotos_cliente','notificacoes_enviadas','notificacoes_vendas'] loop
    if to_regclass('public.' || t) is not null then
      for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
        execute format('drop policy %I on public.%I', pol.policyname, t);
      end loop;
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;
end $$;

-- Conferência: as 7 tabelas com "So o dono"
select tablename, policyname from pg_policies where schemaname = 'public' order by tablename;
