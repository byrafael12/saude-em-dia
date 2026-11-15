-- =====================================================================
-- Saúde em dia · Script 01: tabelas, regras de segurança e laudos
-- Rodar UMA vez no SQL Editor do Supabase (projeto saude-em-dia).
--
-- O que este script faz:
--   1. Cria as 5 tabelas do app: exames, exame_arquivos, medidas,
--      remedios e relatorios.
--   2. Liga e FORÇA o RLS (Row Level Security) em todas: cada linha só
--      pode ser lida ou alterada pelo dono (o usuário logado).
--   3. Tira todo acesso do papel "anon" (quem não está logado).
--   4. Cria a pasta privada "laudos" (PDF e imagens, até 20 MB cada) e
--      as regras de acesso: cada usuário só mexe na própria subpasta.
--
-- Termos:
--   RLS    = regra do banco que decide quem vê cada linha.
--   anon   = papel usado por quem não fez login.
--   authenticated = papel usado por quem fez login.
--   auth.uid() = identificador (UID) do usuário logado.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------

-- Um exame = uma data + uma descrição, igual ao nome dos arquivos da
-- pasta Exames (AAAA-MM-DD_Descrição.pdf).
create table public.exames (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data          date not null check (data between date '1900-01-01' and current_date + 1),
  descricao     text not null check (char_length(btrim(descricao)) between 1 and 120),
  laboratorio   text check (char_length(laboratorio) <= 120),
  observacoes   text check (char_length(observacoes) <= 2000),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (id, dono_id)
);
create index exames_dono_data on public.exames (dono_id, data desc);

-- Arquivos de cada exame (o PDF montado pelo scanner do app ou o
-- arquivo enviado). Um exame pode ter mais de um arquivo.
create table public.exame_arquivos (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  exame_id      uuid not null,
  caminho       text not null unique check (char_length(caminho) between 1 and 300),
  nome          text not null check (char_length(btrim(nome)) between 1 and 200),
  tipo          text not null check (tipo in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  bytes         int  not null check (bytes between 1 and 20971520),
  ordem         int  not null default 0,
  criado_em     timestamptz not null default now(),
  -- O arquivo precisa ser do mesmo dono do exame; apagar o exame apaga
  -- as linhas dos arquivos (os arquivos em si são apagados pelo app).
  foreign key (exame_id, dono_id) references public.exames (id, dono_id) on delete cascade
);
create index exame_arquivos_exame on public.exame_arquivos (exame_id, ordem);

-- Medidas para o IMC: data, peso, altura e cintura (linha do umbigo).
-- IMC e cintura/altura são calculados pelo próprio banco.
create table public.medidas (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data          date not null check (data between date '1900-01-01' and current_date + 1),
  peso_kg       numeric(5,2) not null check (peso_kg between 20 and 400),
  altura_m      numeric(3,2) not null check (altura_m between 1.00 and 2.50),
  cintura_cm    numeric(5,1) check (cintura_cm between 40 and 250),
  observacoes   text check (char_length(observacoes) <= 500),
  imc           numeric(5,2) generated always as (round(peso_kg / (altura_m * altura_m), 2)) stored,
  cintura_altura numeric(4,3) generated always as (round(cintura_cm / (altura_m * 100), 3)) stored,
  criado_em     timestamptz not null default now()
);
create index medidas_dono_data on public.medidas (dono_id, data desc);

-- Remédios e suplementos. "desde" e "ate" são texto porque a lista
-- oficial tem datas como "Há mais de 2 anos (antes de 11/2024)".
create table public.remedios (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome          text not null check (char_length(btrim(nome)) between 1 and 120),
  descricao     text check (char_length(descricao) <= 200),   -- ex.: "antidepressivo", composição da mistura
  tipo          text not null default 'suplemento' check (tipo in ('remedio', 'suplemento')),
  dose          text check (char_length(dose) <= 120),
  horario       text check (char_length(horario) <= 60),
  frequencia    text check (char_length(frequencia) <= 60),
  desde         text check (char_length(desde) <= 120),
  ate           text check (char_length(ate) <= 120),
  origem        text check (char_length(origem) <= 200),
  observacoes   text check (char_length(observacoes) <= 1500),
  em_uso        boolean not null default true,
  ordem         int not null default 0,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index remedios_dono on public.remedios (dono_id, em_uso desc, ordem);

-- Relatório para o médico (mesmo conteúdo do painel aprovado em
-- 14/11/2026): resumo, exames, evolução, perguntas ao médico,
-- limitações e fontes. Cada análise nova vira uma linha nova; o app
-- mostra a mais recente. IMC e remédios do relatório vêm ao vivo das
-- tabelas medidas e remedios.
create table public.relatorios (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  atualizado_em date not null,
  conteudo      jsonb not null check (jsonb_typeof(conteudo) = 'object' and pg_column_size(conteudo) < 512000),
  criado_em     timestamptz not null default now()
);
create index relatorios_dono on public.relatorios (dono_id, atualizado_em desc, criado_em desc);

-- Data de alteração preenchida pelo banco.
create or replace function public.marcar_atualizacao()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.atualizado_em := now();
  return new;
end $$;
create trigger exames_atualizado before update on public.exames
  for each row execute function public.marcar_atualizacao();
create trigger remedios_atualizado before update on public.remedios
  for each row execute function public.marcar_atualizacao();
revoke all on function public.marcar_atualizacao() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Segurança: RLS ligado e forçado, só o dono lê e grava
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['exames', 'exame_arquivos', 'medidas', 'remedios', 'relatorios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy "%1$s: dono le" on public.%1$I
      for select to authenticated using (dono_id = (select auth.uid()))$p$, t);
    execute format($p$create policy "%1$s: dono cria" on public.%1$I
      for insert to authenticated with check (dono_id = (select auth.uid()))$p$, t);
    execute format($p$create policy "%1$s: dono altera" on public.%1$I
      for update to authenticated using (dono_id = (select auth.uid()))
      with check (dono_id = (select auth.uid()))$p$, t);
    execute format($p$create policy "%1$s: dono apaga" on public.%1$I
      for delete to authenticated using (dono_id = (select auth.uid()))$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3. Pasta privada "laudos" (Storage)
-- Caminho de cada arquivo: <uid>/<id do exame>/<nome>.pdf
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('laudos', 'laudos', false, 20971520,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "laudos: dono le" on storage.objects
  for select to authenticated
  using (bucket_id = 'laudos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "laudos: dono envia" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'laudos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "laudos: dono substitui" on storage.objects
  for update to authenticated
  using (bucket_id = 'laudos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'laudos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "laudos: dono apaga" on storage.objects
  for delete to authenticated
  using (bucket_id = 'laudos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Conferência rápida (deve listar as 5 tabelas com rls = true e force = true):
select relname as tabela, relrowsecurity as rls, relforcerowsecurity as force
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
order by relname;
