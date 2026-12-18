/* =====================================================================
   Saúde em dia · Backup automático no Google Drive (Apps Script, Entrega 2, revisão 17/12/2026)

   O que faz, toda segunda e quinta entre 8h e 9h:
     1. Chama a função backup_saude do Supabase (só leitura). Conta
        como atividade, mas 2 vezes por semana NÃO basta para evitar a
        pausa do plano Free: quem faz isso é o manterAtivo (a cada 6 h).
     2. Grava backup-saude-em-dia-AAAA-MM-DD.json na pasta do Drive.
     3. Rodízio: guarda os 8 backups mais recentes e o primeiro de cada
        mês dos últimos 24 meses; o resto vai para a lixeira do Drive.
     4. Copia para a subpasta "laudos" só os laudos novos (PDF e imagens),
        pela Edge Function laudos-backup. O nome no Drive é o mesmo da
        pasta Exames (AAAA-MM-DD_Descrição.pdf); o caminho original fica
        na descrição do arquivo, para não baixar de novo. Laudos já
        copiados nunca são apagados daqui, mesmo se saírem do app.
     4b. Copia para a subpasta "academia" as fotos novas da aba Academia
        (revisão 17/12/2026), com o nome AAAA-MM-DD_Academia frente.jpg.
        Mesma regra dos laudos: copia só as novas e nunca apaga.
     5. E-mail de OK só no primeiro backup de cada mês; falha sempre avisa
        (inclusive se o JSON foi salvo mas os laudos falharam).
     6. Se o Supabase falhar por um problema passageiro (ex.: erro 522),
        tenta de novo 1 hora depois, até 2 vezes, antes de avisar.

   Propriedades do script (Configurações do projeto > Propriedades do script):
     SUPABASE_URL      https://esgkrfkbfxpmegoclwvp.supabase.co
     CHAVE_PUBLICA     sb_publishable_... (a mesma do app, pública)
     PASTA_ID          ID da pasta Meu Drive > Backups > Saúde em dia
     CHAVE_BACKUP      criada pela função configurarChave (NUNCA copiar
                       para o GitHub nem para conversas)

   Funções para rodar à mão (lista ao lado de "Depurar" + botão Executar):
     configurarChave      1x: cria a chave e mostra o SQL do hash
     testarAgora          faz um backup e manda e-mail com o resultado
     instalarAgendamento  1x: cria os acionadores de segunda e quinta e o
                          "manterAtivo" a cada 6 horas (pode rodar de novo)
     manterAtivo          consulta leve ao Supabase (roda sozinho a cada 6 h)
   ===================================================================== */

const APP = 'saude-em-dia';
const NOME_APP = 'Saúde em dia';
const PREFIXO = 'backup-saude-em-dia-';
const RECENTES_MANTIDOS = 8;
const MESES_MANTIDOS = 24;
const PASTA_LAUDOS = 'laudos';
const LAUDOS_POR_PEDIDO = 5;                 // laudos podem ter até 20 MB
const LAUDO_MAX_BYTES = 20 * 1024 * 1024;    // mesmo limite do app (script 01)
const TIPOS_LAUDO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const PASTA_FOTOS = 'academia';
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
const TEMPO_MAX_LAUDOS_MS = 4 * 60 * 1000;   // Apps Script para em 6 min; o resto fica para a próxima

function props_() {
  const p = PropertiesService.getScriptProperties();
  const valores = {
    url: p.getProperty('SUPABASE_URL'),
    chavePublica: p.getProperty('CHAVE_PUBLICA'),
    pastaId: p.getProperty('PASTA_ID'),
    chaveBackup: p.getProperty('CHAVE_BACKUP')
  };
  for (const [nome, valor] of Object.entries(valores)) {
    if (!valor) throw new Error('Propriedade do script faltando: ' + nome);
  }
  return valores;
}

/** Cria a chave de backup (64 caracteres aleatórios) e mostra o SQL
 *  com o HASH dela para rodar no SQL Editor. A chave em si não aparece. */
