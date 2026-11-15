# Histórico de versões

## Versão 1 (14/11/2026) · Entrega 1

- Projeto Supabase `saude-em-dia` (conta própria) configurado no app e na CSP.
- Login com Google (PKCE) e atalho na tela de início do iPhone (ícone próprio).
- Exames: escanear laudo pela câmera (uma foto por página, o app junta as páginas num PDF), escolher fotos da galeria ou enviar PDF/imagem. Nome do arquivo no padrão da pasta Exames: `AAAA-MM-DD_Descrição.pdf`.
- Envio em lote: vários arquivos já no padrão `AAAA-MM-DD_Descrição` viram um exame cada (para subir o histórico do notebook).
- Exame: abrir o laudo, compartilhar o arquivo (WhatsApp, e-mail) em 2 toques, editar, anexar mais arquivos e excluir (apaga o laudo junto).
- IMC: data, peso, altura e cintura; IMC, variação e cintura/altura; próxima medição sugerida; lembrete após 90 dias sem medição.
- Relatório para o médico com as 7 seções do painel aprovado em 14/11/2026: resumo, exames (com filtros), evolução (8 gráficos), IMC ao vivo, perguntas ao médico, limitações com fontes e remédios ao vivo. Botão para imprimir ou salvar PDF.
- Importar dados (Ajustes): arquivo .json com relatório, remédios e medidas, preparado pelo Claude. Nenhum dado de saúde fica no código.
- Remédios e suplementos: lista oficial, com "para que serve", em uso e uso anterior; o arquivo "Remédios e suplementos.md" do notebook se atualiza sozinho (script 03 + tarefa agendada do Windows); o botão "Baixar .md" usa o mesmo texto.
- Enviar no WhatsApp: texto com medidas, remédios em uso e lista de exames (cada parte opcional).
- Sem internet: mostra a cópia do aparelho; gravações pedem conexão.
- Ajustes: backup JSON dos dados (sem os laudos) e sair (apaga a cópia do aparelho).
