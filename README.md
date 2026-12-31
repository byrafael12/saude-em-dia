# Saúde em dia

App pessoal de Rafael de Freitas para guardar laudos de exames (escaneados pela câmera ou enviados como arquivo), ver o relatório para o médico (resumo, exames, evolução, perguntas, limitações), acompanhar IMC e cintura, registrar as avaliações do personal e os treinos (aba Academia) e manter a lista oficial de remédios e suplementos. Organiza informações; não substitui avaliação médica.

## Como roda (versão 2, 15/11/2026)

- HTML, CSS e JavaScript sem framework (`index.html`, `app.js`, `styles.css`), publicado no GitHub Pages.
- Banco, login e arquivos no [Supabase](https://supabase.com/docs) (plano Free, região São Paulo), com a biblioteca oficial `@supabase/supabase-js` 2.119.0 servida pelo próprio site, em `lib/`.
- Login só com Google (PKCE), cadastro de novas contas desligado depois do primeiro login. Sem autenticador próprio (decisão de 14/11/2026).
- Laudos na pasta privada `laudos` do Storage (PDF, JPG, PNG ou WEBP, até 20 MB). As fotos do scanner são reduzidas e juntadas num único PDF no próprio aparelho, antes do envio.
- Cada tabela tem Row Level Security (RLS) forçada: cada pessoa logada só lê e grava as próprias linhas; sem login não há acesso.
- `service-worker.js` e uma cópia dos dados no aparelho (IndexedDB) permitem ver tudo sem internet; gravar e abrir laudos pedem conexão.
- Aba Academia (versão 4): avaliações do personal a cada 3 meses. O banco guarda só as leituras; o app calcula na hora a soma das 7 dobras, a densidade (Jackson e Pollock, 1978), o % de gordura (Siri), as massas gorda e magra e a variação para a avaliação anterior. Onde há mais de uma leitura no mesmo ponto, vale a média.
- Fotos da Academia (versão 5): frente, lado, costas e a ficha do personal em cada avaliação, na mesma pasta privada `laudos` (`<id do usuário>/academia/<avaliação>/`), reduzidas no aparelho para no máximo 1600 px. Comparação lado a lado entre duas avaliações (Antes e Depois, com % de gordura e peso). As fotos são baixadas pelo app e mostradas como imagem local (blob), sem link público.
- Evolução e Relatório (versão 6): gráfico de linha na aba Academia (% de gordura, soma das dobras, massa magra, peso e cintura do personal e no umbigo, em séries separadas), sem faixas de referência; a seção 4 do Relatório e do PDF traz o resumo da última avaliação e o histórico de todas.
- Músculo total em kg (versão 9): estimativa pela fita e pela dobra do braço, da coxa e da panturrilha direitas ([Lee e outros, 2000](https://pubmed.ncbi.nlm.nih.gov/10966902/), modelo 1; erro padrão de 2,2 kg frente à ressonância magnética). Vale para IMC abaixo de 30; fora disso ou com medida faltando, o app avisa e não calcula. O ajuste por etnia do estudo não é usado.
- Treinos (versão 10): um toque registra musculação, corrida ou outro, no Início ou na Academia; duração e observação são opcionais. Meta de 3 treinos por semana (segunda a domingo), semanas seguidas na meta, calendário do mês e um quadradinho por dia do ano. Um treino de cada tipo por dia.
- Relógio (versão 11): passos, sono e batimentos por dia. Entram pelo Atalho do iPhone (botão Colar dados do relógio) ou pelo ZIP exportado do app Saúde, lido no próprio aparelho. Aba própria (versão 12), com busca por data ou período, gráficos, tabela dia a dia e correção à mão. Importar nunca apaga nem diminui o que já está no app (versão 13). Os quadros Passos, Sono e Batimentos do Início abrem a parte deles na aba (`#/relogio/passos`, `#/relogio/sono` e `#/relogio/batimentos`), e a aba tem um gráfico do menor ao maior batimento (versão 14). Desde a versão 15, também as calorias ativas estimadas pelo relógio (`#/relogio/calorias`), com os 4 quadros numa linha só.
- Corpo 3D (versão 7; acabamento em metal com fibras na versão 8; botões de grupo de músculos na versão 9): `corpo3d.js` (código próprio em WebGL2, sem biblioteca externa) e `corpo3d-modelo.js` (modelo compactado, carregado só na aba Academia). Créditos em `CREDITOS-corpo3d.md`.
- Sem IA nesta versão. Os valores dos exames são analisados fora do app, no Projeto "Saúde em dia" do Claude, que entrega um arquivo .json; o app importa esse arquivo (Ajustes > Importar dados) e mostra o relatório. IMC e remédios do relatório vêm ao vivo das tabelas.

## Backup automático (versão 2, Entrega 2)

- `backup-drive/Codigo.gs`: Google Apps Script na conta Google do Rafael. Segunda e quinta grava `backup-saude-em-dia-AAAA-MM-DD.json` em Drive > Backups > Saúde em dia e copia os laudos novos para a subpasta `laudos` e as fotos novas da Academia para a subpasta `academia` (desde 17/12/2026), com o nome legível. Rodízio de 8 recentes + 1º de cada mês (24 meses). E-mail só no 1º do mês ou em falha.
- `supabase/functions/laudos-backup`: Edge Function (Verify JWT desligado de propósito) que confere a chave de backup no banco e entrega links de 5 minutos só para laudos cadastrados.
- Restaurar (versão 3): Ajustes > Restaurar backup, com o JSON e os laudos do Drive. Modo Completar (não apaga nada) ou Substituir (com cópia obrigatória dos dados atuais). Um backup de antes da versão 10 não tem treinos: nesse caso, os treinos do app não são apagados.
- Sem chave secreta no Apps Script: a chave de backup fica nas Propriedades do script; o banco guarda só o hash dela.

## O que NÃO está neste repositório

- Nenhum dado de saúde: relatório, exames, medidas, remédios e laudos ficam no Supabase, protegidos por login e RLS. Os arquivos de importação ficam só no computador do Rafael, fora deste repositório.
- Nenhuma senha, token ou chave secreta (só a chave publishable, que é pública por definição).

## Segurança

| Item | O que o app faz |
| --- | --- |
| Controle de acesso | RLS forçada em todas as tabelas e na pasta `laudos` (cada usuário só na própria subpasta); anon sem acesso |
| Injeção (XSS) | Todo texto vai para a tela como texto (`textContent`), nunca como HTML; CSP só aceita scripts e estilos do próprio site |
| Componentes | Biblioteca copiada do pacote oficial para `lib/`, sem CDN |
| Configuração | Bloqueio do app dentro de iframe; `referrer` desligado; links só `#/`, `http(s)` ou `blob:` do próprio app |
| Dados no banco | Limites de tamanho, tipos de arquivo e faixas de peso, altura e cintura conferidos pelo próprio banco |

## Scripts do banco (`supabase/`, rodar em ordem no SQL Editor)

1. `01-tabelas-e-seguranca.sql`: tabelas `exames`, `exame_arquivos`, `medidas` (IMC e cintura/altura calculados pelo banco), `remedios` e `relatorios`; RLS; pasta `laudos`.
2. `02-fechar-rls-auto-enable.sql`: fecha a função `rls_auto_enable` (mesma correção do Receitas na mão e do Controle Financeiro).
4. `04-backup.sql`: funções `backup_saude` e `backup_laudos` (só leitura, com chave de backup) para o backup automático no Drive.
3. `03-remedios-md.sql`: monta o texto de "Remédios e suplementos.md" no banco (botão "Baixar .md" do app e atualização automática do arquivo no notebook, por chave cujo hash fica no esquema `privado`).
5. `05-academia.sql`: tabela `avaliacoes` (avaliações do personal: idade, peso, circunferências e dobras cutâneas com até 3 leituras), com RLS; inclui as avaliações no `backup_saude`.
6. `06-academia-fotos.sql`: tabela `avaliacao_fotos` (uma foto por posição: frente, lado, costas, ficha), com RLS, ligada à avaliação do mesmo dono e apagada junto com ela; inclui as fotos no `backup_saude` e no `backup_laudos`.
7. `07-treinos.sql`: tabela `treinos` (data, tipo, duração e observação), com RLS; inclui os treinos no `backup_saude`.
8. `08-relogio.sql`: tabela `relogio` (passos, sono, batimentos, origem), com RLS; inclui esses dias no `backup_saude`.
9. `09-calorias.sql`: coluna `calorias` na tabela `relogio`. As regras de segurança e o backup não mudam.