function configurarChave() {
  const p = PropertiesService.getScriptProperties();
  const chave = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  p.setProperty('CHAVE_BACKUP', chave);
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, chave, Utilities.Charset.UTF_8);
  const hash = bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  Logger.log('Chave criada e guardada nas Propriedades do script.');
  Logger.log('Cole e rode no SQL Editor do Supabase (projeto saude-em-dia):');
  Logger.log("insert into privado.chave_backup (id, hash) values (1, '" + hash + "') " +
             "on conflict (id) do update set hash = excluded.hash, criada_em = now();");
}

function buscarDados_(c) {
  const resposta = UrlFetchApp.fetch(c.url + '/rest/v1/rpc/backup_saude', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: c.chavePublica },
    payload: JSON.stringify({ chave: c.chaveBackup }),
    muteHttpExceptions: true
  });
  const codigo = resposta.getResponseCode();
  const texto = resposta.getContentText();
  if (codigo !== 200) throw new Error('Supabase respondeu ' + codigo + ': ' + texto.slice(0, 300));
  const dados = JSON.parse(texto);
  if (!dados || dados.app !== APP || !Array.isArray(dados.exames) || !Array.isArray(dados.exame_arquivos)) {
    throw new Error('Resposta do Supabase em formato inesperado');
  }
  return { dados: dados, texto: texto };
}

function dataHoje_() {
  return Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
}

/** Faz o backup. Devolve um resumo em texto. */
function executarBackup_() {
  const c = props_();
  const r = buscarDados_(c);
  const pasta = DriveApp.getFolderById(c.pastaId);
  const nome = PREFIXO + dataHoje_() + '.json';

  // Se já existe backup com o mesmo nome hoje, substitui.
  const iguais = pasta.getFilesByName(nome);
  while (iguais.hasNext()) iguais.next().setTrashed(true);

  const arquivo = pasta.createFile(nome, r.texto, MimeType.PLAIN_TEXT);
  const tamanho = arquivo.getSize();
  if (tamanho !== Utilities.newBlob(r.texto).getBytes().length) {
    throw new Error('Tamanho do arquivo gravado não confere');
  }
  const removidos = aplicarRodizio_(pasta);
  const inicio = Date.now();
  let laudos, erroLaudos = null, fotos = null, erroFotos = null;
  try { laudos = copiarLaudosNovos_(c, r.dados, pasta, inicio); }
  catch (e) { erroLaudos = e.message; }
  // Fotos da academia (revisão 17/12/2026): só se o app já tiver a tabela.
  if (Array.isArray(r.dados.avaliacao_fotos)) {
    try { fotos = copiarFotosNovas_(c, r.dados, pasta, inicio); }
    catch (e) { erroFotos = e.message; }
  }
  const d = r.dados;
  const linhaFotos = !Array.isArray(d.avaliacao_fotos) ? ''
    : erroFotos ? '\nFOTOS DA ACADEMIA FALHARAM: ' + erroFotos
    : '\nFotos da academia: ' + fotos.emUso + ' no app, ' + fotos.copiados + ' copiadas agora, ' + fotos.pendentes +
      ' para a próxima rodada, ' + fotos.falhas.length + ' com falha' + (fotos.falhas.length ? ' (' + fotos.falhas.slice(0, 5).join('; ') + ')' : '') + '.';
  const problemas = [erroLaudos || (laudos.falhas.length ? laudos.falhas.length + ' laudo(s) com falha' : null),
    erroFotos || (fotos && fotos.falhas.length ? fotos.falhas.length + ' foto(s) com falha' : null)].filter(Boolean);
  return {
    nome: nome,
    resumo: nome + ': ' + d.exames.length + ' exames, ' + d.exame_arquivos.length + ' arquivos de laudo, ' +
      (d.medidas || []).length + ' medições, ' + (d.remedios || []).length + ' remédios/suplementos, ' +
      (d.relatorios || []).length + ' relatórios, ' + (d.avaliacoes || []).length + ' avaliações da academia, ' +
      tamanho + ' bytes. Backups antigos para a lixeira: ' + removidos + '.\n' +
      (erroLaudos ? 'LAUDOS FALHARAM: ' + erroLaudos
        : 'Laudos: ' + laudos.emUso + ' no app, ' + laudos.copiados + ' copiados agora, ' +
          laudos.pendentes + ' para a próxima rodada, ' + laudos.falhas.length + ' com falha' +
          (laudos.falhas.length ? ' (' + laudos.falhas.slice(0, 5).join('; ') + ')' : '') + '.') + linhaFotos,
    erroLaudos: problemas.length ? problemas.join('; ') : null,
    pasta: pasta
  };
}

