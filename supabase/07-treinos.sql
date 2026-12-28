-- =====================================================================
-- Saúde em dia · Script 07: treinos (constância e calendário, versão 10)
-- Rodar UMA vez no SQL Editor do Supabase (projeto saude-em-dia),
-- ANTES de publicar o app.js novo. Depende dos scripts 01, 04, 05 e 06.
--
-- O que este script faz:
--   1. Cria a tabela "treinos": uma linha por treino (data, tipo e, se
--      quiser, duração em minutos e observação).
--   2. Liga e FORÇA o RLS, igual às outras tabelas: só o dono lê e grava.
--   3. Atualiza a função backup_saude para incluir os treinos no backup
--      automático do Google Drive (segunda e quinta). O Apps Script, a
--      Edge Function e a função backup_laudos não mudam.
--
-- Nenhuma tabela que já existe é alterada. Rodar de novo não apaga nada.
--
-- O app não deixa repetir o mesmo tipo no mesmo dia. Aqui não há trava
-- "unique" de propósito: o Restaurar backup (modo Substituir) primeiro
-- grava e só depois apaga, e a trava faria essa ordem dar erro.
--
-- Para desfazer (rollback; apaga os treinos registrados):
--   rodar de novo o script 06 (volta o backup_saude sem os treinos)
--   e depois: drop table if exists public.treinos;
-- =====================================================================

create table if not exists public.treinos (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data          date not null check (data between date '1900-01-01' and current_date + 1),
  tipo          text not null check (tipo in ('musculacao', 'corrida', 'outro')),
  duracao_min   smallint check (duracao_min between 1 and 600),
  observacoes   text check (char_length(observacoes) <= 500),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists treinos_dono_data on public.treinos (dono_id, data desc);

drop trigger if exists treinos_atualizado on public.treinos;
create trigger treinos_atualizado before update on public.treinos
  for each row execute function public.marcar_atualizacao();

-- Segurança: mesmas 4 regras das outras tabelas.
alter table public.treinos enable row level security;
alter table public.treinos force row level security;
revoke all on public.treinos from anon, public;
grant select, insert, update, delete on public.treinos to authenticated;
drop policy if exists "treinos: dono le" on public.treinos;
drop policy if exists "treinos: dono cria" on public.treinos;
drop policy if exists "treinos: dono altera" on public.treinos;
drop policy if exists "treinos: dono apaga" on public.treinos;
create policy "treinos: dono le" on public.treinos
  for select to authenticated using (dono_id = (select auth.uid()));
create policy "treinos: dono cria" on public.treinos
  for insert to authenticated with check (dono_id = (select auth.uid()));
create policy "treinos: dono altera" on public.treinos
  for update to authenticated using (dono_id = (select auth.uid()))
  with check (dono_id = (select auth.uid()));
create policy "treinos: dono apaga" on public.treinos
  for delete to authenticated using (dono_id = (select auth.uid()));

-- Backup automático: mesma função do script 06, agora com "treinos".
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
    'avaliacao_fotos', (select coalesce(jsonb_agg(to_jsonb(t) order by t.avaliacao_id, t.posicao), '[]') from public.avaliacao_fotos t),
    'treinos',         (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.treinos t)
  );
end $$;
revoke all on function public.backup_saude(text) from public, authenticated;
grant execute on function public.backup_saude(text) to anon;

-- Conferência: deve mostrar 1 linha com rls = true, force = true,
-- regras = 4 e no_backup = true.
select c.relname as tabela, c.relrowsecurity as rls, c.relforcerowsecurity as force,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = 'treinos') as regras,
       (select p.prosrc like '%public.treinos%' from pg_proc p
         where p.proname = 'backup_saude' and p.pronamespace = 'public'::regnamespace) as no_backup
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relname = 'treinos';
