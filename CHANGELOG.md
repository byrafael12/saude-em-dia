# Histórico de versões

## Versão 15 (31/12/2026) · Calorias do relógio

- **Calorias** ativas por dia: quarto quadro no Início, gráfico e coluna na aba Relógio, e campo para corrigir à mão. Só as estimadas pelo relógio; as do iPhone não entram.
- **4 quadros numa linha só**, no Início e na aba, também em tela estreita.
- **Atalho:** o texto aceita `calorias: 402` ou a lista de medidas do dia com a lista das fontes. O app soma só as do relógio.
- **Importar do app Saúde:** traz as calorias dos dias que já estão no app, sem mudar os outros valores.
- **Banco:** script `09-calorias.sql`, com a coluna nova. Rodar antes de publicar.
- **Backup:** as calorias entram sozinhas no backup do Drive. Restaurar um backup antigo não apaga as que estão no app.

## Versão 14 (30/12/2026) · Atalhos do Início para a aba Relógio

- **Início:** tocar em **Passos**, **Sono** ou **Batimentos** abre a aba Relógio já na parte tocada. "Ver os dias" continua abrindo a aba no começo.
- **Gráfico de Batimentos** na aba Relógio, abaixo do Sono: uma barra por dia, do menor ao maior batimento. Na busca por período acima de 31 dias, a barra mostra o menor e o maior da semana, do mês ou do ano.
- Sem script novo no banco. O backup não mudou.

## Versão 13 (29/12/2026) · Halter e importação protegida

- **Academia** com um halter no rodapé, no lugar da balança.
- **Importar do app Saúde:** o iPhone às vezes exporta um arquivo incompleto. Agora o arquivo só completa o dia: não apaga um valor que já está no app nem troca os passos por um número menor. A tela avisa em quantos dias isso aconteceu.
- Sem script novo no banco. O backup não mudou.

## Versão 12 (28/12/2026) · Aba Relógio

- **Aba Relógio** no rodapé, junto das outras 5. O cartão do Início continua, com o botão de colar.
- **Buscar uma data:** mostra o dia escolhido e os 7 dias que terminam nele, em Passos, Sono e Dia a dia. Os botões andam de 7 em 7 dias ou voltam para hoje.
- **Buscar um período** (de, até): mostra a média de passos por dia, a média de sono por noite, o menor e o maior batimento, os gráficos e todos os dias do período. Acima de 31 dias, os gráficos mostram a média por semana; acima de cerca de 6 meses, por mês; acima de 3 anos, por ano.
- **Dia a dia** abre nos últimos 7 dias e mostra também os que estão sem dados, para preencher à mão.
- **Passos do relógio:** na importação, valem os do relógio. Se o iPhone contou mais no dia (relógio sem bateria ou fora do pulso), valem os dele. Nunca somados. Para corrigir os dias já importados, é só importar o mesmo arquivo de novo.
- O texto do Atalho aceita também as linhas "passos do relógio" e "passos do iPhone".
- Noite sem dado no texto do Atalho ("sono: 0 min") não barra mais os passos e os batimentos: o sono fica como estava.
- Sem script novo no banco. O backup não mudou.

## Versão 11 (28/12/2026) · Dados do relógio

- **Relógio** no Início: passos, sono e batimentos do último dia, com o botão **Colar dados do relógio**. O Atalho do iPhone copia o resumo do dia, e um toque grava. Colar de novo no mesmo dia atualiza, sem repetir.
- **Tela Relógio:** passos e sono dos últimos 7 dias, tabela dia a dia e a tela de cada dia, para corrigir ou apagar.
- **Importar do app Saúde:** lê o ZIP exportado pelo iPhone, no próprio aparelho, e mostra o que vai mudar antes de salvar. Só o resumo de cada dia vai para o banco. O que foi corrigido à mão não é trocado.
- Regras: passos do iPhone (sem somar os do relógio); sono só o da noite, no dia em que acordou; menor e maior batimento do dia.
- **Banco:** script `08-relogio.sql`, com a tabela `relogio` e as mesmas regras de segurança. Rodar antes de publicar.
- **Backup:** os dias do relógio entram no backup do Drive, em "Gerar backup agora" e em "Restaurar backup". Restaurar um backup sem esses dados não apaga os que estão no app.
- O Relatório, o PDF, o Apps Script e a política de segurança da página não mudaram.

