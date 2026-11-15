-- =====================================================================
-- Saúde em dia · Script 04: backup automático no Google Drive (Entrega 2)
-- Rodar no SQL Editor DEPOIS dos scripts 01, 02 e 03.
--
-- Por que existe: o backup automático (Google Apps Script, segunda e
-- quinta) precisa ler os dados e os laudos sem fazer login, porque o
-- app só entra pelo Google. Em vez de dar ao Apps Script a chave
-- secreta do Supabase (acesso total ao banco), estas funções:
--   - só LEEM (não alteram nada, exceto anotar que o backup rodou);
--   - só respondem a quem enviar a chave de backup correta;
--   - guardam apenas o "hash" (impressão digital) da chave. A chave em
--     si fica só nas Propriedades do script do Apps Script.
-- Mesmo padrão do Receitas na mão (scripts 02 e 12 de lá).
--
-- Funções:
--   backup_saude(chave)  -> todos os dados do app (exames, arquivos dos
--                           laudos, medidas, remédios e relatórios)
--   backup_laudos(chave) -> só a LISTA de caminhos dos laudos em uso;
--                           usada pela Edge Function laudos-backup, que
--                           só entrega links para os laudos desta lista
--
-- Para desfazer (rollback):
--   drop function if exists public.backup_saude(text);
--   drop function if exists public.backup_laudos(text);
--   drop table if exists privado.chave_backup, privado.backup_execucoes;
-- =====================================================================

create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

create table if not exists privado.chave_backup (
  id        int primary key default 1 check (id = 1),   -- só existe 1 linha
  hash      text not null check (hash ~ '^[0-9a-f]{64}$'),
  criada_em timestamptz not null default now()
);
revoke all on privado.chave_backup from public, anon, authenticated;

-- Registro de cada backup feito; útil para conferência.
create table if not exists privado.backup_execucoes (
  id        bigint generated always as identity primary key,
  feito_em  timestamptz not null default now(),
  ok        boolean not null
);
revoke all on privado.backup_execucoes from public, anon, authenticated;

-- Confere a chave. Interna: ninguém chama direto pela API.
create or replace function privado.conferir_chave_backup(chave text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  select hash into v_hash from privado.chave_backup where id = 1;
  if v_hash is null
     or chave is null
     or char_length(chave) < 40
     or encode(pg_catalog.sha256(convert_to(chave, 'UTF8')), 'hex') <> v_hash then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
end $$;
revoke all on function privado.conferir_chave_backup(text) from public, anon, authenticated;

-- "security definer" = roda com as permissões do dono da função (que
-- passa por cima do RLS), por isso confere a chave antes de ler.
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
    'relatorios',     (select coalesce(jsonb_agg(to_jsonb(t) order by t.atualizado_em, t.criado_em), '[]') from public.relatorios t)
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
    'caminhos', (select coalesce(jsonb_agg(a.caminho order by a.caminho), '[]') from public.exame_arquivos a)
  );
end $$;

-- Só o papel anon (a chave pública usada pelo Apps Script e pela função) pode chamar.
revoke all on function public.backup_saude(text) from public, authenticated;
revoke all on function public.backup_laudos(text) from public, authenticated;
grant execute on function public.backup_saude(text) to anon;
grant execute on function public.backup_laudos(text) to anon;

-- Conferência: deve mostrar 2 linhas, security_definer = true.
select proname as funcao, prosecdef as security_definer
from pg_proc where proname in ('backup_saude', 'backup_laudos') and pronamespace = 'public'::regnamespace
order by proname;
