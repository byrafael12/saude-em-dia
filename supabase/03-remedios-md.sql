-- =====================================================================
-- Saúde em dia · Script 03: arquivo "Remédios e suplementos.md" automático
-- Rodar no SQL Editor DEPOIS dos scripts 01 e 02.
--
-- Por que existe: o app é a lista oficial de remédios e suplementos, e o
-- arquivo "Remédios e suplementos.md" da pasta do notebook precisa se
-- atualizar sozinho (decisão de 14/11/2026). Um script do Windows
-- (Ferramentas\remedios-md) pergunta a cada 15 minutos por este texto e
-- regrava o arquivo quando algo mudou.
--
-- Como fica seguro sem fazer login:
--   - o texto é montado AQUI, num único lugar (o app usa a mesma função
--     no botão "Baixar .md"), então app e arquivo saem sempre iguais;
--   - o script do Windows só recebe este texto, nada mais (não lê
--     exames, laudos, medidas nem relatório inteiro, e não altera nada);
--   - só responde a quem enviar a chave correta; o banco guarda apenas o
--     "hash" (impressão digital) da chave. A chave fica só no notebook,
--     protegida pelo Windows (DPAPI).
-- =====================================================================

create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;

create table if not exists privado.chave_md (
  id        int primary key default 1 check (id = 1),   -- só existe 1 linha
  dono_id   uuid not null references auth.users(id) on delete cascade,
  hash      text not null check (hash ~ '^[0-9a-f]{64}$'),
  criada_em timestamptz not null default now()
);
revoke all on privado.chave_md from public, anon, authenticated;

-- Monta o markdown de um dono. Interna: ninguém chama direto pela API.
create or replace function privado.montar_md(p_dono uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_data text;
  v_nota text;
  v_em_uso text;
  v_antes text;
begin
  -- Data da última alteração da lista (horário de Brasília).
  select to_char(max(r.atualizado_em) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')
    into v_data from public.remedios r where r.dono_id = p_dono;

  -- Observação geral (somatório de magnésio, melatonina e cafeína) do relatório mais recente.
  select x.conteudo #>> '{remedios,nota}' into v_nota
    from public.relatorios x where x.dono_id = p_dono
    order by x.atualizado_em desc, x.criado_em desc limit 1;

  select string_agg('| ' || concat_ws(' | ',
           privado.celula(case when r.descricao is not null then r.nome || ': ' || r.descricao else r.nome end),
           privado.celula(r.dose), privado.celula(r.horario), privado.celula(r.frequencia),
           privado.celula(r.desde), privado.celula(r.origem), privado.celula(r.observacoes)) || ' |', E'\n' order by r.ordem, r.criado_em)
    into v_em_uso from public.remedios r where r.dono_id = p_dono and r.em_uso;

  select string_agg('| ' || concat_ws(' | ',
           privado.celula(concat_ws(' a ', r.desde, r.ate)),
           privado.celula(case when r.descricao is not null then r.nome || ': ' || r.descricao else r.nome end),
           privado.celula(r.observacoes)) || ' |', E'\n' order by r.ordem, r.criado_em)
    into v_antes from public.remedios r where r.dono_id = p_dono and not r.em_uso;

  return concat_ws(E'\n',
    '# Remédios e suplementos em uso, Rafael de Freitas',
    '',
    'Atualizado em ' || coalesce(v_data, '(sem itens)') || '. Gerado automaticamente a partir do app Saúde em dia, que é a lista oficial. Não edite aqui: altere no app e este arquivo se atualiza sozinho.',
    '',
    '## Em uso',
    '',
    '| Item | Dose | Horário | Frequência | Desde | Origem | Observações |',
    '|---|---|---|---|---|---|---|',
    coalesce(v_em_uso, '| (nenhum item em uso) | | | | | | |'),
    case when v_nota is not null then E'\n' || privado.celula(v_nota) end,
    case when v_antes is not null then E'\n## Uso anterior\n\n| Período | Item | Detalhes |\n|---|---|---|\n' || v_antes end
  ) || E'\n';
end $$;

-- Texto seguro para uma célula de tabela markdown.
create or replace function privado.celula(t text)
returns text
language sql
immutable
set search_path = ''
as $$ select btrim(regexp_replace(replace(coalesce(t, ''), '|', '/'), '\s+', ' ', 'g')) $$;

revoke all on function privado.montar_md(uuid) from public, anon, authenticated;
revoke all on function privado.celula(text) from public, anon, authenticated;

-- 1) Para o app (usuário logado): botão "Baixar .md".
create or replace function public.remedios_md()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select privado.montar_md((select auth.uid())) where (select auth.uid()) is not null $$;
revoke all on function public.remedios_md() from public, anon;
grant execute on function public.remedios_md() to authenticated;

-- 2) Para o script do Windows (sem login, com a chave).
create or replace function public.remedios_md_chave(chave text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dono uuid;
  v_hash text;
begin
  select c.dono_id, c.hash into v_dono, v_hash from privado.chave_md c where c.id = 1;
  if v_hash is null
     or chave is null
     or char_length(chave) < 40
     or encode(pg_catalog.sha256(convert_to(chave, 'UTF8')), 'hex') <> v_hash then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return privado.montar_md(v_dono);
end $$;
revoke all on function public.remedios_md_chave(text) from public, authenticated;
grant execute on function public.remedios_md_chave(text) to anon;

-- Conferência: as funções só enxergam os remédios se o dono delas
-- (postgres) puder passar por cima do RLS. Deve mostrar bypassrls = true.
select rolname, rolbypassrls as bypassrls from pg_roles where rolname = 'postgres';
