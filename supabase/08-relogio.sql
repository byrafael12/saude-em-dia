-- =====================================================================
-- Saúde em dia · Script 08: relógio (passos, sono e batimentos, versão 11)
-- Rodar UMA vez no SQL Editor do Supabase (projeto saude-em-dia),
-- ANTES de publicar o app.js novo. Depende dos scripts 01, 04, 05, 06 e 07.
--
-- O que este script faz:
--   1. Cria a tabela "relogio": uma linha por dia (passos, sono em minutos,
--      batimento menor e maior, de onde veio e quando foi lido).
--   2. Liga e FORÇA o RLS, igual às outras tabelas: só o dono lê e grava.
--   3. Atualiza a função backup_saude para incluir esses dias no backup
--      automático do Google Drive (segunda e quinta). O Apps Script, a
--      Edge Function e a função backup_laudos não mudam.
--
-- Nenhuma tabela que já existe é alterada. Rodar de novo não apaga nada.
--
-- O app não repete o mesmo dia. Aqui não há trava "unique" de propósito:
-- o Restaurar backup (modo Substituir) primeiro grava e só depois apaga,
-- e a trava faria essa ordem dar erro.
--
-- Para desfazer (rollback; apaga os dados do relógio):
--   rodar de novo o script 07 (volta o backup_saude sem o relógio)
--   e depois: drop table if exists public.relogio;
-- =====================================================================

create table if not exists public.relogio (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data          date not null check (data between date '2015-01-01' and current_date + 1),
  passos        integer check (passos between 0 and 200000),
  sono_min      smallint check (sono_min between 1 and 1440),
  bat_menor     smallint check (bat_menor between 20 and 250),
  bat_maior     smallint check (bat_maior between 20 and 250),
  origem        text not null check (origem in ('atalho', 'arquivo', 'manual')),
  lido_em       timestamptz not null default now(),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (num_nonnulls(passos, sono_min, bat_menor, bat_maior) > 0),
  check (bat_menor <= bat_maior)
);
create index if not exists relogio_dono_data on public.relogio (dono_id, data desc);

drop trigger if exists relogio_atualizado on public.relogio;
create trigger relogio_atualizado before update on public.relogio
  for each row execute function public.marcar_atualizacao();

-- Segurança: mesmas 4 regras das outras tabelas.
alter table public.relogio enable row level security;
alter table public.relogio force row level security;
revoke all on public.relogio from anon, public;
grant select, insert, update, delete on public.relogio to authenticated;
drop policy if exists "relogio: dono le" on public.relogio;
drop policy if exists "relogio: dono cria" on public.relogio;
drop policy if exists "relogio: dono altera" on public.relogio;
drop policy if exists "relogio: dono apaga" on public.relogio;
create policy "relogio: dono le" on public.relogio
  for select to authenticated using (dono_id = (select auth.uid()));
create policy "relogio: dono cria" on public.relogio
  for insert to authenticated with check (dono_id = (select auth.uid()));
create policy "relogio: dono altera" on public.relogio
  for update to authenticated using (dono_id = (select auth.uid()))
  with check (dono_id = (select auth.uid()));
create policy "relogio: dono apaga" on public.relogio
  for delete to authenticated using (dono_id = (select auth.uid()));

-- Backup automático: mesma função do script 07, agora com "relogio".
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
    'treinos',         (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.treinos t),
    'relogio',         (select coalesce(jsonb_agg(to_jsonb(t) order by t.data, t.criado_em), '[]') from public.relogio t)
  );
end $$;
revoke all on function public.backup_saude(text) from public, authenticated;
grant execute on function public.backup_saude(text) to anon;

-- Conferência: deve mostrar 1 linha com rls = true, force = true,
-- regras = 4 e no_backup = true.
select c.relname as tabela, c.relrowsecurity as rls, c.relforcerowsecurity as force,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = 'relogio') as regras,
       (select p.prosrc like '%public.relogio%' from pg_proc p
         where p.proname = 'backup_saude' and p.pronamespace = 'public'::regnamespace) as no_backup
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relname = 'relogio';
