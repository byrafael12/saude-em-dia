# Histórico de versões

## Revisão do backup (02/12/2026) · manter o Supabase ativo

- `backup-drive/Codigo.gs`: nova função `manterAtivo`, que a cada 6 horas faz uma consulta pequena e só de leitura (`backup_laudos`, protegida pela chave de backup, sem dados de saúde). O plano Free do Supabase pausa projetos com pouca atividade na semana, e o backup de segunda e quinta não basta. Mesma solução do Receitas na mão.
- `instalarAgendamento` passa a criar 3 acionadores (segunda, quinta e `manterAtivo` a cada 6 h). Pode rodar de novo sem duplicar; não mexe na chave de backup nem em nova tentativa pendente.
- Nada muda no app, no banco nem na Edge Function.

## Revisão do backup (19/11/2026)

- `backup-drive/Codigo.gs`: se o Supabase falhar por um problema passageiro (ex.: erro 522 em 19/11/2026), o backup tenta de novo 1 hora depois, até 2 vezes. O e-mail de FALHOU só sai depois da 3ª tentativa; erros que não passam sozinhos (chave errada, propriedade faltando) avisam na hora.

## Versão 3 (15/11/2026) · Restaurar backup

- Ajustes > "Restaurar backup": lê o `backup-saude-em-dia-AAAA-MM-DD.json` do Drive e os laudos da subpasta `laudos` (casados por nome e tamanho, aceita cópias "(1)").
- Modo "Completar" (padrão): só acrescenta o que falta, sem alterar nem apagar. Modo "Substituir": o app fica igual ao backup; exige baixar antes uma cópia dos dados atuais e digitar SUBSTITUIR.
- Grava como o usuário logado (RLS de sempre, nenhuma permissão nova no banco); serve também para um projeto Supabase novo. Pode rodar de novo: continua de onde parou.
- "Gerar backup agora" passa a incluir todas as versões do relatório (mesmo formato do backup do Drive).

## Versão 2 (15/11/2026) · Entrega 2

- Backup automático no Google Drive toda segunda e quinta (Apps Script `backup-drive/Codigo.gs`): JSON com exames, laudos, medidas, remédios e relatórios, e os laudos novos na subpasta `laudos` com o nome da pasta Exames.
- Script SQL 04 (`backup_saude` e `backup_laudos`, protegidos por chave de backup) e Edge Function `laudos-backup` (links de 5 minutos só para laudos do app).
- Ajustes: texto do backup automático.

## Versão 1 (14/11/2026) · Entrega 1

- Projeto Supabase `saude-em-dia` (conta própria) configurado no app e na CSP.
- Login com Google (PKCE) e atalho na tela de início do iPhone (ícone próprio).
- Exames: escanear laudo pela câmera (uma foto por página, o app junta as páginas num PDF), escolher fotos da galeria ou enviar PDF/imagem. Nome do arquivo no padrão da pasta Exames: `AAAA-MM-DD_Descrição.pdf`.
- Envio em lote: vários arquivos já no padrão `AAAA-MM-DD_Descrição` viram um exame cada (para subir o histórico do notebook).
- Exame: abrir o laudo, compartilhar o arquivo (WhatsApp, e-mail) em 2 toques, editar, anexar mais arquivos e excluir (apaga o laudo junto).
- IMC: data, peso, altura e cintura; IMC, variação e cintura/altura; próxima medição sugerida; lembrete após 90 dias sem medição.
- Relatório para o médico com as 7 seções do painel aprovado em 14/11/2026: resumo, exames (com filtros), evolução (8 gráficos), IMC ao vivo, perguntas ao médico, limitações com fontes e remédios ao vivo. Botão "PDF para enviar ou imprimir": o app monta o PDF do relatório no próprio aparelho (o iPhone não imprime de dentro de app instalado) e abre o menu Compartilhar. Antes, um painel deixa escolher quais das 7 seções vão no PDF (todas marcadas no início).
- Importar dados (Ajustes): arquivo .json com relatório, remédios e medidas, preparado pelo Claude. Nenhum dado de saúde fica no código.
- Remédios e suplementos: lista oficial, com "para que serve", em uso e uso anterior; o arquivo "Remédios e suplementos.md" do notebook se atualiza sozinho (script 03 + tarefa agendada do Windows); o botão "Baixar .md" usa o mesmo texto.
- Enviar no WhatsApp: texto com resumo dos exames e resultados que pedem atenção (do Relatório), medidas, remédios em uso e laudos guardados no app (cada parte opcional).
- Sem internet: mostra a cópia do aparelho; gravações pedem conexão.
- Ajustes: backup JSON dos dados (sem os laudos) e sair (apaga a cópia do aparelho).