## Versão 10 (28/12/2026) · Treinos: constância e calendário

- **Treinou hoje?** no Início e na Academia: um toque registra Musculação, Corrida ou Outro; outro toque desfaz. Duração e observação são opcionais.
- **Calendário do mês** e **um quadradinho por dia do ano**, com uma cor por tipo de treino. Tocar num dia que já passou abre o registro daquele dia.
- **Meta de 3 treinos por semana**, de segunda a domingo, e quantas semanas seguidas na meta. A conta é por semana, para o descanso não zerar a sequência.
- **Banco:** script `07-treinos.sql`, com a tabela `treinos` e as mesmas regras de segurança. Rodar antes de publicar.
- **Backup:** os treinos entram no backup do Drive, em "Gerar backup agora" e em "Restaurar backup". Restaurar um backup de antes desta versão não apaga os treinos.
- Se o app ainda está atualizando os dados quando algo é gravado, a leitura antiga não vale mais. O app aberto desde o dia anterior passa a mostrar o dia certo ao voltar para ele.
- O Relatório, o PDF, o Apps Script e a política de segurança da página não mudaram.

## Versão 9 (27/12/2026) · Grupos de músculos no corpo 3D e músculo total em kg

- Corpo 3D: botões de **grupo de músculos** abaixo do desenho, nos modos Gordura e Músculo (peito e costas, braços, antebraços, barriga e cintura, glúteos, coxas, panturrilhas). O grupo acende dos dois lados, as outras partes baixam, o corpo vira para o lado certo e os valores aparecem embaixo. Tocar de novo desmarca.
- Só aparece o botão do grupo que tem medida na avaliação. Tocar numa parte sozinha continua funcionando.
- **Músculo total em kg** no cartão da avaliação e no gráfico Evolução. Estimativa pela fita e pela dobra do braço, da coxa e da panturrilha direitas (Lee e outros, 2000, modelo 1; erro padrão de 2,2 kg). Se faltar medida, o app diz qual. Não calcula com IMC de 30 ou mais, porque a fórmula não vale nessa faixa.
- Cintura maior que o abdômen: agora dá para marcar "Conferi" no formulário da avaliação, e o aviso para de aparecer. Se um dos dois números mudar, a marca sai.
- O Relatório e o PDF não mudaram.
- Nada muda na estrutura do banco, no backup, no Apps Script nem na política de segurança da página.

## Versão 8 (27/12/2026) · Corpo 3D em metal, com as fibras dos músculos

- Corpo 3D com acabamento de metal: cabeça lisa, fibras discretas em cada músculo, reflexo e sombra entre as partes.
- Cores novas: **músculo em laranja**, **gordura em amarelo** (claro na dobra fina, forte na grossa) e **cinza** onde não há medida.
- Na comparação entre avaliações: verde melhorou, vermelho piorou e azul claro sem mudança clara. Antes, "piorou" era laranja, que agora é a cor do músculo.
- Ao escolher uma parte, ela brilha e as outras baixam.
- Desenho mais nítido no celular. Se o aparelho ficar lento, o app baixa a nitidez sozinho.
- A forma continua ajustada às medidas da avaliação. As contas não mudaram.
- O modelo passa de 282 KB para 370 KB e continua sendo carregado só na Academia.
- Nada muda no banco, no backup, no Apps Script nem na política de segurança da página.

## Versão 7 (26/12/2026) · Corpo 3D, panturrilha e antebraço

- Aba Academia: cartão **Corpo 3D**, que gira sozinho ou com o dedo. A forma segue as circunferências da avaliação. Modos Medidas (por onde passou a fita), Gordura (dobras) e Músculo (circunferência menos π × dobra). Tocar numa parte mostra o valor.
- A partir da 2ª avaliação, mostra o que mudou. Só pinta como mudança o que passa do erro normal de quem mede (2,8% na fita; 14% na dobra, com mínimo de 1 mm).
- Campos novos: antebraço e panturrilha, direita e esquerda (fita), e dobra da panturrilha (pinça). A dobra da panturrilha não entra na soma das 7 nem no % de gordura.
- Dicas de onde passar a fita e aviso quando a cintura fica maior que o abdômen. O aviso não muda nem impede nada.
- Lembrete "Pedir ao personal": na Academia, na avaliação nova e no Início a partir de 2 semanas antes da próxima avaliação. Some quando as medidas são registradas.
- O modelo 3D (282 KB) só é carregado ao abrir a Academia e funciona sem internet. Sem suporte a 3D no aparelho, a lista com os valores aparece no lugar.
- Créditos do modelo em Ajustes > Sobre e em `CREDITOS-corpo3d.md`.
- Nada muda no banco, no backup, no Apps Script nem na política de segurança da página.

