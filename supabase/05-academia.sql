-- =====================================================================
-- Saúde em dia · Script 05: aba Academia (avaliações do personal)
-- Rodar UMA vez no SQL Editor do Supabase (projeto saude-em-dia),
-- ANTES de publicar o app.js novo. Depende dos scripts 01 e 04.
--
-- O que este script faz:
--   1. Cria a tabela "avaliacoes": uma linha por avaliação física
--      (data, avaliador, idade, peso, circunferências e dobras cutâneas
--      com até 3 leituras por ponto).
--   2. Liga e FORÇA o RLS, igual às outras tabelas: só o dono lê e grava.
--   3. Atualiza a função backup_saude para incluir as avaliações no
--      backup automático do Google Drive (segunda e quinta).
--
-- Os cálculos (% de gordura, massa gorda e magra) são feitos pelo app a
-- partir das leituras guardadas aqui; nada calculado fica gravado, então
-- uma correção de leitura atualiza tudo sozinha.
--
-- Para desfazer (rollback):
--   drop table if exists public.avaliacoes;
--   e rodar de novo o script 04 (volta o backup_saude sem avaliações).
-- =====================================================================

create table if not exists public.avaliacoes (
  id              uuid primary key default gen_random_uuid(),
  dono_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data            date not null check (data between date '1900-01-01' and current_date + 1),
  avaliador       text check (char_length(avaliador) <= 120),
  idade_anos      smallint not null check (idade_anos between 18 and 100),
  peso_kg         numeric(5,2) not null check (peso_kg between 20 and 400),
  -- {"torax": 91, "cintura": 85, ...} em cm
  circunferencias jsonb not null default '{}' check (jsonb_typeof(circunferencias) = 'object' and pg_column_size(circunferencias) < 4000),
  -- {"peitoral": [2], "axilar_media": [3, 2, 5], ...} em mm, até 3 leituras
  dobras          jsonb not null default '{}' check (jsonb_typeof(dobras) = 'object' and pg_column_size(dobras) < 4000),
  observacoes     text check (char_length(observacoes) <= 1000),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
create index if not exists avaliacoes_dono_data on public.avaliacoes (dono_id, data desc);

drop trigger if exists avaliacoes_atualizado on public.avaliacoes;
create trigger avaliacoes_atualizado before update on public.avaliacoes
  for each row execute function public.marcar_atualizacao();

-- Segurança: mesmas 4 regras das outras tabelas.
alter table public.avaliacoes enable row level security;
alter table public.avaliacoes force row level security;
revoke all on public.avaliacoes from anon, public;
grant select, insert, update, delete on public.avaliacoes to authenticated;
drop policy if exists "avaliacoes: dono le" on public.avaliacoes;
drop policy if exists "avaliacoes: dono cria" on public.avaliacoes;
drop policy if exists "avaliacoes: dono altera" on public.avaliacoes;
drop policy if exists "avaliacoes: dono apaga" on public.avaliacoes;
create policy "avaliacoes: dono le" on public.avaliacoes
  for select to authenticated using (dono_id = (select auth.uid()));
create policy "avaliacoes: dono cria" on public.avaliacoes
  for insert to authenticated with check (dono_id = (select auth.uid()));
create policy "avaliacoes: dono altera" on public.avaliacoes
  for update to authenticated using (dono_id = (select auth.uid()))
  with check (dono_id = (select auth.uid()));
create policy "avaliacoes: dono apaga" on public.avaliacoes
  for delete to authenticated using (dono_id = (select auth.uid()));

-- Backup automático: mesma função do script 04, agora com "avaliacoes".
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
    'exames',         (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.exames t),
    'exame_arquivos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.exame_id, t.ordem), '[]') from public.exame_arquivos t),
    'medidas',        (select coalesce(jsonb_agg(to_jsonb(t) order by t.data), '[]') from public.medidas t),
    'remedios',       (select coalesce(jsonb_agg(to_jsonb(t) order by t.em_uso desc, t.ordem), '[]') from public.remedios t),
    'relatorios',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.atualizado_em, t.criado_em), '[]') from public.relatorios t),
    'avaliacoes',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.avaliacoes t)
  );
end $$;
revoke all on function public.backup_saude(text) from public, authenticated;
grant execute on function public.backup_saude(text) to anon;

-- Conferência: deve mostrar 1 linha com rls = true e force = true, e 4 regras.
select c.relname as tabela, c.relrowsecurity as rls, c.relforcerowsecurity as force,
       (select count(*) from pg_policies p where p.tablename = 'avaliacoes') as regras
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relname = 'avaliacoes';
