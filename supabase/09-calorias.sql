-- =====================================================================
-- Saúde em dia · Script 09: calorias do relógio (versão 15)
-- Rodar UMA vez no SQL Editor do Supabase (projeto saude-em-dia),
-- ANTES de publicar o app.js novo. Depende do script 08.
--
-- O que este script faz:
--   1. Acrescenta a coluna "calorias" (kcal ativas do dia) na tabela
--      "relogio". Os dias que já existem ficam com ela vazia.
--   2. Troca a regra "o dia precisa de pelo menos um valor" por uma igual,
--      que também conta as calorias.
--
-- Nenhum dado é alterado nem apagado. Rodar de novo não faz mal.
-- As regras de segurança (RLS) da tabela valem para a coluna nova.
-- O backup automático do Google Drive leva a coluna sozinho: a função
-- backup_saude copia a linha inteira. O app da versão 14 continua
-- funcionando depois deste script.
--
-- Para desfazer (rollback; apaga só as calorias):
--   delete from public.relogio where num_nonnulls(passos, sono_min, bat_menor, bat_maior) = 0;
--   alter table public.relogio drop constraint if exists relogio_tem_valor;
--   alter table public.relogio drop column if exists calorias;
--   alter table public.relogio add constraint relogio_tem_valor
--     check (num_nonnulls(passos, sono_min, bat_menor, bat_maior) > 0);
-- =====================================================================

begin;

alter table public.relogio
  add column if not exists calorias integer check (calorias between 0 and 20000);

-- A regra antiga foi criada sem nome no script 08: aqui ela é achada pelo conteúdo.
do $$
declare regra text;
begin
  for regra in
    select conname from pg_constraint
    where conrelid = 'public.relogio'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%num_nonnulls%'
  loop
    execute format('alter table public.relogio drop constraint %I', regra);
  end loop;
end $$;

alter table public.relogio add constraint relogio_tem_valor
  check (num_nonnulls(passos, sono_min, bat_menor, bat_maior, calorias) > 0);

commit;

-- Avisa a API do Supabase que a tabela mudou.
notify pgrst, 'reload schema';

-- Conferência: deve mostrar 1 linha com coluna = true, regra = true,
-- rls = true, regras_rls = 4, dias = o total de dias que você já tem
-- e com_calorias = 0.
select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'relogio' and column_name = 'calorias') as coluna,
  (select count(*) = 1 from pg_constraint
    where conrelid = 'public.relogio'::regclass and pg_get_constraintdef(oid) ilike '%num_nonnulls%calorias%') as regra,
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.relogio'::regclass) as rls,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'relogio') as regras_rls,
  (select count(*) from public.relogio) as dias,
  (select count(calorias) from public.relogio) as com_calorias;