## Versão 6 (17/12/2026) · Evolução da Academia e resumo no Relatório (entrega 3 de 3)

- Aba Academia: cartão **Evolução** no topo, com gráfico de linha por data e 5 opções: % de gordura, soma das dobras, massa magra, peso e cintura. Sem faixas de referência (decisão de 17/12/2026).
- Cintura em 2 linhas separadas: a do personal (contínua) e a do umbigo, do IMC (tracejada), com legenda.
- O peso usa as medições do IMC (que já recebem o peso das avaliações). Com 1 ponto só, o gráfico mostra o ponto e avisa quando a linha aparece.
- Embaixo do gráfico, o último valor e a variação para o anterior. O gráfico é desenhado pelo próprio app (SVG), sem biblioteca externa e sem mudar a política de segurança da página.
- Relatório, seção 4, agora "IMC e composição corporal" quando há avaliação: cartão da última avaliação do personal (gordura, massa magra, massa gorda, soma das dobras, com a variação), tabela com todas as avaliações e nota do método (erro em torno de 3 pontos de % frente ao DXA). Entra também no PDF.
- Nada muda no banco, no backup nem no Apps Script.

## Versão 5 (17/12/2026) · Fotos na aba Academia (entrega 2 de 3)

- Cada avaliação ganha 4 fotos: frente, lado, costas e a ficha do personal. Tirar pela câmera ou escolher da galeria; trocar e apagar pela tela da foto.
- Fotos reduzidas no aparelho (lado maior até 1600 px, JPG) e guardadas na pasta privada `laudos`, em `<id>/academia/<avaliação>/`. Nenhuma foto no GitHub.
- "Comparar fotos entre avaliações": escolhe duas avaliações e a posição (frente, lado ou costas) e mostra Antes e Depois lado a lado, com % de gordura e peso.
- Excluir uma avaliação apaga também as fotos dela (arquivo e registro).
- `supabase/06-academia-fotos.sql`: tabela `avaliacao_fotos` com RLS; `backup_saude` e `backup_laudos` passam a incluir as fotos.
- `backup-drive/Codigo.gs`: copia as fotos novas para a subpasta `academia` do backup no Drive; o resumo do e-mail traz avaliações e fotos.
- "Gerar backup agora" e "Restaurar backup" incluem as fotos (o restauro procura os arquivos nas subpastas `laudos` e `academia`).
- Se o script 06 ainda não tiver rodado, a aba Academia funciona sem a parte de fotos.

## Versão 4 (17/12/2026) · Aba Academia (entrega 1 de 3)

- Nova aba **Academia** no lugar da aba IMC: avaliações do personal com data, avaliador, idade, peso, 8 circunferências (tórax, cintura, abdômen, quadril, braços e coxas) e as 7 dobras cutâneas com até 3 leituras por ponto.
- Cálculos na hora, a partir das leituras (nada calculado fica gravado): média de cada dobra, soma das 7 dobras, densidade pela equação de 7 dobras de Jackson e Pollock (1978), % de gordura pela fórmula de Siri, massas gorda e magra, cintura/quadril e variação para a avaliação anterior.
- Histórico de avaliações, avaliação antiga aberta pelo histórico, corrigir e excluir, lembrete depois de 90 dias (na aba e no Início).
- Ao salvar uma avaliação nova, o peso entra também no IMC (com cintura no umbigo opcional); se já houver medição no dia, ela é mantida. O IMC virou uma linha discreta no fim da aba, com link para o histórico.
- Importar dados aceita `avaliacoes`; backup do Drive (`supabase/05-academia.sql`), "Gerar backup agora" e "Restaurar backup" incluem as avaliações.
- Se o script 05 ainda não tiver rodado, o app abre normalmente com a aba vazia.
- Fotos (corpo e ficha do personal) e comparação lado a lado ficam para a entrega 2.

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