// ---------------------------------------------------------------------
// Laudos
// ---------------------------------------------------------------------

function subpasta_(pasta, nome) {
  const it = pasta.getFoldersByName(nome);
  return it.hasNext() ? it.next() : pasta.createFolder(nome);
}

/** Laudos em uso, tirados do próprio backup: caminho -> nome legível. */
function laudosEmUso_(dados) {
  const m = {};
  for (const a of dados.exame_arquivos || []) if (a && a.caminho) m[a.caminho] = a.nome || a.caminho.split('/').pop();
  return m;
}

/** Laudos já copiados: o caminho original fica na descrição do arquivo. */
function laudosNoDrive_(pastaLaudos) {
  const ja = {};
  const it = pastaLaudos.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const caminho = f.getDescription();
    if (caminho) ja[caminho] = f;
  }
  return ja;
}

function pedirLinks_(c, caminhos) {
  const resposta = UrlFetchApp.fetch(c.url + '/functions/v1/laudos-backup', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: c.chavePublica },
    payload: JSON.stringify({ chave: c.chaveBackup, caminhos: caminhos }),
    muteHttpExceptions: true
  });
  const codigo = resposta.getResponseCode();
  if (codigo !== 200) {
    throw new Error('laudos-backup respondeu ' + codigo + ': ' + resposta.getContentText().slice(0, 200) +
      (codigo === 401 ? ' (desligue o Verify JWT da função laudos-backup)' : '') +
      (codigo === 404 ? ' (a função laudos-backup foi publicada?)' : ''));
  }
  const dados = JSON.parse(resposta.getContentText());
  return dados && dados.links ? dados.links : {};
}

/** Fotos da aba Academia em uso: caminho -> nome legível. */
function fotosEmUso_(dados) {
  const m = {};
  for (const f of dados.avaliacao_fotos || []) if (f && f.caminho) m[f.caminho] = f.nome || f.caminho.split('/').pop();
  return m;
}

/** Copia para a subpasta "laudos" só os laudos que ainda não estão lá. */
function copiarLaudosNovos_(c, dados, pasta, inicio) {
  return copiarNovos_(c, laudosEmUso_(dados), subpasta_(pasta, PASTA_LAUDOS), TIPOS_LAUDO, inicio || Date.now());
}

/** Copia para a subpasta "academia" só as fotos que ainda não estão lá. */
function copiarFotosNovas_(c, dados, pasta, inicio) {
  return copiarNovos_(c, fotosEmUso_(dados), subpasta_(pasta, PASTA_FOTOS), TIPOS_FOTO, inicio || Date.now());
}

/** Copia para a pasta só os arquivos (caminho -> nome) que ainda não estão lá. */
function copiarNovos_(c, emUso, pastaLaudos, tipos, inicio) {
  const caminhos = Object.keys(emUso).sort();
  const ja = laudosNoDrive_(pastaLaudos);
  const faltam = caminhos.filter(x => !ja[x]);
  let copiados = 0;
  const falhas = [];
  let i = 0;
  for (; i < faltam.length; i += LAUDOS_POR_PEDIDO) {
    if (Date.now() - inicio > TEMPO_MAX_LAUDOS_MS) break;
    const lote = faltam.slice(i, i + LAUDOS_POR_PEDIDO);
    const links = pedirLinks_(c, lote);
    const comLink = lote.filter(x => links[x]);
    for (const x of lote) if (!links[x]) falhas.push(emUso[x] + ': sem link');
    const respostas = UrlFetchApp.fetchAll(comLink.map(x => ({ url: links[x], muteHttpExceptions: true })));
    respostas.forEach((resp, k) => {
      const caminho = comLink[k];
      const nome = emUso[caminho];
      if (resp.getResponseCode() !== 200) { falhas.push(nome + ': HTTP ' + resp.getResponseCode()); return; }
      const blob = resp.getBlob();
      const tipo = String(blob.getContentType() || '').split(';')[0].trim();
      const bytes = blob.getBytes().length;
      if (tipos.indexOf(tipo) < 0) { falhas.push(nome + ': tipo ' + tipo); return; }
      if (!bytes || bytes > LAUDO_MAX_BYTES) { falhas.push(nome + ': tamanho ' + bytes); return; }
      const arquivo = pastaLaudos.createFile(blob.setName(nome));
      arquivo.setDescription(caminho);
      copiados++;
    });
  }
  return { emUso: caminhos.length, copiados: copiados, pendentes: Math.max(0, faltam.length - i), falhas: falhas };
}

