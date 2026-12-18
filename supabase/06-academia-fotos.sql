-- =====================================================================
-- Saúde em dia · Script 06: fotos da aba Academia (entrega 2)
-- Rodar UMA vez no SQL Editor do Supabase (projeto saude-em-dia),
-- ANTES de publicar o app.js novo. Depende dos scripts 01, 04 e 05.
--
-- O que este script faz:
--   1. Cria a tabela "avaliacao_fotos": até 4 fotos por avaliação
--      (frente, lado, costas e a ficha do personal).
--   2. Liga e FORÇA o RLS, igual às outras tabelas: só o dono lê e grava.
--   3. As fotos ficam na MESMA pasta privada "laudos", na subpasta
--      <uid>/academia/... As regras da pasta (script 01) já valem:
--      cada usuário só mexe na própria subpasta. Nenhuma regra nova.
--   4. Atualiza backup_saude (lista das fotos) e backup_laudos (caminhos
--      das fotos), para o backup automático copiar as fotos para o Drive
--      pela mesma Edge Function laudos-backup, sem mudar a função.
--
-- Para desfazer (rollback):
--   drop table if exists public.avaliacao_fotos;
--   e rodar de novo os scripts 04 e 05 (voltam as funções de backup).
--   As fotos já enviadas continuam na pasta "laudos" até serem apagadas.
-- =====================================================================

-- A foto precisa ser do mesmo dono da avaliação (chave composta).
do $$ begin
  alter table public.avaliacoes add constraint avaliacoes_id_dono unique (id, dono_id);
exception when duplicate_table or duplicate_object then null; end $$;

create table if not exists public.avaliacao_fotos (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  avaliacao_id  uuid not null,
  posicao       text not null check (posicao in ('frente', 'lado', 'costas', 'ficha')),
  caminho       text not null unique check (char_length(caminho) between 1 and 300),
  nome          text not null check (char_length(btrim(nome)) between 1 and 200),
  tipo          text not null default 'image/jpeg' check (tipo in ('image/jpeg', 'image/png', 'image/webp')),
  bytes         int  not null check (bytes between 1 and 20971520),
  criado_em     timestamptz not null default now(),
  unique (avaliacao_id, posicao),
  -- Apagar a avaliação apaga as linhas das fotos (os arquivos em si são apagados pelo app).
  foreign key (avaliacao_id, dono_id) references public.avaliacoes (id, dono_id) on delete cascade
);
create index if not exists avaliacao_fotos_avaliacao on public.avaliacao_fotos (avaliacao_id);

alter table public.avaliacao_fotos enable row level security;
alter table public.avaliacao_fotos force row level security;
revoke all on public.avaliacao_fotos from anon, public;
grant select, insert, update, delete on public.avaliacao_fotos to authenticated;
drop policy if exists "avaliacao_fotos: dono le" on public.avaliacao_fotos;
drop policy if exists "avaliacao_fotos: dono cria" on public.avaliacao_fotos;
drop policy if exists "avaliacao_fotos: dono altera" on public.avaliacao_fotos;
drop policy if exists "avaliacao_fotos: dono apaga" on public.avaliacao_fotos;
create policy "avaliacao_fotos: dono le" on public.avaliacao_fotos
  for select to authenticated using (dono_id = (select auth.uid()));
create policy "avaliacao_fotos: dono cria" on public.avaliacao_fotos
  for insert to authenticated with check (dono_id = (select auth.uid()));
create policy "avaliacao_fotos: dono altera" on public.avaliacao_fotos
  for update to authenticated using (dono_id = (select auth.uid()))
  with check (dono_id = (select auth.uid()));
create policy "avaliacao_fotos: dono apaga" on public.avaliacao_fotos
  for delete to authenticated using (dono_id = (select auth.uid()));

-- Backup automático: mesmas funções dos scripts 04 e 05, agora com as fotos.
create or replace function public.backup_saude(chave text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.conferir_chave_backup(chave);
  insert into privado.backup_execucoes (ok) values (true);
  return jsonb_build_object(
    'app', 'saude-em-dia',
    'versao_backup', 1,
    'gerado_em', now(),
    'exames',          (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.exames t),
    'exame_arquivos',  (select coalesce(jsonb_agg(to_jsonb(t) order by t.exame_id, t.ordem), '[]') from public.exame_arquivos t),
    'medidas',         (select coalesce(jsonb_agg(to_jsonb(t) order by t.data), '[]') from public.medidas t),
    'remedios',        (select coalesce(jsonb_agg(to_jsonb(t) order by t.em_uso desc, t.ordem), '[]') from public.remedios t),
    'relatorios',      (select coalesce(jsonb_agg(to_jsonb(t) order by t.atualizado_em, t.criado_em), '[]') from public.relatorios t),
    'avaliacoes',      (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.avaliacoes t),
    'avaliacao_fotos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.avaliacao_id, t.posicao), '[]') from public.avaliacao_fotos t)
  );
end $$;

create or replace function public.backup_laudos(chave text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform privado.conferir_chave_backup(chave);
  return jsonb_build_object(
    'app', 'saude-em-dia',
    'caminhos', (select coalesce(jsonb_agg(c order by c), '[]') from (
      select a.caminho as c from public.exame_arquivos a
      union all
      select f.caminho from public.avaliacao_fotos f) x)
  );
end $$;

revoke all on function public.backup_saude(text) from public, authenticated;
revoke all on function public.backup_laudos(text) from public, authenticated;
grant execute on function public.backup_saude(text) to anon;
grant execute on function public.backup_laudos(text) to anon;

-- Conferência: deve mostrar 1 linha com rls = true, force = true e 4 regras.
select c.relname as tabela, c.relrowsecurity as rls, c.relforcerowsecurity as force,
       (select count(*) from pg_policies p where p.tablename = 'avaliacao_fotos') as regras
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relname = 'avaliacao_fotos';