/** Rodízio: mantém os 8 mais recentes e o primeiro de cada mês (24 meses). */
function aplicarRodizio_(pasta) {
  const arquivos = [];
  const it = pasta.getFiles();
  const re = new RegExp('^' + PREFIXO + '(\\d{4})-(\\d{2})-(\\d{2})\\.json$');
  while (it.hasNext()) {
    const f = it.next();
    const m = f.getName().match(re);
    if (m) arquivos.push({ f: f, data: m[1] + m[2] + m[3], mes: m[1] + m[2] });
  }
  arquivos.sort((a, b) => b.data.localeCompare(a.data)); // mais novo primeiro
  const manter = new Set(arquivos.slice(0, RECENTES_MANTIDOS).map(a => a.f.getId()));
  const primeiroDoMes = {};
  for (const a of arquivos) primeiroDoMes[a.mes] = a; // fica o mais antigo de cada mês
  const meses = Object.keys(primeiroDoMes).sort().reverse().slice(0, MESES_MANTIDOS);
  for (const mes of meses) manter.add(primeiroDoMes[mes].f.getId());
  let removidos = 0;
  for (const a of arquivos) {
    if (!manter.has(a.f.getId())) { a.f.setTrashed(true); removidos++; }
  }
  return removidos;
}

function primeiroDoMes_(pasta, nomeAtual) {
  const mes = nomeAtual.slice(PREFIXO.length, PREFIXO.length + 7); // AAAA-MM
  const it = pasta.getFiles();
  while (it.hasNext()) {
    const n = it.next().getName();
    if (n !== nomeAtual && n.indexOf(PREFIXO + mes) === 0) return false;
  }
  return true;
}

/** Chamada pelos acionadores de segunda e quinta. */
// Se o Supabase falhar (fora do ar, erro 5xx como o 522, rede, tempo esgotado),
// o backup tenta de novo sozinho 1 hora depois, até 2 vezes. O e-mail de FALHOU
// só sai se as 3 tentativas falharem, ou na hora se o erro não for passageiro
// (chave errada, propriedade faltando, resposta em formato estranho).
const NOVAS_TENTATIVAS = 2;
const INTERVALO_TENTATIVA_MIN = 60;

function falhaPassageira_(e) {
  const m = String((e && e.message) || e);
  return !/Propriedade do script faltando|formato inesperado|respondeu 4\d\d|Tamanho do arquivo/.test(m);
}

/** Acionador de segunda e quinta. */
function backupAgendado() { rodarAgendado_(false); }

/** Acionador de uma vez só, criado quando uma tentativa falha. Não rode à mão. */
function backupNovaTentativa() {
  for (const t of ScriptApp.getProjectTriggers()) {
    if (t.getHandlerFunction() === 'backupNovaTentativa') ScriptApp.deleteTrigger(t);
  }
  rodarAgendado_(true);
}

function rodarAgendado_(eNovaTentativa) {
  const p = PropertiesService.getScriptProperties();
  const hoje = dataHoje_();
  const reg = JSON.parse(p.getProperty('TENTATIVAS') || '{}');
  const feitas = eNovaTentativa && reg.data === hoje ? reg.n : 0;
  try {
    const r = executarBackup_();
    p.deleteProperty('TENTATIVAS');
    if (feitas) Logger.log('Deu certo na tentativa ' + (feitas + 1) + '.');
    if (r.erroLaudos) {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
        NOME_APP + ': backup salvo, LAUDOS com problema', r.resumo +
        '\n\nOs dados foram salvos. Abra o Apps Script "Backup Saúde em dia" e rode testarAgora.');
    } else if (primeiroDoMes_(r.pasta, r.nome)) {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), NOME_APP + ': backup do mês OK', r.resumo);
    }
  } catch (e) {
    if (falhaPassageira_(e) && feitas < NOVAS_TENTATIVAS) {
      p.setProperty('TENTATIVAS', JSON.stringify({ data: hoje, n: feitas + 1 }));
      ScriptApp.newTrigger('backupNovaTentativa').timeBased().after(INTERVALO_TENTATIVA_MIN * 60 * 1000).create();
      Logger.log('Tentativa ' + (feitas + 1) + ' falhou (' + e.message + '). Nova tentativa em ' + INTERVALO_TENTATIVA_MIN + ' min.');
      return;
    }
    p.deleteProperty('TENTATIVAS');
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
      NOME_APP + ': backup FALHOU', 'Erro: ' + e.message + '\n\n' +
      (falhaPassageira_(e) ? 'O backup tentou ' + (feitas + 1) + ' vezes, com 1 hora de intervalo, e não conseguiu.\n' : '') +
      'Abra o Apps Script "Backup Saúde em dia" e rode testarAgora.');
    throw e;
  }
}

/** Teste manual: faz o backup e sempre manda e-mail com o resultado. */
function testarAgora() {
  try {
    const r = executarBackup_();
    Logger.log(r.resumo);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
      NOME_APP + ': teste de backup ' + (r.erroLaudos ? 'com problema nos LAUDOS' : 'OK'), r.resumo);
  } catch (e) {
    Logger.log('FALHOU: ' + e.message);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), NOME_APP + ': teste de backup FALHOU', 'Erro: ' + e.message);
    throw e;
  }
}

/** Mantém o projeto Supabase Free ativo (revisão 02/12/2026). O plano
 *  gratuito pausa projetos com pouca atividade na semana, e o backup de
 *  segunda e quinta não basta. Faz uma consulta pequena, só de leitura e
 *  protegida pela chave de backup (backup_laudos: só a lista de caminhos
 *  dos laudos, sem dados de saúde), a cada 6 horas. Não grava nada no
 *  Drive nem no banco. Falha não manda e-mail (o backup seguinte avisa). */
function manterAtivo() {
  const c = props_();
  const resposta = UrlFetchApp.fetch(c.url + '/rest/v1/rpc/backup_laudos', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: c.chavePublica },
    payload: JSON.stringify({ chave: c.chaveBackup }),
    muteHttpExceptions: true
  });
  Logger.log('manterAtivo: Supabase respondeu ' + resposta.getResponseCode());
  return resposta.getResponseCode();
}

/** Cria os acionadores: backup de segunda e quinta (8h a 9h) e manterAtivo
 *  a cada 6 horas. Pode rodar de novo sem duplicar: apaga os antigos antes.
 *  Não mexe na chave de backup nem nas novas tentativas pendentes. */
function instalarAgendamento() {
  for (const t of ScriptApp.getProjectTriggers()) {
    const f = t.getHandlerFunction();
    if (f === 'backupAgendado' || f === 'manterAtivo') ScriptApp.deleteTrigger(t);
  }
  ScriptApp.newTrigger('backupAgendado').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).create();
  ScriptApp.newTrigger('backupAgendado').timeBased().onWeekDay(ScriptApp.WeekDay.THURSDAY).atHour(8).create();
  ScriptApp.newTrigger('manterAtivo').timeBased().everyHours(6).create();
  Logger.log('Acionadores: ' + ScriptApp.getProjectTriggers().length + ' (devem ser 3: segunda e quinta, 8h a 9h, e manterAtivo a cada 6 horas).');
}
