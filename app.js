/* =====================================================================
   Saúde em dia · app.js (versão 14: atalhos para a aba Relógio)
   Login Google; exames com laudo escaneado pela câmera (vira PDF no
   próprio aparelho) ou enviado como arquivo; medidas para o IMC (peso,
   altura e cintura); avaliações do personal (circunferências, dobras,
   % de gordura, músculo total, fotos, gráfico de evolução e corpo 3D); treinos com
   calendário e quadradinhos do ano; passos, sono e batimentos do relógio, por
   dia; remédios e suplementos; compartilhar no WhatsApp;
   cópia no aparelho para ver sem internet.

   Mesma base do Receitas na mão (GitHub Pages + Supabase + login
   Google PKCE + service worker). Sem IA nesta versão (decisão de
   14/11/2026): os valores dos exames são analisados no Projeto
   "Saúde em dia" do Claude, a partir dos laudos.

   REGRA DE SEGURANÇA (XSS): todo texto vindo do banco é colocado na
   tela com textContent (via a função el), NUNCA com innerHTML.
   ===================================================================== */

'use strict';

// Bloqueio de iframe: o app não pode ser exibido dentro de outro site.
if (window.top !== window.self) {
  document.documentElement.textContent = '';
  throw new Error('Exibição em iframe bloqueada');
}

// ---------------------------------------------------------------------
// Configuração (valores PÚBLICOS por definição; a chave secreta nunca
// entra no código). Projeto saude-em-dia (conta própria do Supabase).
// ---------------------------------------------------------------------
const VERSAO = '15';  // Calorias do relógio, com os 4 quadros numa linha só (31/12/2026)
const SUPABASE_URL = 'https://esgkrfkbfxpmegoclwvp.supabase.co';
const SUPABASE_CHAVE_PUBLICA = 'sb_publishable_RgsTBp4UkeZBQz0h40mDaA_g8z1pRgl';
const PASTA_LAUDOS = 'laudos';
const LIMITE_ARQUIVO = 20 * 1024 * 1024;   // 20 MB por arquivo (igual ao script 01)
const LADO_MAX_PAGINA = 2000;              // px do lado maior de cada página escaneada
const QUALIDADE_PAGINA = 0.82;             // JPEG: legível e leve (~300 a 600 KB por página)
const MAX_PAGINAS = 30;
const DIAS_LEMBRETE_MEDIDAS = 90;          // regra do projeto: medidas a cada 3 meses
const TIPOS_ACEITOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

const configurado = !SUPABASE_URL.includes('SEU-PROJETO') && !SUPABASE_CHAVE_PUBLICA.startsWith('COLE-AQUI');
const sb = configurado ? window.supabase.createClient(SUPABASE_URL, SUPABASE_CHAVE_PUBLICA, {
  auth: {
    persistSession: true,      // mantém o login entre aberturas do app
    autoRefreshToken: true,    // renova o crachá (token) sozinho
    detectSessionInUrl: true,  // lê o retorno do login Google
    flowType: 'pkce'           // o token não passa pelo endereço (igual ao Receitas, v15)
  }
}) : null;

const estado = {
  usuario: null,
  dados: null,          // { exames, arquivos, medidas, remedios, avaliacoes, fotos_academia, treinos, relogio, relatorio, salva_em }
  semConexao: false,    // true = mostrando a cópia do aparelho
  semSessao: false,     // true = sessão vencida; mostra a cópia e pede login
  rascunho: null        // exame em montagem { paginas: [{ blob, url, w, h }], arquivos: [File] }
};

const app = document.getElementById('app');
const topo = document.getElementById('topo');
const rodape = document.getElementById('rodape');

// ---------------------------------------------------------------------
// Utilidades de tela
// ---------------------------------------------------------------------

/** Cria um elemento com segurança. Texto entra sempre como texto puro. */
function el(tag, props, ...filhos) {
  const n = document.createElement(tag);
  for (const [chave, valor] of Object.entries(props || {})) {
    if (valor === undefined || valor === null || valor === false) continue;
    if (chave === 'class') n.className = valor;
    else if (chave === 'text') n.textContent = valor;
    else if (chave.startsWith('on')) n.addEventListener(chave.slice(2), valor);
    else if (chave === 'value') n.value = valor;
    else if (chave === 'href') n.setAttribute('href', linkSeguro(valor) || '#');
    else n.setAttribute(chave, valor === true ? '' : String(valor));
  }
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    n.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return n;
}

/** Aceita só links internos (#/...), http/https e blob: do próprio app. */
function linkSeguro(url) {
  const texto = String(url || '').trim();
  if (texto.startsWith('#/')) return texto;
  try {
    const u = new URL(texto);
    if (u.protocol === 'blob:' && texto.startsWith('blob:' + location.origin)) return texto;
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : null;
  } catch { return null; }
}

function mostrar(...filhos) {
  app.replaceChildren(...filhos.flat(Infinity).filter(f => f !== null && f !== undefined && f !== false));
  window.scrollTo(0, 0);
}
function mensagem(texto, classe = 'aviso') { mostrar(el('p', { class: classe, text: texto })); }
const voltar = (destino, texto = '← Voltar') => el('p', { class: 'voltar' }, el('a', { href: destino }, texto));

function erroAmigavel(e) {
  const m = String(e?.message || e || '');
  if (!navigator.onLine || /fetch|network|Failed to fetch|Load failed/i.test(m)) return 'Sem conexão com a internet. Tente de novo quando estiver online.';
  if (/Could not find the table/i.test(m)) return 'Falta criar a tabela no Supabase: rode o script novo do roteiro de publicação.';
  if (/Could not find the '\w+' column/i.test(m)) return 'Falta uma coluna no Supabase: rode o script novo do roteiro de publicação.';
  if (/JWT|token|session/i.test(m)) return 'Sua sessão venceu. Saia e entre de novo.';
  if (/payload too large|exceeded|too large/i.test(m)) return 'Arquivo grande demais (limite de 20 MB).';
  if (/mime|content type/i.test(m)) return 'Tipo de arquivo não aceito. Use PDF, JPG, PNG ou WEBP.';
  return 'Não foi possível concluir. Tente de novo; se repetir, anote a mensagem: ' + m.slice(0, 120);
}

function comLimite(promessa, ms) {
  return Promise.race([promessa, new Promise((_, falhar) => setTimeout(() => falhar(new Error('Tempo esgotado (rede lenta)')), ms))]);
}

// Números e datas no formato brasileiro.
const hojeIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
function dataBr(iso) {
  if (!iso) return '';
  const [a, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}
function numeroBr(n, casas = 1) {
  if (n === null || n === undefined || n === '') return '';
  return Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}
/** Lê "80,5" ou "80.5". Devolve null se vazio ou inválido. */
function lerNumero(texto) {
  const t = String(texto ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
function diasDesde(iso) {
  return Math.floor((new Date(hojeIso()) - new Date(String(iso).slice(0, 10))) / 86400000);
}
function tamanhoTexto(bytes) {
  return bytes >= 1048576 ? numeroBr(bytes / 1048576, 1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

// ---------------------------------------------------------------------
// Cópia no aparelho (IndexedDB): permite ver tudo sem internet.
// Os laudos em si NÃO ficam no aparelho (são grandes); sem internet,
// o app mostra a lista, mas abrir um laudo pede conexão.
// ---------------------------------------------------------------------
let bancoLocal = null;
function abrirBancoLocal() {
  if (bancoLocal) return bancoLocal;
  bancoLocal = new Promise((ok, falha) => {
    const pedido = indexedDB.open('saude-em-dia', 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore('dados');
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => falha(pedido.error);
  });
  return bancoLocal;
}
async function operacaoLocal(modo, acao) {
  try {
    const db = await abrirBancoLocal();
    return await new Promise((ok, falha) => {
      const tx = db.transaction('dados', modo);
      const r = acao(tx.objectStore('dados'));
      tx.oncomplete = () => ok(r?.result);
      tx.onerror = () => falha(tx.error);
    });
  } catch { return null; } // navegador sem IndexedDB: o app funciona só online
}
const lerLocal = (chave) => operacaoLocal('readonly', l => l.get(chave));
const gravarLocal = (chave, valor) => operacaoLocal('readwrite', l => l.put(valor, chave));
const limparLocal = () => operacaoLocal('readwrite', l => l.clear());

// ---------------------------------------------------------------------
// Leitura do banco
// ---------------------------------------------------------------------
async function lerTabela(tabela, ordem, asc = false) {
  const { data, error } = await sb.from(tabela).select('*').order(ordem, { ascending: asc }).limit(5000);
  if (error) throw error;
  return data;
}

/** O Supabase entrega no máximo 1.000 linhas por pedido. Tabela que cresce todo dia é lida em partes. */
async function lerTabelaToda(tabela, ordem, asc = false) {
  const tudo = [];
  for (;;) {
    const { data, error } = await sb.from(tabela).select('*').order(ordem, { ascending: asc }).order('id').range(tudo.length, tudo.length + 999);
    if (error) throw error;
    tudo.push(...data);
    if (data.length < 1000) return tudo;
  }
}

/** Tabela criada depois (ex.: avaliacoes, script 05): se ainda não existir no banco, devolve lista vazia. */
async function lerTabelaOpcional(tabela, ordem, asc = false, ler = lerTabela) {
  try { return await ler(tabela, ordem, asc); }
  catch (e) {
    if (/PGRST205|42P01|does not exist|Could not find the table/i.test(String(e?.code || '') + ' ' + String(e?.message || ''))) return [];
    throw e;
  }
}

/** Só o relatório mais recente (as versões antigas ficam guardadas no banco). */
async function lerUltimoRelatorio() {
  const { data, error } = await sb.from('relatorios').select('*')
    .order('atualizado_em', { ascending: false }).order('criado_em', { ascending: false }).limit(1);
  if (error) throw error;
  return data;
}

let vezAtualizacao = 0;
async function atualizarDados() {
  const vez = ++vezAtualizacao;
  const [exames, arquivos, medidas, remedios, relatorios, avaliacoes, fotos_academia, treinos, relogio] = await Promise.all([
    lerTabela('exames', 'data'),
    lerTabela('exame_arquivos', 'ordem', true),
    lerTabela('medidas', 'data'),
    lerTabela('remedios', 'ordem', true),
    lerUltimoRelatorio(),
    lerTabelaOpcional('avaliacoes', 'data'),
    lerTabelaOpcional('avaliacao_fotos', 'criado_em', true),
    lerTabelaOpcional('treinos', 'data'),
    lerTabelaOpcional('relogio', 'data', false, lerTabelaToda)
  ]);
  // Uma leitura mais nova já começou (ex.: treino registrado enquanto o app abria): esta pode estar velha, não vale.
  if (vez !== vezAtualizacao) return;
  // Mesmo dia: a gravada por último vem primeiro (o banco não garante a ordem dos empates).
  avaliacoes.sort((x, y) => String(y.data).localeCompare(String(x.data)) || String(y.criado_em || '').localeCompare(String(x.criado_em || '')));
  estado.dados = { exames, arquivos, medidas, remedios, avaliacoes, fotos_academia, treinos, relogio, relatorio: relatorios[0] || null, salva_em: new Date().toISOString() };
  estado.semConexao = false;
  await gravarLocal('colecao', { ...estado.dados, usuario_id: estado.usuario.id, email: estado.usuario.email });
  mostrarFaixa();
}

/** Depois de gravar algo: relê tudo (os dados são pequenos). */
async function recarregar() {
  await comLimite(atualizarDados(), 20000);
}

function precisaInternet() {
  if (estado.semConexao) {
    alert(estado.semSessao ? 'Sua sessão venceu. Entre de novo com internet para alterar dados.' : 'Sem internet agora. Para gravar, conecte-se.');
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------
function telaLogin(erro) {
  topo.hidden = true; rodape.hidden = true;
  mostrar(el('section', { class: 'login' },
    el('h1', { text: 'Saúde em dia' }),
    el('p', { text: 'Exames, IMC e remédios num só lugar.' }),
    erro ? el('p', { class: 'erro', text: erro }) : null,
    el('button', {
      class: 'botao principal', type: 'button',
      onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        const { error } = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: location.origin + location.pathname }
        });
        if (error) telaLogin(erroAmigavel(error));
      }
    }, 'Entrar com Google')
  ));
}

// ---------------------------------------------------------------------
// Regras de cálculo (IMC e cintura/altura)
// Referências usadas no painel do projeto: faixas da OMS para adultos e
// relação cintura/altura menor que 0,5 (NICE). São triagem, não diagnóstico.
// ---------------------------------------------------------------------
function faixaImc(imc) {
  if (imc == null) return '';
  if (imc < 18.5) return 'abaixo de 18,5 (abaixo da faixa adequada da OMS)';
  if (imc < 25) return 'faixa adequada da OMS (18,5 a 24,9)';
  if (imc < 30) return 'faixa de sobrepeso da OMS (25 a 29,9)';
  return 'faixa de obesidade da OMS (30 ou mais)';
}
function faixaCinturaAltura(ca) {
  if (ca == null) return '';
  return ca < 0.5 ? 'abaixo de 0,5 (meta do NICE)' : '0,5 ou mais (acima da meta do NICE, menor que 0,5)';
}

// ---------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------
function telaInicio() {
  const { exames, medidas, remedios } = estado.dados;
  const ultima = medidas[0];
  const anterior = medidas[1];
  const emUso = remedios.filter(r => r.em_uso);
  const lembrete = !ultima || diasDesde(ultima.data) >= DIAS_LEMBRETE_MEDIDAS;
  const avaliacao = avaliacoesDe()[0];
  const gorduraAtual = avaliacao ? composicao(avaliacao).gordura : null;

  mostrar(
    el('h1', { text: 'Olá' + (nomeCurto() ? ', ' + nomeCurto() : '') }),
    lembrete ? el('div', { class: 'faixa', role: 'status' },
      ultima ? `Última medição em ${dataBr(ultima.data)} (há ${diasDesde(ultima.data)} dias). Hora de registrar peso, altura e cintura. `
             : 'Nenhuma medição ainda. Registre peso, altura e cintura (na linha do umbigo). ',
      el('a', { href: '#/medidas/nova' }, 'Registrar agora')) : null,
    avaliacao && diasDesde(avaliacao.data) >= DIAS_LEMBRETE_AVALIACAO ? el('div', { class: 'faixa', role: 'status' },
      `Última avaliação do personal em ${dataBr(avaliacao.data)} (há ${diasDesde(avaliacao.data)} dias). Hora de uma nova. `,
      el('a', { href: '#/academia/nova' }, 'Registrar avaliação')) : null,
    avaliacao && diasDesde(avaliacao.data) >= DIAS_LEMBRETE_AVALIACAO - DIAS_AVISO_PERSONAL ? cartaoPedidos(avaliacao, true) : null,
    cartaoTreinoHoje(),
    cartaoRelogio(true),
    el('div', { class: 'acoes-grandes' },
      el('a', { class: 'botao principal', href: '#/exame-novo/escanear' }, el('span', { 'aria-hidden': 'true', text: '📷' }), 'Escanear laudo'),
      el('a', { class: 'botao', href: '#/exame-novo/arquivo' }, el('span', { 'aria-hidden': 'true', text: '📄' }), 'Enviar arquivo'),
      el('a', { class: 'botao', href: '#/medidas/nova' }, el('span', { 'aria-hidden': 'true', text: '⚖' }), 'Registrar medidas'),
      el('a', { class: 'botao', href: '#/compartilhar' }, el('span', { 'aria-hidden': 'true', text: '💬' }), 'Enviar no WhatsApp')
    ),
    el('section', { class: 'cartao' },
      el('h2', { text: 'IMC' }),
      ultima ? [
        el('div', { class: 'resumo' },
          el('div', {}, el('small', { text: 'IMC' }), el('b', { text: numeroBr(ultima.imc, 1) })),
          el('div', {}, el('small', { text: 'Peso' }), el('b', { text: numeroBr(ultima.peso_kg, 1) + ' kg' })),
          el('div', {}, el('small', { text: 'Cintura/altura' }), el('b', { text: ultima.cintura_altura != null ? numeroBr(ultima.cintura_altura, 2) : 'n/d' }))),
        el('p', { class: 'suave' }, `Medição de ${dataBr(ultima.data)}. IMC na ${faixaImc(Number(ultima.imc))}.`,
          anterior ? ` Variação desde ${dataBr(anterior.data)}: ${sinal(ultima.imc - anterior.imc)} no IMC.` : '')
      ] : el('p', { class: 'suave', text: 'Sem medições registradas.' }),
      avaliacao ? el('p', { class: 'suave' }, `Avaliação do personal de ${dataBr(avaliacao.data)}` +
        (gorduraAtual != null ? `: ${numeroCurto(gorduraAtual)}% de gordura.` : '.')) : null,
      el('a', { href: '#/medidas' }, 'Ver histórico'), ' · ', el('a', { href: '#/academia' }, 'Academia')
    ),
    el('a', { class: 'cartao destaque', href: '#/relatorio' },
      el('h2', { text: 'Relatório para o médico' }),
      estado.dados.relatorio ? el('p', { class: 'sem-margem' }, `Resumo, exames, evolução e perguntas. Atualizado em ${dataBr(estado.dados.relatorio.atualizado_em)}.`)
                             : el('p', { class: 'suave sem-margem', text: 'Ainda não importado. Abra Ajustes > Importar dados.' })),
    el('section', { class: 'cartao' },
      el('h2', { text: 'Exames' }),
      exames.length ? el('p', {}, `${exames.length} exame(s). Último: ${exames[0].descricao}, ${dataBr(exames[0].data)}.`)
                    : el('p', { class: 'suave', text: 'Nenhum exame cadastrado ainda.' }),
      el('a', { href: '#/exames' }, 'Ver exames')
    ),
    el('section', { class: 'cartao' },
      el('h2', { text: 'Remédios e suplementos' }),
      el('p', {}, `${emUso.length} em uso.`),
      el('a', { href: '#/remedios' }, 'Ver lista')
    ),
    el('p', { class: 'suave', text: 'Este app organiza informações. Não substitui avaliação médica.' })
  );
}
function sinal(n) {
  const v = Math.round(Number(n) * 10) / 10;
  return (v > 0 ? '+' : '') + numeroBr(v, 1);
}
function nomeCurto() {
  const nome = estado.usuario?.user_metadata?.full_name || estado.usuario?.user_metadata?.name || '';
  return nome.split(' ')[0] || '';
}

// ---------------------------------------------------------------------
// Exames: lista e detalhe
// ---------------------------------------------------------------------
function arquivosDoExame(id) {
  return estado.dados.arquivos.filter(a => a.exame_id === id).sort((a, b) => a.ordem - b.ordem);
}

function telaExames() {
  const { exames } = estado.dados;
  const itens = [];
  let anoAtual = null;
  for (const x of exames) {
    const ano = String(x.data).slice(0, 4);
    if (ano !== anoAtual) { itens.push(el('h3', { class: 'ano', text: ano })); anoAtual = ano; }
    const qtd = arquivosDoExame(x.id).length;
    const [, m, d] = String(x.data).split('-');
    itens.push(el('a', { class: 'item', href: `#/exame/${x.id}` },
      el('div', { class: 'data' }, `${d}/${m}`, el('small', { text: ano })),
      el('div', {}, el('div', { class: 'titulo', text: x.descricao }),
        el('div', { class: 'info', text: [x.laboratorio, qtd ? `${qtd} arquivo(s)` : 'sem arquivo'].filter(Boolean).join(' · ') })),
      el('span', { 'aria-hidden': 'true', text: '›' })));
  }
  mostrar(
    el('h1', { text: 'Exames' }),
    el('div', { class: 'acoes-grandes' },
      el('a', { class: 'botao principal', href: '#/exame-novo/escanear' }, el('span', { 'aria-hidden': 'true', text: '📷' }), 'Escanear laudo'),
      el('a', { class: 'botao', href: '#/exame-novo/arquivo' }, el('span', { 'aria-hidden': 'true', text: '📄' }), 'Enviar arquivo')),
    exames.length ? el('div', { class: 'lista' }, itens) : el('p', { class: 'aviso', text: 'Nenhum exame ainda. Escaneie um laudo ou envie o PDF.' })
  );
}

async function urlAssinada(caminho, segundos = 600) {
  const { data, error } = await sb.storage.from(PASTA_LAUDOS).createSignedUrl(caminho, segundos);
  if (error) throw error;
  return data.signedUrl;
}

async function telaExame(id) {
  const x = estado.dados.exames.find(e => e.id === id);
  if (!x) return mostrar(voltar('#/exames'), el('p', { class: 'aviso', text: 'Exame não encontrado.' }));
  const arquivos = arquivosDoExame(id);

  const listaArquivos = el('div', { class: 'lista' });
  function desenharArquivos(urls) {
    listaArquivos.replaceChildren(...arquivos.map((a, i) => {
      let preparado = null; // arquivo baixado, pronto para compartilhar
      const botaoEnviar = el('button', { class: 'botao pequeno', type: 'button' }, 'Preparar para enviar');
      botaoEnviar.addEventListener('click', async () => {
        // O iPhone só abre o "Compartilhar" logo após um toque. Por isso
        // são 2 toques: o 1º baixa o laudo, o 2º abre o Compartilhar.
        if (preparado) {
          try { await navigator.share({ files: [preparado], title: a.nome }); }
          catch (e) { if (e?.name !== 'AbortError') alert('Este navegador não conseguiu compartilhar o arquivo. Use "Abrir" e compartilhe pela tela do laudo.'); }
          return;
        }
        if (precisaInternet()) return;
        botaoEnviar.disabled = true; botaoEnviar.textContent = 'Baixando…';
        try {
          const { data, error } = await sb.storage.from(PASTA_LAUDOS).download(a.caminho);
          if (error) throw error;
          preparado = new File([data], a.nome, { type: a.tipo });
          if (!navigator.canShare?.({ files: [preparado] })) throw new Error('compartilhar arquivo não suportado');
          botaoEnviar.textContent = 'Enviar (WhatsApp, e-mail…)';
          botaoEnviar.classList.add('principal');
        } catch (e) {
          preparado = null;
          botaoEnviar.textContent = 'Preparar para enviar';
          alert(/não suportado/.test(e.message) ? 'Este navegador não compartilha arquivos. Use "Abrir" e compartilhe pela tela do laudo.' : erroAmigavel(e));
        } finally { botaoEnviar.disabled = false; }
      });
      return el('div', { class: 'item arquivo' },
        el('div', { class: 'data', text: a.tipo === 'application/pdf' ? 'PDF' : 'IMG' }),
        el('div', {}, el('div', { class: 'titulo', text: a.nome }), el('div', { class: 'info', text: tamanhoTexto(a.bytes) })),
        el('div', { class: 'acoes sem-margem acoes-arquivo' },
          urls?.[i] ? el('a', { class: 'botao pequeno', href: urls[i], target: '_blank', rel: 'noopener' }, 'Abrir')
                    : el('span', { class: 'suave', text: estado.semConexao ? 'Precisa de internet' : 'Carregando…' }),
          botaoEnviar));
    }));
  }
  desenharArquivos(null);

  mostrar(
    voltar('#/exames'),
    el('h1', { text: x.descricao }),
    el('p', { class: 'suave' }, dataBr(x.data), x.laboratorio ? ' · ' + x.laboratorio : ''),
    x.observacoes ? el('p', { text: x.observacoes }) : null,
    el('h2', { text: 'Laudo' }),
    arquivos.length ? listaArquivos : el('p', { class: 'suave', text: 'Sem arquivo. Edite o exame para anexar.' }),
    el('div', { class: 'acoes' },
      el('a', { class: 'botao', href: `#/exame-editar/${x.id}` }, 'Editar ou anexar'),
      el('button', { class: 'botao perigo', type: 'button', onclick: () => excluirExame(x) }, 'Excluir exame'))
  );

  if (arquivos.length && !estado.semConexao) {
    try { desenharArquivos(await Promise.all(arquivos.map(a => urlAssinada(a.caminho)))); }
    catch (e) { listaArquivos.prepend(el('p', { class: 'erro', text: erroAmigavel(e) })); }
  }
}

async function excluirExame(x) {
  if (precisaInternet()) return;
  if (!confirm(`Excluir "${x.descricao}" de ${dataBr(x.data)} e o laudo anexado? Não dá para desfazer.`)) return;
  try {
    const caminhos = arquivosDoExame(x.id).map(a => a.caminho);
    if (caminhos.length) {
      const { error: e1 } = await sb.storage.from(PASTA_LAUDOS).remove(caminhos);
      if (e1) throw e1;
    }
    const { error } = await sb.from('exames').delete().eq('id', x.id);
    if (error) throw error;
    await recarregar();
    location.hash = '#/exames';
  } catch (e) { alert(erroAmigavel(e)); }
}

// ---------------------------------------------------------------------
// Scanner: cada foto vira uma página; no fim, as páginas viram 1 PDF
// montado no próprio aparelho (nada é enviado antes de salvar).
// No iPhone, a câmera devolve só 1 foto por vez; o app vai juntando.
// ---------------------------------------------------------------------
async function carregarImagem(arquivo) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); } catch { /* tenta pelo <img> */ }
  }
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}

/** Reduz a foto (padrão: no máximo 2000 px; fotos da Academia: 1600 px) e devolve um JPEG. */
async function paginaDaFoto(arquivo, ladoMax = LADO_MAX_PAGINA) {
  const img = await carregarImagem(arquivo);
  const w0 = img.width, h0 = img.height;
  const escala = Math.min(1, ladoMax / Math.max(w0, h0));
  const w = Math.round(w0 * escala), h = Math.round(h0 * escala);
  const tela = document.createElement('canvas');
  tela.width = w; tela.height = h;
  const ctx = tela.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  img.close?.();
  const blob = await new Promise(ok => tela.toBlob(ok, 'image/jpeg', QUALIDADE_PAGINA));
  if (!blob) throw new Error('Não foi possível ler a foto');
  return { blob, w, h, url: URL.createObjectURL(blob) };
}

/**
 * Monta um PDF simples com 1 imagem JPEG por página (formato PDF 1.4).
 * Largura da página: 595 pontos (A4); altura proporcional à foto.
 */
async function montarPdf(paginas) {
  const cod = new TextEncoder();
  const partes = [];
  let tamanho = 0;
  const offsets = [];
  const add = (p) => { const b = typeof p === 'string' ? cod.encode(p) : p; partes.push(b); tamanho += b.length; };
  const objeto = (n, corpo) => { offsets[n] = tamanho; add(`${n} 0 obj\n`); corpo(); add('\nendobj\n'); };

  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const qtd = paginas.length;
  // Objetos: 1 catálogo, 2 árvore de páginas, depois 3 por página (página, imagem, conteúdo).
  const idsPaginas = paginas.map((_, i) => 3 + i * 3);
  objeto(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  objeto(2, () => add(`<< /Type /Pages /Count ${qtd} /Kids [${idsPaginas.map(i => i + ' 0 R').join(' ')}] >>`));
  for (let i = 0; i < qtd; i++) {
    const p = paginas[i];
    const n = 3 + i * 3;
    const largura = 595;
    const altura = Math.round(595 * p.h / p.w);
    const jpeg = new Uint8Array(await p.blob.arrayBuffer());
    const conteudo = `q ${largura} 0 0 ${altura} 0 0 cm /Im0 Do Q`;
    objeto(n, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${largura} ${altura}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`));
    objeto(n + 1, () => {
      add(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
      add(jpeg);
      add('\nendstream');
    });
    objeto(n + 2, () => add(`<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`));
  }
  const total = 3 + qtd * 3;
  const inicioXref = tamanho;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) xref += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
  add(xref);
  add(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`);
  return new Blob(partes, { type: 'application/pdf' });
}

// ---------------------------------------------------------------------
// Nome do arquivo no padrão da pasta Exames: AAAA-MM-DD_Descrição.pdf
// ---------------------------------------------------------------------
const PADRAO_NOME = /^(\d{4})-(\d{2})-(\d{2})_(.+?)(\.(pdf|jpe?g|png|webp))+$/i;
function lerNomePadrao(nome) {
  const m = PADRAO_NOME.exec(String(nome || '').trim());
  if (!m) return null;
  const data = `${m[1]}-${m[2]}-${m[3]}`;
  if (Number.isNaN(new Date(data).getTime())) return null;
  return { data, descricao: m[4].trim().slice(0, 120) };
}
function limparNome(t) { return String(t).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120); }
function nomeDoArquivo(data, descricao, extensao, parte = 0) {
  return `${data}_${limparNome(descricao)}${parte ? ` (${parte + 1})` : ''}.${extensao}`;
}
function tipoDoArquivo(f) {
  if (TIPOS_ACEITOS.includes(f.type)) return f.type;
  const ext = String(f.name).split('.').pop().toLowerCase();
  return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext] || null;
}
const extensaoDoTipo = (t) => ({ 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[t]);

/** Envia 1 arquivo para a pasta laudos e registra no banco. */
async function enviarArquivo(exameId, blob, nome, tipo, ordem) {
  const id = crypto.randomUUID();
  // O caminho usa só letras sem acento (exigência do Storage); o nome
  // legível (com acentos) fica na tabela exame_arquivos.
  const caminho = `${estado.usuario.id}/${exameId}/${id}.${extensaoDoTipo(tipo)}`;
  const { error } = await sb.storage.from(PASTA_LAUDOS).upload(caminho, blob, { contentType: tipo, upsert: false });
  if (error) throw error;
  const { error: e2 } = await sb.from('exame_arquivos').insert({ id, exame_id: exameId, caminho, nome, tipo, bytes: blob.size, ordem });
  if (e2) {
    await sb.storage.from(PASTA_LAUDOS).remove([caminho]); // não deixa arquivo solto
    throw e2;
  }
}

// ---------------------------------------------------------------------
// Novo exame / editar exame
// modo: 'escanear' (câmera, vira PDF) ou 'arquivo' (PDF ou imagem)
// ---------------------------------------------------------------------
function limparRascunho() {
  for (const p of estado.rascunho?.paginas || []) URL.revokeObjectURL(p.url);
  estado.rascunho = null;
}

async function telaFormularioExame(modo, idEditar = null) {
  if (estado.semConexao) {
    return mostrar(voltar('#/exames'), el('h1', { text: 'Precisa de internet' }),
      el('p', { class: 'aviso', text: 'Para cadastrar exames e enviar laudos, conecte-se. Ver a lista funciona normalmente.' }));
  }
  const existente = idEditar ? estado.dados.exames.find(e => e.id === idEditar) : null;
  if (idEditar && !existente) return mostrar(voltar('#/exames'), el('p', { class: 'aviso', text: 'Exame não encontrado.' }));
  limparRascunho();
  estado.rascunho = { paginas: [], arquivos: [] };
  const r = estado.rascunho;
  let modoAtual = modo === 'arquivo' ? 'arquivo' : 'escanear';

  const campoData = el('input', { id: 'f-data', type: 'date', required: true, max: hojeIso(), value: existente?.data || hojeIso() });
  const campoDesc = el('input', { id: 'f-desc', type: 'text', required: true, maxlength: 120, placeholder: 'Ex.: Laboratoriais, Ultrassom abdômen total', value: existente?.descricao || '' });
  const campoLab = el('input', { id: 'f-lab', type: 'text', maxlength: 120, placeholder: 'Opcional', value: existente?.laboratorio || '' });
  const campoObs = el('textarea', { id: 'f-obs', maxlength: 2000, placeholder: 'Opcional (ex.: pedido do Dr. ..., em jejum)' });
  campoObs.value = existente?.observacoes || '';

  // Câmera: 1 foto por toque (o iPhone não junta várias). Fototeca: várias.
  const entradaCamera = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'arquivo-oculto', id: 'f-camera' });
  const entradaFotos = el('input', { type: 'file', accept: 'image/*', multiple: true, class: 'arquivo-oculto', id: 'f-fotos' });
  const entradaArquivos = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp,.pdf', multiple: true, class: 'arquivo-oculto', id: 'f-arquivos' });
  const areaPaginas = el('div', { class: 'paginas' });
  const areaArquivos = el('ul', { class: 'arquivos-escolhidos' });
  const avisoLote = el('div');
  const status = el('p', { class: 'suave', role: 'status' });
  const barra = el('div', { class: 'progresso', hidden: true }, el('div'));

  async function adicionarFotos(lista) {
    status.textContent = 'Preparando página…';
    for (const f of lista) {
      if (r.paginas.length >= MAX_PAGINAS) { alert(`Máximo de ${MAX_PAGINAS} páginas por exame.`); break; }
      try { r.paginas.push(await paginaDaFoto(f)); }
      catch { alert(`Não foi possível ler a foto "${f.name}". Tente outra.`); }
    }
    status.textContent = '';
    desenharPaginas();
  }
  entradaCamera.addEventListener('change', () => { adicionarFotos([...entradaCamera.files]); entradaCamera.value = ''; });
  entradaFotos.addEventListener('change', () => { adicionarFotos([...entradaFotos.files]); entradaFotos.value = ''; });
  entradaArquivos.addEventListener('change', () => {
    for (const f of entradaArquivos.files) {
      const tipo = tipoDoArquivo(f);
      if (!tipo) { alert(`"${f.name}": tipo não aceito. Use PDF, JPG, PNG ou WEBP.`); continue; }
      if (f.size > LIMITE_ARQUIVO) { alert(`"${f.name}" tem ${tamanhoTexto(f.size)}; o limite é 20 MB.`); continue; }
      r.arquivos.push(f);
    }
    entradaArquivos.value = '';
    // Um arquivo no padrão AAAA-MM-DD_Descrição preenche data e descrição.
    const padrao = r.arquivos.length === 1 ? lerNomePadrao(r.arquivos[0].name) : null;
    if (padrao && !existente) { campoData.value = padrao.data; campoDesc.value = padrao.descricao; }
    desenharArquivos();
  });

  function desenharPaginas() {
    areaPaginas.replaceChildren(...r.paginas.map((p, i) => el('div', { class: 'pagina' },
      el('img', { src: p.url, alt: `Página ${i + 1}` }),
      el('span', { class: 'num', text: String(i + 1) }),
      el('button', { class: 'tirar', type: 'button', 'aria-label': `Tirar página ${i + 1}`, onclick: () => { URL.revokeObjectURL(p.url); r.paginas.splice(i, 1); desenharPaginas(); } }, '✕'))));
    status.textContent = r.paginas.length ? `${r.paginas.length} página(s). Fotografe a próxima ou salve.` : '';
  }
  function desenharArquivos() {
    areaArquivos.replaceChildren(...r.arquivos.map((f, i) => el('li', {},
      `${f.name} (${tamanhoTexto(f.size)}) `,
      el('button', { class: 'botao pequeno', type: 'button', onclick: () => { r.arquivos.splice(i, 1); desenharArquivos(); } }, 'Tirar'))));
    // Vários arquivos já no padrão da pasta Exames: oferece 1 exame por arquivo.
    const todosNoPadrao = !existente && r.arquivos.length > 1 && r.arquivos.every(f => lerNomePadrao(f.name));
    avisoLote.replaceChildren(todosNoPadrao ? el('div', { class: 'faixa' },
      `Os ${r.arquivos.length} arquivos estão no padrão AAAA-MM-DD_Descrição. `,
      el('button', { class: 'botao pequeno principal', type: 'button', onclick: () => salvarEmLote() }, `Criar ${r.arquivos.length} exames, 1 por arquivo`)) : '');
  }

  const blocoEscanear = el('div', {},
    el('p', { class: 'suave', text: 'Fotografe cada página com boa luz, de cima, com a folha inteira na tela. As páginas viram um único PDF.' }),
    el('div', { class: 'acoes topo-0' },
      el('label', { class: 'botao principal', for: 'f-camera' }, '📷 Fotografar página'),
      el('label', { class: 'botao', for: 'f-fotos' }, '🖼 Escolher fotos')),
    entradaCamera, entradaFotos, areaPaginas);
  const blocoArquivo = el('div', {},
    el('p', { class: 'suave', text: 'PDF ou imagem, até 20 MB cada. No notebook dá para escolher vários de uma vez.' }),
    el('label', { class: 'botao principal', for: 'f-arquivos' }, '📄 Escolher arquivo(s)'),
    entradaArquivos, areaArquivos, avisoLote);
  const abaEscanear = el('button', { class: 'botao pequeno', type: 'button' }, 'Escanear');
  const abaArquivo = el('button', { class: 'botao pequeno', type: 'button' }, 'Arquivo');
  function trocarModo(m) {
    modoAtual = m;
    blocoEscanear.hidden = m !== 'escanear';
    blocoArquivo.hidden = m !== 'arquivo';
    abaEscanear.classList.toggle('principal', m === 'escanear');
    abaArquivo.classList.toggle('principal', m === 'arquivo');
  }
  abaEscanear.addEventListener('click', () => trocarModo('escanear'));
  abaArquivo.addEventListener('click', () => trocarModo('arquivo'));
  trocarModo(modoAtual);

  const botaoSalvar = el('button', { class: 'botao principal', type: 'submit' }, existente ? 'Salvar alterações' : 'Salvar exame');
  const form = el('form', { novalidate: true },
    el('div', { class: 'linha-campos' },
      el('div', { class: 'campo' }, el('label', { for: 'f-data', text: 'Data do exame (coleta)' }), campoData),
      el('div', { class: 'campo' }, el('label', { for: 'f-lab', text: 'Laboratório ou clínica' }), campoLab)),
    el('div', { class: 'campo' }, el('label', { for: 'f-desc', text: 'Descrição' }), campoDesc),
    el('div', { class: 'campo' }, el('label', { for: 'f-obs', text: 'Observações' }), campoObs),
    el('h2', { text: existente ? 'Anexar mais arquivos' : 'Laudo' }),
    el('div', { class: 'acoes topo-0' }, abaEscanear, abaArquivo),
    blocoEscanear, blocoArquivo,
    barra, status,
    el('div', { class: 'acoes' }, botaoSalvar, el('a', { class: 'botao', href: existente ? `#/exame/${existente.id}` : '#/exames' }, 'Cancelar')));

  function progresso(feito, total) {
    barra.hidden = false;
    barra.firstChild.style.width = Math.round(100 * feito / Math.max(1, total)) + '%';
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = campoData.value;
    const descricao = campoDesc.value.trim();
    if (!data || data > hojeIso()) return alert('Informe a data do exame (não pode ser no futuro).');
    if (!descricao) return alert('Informe a descrição do exame.');
    const temPaginas = modoAtual === 'escanear' && r.paginas.length;
    const temArquivos = modoAtual === 'arquivo' && r.arquivos.length;
    if (!existente && !temPaginas && !temArquivos && !confirm('Salvar o exame sem laudo anexado?')) return;
    botaoSalvar.disabled = true;
    try {
      const campos = { data, descricao, laboratorio: campoLab.value.trim() || null, observacoes: campoObs.value.trim() || null };
      let exameId = existente?.id;
      if (existente) {
        const { error } = await sb.from('exames').update(campos).eq('id', exameId);
        if (error) throw error;
      } else {
        const { data: novo, error } = await sb.from('exames').insert(campos).select('id').single();
        if (error) throw error;
        exameId = novo.id;
      }
      let ordem = arquivosDoExame(exameId).length;
      if (temPaginas) {
        status.textContent = 'Montando o PDF…';
        const pdf = await montarPdf(r.paginas);
        if (pdf.size > LIMITE_ARQUIVO) throw new Error('payload too large');
        status.textContent = `Enviando PDF (${tamanhoTexto(pdf.size)})…`;
        progresso(0, 1);
        await enviarArquivo(exameId, pdf, nomeDoArquivo(data, descricao, 'pdf', ordem), 'application/pdf', ordem);
        progresso(1, 1);
      }
      if (temArquivos) {
        for (let i = 0; i < r.arquivos.length; i++) {
          const f = r.arquivos[i];
          const tipo = tipoDoArquivo(f);
          status.textContent = `Enviando ${i + 1} de ${r.arquivos.length} (${tamanhoTexto(f.size)})…`;
          progresso(i, r.arquivos.length);
          await enviarArquivo(exameId, f, nomeDoArquivo(data, descricao, extensaoDoTipo(tipo), ordem), tipo, ordem);
          ordem++;
        }
        progresso(1, 1);
      }
      limparRascunho();
      await recarregar();
      location.hash = `#/exame/${exameId}`;
    } catch (e) {
      status.textContent = '';
      alert(erroAmigavel(e));
      botaoSalvar.disabled = false;
      // Se o exame foi criado mas o envio falhou, ele aparece na lista e
      // o laudo pode ser anexado depois em "Editar ou anexar".
      recarregar().catch(() => {});
    }
  });

  async function salvarEmLote() {
    const lista = [...r.arquivos];
    if (!confirm(`Criar ${lista.length} exames, usando a data e a descrição do nome de cada arquivo?`)) return;
    botaoSalvar.disabled = true;
    let feitos = 0;
    try {
      for (const f of lista) {
        const { data, descricao } = lerNomePadrao(f.name);
        const tipo = tipoDoArquivo(f);
        status.textContent = `Enviando ${feitos + 1} de ${lista.length}: ${f.name}`;
        progresso(feitos, lista.length);
        const { data: novo, error } = await sb.from('exames').insert({ data, descricao }).select('id').single();
        if (error) throw error;
        await enviarArquivo(novo.id, f, nomeDoArquivo(data, descricao, extensaoDoTipo(tipo)), tipo, 0);
        feitos++;
        r.arquivos.splice(r.arquivos.indexOf(f), 1);
      }
      progresso(1, 1);
      limparRascunho();
      await recarregar();
      location.hash = '#/exames';
    } catch (e) {
      alert(`${feitos} de ${lista.length} enviados. ${erroAmigavel(e)}`);
      botaoSalvar.disabled = false;
      desenharArquivos();
      recarregar().catch(() => {});
    }
  }

  mostrar(voltar(existente ? `#/exame/${existente.id}` : '#/exames', '← Cancelar'),
    el('h1', { text: existente ? 'Editar exame' : 'Novo exame' }), form);
}

// ---------------------------------------------------------------------
// Medidas (IMC)
// ---------------------------------------------------------------------
function telaMedidas() {
  const { medidas } = estado.dados;
  const linhas = medidas.map((m, i) => {
    const anterior = medidas[i + 1];
    return el('tr', {},
      el('td', {}, el('a', { href: `#/medidas/editar/${m.id}` }, dataBr(m.data))),
      el('td', { class: 'num', text: numeroBr(m.peso_kg, 1) }),
      el('td', { class: 'num', text: numeroBr(m.altura_m, 2) }),
      el('td', { class: 'num', text: numeroBr(m.imc, 1) }),
      el('td', { class: 'num', text: anterior ? sinal(m.imc - anterior.imc) : '' }),
      el('td', { class: 'num', text: m.cintura_cm != null ? numeroBr(m.cintura_cm, 1) : '' }),
      el('td', { class: 'num', text: m.cintura_altura != null ? numeroBr(m.cintura_altura, 2) : '' }));
  });
  mostrar(
    voltar('#/academia', '← Academia'),
    el('h1', { text: 'IMC e cintura' }),
    el('a', { class: 'botao principal largo', href: '#/medidas/nova' }, '⚖ Registrar medidas'),
    medidas.length ? el('div', { class: 'cartao tabela-rolagem mt' },
      el('table', {},
        el('thead', {}, el('tr', {}, ...['Data', 'Peso (kg)', 'Altura (m)', 'IMC', 'Variação', 'Cintura (cm)', 'Cintura/altura']
          .map((t, i) => el('th', { class: i ? 'num' : null, text: t })))),
        el('tbody', {}, linhas)))
      : el('p', { class: 'aviso', text: 'Sem registros. A meta é uma medição a cada 3 meses.' }),
    el('p', { class: 'suave', text: 'IMC = peso (kg) ÷ altura (m)². Faixas da OMS para adultos: 18,5 a 24,9 adequado, 25 a 29,9 sobrepeso, 30 ou mais obesidade. Cintura medida na linha do umbigo; o NICE orienta cintura/altura menor que 0,5. São referências de triagem, não diagnóstico. Toque na data para corrigir ou excluir.' })
  );
}

function telaFormularioMedidas(idEditar = null) {
  if (estado.semConexao) return mostrar(voltar('#/medidas'), el('p', { class: 'aviso', text: 'Sem internet agora. Para registrar medidas, conecte-se.' }));
  const existente = idEditar ? estado.dados.medidas.find(m => m.id === idEditar) : null;
  const ultima = estado.dados.medidas[0];
  const campoData = el('input', { id: 'm-data', type: 'date', max: hojeIso(), value: existente?.data || hojeIso() });
  const campoPeso = el('input', { id: 'm-peso', type: 'text', inputmode: 'decimal', placeholder: 'Ex.: 82,4', value: existente ? numeroBr(existente.peso_kg, 1) : '' });
  const campoAltura = el('input', { id: 'm-altura', type: 'text', inputmode: 'decimal', placeholder: 'Ex.: 1,75', value: existente ? numeroBr(existente.altura_m, 2) : (ultima ? numeroBr(ultima.altura_m, 2) : '') });
  const campoCintura = el('input', { id: 'm-cintura', type: 'text', inputmode: 'decimal', placeholder: 'Ex.: 94', value: existente?.cintura_cm != null ? numeroBr(existente.cintura_cm, 1) : '' });
  const campoObs = el('input', { id: 'm-obs', type: 'text', maxlength: 500, placeholder: 'Opcional (ex.: em jejum, de manhã)', value: existente?.observacoes || '' });
  const previa = el('p', { class: 'suave', role: 'status' });

  function calcular() {
    const peso = lerNumero(campoPeso.value), altura = lerNumero(campoAltura.value), cintura = lerNumero(campoCintura.value);
    if (!peso || !altura) { previa.textContent = ''; return; }
    const imc = peso / (altura * altura);
    previa.textContent = `IMC ${numeroBr(imc, 1)}: ${faixaImc(imc)}.` +
      (cintura ? ` Cintura/altura ${numeroBr(cintura / (altura * 100), 2)}: ${faixaCinturaAltura(cintura / (altura * 100))}.` : '');
  }
  for (const c of [campoPeso, campoAltura, campoCintura]) c.addEventListener('input', calcular);
  calcular();

  const botao = el('button', { class: 'botao principal', type: 'submit' }, 'Salvar');
  const form = el('form', { novalidate: true },
    el('div', { class: 'campo' }, el('label', { for: 'm-data', text: 'Data da pesagem' }), campoData),
    el('div', { class: 'linha-campos' },
      el('div', { class: 'campo' }, el('label', { for: 'm-peso', text: 'Peso (kg)' }), campoPeso),
      el('div', { class: 'campo' }, el('label', { for: 'm-altura', text: 'Altura (m)' }), campoAltura),
      el('div', { class: 'campo' }, el('label', { for: 'm-cintura', text: 'Cintura (cm)' }), campoCintura, el('small', { text: 'Na linha do umbigo' }))),
    el('div', { class: 'campo' }, el('label', { for: 'm-obs', text: 'Observações' }), campoObs),
    previa,
    el('div', { class: 'acoes' }, botao,
      existente ? el('button', { class: 'botao perigo', type: 'button', onclick: excluir }, 'Excluir') : null,
      el('a', { class: 'botao', href: '#/medidas' }, 'Cancelar')));

  async function excluir() {
    if (!confirm(`Excluir a medição de ${dataBr(existente.data)}?`)) return;
    try {
      const { error } = await sb.from('medidas').delete().eq('id', existente.id);
      if (error) throw error;
      await recarregar();
      location.hash = '#/medidas';
    } catch (e) { alert(erroAmigavel(e)); }
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const peso = lerNumero(campoPeso.value), altura = lerNumero(campoAltura.value), cintura = lerNumero(campoCintura.value);
    if (!campoData.value || campoData.value > hojeIso()) return alert('Informe a data (não pode ser no futuro).');
    if (!peso || peso < 20 || peso > 400) return alert('Peso inválido. Use kg, ex.: 82,4');
    if (!altura || altura < 1 || altura > 2.5) return alert('Altura inválida. Use metros, ex.: 1,75');
    if (cintura !== null && (cintura < 40 || cintura > 250)) return alert('Cintura inválida. Use cm, ex.: 94');
    if (!cintura && !confirm('Salvar sem a cintura? Ela mostra a gordura da barriga, que o IMC não mostra.')) return;
    botao.disabled = true;
    try {
      const campos = { data: campoData.value, peso_kg: peso, altura_m: altura, cintura_cm: cintura, observacoes: campoObs.value.trim() || null };
      const { error } = existente ? await sb.from('medidas').update(campos).eq('id', existente.id)
                                  : await sb.from('medidas').insert(campos);
      if (error) throw error;
      await recarregar();
      location.hash = '#/medidas';
    } catch (e) { alert(erroAmigavel(e)); botao.disabled = false; }
  });

  mostrar(voltar('#/medidas', '← Cancelar'), el('h1', { text: existente ? 'Corrigir medição' : 'Registrar medidas' }), form);
}

// ---------------------------------------------------------------------
// Academia: avaliações do personal (versão 4, 17/12/2026)
// Protocolo de 7 dobras de Jackson e Pollock (1978), densidade corporal
// convertida em % de gordura pela fórmula de Siri. Onde houver mais de
// uma leitura no mesmo ponto, vale a média (decisão de 16/12/2026).
// O banco guarda só as leituras; os resultados são calculados na hora,
// então corrigir uma leitura atualiza tudo.
// ---------------------------------------------------------------------
const DIAS_LEMBRETE_AVALIACAO = 90;          // avaliação a cada 3 meses
const DOBRAS = [['peitoral', 'Peitoral'], ['axilar_media', 'Axilar média'], ['suprailiaca', 'Suprailíaca'], ['abdominal', 'Abdominal'],
  ['triceps', 'Tríceps'], ['subescapular', 'Subescapular'], ['coxa', 'Coxa']];
// Dobras a mais: guardadas e mostradas, mas FORA da conta do % de gordura (o método usa só as 7 acima).
const DOBRAS_EXTRAS = [['panturrilha', 'Panturrilha']];
const DOBRAS_TODAS = [...DOBRAS, ...DOBRAS_EXTRAS];
const CIRCUNFERENCIAS = [['torax', 'Tórax'], ['cintura', 'Cintura'], ['abdomen', 'Abdômen'], ['quadril', 'Quadril'],
  ['braco_d', 'Braço direito'], ['braco_e', 'Braço esquerdo'], ['antebraco_d', 'Antebraço direito'], ['antebraco_e', 'Antebraço esquerdo'],
  ['coxa_d', 'Coxa direita'], ['coxa_e', 'Coxa esquerda'], ['panturrilha_d', 'Panturrilha direita'], ['panturrilha_e', 'Panturrilha esquerda']];
// Onde passar a fita (pontos do ACSM, o colégio americano de medicina do esporte).
const ONDE_MEDIR = {
  cintura: 'Parte mais estreita, acima do umbigo', abdomen: 'Na linha do umbigo', quadril: 'Maior volta dos glúteos',
  antebraco_d: 'Maior volta, braço solto e palma para a frente', antebraco_e: 'Maior volta, braço solto e palma para a frente',
  panturrilha_d: 'Maior volta entre o joelho e o tornozelo', panturrilha_e: 'Maior volta entre o joelho e o tornozelo'
};
const MAX_LEITURAS = 3;
const DIAS_AVISO_PERSONAL = 14;              // o Início lembra 2 semanas antes da próxima avaliação

/** Avaliações da mais recente para a mais antiga (cópia antiga do aparelho pode não ter a lista). */
const avaliacoesDe = () => estado.dados?.avaliacoes || [];

function leiturasValidas(v) {
  return (Array.isArray(v) ? v : [v]).map(Number).filter(n => Number.isFinite(n) && n > 0);
}
function mediaDobra(v) {
  const l = leiturasValidas(v);
  return l.length ? l.reduce((a, b) => a + b, 0) / l.length : null;
}

/** Resultados de uma avaliação: médias, soma das 7 dobras, % de gordura, massas e cintura/quadril. */
function composicao(av) {
  const medias = Object.fromEntries(DOBRAS_TODAS.map(([k]) => [k, mediaDobra(av?.dobras?.[k])]));
  const completas = DOBRAS.every(([k]) => medias[k] != null);
  const soma = completas ? DOBRAS.reduce((s, [k]) => s + medias[k], 0) : null;
  const c = av?.circunferencias || {};
  const r = { medias, soma, rcq: c.cintura > 0 && c.quadril > 0 ? c.cintura / c.quadril : null, densidade: null, gordura: null, massaGorda: null, massaMagra: null };
  const peso = Number(av?.peso_kg), idade = Number(av?.idade_anos);
  if (soma != null && idade > 0 && peso > 0) {
    // Jackson e Pollock (1978), equação de 7 dobras para homens.
    r.densidade = 1.112 - 0.00043499 * soma + 0.00000055 * soma * soma - 0.00028826 * idade;
    r.gordura = 495 / r.densidade - 450;          // Siri
    r.massaGorda = peso * r.gordura / 100;
    r.massaMagra = peso - r.massaGorda;
  }
  Object.assign(r, musculoTotal(av, medias));
  return r;
}

/** Altura (m) mais recente das medições de IMC. */
const alturaAtual = () => Number(estado.dados?.medidas?.find(x => Number(x.altura_m) > 0)?.altura_m) || null;

/**
 * Músculo total em kg: Lee e outros (2000), modelo 1, comparado pelos autores com ressonância magnética
 * (erro padrão de 2,2 kg). https://pubmed.ncbi.nlm.nih.gov/10966902/
 * Cada circunferência entra sem a gordura: fita (cm) menos π × dobra (cm). Lado direito, como nos estudos.
 * Termo do sexo: homem, como na equação do % de gordura acima. O ajuste por etnia do estudo não é usado.
 * O estudo só incluiu adultos com IMC abaixo de 30; fora disso o app não calcula.
 */
const PARTES_MUSCULO = [['braco_d', 'triceps', 0.00744, 'a fita do braço direito', 'a dobra do tríceps'],
  ['coxa_d', 'coxa', 0.00088, 'a fita da coxa direita', 'a dobra da coxa'],
  ['panturrilha_d', 'panturrilha', 0.00441, 'a fita da panturrilha direita', 'a dobra da panturrilha']];
function musculoTotal(av, medias, altura = alturaAtual()) {
  const c = av?.circunferencias || {}, idade = Number(av?.idade_anos), peso = Number(av?.peso_kg), falta = [];
  let soma = 0;
  for (const [fita, dobra, peso_, nomeFita, nomeDobra] of PARTES_MUSCULO) {
    const temFita = Number(c[fita]) > 0;
    if (!temFita) falta.push(nomeFita);
    if (medias[dobra] == null) falta.push(nomeDobra);
    if (temFita && medias[dobra] != null) soma += peso_ * Math.max(0, Number(c[fita]) - Math.PI * medias[dobra] / 10) ** 2;
  }
  if (!altura) falta.push('a altura (em Medidas, IMC)');
  if (!(idade > 0)) falta.push('a idade');
  if (falta.length) return { musculo: null, musculoFalta: falta, musculoFora: false };
  if (peso / altura ** 2 >= 30) return { musculo: null, musculoFalta: [], musculoFora: true };
  return { musculo: altura * soma + 2.4 - 0.048 * idade + 7.8, musculoFalta: [], musculoFora: false };
}
const listaE = (l) => l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : l[0] || '';
/** Bloco "Músculo total" do cartão da avaliação. */
function blocoMusculo(r, ra) {
  if (r.musculo == null) return el('div', { class: 'musculo-total' }, el('small', { text: 'Músculo total' }),
    el('p', { class: 'suave sem-margem', text: r.musculoFora ? 'Não calculado: a fórmula vale para IMC abaixo de 30.' : `Falta medir ${listaE(r.musculoFalta)}.` }));
  const v = ra?.musculo != null ? variacao(r.musculo, ra.musculo, ' kg') : '';
  return el('div', { class: 'musculo-total' }, el('small', { text: 'Músculo total (estimativa)' }),
    el('b', {}, numeroCurto(r.musculo) + ' kg', v ? el('i', { class: 'variacao', text: ' ' + v }) : null),
    el('p', { class: 'suave sem-margem', text: 'Conta com a fita e a dobra do braço, da coxa e da panturrilha do lado direito (Lee, 2000). Pode errar cerca de 2 kg: olhe a tendência entre avaliações. ' +
      'É menor que a massa magra porque ela soma também ossos, órgãos e água.' }));
}

/** Número sem zeros sobrando: 47 → "47"; 3,333 → "3,3". */
function numeroCurto(n, casas = 1) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '';
  return Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas });
}
function variacao(atual, anterior, unidade = '', casas = 1) {
  if (atual == null || anterior == null) return '';
  const v = Math.round((atual - anterior) * 10 ** casas) / 10 ** casas;
  return (v > 0 ? '+' : '') + numeroCurto(v, casas) + unidade;
}
function somarDias(iso, dias) {
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Cintura maior que o abdômen não combina com os pontos de medida: avisa, sem mudar nada. Some depois de marcada como conferida. */
function avisoCintura(circ) {
  if (circ?.cintura_conferida) return null;
  const c = Number(circ?.cintura), a = Number(circ?.abdomen);
  return c > 0 && a > 0 && c > a
    ? `Cintura (${numeroCurto(c)} cm) maior que o abdômen (${numeroCurto(a)} cm). A cintura é a parte mais estreita, então deveria ser a menor. Os números podem estar trocados ou a fita passou em outra altura: confirme com o personal.`
    : null;
}
/** O que falta pedir ao personal, olhando a última avaliação. Some sozinho quando a medida é registrada. */
function pedidosAoPersonal(av) {
  if (!av) return [];
  const c = av.circunferencias || {}, tem = (k) => Number(c[k]) > 0, lista = [];
  const semFita = !tem('panturrilha_d') || !tem('panturrilha_e'), semPinca = mediaDobra(av.dobras?.panturrilha) == null;
  if (semFita || semPinca) lista.push(['Panturrilha', [semFita ? 'fita na maior volta, direita e esquerda' : null, semPinca ? 'pinça na parte de dentro, na mesma altura' : null].filter(Boolean).join('; ') + '.']);
  if (!tem('antebraco_d') || !tem('antebraco_e')) lista.push(['Antebraço', 'só a fita, na maior volta, direito e esquerdo, com o braço solto e a palma para a frente.']);
  if (avisoCintura(c)) lista.push(['Cintura e abdômen', `confirmar a altura da fita. Cintura: parte mais estreita, acima do umbigo. Abdômen: na linha do umbigo. Na última, a cintura (${numeroCurto(c.cintura)}) ficou maior que o abdômen (${numeroCurto(c.abdomen)}).`]);
  return lista;
}
function cartaoPedidos(av, aberto = false) {
  const lista = pedidosAoPersonal(av);
  return lista.length ? el('details', { class: 'cartao pedidos', open: aberto },
    el('summary', { text: `📌 Pedir ao personal (${lista.length})` }),
    el('ul', {}, lista.map(([nome, texto]) => el('li', {}, el('b', { text: nome + ': ' }), texto)))) : null;
}

/** Corpo 3D (corpo3d.js). Sem o arquivo ou sem medidas, o cartão não aparece. */
function cartaoCorpo3D(av, ant, r, ra, proxima) {
  const paraDesenho = (a, res) => ({ data: dataBr(a.data), dobras: res.medias,
    circ: Object.fromEntries(CIRCUNFERENCIAS.map(([k]) => [k, Number(a.circunferencias?.[k])]).filter(([, n]) => n > 0)) });
  const atual = av ? paraDesenho(av, r) : null;
  if (!window.Corpo3D || !atual || (!Object.keys(atual.circ).length && !Object.values(atual.dobras).some(v => v != null))) return null;
  const altura = alturaAtual() || undefined;
  return el('section', { class: 'cartao' },
    el('div', { class: 'titulo-linha' }, el('h2', { text: 'Corpo 3D' }), el('span', { class: 'suave', text: dataBr(av.data) })),
    window.Corpo3D.montar({ atual, anterior: ant ? paraDesenho(ant, ra) : null, altura,
      avisoSemAnterior: `A partir da 2ª avaliação${proxima ? ` (${dataBr(proxima)} em diante)` : ''}, o corpo mostra também o que mudou.` }),
    el('p', { class: 'suave sem-margem', text: 'Ilustração feita com as medidas do personal, não é um exame. O rosto e as partes sem medida são de um modelo padrão.' }));
}

function telaAcademia(idVer = null) {
  const lista = avaliacoesDe();
  const av = idVer ? lista.find(a => a.id === idVer) : lista[0];
  if (idVer && !av) return mostrar(voltar('#/academia'), el('p', { class: 'aviso', text: 'Avaliação não encontrada.' }));
  const ant = av ? lista[lista.indexOf(av) + 1] || null : null;
  const ultima = lista[0];
  const proxima = ultima ? somarDias(ultima.data, DIAS_LEMBRETE_AVALIACAO) : null;
  const venceu = ultima && diasDesde(ultima.data) >= DIAS_LEMBRETE_AVALIACAO;
  const m = estado.dados.medidas[0];
  const mc = estado.dados.medidas.find(x => x.cintura_cm != null);
  const r = av ? composicao(av) : null, ra = ant ? composicao(ant) : null;

  const cartaoResultado = av ? el('section', { class: 'cartao' },
    el('div', { class: 'titulo-linha' }, el('h2', { text: 'Avaliação do personal' }), el('span', { class: 'suave', text: dataBr(av.data) })),
    r.gordura != null ? el('div', { class: 'resumo dois' },
      el('div', {}, el('small', { text: 'Gordura corporal' }), el('b', { text: numeroCurto(r.gordura) + '%' })),
      el('div', {}, el('small', { text: 'Massa magra' }), el('b', { text: numeroCurto(r.massaMagra) + ' kg' })),
      el('div', {}, el('small', { text: 'Massa gorda' }), el('b', { text: numeroCurto(r.massaGorda) + ' kg' })),
      el('div', {}, el('small', { text: 'Soma das 7 dobras' }), el('b', { text: numeroCurto(r.soma) + ' mm' })))
      : el('p', { class: 'faixa', text: 'O % de gordura precisa das 7 dobras. Toque em "Corrigir" para completar.' }),
    blocoMusculo(r, ra),
    ra?.gordura != null && r.gordura != null ? el('p', { class: 'sem-margem' },
      `Desde ${dataBr(ant.data)}: gordura ${variacao(r.gordura, ra.gordura, ' ponto(s)')}, massa magra ${variacao(r.massaMagra, ra.massaMagra, ' kg')}, ` +
      `massa gorda ${variacao(r.massaGorda, ra.massaGorda, ' kg')}, soma das dobras ${variacao(r.soma, ra.soma, ' mm')}.`) : null,
    el('p', { class: 'suave' },
      [`Peso ${numeroCurto(av.peso_kg)} kg`, `idade ${av.idade_anos} anos`, r.rcq != null ? `cintura/quadril ${numeroBr(r.rcq, 2)}` : null, av.avaliador ? `avaliador: ${av.avaliador}` : null]
        .filter(Boolean).join(' · ') + '.'),
    av.observacoes ? el('p', { class: 'suave', text: av.observacoes }) : null,
    el('a', { href: `#/academia/editar/${av.id}` }, 'Corrigir ou excluir')) : null;

  const linhasCirc = av ? CIRCUNFERENCIAS.filter(([k]) => av.circunferencias?.[k] != null).map(([k, nome]) => el('tr', {},
    el('td', { text: nome }), el('td', { class: 'num', text: numeroCurto(av.circunferencias[k]) }),
    el('td', { class: 'num', text: ant ? (variacao(av.circunferencias[k], ant.circunferencias?.[k]) || 'n/d') : 'primeira' }))) : [];
  const cartaoCirc = linhasCirc.length ? el('section', { class: 'cartao' },
    el('h2', { text: 'Circunferências (cm)' }),
    el('div', { class: 'tabela-rolagem' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Medida' }), el('th', { class: 'num', text: dataBr(av.data).slice(0, 5) }), el('th', { class: 'num', text: 'Variação' }))),
      el('tbody', {}, linhasCirc))),
    avisoCintura(av.circunferencias) ? el('p', { class: 'faixa', text: avisoCintura(av.circunferencias) }) : null,
    el('p', { class: 'suave sem-margem', text: 'Pontos de medida do personal. A cintura no umbigo do IMC é outra série.' })) : null;

  const linhasDobras = av ? DOBRAS_TODAS.filter(([k]) => r.medias[k] != null).map(([k, nome]) => el('tr', {},
    el('td', { text: nome }),
    el('td', { class: 'num suave', text: leiturasValidas(av.dobras[k]).map(n => numeroCurto(n)).join(' · ') }),
    el('td', { class: 'num', text: numeroCurto(r.medias[k]) }),
    el('td', { class: 'num', text: ra ? (variacao(r.medias[k], ra.medias[k]) || 'n/d') : 'primeira' }))) : [];
  const cartaoDobras = linhasDobras.length ? el('section', { class: 'cartao' },
    el('h2', { text: 'Dobras cutâneas (mm)' }),
    el('div', { class: 'tabela-rolagem' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['Ponto', 'Leituras', 'Média', 'Variação'].map((t, i) => el('th', { class: i ? 'num' : null, text: t })))),
      el('tbody', {}, linhasDobras))),
    DOBRAS_EXTRAS.some(([k]) => r.medias[k] != null) ? el('p', { class: 'suave sem-margem', text: 'A dobra da panturrilha não entra na soma das 7 nem no % de gordura.' }) : null) : null;

  const cartaoHistorico = lista.length ? el('section', { class: 'cartao' },
    el('h2', { text: 'Histórico de avaliações' }),
    el('ul', { class: 'lista-simples' }, lista.map(x => {
      const rx = composicao(x);
      return el('li', {}, el('a', { href: `#/academia/ver/${x.id}`, class: x === av ? 'atual' : null }, dataBr(x.data)),
        el('span', { class: 'suave', text: [rx.gordura != null ? numeroCurto(rx.gordura) + '%' : null, numeroCurto(x.peso_kg) + ' kg'].filter(Boolean).join(' · ') }));
    })),
    el('p', { class: venceu ? 'faixa' : 'suave', text: venceu ? `Hora da nova avaliação (a última foi em ${dataBr(ultima.data)}).` : `Próxima avaliação a partir de ${dataBr(proxima)}.` })) : null;

  mostrar(
    idVer ? voltar('#/academia') : null,
    el('h1', { text: 'Academia' }),
    av ? null : el('section', { class: 'cartao' },
      el('h2', { text: 'Nenhuma avaliação ainda' }),
      el('p', { class: 'suave', text: 'Registre a avaliação do personal: peso, circunferências e as 7 dobras cutâneas. O app calcula o % de gordura e as massas gorda e magra.' })),
    idVer ? null : cartaoTreinos(),
    idVer ? null : cartaoPedidos(ultima),
    cartaoCorpo3D(av, ant, r, ra, proxima),
    !idVer && av ? cartaoEvolucao(proxima) : null,
    cartaoResultado, av ? cartaoFotos(av) : null, cartaoCirc, cartaoDobras, cartaoHistorico,
    el('a', { class: 'botao principal largo', href: '#/academia/nova' }, '+ Nova avaliação'),
    el('p', { class: 'linha-imc' },
      el('span', { text: m ? `IMC ${numeroBr(m.imc, 1)} · ${dataBr(m.data)} · cintura no umbigo ` +
        (m.cintura_cm != null ? numeroCurto(m.cintura_cm) + ' cm' : mc ? `${numeroCurto(mc.cintura_cm)} cm (${dataBr(mc.data).slice(0, 5)})` : 'não medida') : 'Sem medições de IMC.' }),
      el('a', { href: '#/medidas' }, 'Histórico ›')),
    el('p', { class: 'suave', text: 'Método: 7 dobras de Jackson e Pollock (1978) e fórmula de Siri. É uma estimativa (erro em torno de 3 pontos de %); vale mais a tendência, com o mesmo avaliador. Não substitui avaliação profissional.' })
  );
}

// ---------------------------------------------------------------------
// Treinos: constância e calendário (versão 10, 28/12/2026)
// Um toque registra o tipo de treino no dia; outro toque desfaz. A meta
// é por semana (segunda a domingo), não por dia: descansar não zera a
// sequência. O app guarda 1 treino de cada tipo por dia.
// ---------------------------------------------------------------------
const TIPOS_TREINO = [['musculacao', 'Musculação', '🏋️'], ['corrida', 'Corrida', '🏃'], ['outro', 'Outro', '🤸']];
const META_TREINOS_SEMANA = 3;               // treinos de qualquer tipo
const ANO_MINIMO_TREINOS = 2020;             // até onde o calendário volta
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const vistaTreinos = { modo: 'mes', mes: null };   // mes 'AAAA-MM'; null = mês atual
let diaDaTela = hojeIso();                   // dia em que a tela foi desenhada (ver "visibilitychange")

/** Cópia antiga do aparelho pode não ter a lista. */
const treinosDe = () => estado.dados?.treinos || [];
const nomeTipoTreino = (tipo) => TIPOS_TREINO.find(([k]) => k === tipo)?.[1] || 'Outro';
const plural = (n, um, muitos) => `${n} ${n === 1 ? um : muitos}`;
const doisDigitos = (n) => String(n).padStart(2, '0');
const diasNoMes = (ano, mes) => new Date(ano, mes, 0).getDate();                     // mes de 1 a 12
const vaziosAntes = (ano, mes) => (new Date(ano, mes - 1, 1).getDay() + 6) % 7;      // a semana começa na segunda

/** Data AAAA-MM-DD que existe no calendário (31/02 não passa). */
function diaValido(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return false;
  const [a, m, d] = iso.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= diasNoMes(a, m);
}

/** Data -> tipos feitos no dia. Repetição do mesmo tipo (ex.: dois aparelhos) conta uma vez só. */
function treinosPorDia() {
  const dias = new Map();
  for (const t of treinosDe()) {
    if (!dias.has(t.data)) dias.set(t.data, new Set());
    dias.get(t.data).add(t.tipo);
  }
  return dias;
}
const segundaDaSemana = (iso) => somarDias(iso, -((new Date(iso + 'T12:00:00').getDay() + 6) % 7));

/** Treinos desta semana e quantas semanas seguidas bateram a meta. A semana atual só entra depois de cumprida. */
function resumoSemanas(hoje = hojeIso()) {
  const porSemana = new Map();
  for (const [data, tipos] of treinosPorDia()) {
    const s = segundaDaSemana(data);
    porSemana.set(s, (porSemana.get(s) || 0) + tipos.size);
  }
  const atual = segundaDaSemana(hoje), feitos = porSemana.get(atual) || 0;
  let seguidas = 0;
  for (let s = feitos >= META_TREINOS_SEMANA ? atual : somarDias(atual, -7); (porSemana.get(s) || 0) >= META_TREINOS_SEMANA; s = somarDias(s, -7)) seguidas++;
  return { feitos, seguidas };
}
function fraseSemana({ feitos, seguidas }) {
  const falta = META_TREINOS_SEMANA - feitos;
  return (falta > 0 ? `${falta === 1 ? 'Falta 1 treino' : `Faltam ${falta} treinos`} para a meta da semana.` : 'Meta da semana cumprida.') +
    (seguidas ? ` ${plural(seguidas, 'semana seguida', 'semanas seguidas')} na meta.` : '');
}

/** Três botões do dia. "dia" vazio vale hoje, na hora do toque. "aoMudar" redesenha o que estiver em volta. */
function botoesTreino(dia, aoMudar) {
  const caixa = el('div', { class: 't-botoes', role: 'group', 'aria-label': dia ? `Treinos de ${dataBr(dia)}` : 'Treinos de hoje' });
  const aviso = el('p', { class: 'suave sem-margem t-aviso', role: 'status' });
  let salvando = false;
  const doDia = (data) => treinosDe().filter(t => t.data === data);

  function desenhar(texto = '') {
    const data = dia || hojeIso(), feitos = doDia(data);
    caixa.replaceChildren(...TIPOS_TREINO.map(([tipo, nome, icone]) => el('button', { type: 'button', class: `t-botao t-cor-${tipo[0]}`,
      'aria-pressed': String(feitos.some(t => t.tipo === tipo)), onclick: () => tocar(tipo) }, el('span', { 'aria-hidden': 'true', text: icone }), nome)));
    trocarFilhos(aviso, texto || (feitos.length ? 'Registrado.' : dia ? 'Toque para registrar neste dia.' : 'Um toque registra.'),
      feitos.length && !dia ? [' ', el('a', { href: `#/treino/${data}` }, 'Duração e observação')] : null);
  }

  async function tocar(tipo) {
    if (salvando || precisaInternet()) return;
    const data = dia || hojeIso(), nome = nomeTipoTreino(tipo), jaFeitos = doDia(data).filter(t => t.tipo === tipo);
    if (jaFeitos.some(t => t.duracao_min || t.observacoes) &&
      !confirm(`Apagar o treino de ${dataBr(data)} (${nome}), com a duração e a observação?`)) return;
    salvando = true;
    for (const b of caixa.children) b.disabled = true;
    aviso.textContent = 'Salvando…';
    let erro = null;
    try {
      await comLimite(jaFeitos.length ? apagarTreino(data, tipo) : gravarTreino(data, tipo), 20000);
      await recarregar();
    } catch (e) { erro = erroAmigavel(e); }
    salvando = false;
    if (!caixa.isConnected) {   // a tela foi redesenhada enquanto salvava
      if (erro) alert(erro); else if (!document.querySelector('form')) rotear();
      return;
    }
    desenhar(erro || (jaFeitos.length ? `${nome}: registro desfeito.` : tipo === 'outro' ? 'Outro treino registrado ✓' : `${nome} registrada ✓`));
    caixa.children[TIPOS_TREINO.findIndex(([k]) => k === tipo)].focus({ preventScroll: true });   // os botões são refeitos: quem usa teclado continua no mesmo lugar
    aviso.classList.toggle('erro', !!erro);
    if (!erro) aoMudar?.();
  }
  desenhar();
  return el('div', { class: 't-registro' }, caixa, aviso);
}
async function gravarTreino(data, tipo) {
  // A cópia do aparelho pode estar velha: confere no banco antes, para não repetir.
  const { data: jaTem, error } = await sb.from('treinos').select('id').eq('data', data).eq('tipo', tipo);
  if (error) throw error;
  if (jaTem.length) return;
  const { error: e2 } = await sb.from('treinos').insert({ data, tipo });
  if (e2) throw e2;
}
async function apagarTreino(data, tipo) {
  const { error } = await sb.from('treinos').delete().eq('data', data).eq('tipo', tipo);
  if (error) throw error;
}

/** Início: registrar o treino do dia. */
function cartaoTreinoHoje() {
  const semana = el('p', { class: 'suave sem-margem' });
  const desenhar = () => trocarFilhos(semana, `Esta semana: ${resumoSemanas().feitos} de ${META_TREINOS_SEMANA}. `, el('a', { href: '#/academia' }, 'Ver calendário'));
  desenhar();
  return el('section', { class: 'cartao treinos' }, el('h2', { text: 'Treinou hoje?' }), botoesTreino(null, desenhar), semana);
}

/** Academia: registro, meta da semana, calendário do mês e quadradinhos do ano. */
function cartaoTreinos() {
  const contagem = el('b', { class: 't-semana' }), frase = el('p', { class: 'suave sem-margem' });
  const area = el('div', { class: 't-area' });
  const modos = [['mes', 'Mês'], ['ano', 'Ano']].map(([k, nome]) => el('button', { type: 'button', 'data-modo': k,
    onclick: () => { vistaTreinos.modo = k; desenhar(); } }, nome));
  function desenhar() {
    const r = resumoSemanas(), mesAtual = hojeIso().slice(0, 7);
    contagem.textContent = `${r.feitos} de ${META_TREINOS_SEMANA}`;
    frase.textContent = fraseSemana(r);
    for (const b of modos) b.setAttribute('aria-pressed', String(b.dataset.modo === vistaTreinos.modo));
    const mes = vistaTreinos.mes && vistaTreinos.mes < mesAtual ? vistaTreinos.mes : mesAtual;
    const irPara = (novo, modo = vistaTreinos.modo) => { vistaTreinos.mes = novo >= mesAtual ? null : novo; vistaTreinos.modo = modo; desenhar(); };
    trocarFilhos(area, vistaTreinos.modo === 'ano' ? anoTreinos(mes, irPara) : mesTreinos(mes, irPara));
  }
  desenhar();
  return el('section', { class: 'cartao treinos' },
    el('div', { class: 'titulo-linha' }, el('h2', { text: 'Treinos' }), el('span', { class: 'suave' }, 'Esta semana ', contagem)),
    frase, botoesTreino(null, desenhar),
    el('div', { class: 't-modos', role: 'group', 'aria-label': 'Ver treinos por mês ou por ano' }, modos), area,
    el('p', { class: 't-legenda' }, TIPOS_TREINO.map(([tipo, nome]) => el('span', {}, el('i', { class: `t-amostra t-cor-${tipo[0]}`, 'aria-hidden': 'true' }), nome))));
}
/** Cor do dia: uma por tipo; com mais de um tipo, o quadrado é dividido (m = musculação, c = corrida, o = outro). */
const corDoDia = (tipos) => (tipos?.size ? ' feito t-cor-' + TIPOS_TREINO.filter(([k]) => tipos.has(k)).map(([k]) => k[0]).join('') : '');
const nomesDoDia = (tipos) => (tipos?.size ? TIPOS_TREINO.filter(([k]) => tipos.has(k)).map(([, n]) => n).join(' e ') : 'sem treino');

function navegacaoTreinos(titulo, antes, depois, rotulos) {
  return el('div', { class: 't-navegar' },
    el('button', { type: 'button', 'aria-label': rotulos[0], disabled: !antes, onclick: antes }, '‹'),
    el('b', { role: 'status', text: titulo }),
    el('button', { type: 'button', 'aria-label': rotulos[1], disabled: !depois, onclick: depois }, '›'));
}
function mesTreinos(mes, irPara) {
  const [ano, m] = mes.split('-').map(Number), hoje = hojeIso(), dias = treinosPorDia();
  const vizinho = (n) => { const d = new Date(ano, m - 1 + n, 1); return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}`; };
  let total = 0;
  const casas = Array.from({ length: diasNoMes(ano, m) }, (_, i) => {
    const iso = `${mes}-${doisDigitos(i + 1)}`, tipos = dias.get(iso);
    total += tipos?.size || 0;
    if (iso > hoje) return el('span', { class: 't-dia futuro', text: String(i + 1) });
    return el('a', { class: 't-dia' + corDoDia(tipos) + (iso === hoje ? ' hoje' : ''), href: `#/treino/${iso}`,
      'aria-label': `${i + 1} de ${MESES[m - 1].toLowerCase()}: ${nomesDoDia(tipos)}`, 'aria-current': iso === hoje ? 'date' : null }, String(i + 1));
  });
  return [
    navegacaoTreinos(`${MESES[m - 1]} de ${ano}`, ano > ANO_MINIMO_TREINOS || m > 1 ? () => irPara(vizinho(-1)) : null,
      mes < hoje.slice(0, 7) ? () => irPara(vizinho(1)) : null, ['Mês anterior', 'Próximo mês']),
    el('div', { class: 't-grade' }, ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map(x => el('span', { class: 't-letra', 'aria-hidden': 'true', text: x })),
      Array.from({ length: vaziosAntes(ano, m) }, () => el('span')), casas),
    el('p', { class: 'suave sem-margem', text: `${total ? plural(total, 'treino', 'treinos') : 'Nenhum treino'} no mês. Toque num dia para registrar ou corrigir.` })];
}
function anoTreinos(mesVisto, irPara) {
  const ano = Number(mesVisto.slice(0, 4)), hoje = hojeIso(), anoAtual = Number(hoje.slice(0, 4)), dias = treinosPorDia();
  const porTipo = Object.fromEntries(TIPOS_TREINO.map(([k]) => [k, 0]));
  let ativos = 0;
  const blocos = MESES.map((nome, i) => {
    const mes = `${ano}-${doisDigitos(i + 1)}`;
    let noMes = 0;
    const quadrados = Array.from({ length: diasNoMes(ano, i + 1) }, (_, d) => {
      const iso = `${mes}-${doisDigitos(d + 1)}`, tipos = dias.get(iso);
      if (tipos?.size) { noMes++; for (const t of tipos) porTipo[t]++; }
      return el('i', { class: 't-q' + corDoDia(tipos) + (iso > hoje ? ' futuro' : '') + (iso === hoje ? ' hoje' : '') });
    });
    ativos += noMes;
    return el('button', { type: 'button', class: 't-mes', disabled: mes > hoje.slice(0, 7), onclick: () => irPara(mes, 'mes'),
      'aria-label': `${nome}: ${noMes ? plural(noMes, 'dia', 'dias') + ' com treino' : 'sem treino'}` },
      el('span', { text: nome.slice(0, 3).toLowerCase() }),
      el('span', { class: 't-mini', 'aria-hidden': 'true' }, Array.from({ length: vaziosAntes(ano, i + 1) }, () => el('i')), quadrados));
  });
  const partes = TIPOS_TREINO.filter(([k]) => porTipo[k]).map(([k, nome]) => `${nome.toLowerCase()} ${porTipo[k]}`);
  return [
    navegacaoTreinos(String(ano), ano > ANO_MINIMO_TREINOS ? () => irPara(`${ano - 1}-12`) : null,
      ano < anoAtual ? () => irPara(`${ano + 1}-12`) : null, ['Ano anterior', 'Próximo ano']),
    el('div', { class: 't-ano' }, blocos),
    el('p', { class: 'suave sem-margem', text: ativos ? `${plural(ativos, 'dia', 'dias')} com treino: ${partes.join(', ')}. Toque num mês para abrir.` : 'Nenhum treino neste ano. Toque num mês para abrir.' })];
}

/** Um dia: registrar, desfazer e, se quiser, pôr duração e observação. */
function telaTreino(dia) {
  if (!diaValido(dia) || dia > hojeIso() || Number(dia.slice(0, 4)) < ANO_MINIMO_TREINOS) {
    return mostrar(voltar('#/academia'), el('p', { class: 'aviso', text: diaValido(dia) && dia > hojeIso() ? 'Esse dia ainda não chegou.' : 'Data inválida.' }));
  }
  const semana = new Date(dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' });
  const area = el('div');
  const digitado = new Map();   // o que foi digitado e ainda não foi salvo continua ao registrar outro tipo

  function cartaoDetalhe(t) {
    const id = `t-${t.tipo}`, guardado = digitado.get(t.id);
    const campoMin = el('input', { id: id + '-min', type: 'text', inputmode: 'numeric', maxlength: 10, placeholder: 'Ex.: 60', value: guardado?.min ?? (t.duracao_min || '') });
    const campoObs = el('input', { id: id + '-obs', type: 'text', maxlength: 500, placeholder: 'Opcional (ex.: pernas; 5 km)', value: guardado?.obs ?? (t.observacoes || '') });
    const botao = el('button', { class: 'botao principal', type: 'submit' }, 'Salvar'), situacao = el('p', { class: 'suave sem-margem', role: 'status' });
    const form = el('form', { novalidate: true, class: 'cartao' }, el('h2', { text: nomeTipoTreino(t.tipo) }),
      el('div', { class: 'campo' }, el('label', { for: id + '-min', text: 'Duração (minutos)' }), campoMin),
      el('div', { class: 'campo' }, el('label', { for: id + '-obs', text: 'Observação' }), campoObs),
      el('div', { class: 'acoes topo-0' }, botao), situacao);
    form.addEventListener('input', () => { digitado.set(t.id, { min: campoMin.value, obs: campoObs.value }); situacao.textContent = ''; });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const min = lerNumero(campoMin.value);
      if ((campoMin.value.trim() && min === null) || (min !== null && (!Number.isInteger(min) || min < 1 || min > 600))) return alert('Duração inválida. Use minutos inteiros, de 1 a 600.');
      if (precisaInternet()) return;
      botao.disabled = true; situacao.textContent = 'Salvando…';
      try {
        const { error } = await comLimite(sb.from('treinos').update({ duracao_min: min, observacoes: campoObs.value.trim() || null }).eq('id', t.id), 20000);
        if (error) throw error;
        digitado.delete(t.id);
        await recarregar();
        situacao.textContent = 'Salvo ✓';
      } catch (e) { situacao.textContent = ''; alert(erroAmigavel(e)); }
      botao.disabled = false;
    });
    return form;
  }
  function desenhar() {
    const doDia = treinosDe().filter(t => t.data === dia);
    trocarFilhos(area, TIPOS_TREINO.flatMap(([k]) => doDia.filter(t => t.tipo === k).slice(0, 1)).map(cartaoDetalhe));
  }
  desenhar();
  mostrar(voltar('#/academia', '← Academia'),
    el('h1', { text: `${semana[0].toUpperCase()}${semana.slice(1)}, ${dataBr(dia)}` }),
    el('section', { class: 'cartao treinos' }, el('h2', { text: 'O que você treinou?' }), botoesTreino(dia, desenhar)), area);
}

// ---------------------------------------------------------------------
// Relógio: passos, sono, batimentos e calorias por dia (versão 11, 28/12/2026)
// Versão 12: aba própria, busca por data ou período e passos do relógio em vez dos do iPhone.
// O navegador não lê o app Saúde do iPhone. Os dados entram de 2 jeitos:
//   colar    = o Atalho "Dados do relógio" copia o resumo do dia como
//              texto, e um toque cola aqui;
//   importar = o arquivo que o app Saúde exporta (ZIP). Ele é lido neste
//              aparelho, aos pedaços; só o resumo de cada dia vai ao banco.
// Uma linha por dia. O que foi corrigido à mão não é trocado pela importação.
// Versão 13: o arquivo pode vir incompleto; ele completa o dia, mas não apaga nem diminui o que está no app.
// Versão 15: calorias ativas (kcal), só as estimadas pelo relógio.
// ---------------------------------------------------------------------
const LIMITES_RELOGIO = { passos: [0, 200000], sono_min: [1, 1440], bat_menor: [20, 250], bat_maior: [20, 250], calorias: [0, 20000] };
const VALORES_RELOGIO = Object.keys(LIMITES_RELOGIO);
const ORIGENS_RELOGIO = ['atalho', 'arquivo', 'manual'];
const DATA_MINIMA_RELOGIO = '2015-01-01';
const PARTES_RELOGIO = ['passos', 'sono', 'batimentos', 'calorias'];   // #/relogio/sono abre a aba já no gráfico de Sono
// Busca da aba Relógio. As duas voltam a vazio ao sair da aba.
let fimRelogio = '';   // a data escolhida, ou o último dia do período; vazio = hoje
let iniRelogio = '';   // primeiro dia do período; vazio = busca por uma data só
const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const milhar = (n) => Number(n).toLocaleString('pt-BR');
const horasTexto = (min) => `${Math.floor(min / 60)}h${doisDigitos(min % 60)}`;
const diaMes = (iso) => dataBr(iso).slice(0, 5);
const horaBr = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const temValor = (d) => VALORES_RELOGIO.some(k => d[k] != null);
const mesmosValores = (a, b) => VALORES_RELOGIO.every(k => (a[k] ?? null) === (b[k] ?? null));
const soValores = (d) => Object.fromEntries(VALORES_RELOGIO.map(k => [k, d[k] ?? null]));

/** Dia -> registro. Se dois aparelhos gravaram o mesmo dia, vale o lido por último. */
function relogioPorDia(lista = estado.dados?.relogio || []) {
  const dias = new Map();
  for (const r of lista) {
    const ja = dias.get(r.data);
    if (!ja || Date.parse(r.lido_em) > Date.parse(ja.lido_em)) dias.set(r.data, r);
  }
  return dias;
}

/** Números inteiros, dentro do possível, e o menor batimento não pode passar do maior. Devolve o erro em texto ou null. */
function erroRelogio(d) {
  const nomes = { passos: 'Passos', sono_min: 'Sono', bat_menor: 'Batimento menor', bat_maior: 'Batimento maior', calorias: 'Calorias' };
  for (const k of VALORES_RELOGIO) {
    const v = d[k], [min, max] = LIMITES_RELOGIO[k];
    if (v != null && (!Number.isInteger(v) || v < min || v > max)) return `${nomes[k]}: valor fora do possível.`;
  }
  if (d.bat_menor != null && d.bat_maior != null && d.bat_menor > d.bat_maior) return 'O batimento menor está acima do maior.';
  return temValor(d) ? null : 'Não há nenhum valor para salvar.';
}

function resumoDia(d) {
  const bat = d.bat_menor != null && d.bat_maior != null ? `batimentos de ${d.bat_menor} a ${d.bat_maior}`
    : d.bat_menor != null ? `batimento menor ${d.bat_menor}` : d.bat_maior != null ? `batimento maior ${d.bat_maior}` : null;
  return [d.passos != null ? `${milhar(d.passos)} passos` : null, d.sono_min != null ? `sono de ${horasTexto(d.sono_min)}` : null, bat,
    d.calorias != null ? `${milhar(d.calorias)} kcal` : null].filter(Boolean).join(', ');
}

// ----- Texto do Atalho ------------------------------------------------

const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** "1.234" = 1234; "118 bpm" = 118; vazio = null; texto sem número = NaN. */
function inteiroRelogio(texto) {
  const t = String(texto ?? '').trim();
  if (!t) return null;
  const m = /^\d[\d.,\s\u00a0\u202f]*/.exec(t);
  if (!m) return NaN;
  const s = m[0].replace(/[\s\u00a0\u202f]/g, '').replace(/[.,]+$/, '');
  return Math.round(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(',', '.')));
}
/** Sono em minutos: "7:30", "7h30", "7 h 30 min", "7,5" (horas), "450 min" ou segundos.
    Zero ou só a unidade ("0 min", "min") é noite sem dado: null, para não barrar os passos e os batimentos. */
function lerSono(texto) {
  const t = String(texto ?? '').trim().toLowerCase().replace(/[\u00a0\u202f]/g, ' ');
  if (/^(?:h|horas?|hrs?|min|minutos?|s|seg|segundos?)?\.?$/.test(t)) return null;
  let m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t) || /^(\d{1,2})\s*h(?:oras?|rs?)?\s*(?:e\s*)?(?:(\d{1,2})\s*(?:m\w*)?)?\.?$/.exec(t);
  if (m) return Number(m[2] || 0) < 60 ? Number(m[1]) * 60 + Number(m[2] || 0) || null : NaN;
  m = /^(\d+(?:[.,]\d+)?)\s*(h\w*|min\w*|s\w*)?\.?$/.exec(t);
  if (!m) return NaN;
  const milharComPonto = m[2] && m[2][0] !== 'h' && /^\d{1,2}\.\d{3}$/.test(m[1]);   // "1.020 min" = 1020
  const n = Number(milharComPonto ? m[1].replace('.', '') : m[1].replace(',', '.')), un = m[2]?.[0] || (n <= 24 ? 'h' : n <= 1440 ? 'm' : 's');
  return Math.round(un === 'h' ? n * 60 : un === 'm' ? n : n / 60) || null;
}

/** Calorias do texto do Atalho: um número só, ou a lista do dia, uma por linha, com a lista das fontes logo abaixo:
 *    calorias: 1 kcal            fontes NomeDoRelógio: NomeDoiPhone
 *    2 kcal                      NomeDoRelógio
 *  A soma fica com o app, só das que vieram da fonte escrita no título. Assim o Atalho não precisa de repetição.
 *  Lista que não fecha com a das fontes não vale: as calorias ficam como estavam, e a tela avisa. */
function somarCalorias(valores, fontes, relogio) {
  if (!fontes && valores.length <= 1) return { total: inteiroRelogio(valores[0]) };
  const numeros = valores.map(v => Number(/^\d+(?:[.,]\d+)?/.exec(v)?.[0].replace(',', '.') ?? NaN));
  if (fontes?.length !== valores.length || numeros.some(Number.isNaN)) return { total: null, nota: ' As calorias vieram incompletas e não foram salvas.' };
  const doRelogio = numeros.filter((_, i) => semAcento(fontes[i]) === relogio);
  return { total: doRelogio.length ? Math.round(doRelogio.reduce((s, v) => s + v, 0)) : null };
}

/** Lê o texto do Atalho. Devolve { data, valores, lido_em, nota } ou { erro }.
    Se o texto trouxer "passos do relógio" e "passos do iPhone", vale o maior: são os mesmos passos, contados 2 vezes. */
function lerTextoRelogio(texto) {
  const campos = {}, porFonte = [], calorias = [];
  let fontes = null, relogio = '', lista = null;   // lista = a que está aberta: as linhas sem título são dela
  for (const linha of String(texto || '').slice(0, 60000).split(/\r?\n/)) {
    const m = /^\s*([^:]{3,40}):(.*)$/.exec(linha);
    if (!m) { if (lista && linha.trim()) lista.push(linha.trim()); continue; }
    const nome = semAcento(m[1]), valor = m[2].trim(), fonte = /^fontes? (?:das calorias )?(.+)$/.exec(nome);
    lista = null;
    if (nome === 'data') campos.data = valor;
    else if (nome === 'passos') campos.passos = inteiroRelogio(valor);
    else if (/^passos (?:[dn]o )?(?:relogio|iphone)$/.test(nome)) porFonte.push(inteiroRelogio(valor));
    else if (/^batimento (menor|minimo)$/.test(nome)) campos.bat_menor = inteiroRelogio(valor);
    else if (/^batimento (maior|maximo)$/.test(nome)) campos.bat_maior = inteiroRelogio(valor);
    else if (nome === 'sono') campos.sono_min = lerSono(valor);
    else if (/^calorias( ativas)?$/.test(nome)) lista = calorias;
    else if (fonte) { relogio = fonte[1]; lista = fontes = []; }
    if (lista && valor) lista.push(valor);
  }
  const contados = porFonte.filter(v => v !== null);
  if (contados.length) campos.passos = Math.max(...contados);
  const { total, nota = '' } = somarCalorias(calorias, fontes, relogio);
  campos.calorias = total;
  const t = (campos.data || '').toLowerCase();
  const n = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t), e = n ? null : /(\d{1,2}) de ([a-zç]{3})[a-zç.]* de (\d{4})/.exec(t);
  if (!n && !e) return { erro: 'Este texto não é do Atalho "Dados do relógio".' };
  const data = n ? `${n[3]}-${doisDigitos(n[2])}-${doisDigitos(n[1])}` : `${e[3]}-${doisDigitos(MES_CURTO.indexOf(e[2]) + 1)}-${doisDigitos(e[1])}`;
  if (!diaValido(data) || data < DATA_MINIMA_RELOGIO) return { erro: 'A data do texto não é válida.' };
  if (data > hojeIso()) return { erro: 'A data do texto ainda não chegou.' };
  const valores = soValores(campos), erro = erroRelogio(valores);
  if (erro) return { erro };
  const h = /(\d{1,2}):(\d{2})/.exec(t);
  const quando = h ? new Date(`${data}T${doisDigitos(h[1])}:${h[2]}:00`) : data === hojeIso() ? new Date() : new Date(`${data}T23:59:00`);
  if (Number.isNaN(quando.getTime())) return { erro: 'A hora do texto não é válida.' };
  return { data, valores, lido_em: quando.toISOString(), nota };
}

/** Grava um dia colado. Valor que não veio no texto continua como estava. Devolve a frase para a tela. */
async function gravarDiaColado({ data, valores, lido_em }) {
  // A cópia do aparelho pode estar velha: confere no banco antes, para não repetir o dia.
  const { data: linhas, error } = await sb.from('relogio').select('*').eq('data', data);
  if (error) throw error;
  const ja = relogioPorDia(linhas).get(data);
  if (!ja) {
    const { error: e2 } = await sb.from('relogio').insert({ data, ...valores, origem: 'atalho', lido_em });
    if (e2) throw e2;
    return `Salvo: ${diaMes(data)}, ${resumoDia(valores)}.`;
  }
  if (ja.origem === 'manual' && !confirm(`Você corrigiu ${dataBr(data)} à mão. Trocar pelos dados colados?`)) return 'Nada mudou.';
  if (ja.origem !== 'manual' && Date.parse(ja.lido_em) > Date.parse(lido_em)) return `Nada mudou: o app já tem dados mais novos de ${diaMes(data)}. Execute o Atalho de novo.`;
  const novo = soValores(ja);
  for (const k of VALORES_RELOGIO) if (valores[k] != null) novo[k] = valores[k];
  const erro = erroRelogio(novo);
  if (erro) return `Nada mudou. ${erro}`;
  const { error: e3 } = await sb.from('relogio').update({ ...novo, origem: 'atalho', lido_em }).eq('id', ja.id);
  if (e3) throw e3;
  return `Atualizado: ${diaMes(data)}, ${resumoDia(novo)}.`;
}

/** Botão "Colar dados do relógio". Se o aparelho não deixar ler a área de transferência, abre um campo de texto. */
function colarRelogio(aoMudar) {
  const aviso = el('p', { class: 'suave sem-margem r-aviso', role: 'status' });
  const campo = el('textarea', { id: 'r-texto', rows: 5, maxlength: 60000, placeholder: 'data: …\npassos: …\nbatimento menor: …\nbatimento maior: …\nsono: …\ncalorias: …' });
  const caixa = el('div', { class: 'r-caixa', hidden: true },
    el('div', { class: 'campo' }, el('label', { for: 'r-texto', text: 'Cole aqui o texto do Atalho' }), campo),
    el('button', { type: 'button', class: 'botao', onclick: () => salvar(campo.value) }, 'Salvar dados'));
  const botao = el('button', { type: 'button', class: 'botao principal largo', onclick: colar }, 'Colar dados do relógio');
  const dizer = (texto, erro) => { aviso.textContent = texto; aviso.classList.toggle('erro', !!erro); };

  async function colar() {
    if (precisaInternet()) return;
    let texto = null;
    try { texto = await navigator.clipboard.readText(); } catch { /* sem permissão ou sem suporte */ }
    if (texto === null) { caixa.hidden = false; dizer('Toque no campo, cole o texto e salve.'); campo.focus(); return; }
    await salvar(texto);
  }
  async function salvar(texto) {
    if (precisaInternet()) return;
    const lido = lerTextoRelogio(texto);
    if (lido.erro) { caixa.hidden = false; dizer(`${lido.erro} Execute o Atalho "Dados do relógio" e tente de novo.`, true); return; }
    botao.disabled = true; dizer('Salvando…');
    try {
      const frase = await comLimite(gravarDiaColado(lido), 20000);
      await recarregar();
      campo.value = ''; caixa.hidden = true;
      dizer(frase + lido.nota);
      aoMudar();
    } catch (e) { dizer(erroAmigavel(e), true); }
    botao.disabled = false;
  }
  return el('div', { class: 'r-colar' }, botao, aviso, caixa);
}

// ----- Arquivo exportado pelo app Saúde -------------------------------

/** Confere o tamanho e o código de verificação do ZIP (CRC-32) enquanto o arquivo passa. Estragado ou cortado, dá erro. */
function conferirZip(crcCerto, totalCerto) {
  const tabela = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  let crc = -1, bytes = 0;
  return new TransformStream({
    transform(pedaco, saida) {
      for (let i = 0; i < pedaco.length; i++) crc = tabela[(crc ^ pedaco[i]) & 255] ^ (crc >>> 8);
      bytes += pedaco.length;
      saida.enqueue(pedaco);
    },
    flush() { if (bytes !== totalCerto || ((crc ^ -1) >>> 0) !== crcCerto) throw new Error('formato'); }
  });
}
/** Abre o XML principal de dentro do ZIP, sem descompactar tudo na memória. */
async function abrirExportacaoSaude(arquivo) {
  if (/\.xml$/i.test(arquivo.name)) return { fluxo: arquivo.stream(), total: arquivo.size };
  if (typeof DecompressionStream === 'undefined') throw new Error('navegador');
  const ler = async (de, ate) => new DataView(await arquivo.slice(de, ate).arrayBuffer());
  const rabo = await ler(Math.max(0, arquivo.size - 65557), arquivo.size);
  let fim = rabo.byteLength - 22;
  while (fim >= 0 && rabo.getUint32(fim, true) !== 0x06054b50) fim--;   // "fim do índice" do ZIP
  if (fim < 0) throw new Error('formato');
  const inicioIndice = rabo.getUint32(fim + 16, true);
  const indice = await ler(inicioIndice, inicioIndice + rabo.getUint32(fim + 12, true));
  let achado = null;
  for (let p = 0; p + 46 <= indice.byteLength && indice.getUint32(p, true) === 0x02014b50;) {
    const tamNome = indice.getUint16(p + 28, true);
    const nome = new TextDecoder().decode(new Uint8Array(indice.buffer, p + 46, tamNome));
    const item = { metodo: indice.getUint16(p + 10, true), crc: indice.getUint32(p + 16, true), comprimido: indice.getUint32(p + 20, true), total: indice.getUint32(p + 24, true), onde: indice.getUint32(p + 42, true) };
    if (/\.xml$/i.test(nome) && !/_cda\.xml$/i.test(nome) && (!achado || item.total > achado.total)) achado = item;
    p += 46 + tamNome + indice.getUint16(p + 30, true) + indice.getUint16(p + 32, true);
  }
  if (!achado || (achado.metodo !== 8 && achado.metodo !== 0)) throw new Error('formato');
  const cab = await ler(achado.onde, achado.onde + 30);
  const inicio = achado.onde + 30 + cab.getUint16(26, true) + cab.getUint16(28, true);
  const bruto = arquivo.slice(inicio, inicio + achado.comprimido).stream();
  const aberto = achado.metodo === 8 ? bruto.pipeThrough(new DecompressionStream('deflate-raw')) : bruto;
  return { fluxo: aberto.pipeThrough(conferirZip(achado.crc, achado.total)), total: achado.total };
}

/** Resume o arquivo por dia. "avisar" recebe a porcentagem lida. */
async function lerExportacaoSaude(arquivo, desde, avisar) {
  const { fluxo, total } = await abrirExportacaoSaude(arquivo);
  const leitor = fluxo.pipeThrough(new TextDecoderStream()).getReader();
  const registro = /<Record type="HK(?:QuantityTypeIdentifier(StepCount|HeartRate|ActiveEnergyBurned)|CategoryTypeIdentifier(SleepAnalysis))"[^>]*>/g;
  const atributo = (s, nome) => { const i = s.indexOf(` ${nome}="`); if (i < 0) return ''; const j = i + nome.length + 3; return s.slice(j, s.indexOf('"', j)); };
  // As horas do arquivo já são as do lugar onde ele estava: a conta usa o relógio de parede, sem fuso.
  const minutos = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16), +s.slice(17, 19)) / 60000;
  const corte = somarDias(desde, -1);   // a noite começa na véspera
  const passos = new Map(), calorias = new Map(), batimentos = new Map(), sonos = [];
  const fonteDe = (linha) => (/(?:name|model):iPhone/.test(atributo(linha, 'device')) ? 'iPhone' : atributo(linha, 'sourceName') || 'outra');
  const somar = (mapa, dia, fonte, v) => { if (!mapa.has(dia)) mapa.set(dia, new Map()); mapa.get(dia).set(fonte, (mapa.get(dia).get(fonte) || 0) + v); };
  let resto = '', lidos = 0, porcento = -1, exportado = '', final = '';

  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    const texto = resto + value;
    lidos += value.length;
    final = (final + value).slice(-200);
    if (!exportado) exportado = /<ExportDate value="([^"]+)"/.exec(texto)?.[1] || '';
    if (!exportado && lidos > 2000000) { leitor.cancel().catch(() => {}); throw new Error('formato'); }
    for (const m of texto.matchAll(registro)) {
      const linha = m[0], ini = atributo(linha, 'startDate'), dia = ini.slice(0, 10);
      if (dia < corte) continue;
      if (m[1] === 'StepCount') {
        const v = Number(atributo(linha, 'value'));
        if (Number.isFinite(v)) somar(passos, dia, fonteDe(linha), v);
      } else if (m[1] === 'ActiveEnergyBurned') {
        // Só as do relógio: o iPhone também estima, mas sem os batimentos. O arquivo pode vir em kJ (1 kcal = 4,184 kJ).
        const v = Number(atributo(linha, 'value')) / (/^kj$/i.test(atributo(linha, 'unit')) ? 4.184 : 1), fonte = fonteDe(linha);
        if (Number.isFinite(v) && fonte !== 'iPhone') somar(calorias, dia, fonte, v);
      } else if (m[1] === 'HeartRate') {
        const v = Math.round(Number(atributo(linha, 'value'))), b = batimentos.get(dia);
        if (!(v >= LIMITES_RELOGIO.bat_menor[0] && v <= LIMITES_RELOGIO.bat_maior[1])) continue;
        if (!b) batimentos.set(dia, [v, v]); else { b[0] = Math.min(b[0], v); b[1] = Math.max(b[1], v); }
      } else if (atributo(linha, 'value').includes('Asleep')) sonos.push([minutos(ini), minutos(atributo(linha, 'endDate'))]);
    }
    const aberto = texto.lastIndexOf('<');   // etiqueta cortada no fim do pedaço: fica para o próximo
    resto = aberto >= 0 && texto.indexOf('>', aberto) < 0 ? texto.slice(aberto) : '';
    const agora = Math.min(99, Math.floor(100 * lidos / total));
    if (agora !== porcento) { porcento = agora; avisar(agora); }
  }
  // XML cortado acaba antes sem dar erro: só vale se chegou ao fim, para não gravar dias pela metade.
  if (!exportado || !/<\/HealthData>\s*$/.test(final)) throw new Error('formato');

  // Sono da noite: trechos com até 1 h entre eles formam um bloco. Só valem os blocos que começam
  // entre 18h e 6h, para cochilo ou relógio fora do pulso de dia não entrar. A noite conta no dia em que acordou.
  const noites = new Map(), blocos = [];
  for (const [i, f] of sonos.filter(([i, f]) => f > i).sort((x, y) => x[0] - y[0])) {
    const b = blocos.at(-1);
    if (b && i - b.fim <= 60) { b.dormidos += Math.max(0, f - Math.max(i, b.fim)); b.fim = Math.max(b.fim, f); }
    else blocos.push({ ini: i, fim: f, dormidos: f - i });
  }
  for (const b of blocos) {
    const inicio = new Date(b.ini * 60000), hora = inicio.getUTCHours();
    if (hora >= 6 && hora < 18) continue;
    const dia = somarDias(inicio.toISOString().slice(0, 10), hora >= 18 ? 1 : 0);
    noites.set(dia, (noites.get(dia) || 0) + b.dormidos);
  }

  // Passos: o relógio e o iPhone contam os mesmos passos, por isso nunca se somam. Vale a fonte que contou mais:
  // quase sempre o relógio; o iPhone, quando o relógio ficou sem bateria ou fora do pulso.
  // Calorias: com dois relógios no mesmo dia, também vale o que contou mais.
  const dias = [], hoje = hojeIso();
  for (const data of [...new Set([...passos.keys(), ...batimentos.keys(), ...noites.keys(), ...calorias.keys()])].sort()) {
    if (data < desde || data > hoje || !diaValido(data)) continue;
    const maiorFonte = (mapa) => (mapa.has(data) ? Math.round(Math.max(...mapa.get(data).values())) : null), sono = Math.round(noites.get(data) || 0);
    const d = { data, passos: maiorFonte(passos), sono_min: sono >= 1 ? sono : null,
      bat_menor: batimentos.get(data)?.[0] ?? null, bat_maior: batimentos.get(data)?.[1] ?? null, calorias: maiorFonte(calorias) };
    if (!erroRelogio(d)) dias.push(d);
  }
  return { dias, exportado_em: new Date(exportado.replace(/^(\S+) (\S+) ([+-]\d{2})(\d{2})$/, '$1T$2$3:$4')).toISOString() };
}

/** Junta o dia do arquivo com o do app. Os passos, as calorias e a faixa de batimentos de um dia só crescem: número menor
 *  no arquivo quer dizer arquivo incompleto, e vale o do app. O sono do arquivo, quando existe, substitui. */
function juntarDia(d, ja) {
  const escolher = (k, conta) => d[k] == null ? ja[k] ?? null : ja[k] == null ? d[k] : conta(d[k], ja[k]);
  return { data: d.data, passos: escolher('passos', Math.max), sono_min: d.sono_min ?? ja.sono_min ?? null,
    bat_menor: escolher('bat_menor', Math.min), bat_maior: escolher('bat_maior', Math.max), calorias: escolher('calorias', Math.max) };
}

/** Compara o arquivo com o banco: o que é novo, o que muda e o que fica como está. "guardados" = dias em que o app tem mais que o arquivo. */
function planejarImportacao(dias, exportadoEm, atuais) {
  const p = { inserir: [], atualizar: [], iguais: 0, manuais: 0, maisNovos: 0, guardados: 0 }, porDia = relogioPorDia(atuais);
  for (const d of dias) {
    const ja = porDia.get(d.data);
    if (!ja) p.inserir.push(d);
    else if (ja.origem === 'manual') p.manuais++;
    else if (mesmosValores(d, ja)) p.iguais++;
    else if (Date.parse(ja.lido_em) > Date.parse(exportadoEm)) p.maisNovos++;
    else {
      const junto = juntarDia(d, ja);
      if (!mesmosValores(junto, d)) p.guardados++;
      if (mesmosValores(junto, ja)) p.iguais++; else p.atualizar.push({ ...junto, id: ja.id });
    }
  }
  return p;
}

function cartaoImportarRelogio(aoMudar) {
  const campoArquivo = el('input', { id: 'r-arquivo', type: 'file', accept: '.zip,.xml,application/zip,text/xml' });
  const campoDesde = el('input', { id: 'r-desde', type: 'date', min: DATA_MINIMA_RELOGIO, max: hojeIso(), value: somarDias(hojeIso(), -30) });
  const situacao = el('p', { class: 'suave sem-margem', role: 'status' }), resultado = el('div');
  const botaoLer = el('button', { type: 'button', class: 'botao', onclick: ler }, 'Ler arquivo');
  const dizer = (texto, erro) => { situacao.textContent = texto; situacao.classList.toggle('erro', !!erro); };

  async function ler() {
    const arquivo = campoArquivo.files[0], desde = campoDesde.value;
    if (!arquivo) return dizer('Escolha o arquivo exportado pelo app Saúde.', true);
    if (!diaValido(desde) || desde < DATA_MINIMA_RELOGIO || desde > hojeIso()) return dizer('Escolha uma data válida em "A partir de".', true);
    if (precisaInternet()) return;
    botaoLer.disabled = true; resultado.replaceChildren(); dizer('Lendo o arquivo…');
    try {
      const { dias, exportado_em } = await lerExportacaoSaude(arquivo, desde, (p) => dizer(`Lendo o arquivo: ${p}%`));
      if (!dias.length) dizer(`Nenhum dado a partir de ${dataBr(desde)}.`);
      else mostrarPlano(planejarImportacao(dias, exportado_em, await comLimite(lerTabelaToda('relogio', 'data'), 20000)), dias, exportado_em);
    } catch (e) {
      const m = String(e?.message || '');
      dizer(m === 'navegador' ? 'Este navegador não abre o arquivo. Use o Chrome do notebook.'
        : m === 'formato' || e instanceof TypeError || e instanceof RangeError ? 'Este arquivo não é a exportação do app Saúde, ou está incompleto.' : erroAmigavel(e), true);
    }
    botaoLer.disabled = false;
  }
  function mostrarPlano(p, dias, exportadoEm) {
    const com = (k) => dias.filter(d => d[k] != null).length, mudam = p.inserir.length + p.atualizar.length;
    dizer(`Arquivo de ${dataBr(new Date(exportadoEm).toLocaleDateString('sv-SE'))}: ${plural(dias.length, 'dia', 'dias')}, de ${dataBr(dias[0].data)} a ${dataBr(dias.at(-1).data)}. ` +
      `Com passos: ${com('passos')}. Com sono: ${com('sono_min')}. Com batimentos: ${com('bat_maior')}. Com calorias: ${com('calorias')}.`);
    const partes = [p.inserir.length ? plural(p.inserir.length, 'dia novo', 'dias novos') : null, p.atualizar.length ? `${p.atualizar.length} a atualizar` : null, p.iguais ? `${p.iguais} já no app` : null,
      p.manuais ? `${plural(p.manuais, 'corrigido', 'corrigidos')} à mão (não muda)` : null, p.maisNovos ? `${p.maisNovos} com dado mais novo no app (não muda)` : null].filter(Boolean).join(', ');
    trocarFilhos(resultado, el('p', { class: 'suave', text: partes[0].toUpperCase() + partes.slice(1) + '.' }),
      p.guardados ? el('p', { class: 'suave', text: `Em ${plural(p.guardados, 'dia', 'dias')}, o app tem mais dados que o arquivo: esses dados ficam como estão.` }) : null,
      mudam ? el('button', { type: 'button', class: 'botao principal', onclick: (ev) => salvar(ev.target, p, exportadoEm) }, `Salvar ${plural(mudam, 'dia', 'dias')}`) : null);
  }
  async function salvar(botao, p, exportadoEm) {
    if (precisaInternet()) return;
    botao.disabled = true; botaoLer.disabled = true; dizer('Salvando…');
    const extra = { origem: 'arquivo', lido_em: exportadoEm };
    try {
      for (let i = 0; i < p.inserir.length; i += 200) {
        const { error } = await comLimite(sb.from('relogio').insert(p.inserir.slice(i, i + 200).map(d => ({ ...d, ...extra }))), 30000);
        if (error) throw error;
      }
      for (const { id, data, ...valores } of p.atualizar) {
        const { error } = await comLimite(sb.from('relogio').update({ ...valores, ...extra }).eq('id', id), 20000);
        if (error) throw error;
      }
      await recarregar();
      resultado.replaceChildren(); campoArquivo.value = '';
      dizer(`${plural(p.inserir.length + p.atualizar.length, 'dia salvo', 'dias salvos')} ✓`);
      aoMudar();
    } catch (e) { resultado.replaceChildren(); dizer(`${erroAmigavel(e)} Leia o arquivo de novo: o que já foi salvo não se repete.`, true); }
    botaoLer.disabled = false;
  }
  return el('section', { class: 'cartao' }, el('h2', { text: 'Importar do app Saúde' }),
    el('p', { class: 'suave', text: 'No iPhone: app Saúde > sua foto > Exportar Todos os Dados de Saúde. Escolha aqui o arquivo ZIP. Ele é lido neste aparelho; só o resumo de cada dia vai para o seu banco.' }),
    el('div', { class: 'campo' }, el('label', { for: 'r-arquivo', text: 'Arquivo exportado' }), campoArquivo),
    el('div', { class: 'campo' }, el('label', { for: 'r-desde', text: 'A partir de' }), campoDesde),
    botaoLer, situacao, resultado);
}

// ----- Telas ----------------------------------------------------------

/** O que a aba mostra: o período escolhido, ou os 7 dias que terminam na data escolhida (ou hoje). */
function janelaRelogio() {
  const hoje = hojeIso(), fim = fimRelogio || hoje, ini = iniRelogio || somarDias(fim, -6);
  return { ini, fim, hoje, periodo: !!iniRelogio, n: Math.round((Date.parse(fim) - Date.parse(ini)) / 86400000) + 1 };
}
const diasDaJanela = (j) => Array.from({ length: j.n }, (_, i) => somarDias(j.ini, i));

/** Média só dos dias com dado. Os passos e as calorias de hoje ficam de fora, porque o dia não acabou; a noite de hoje, não. */
function mediaRelogio(lista, ehSono) {
  const contam = lista.filter(x => x.v != null && (ehSono || x.data !== hojeIso()));
  return { n: contam.length, valor: contam.length ? Math.round(contam.reduce((s, x) => s + x.v, 0) / contam.length) : null };
}

const faixaTexto = (d) => (d.bat_menor != null || d.bat_maior != null ? `${d.bat_menor ?? '?'} a ${d.bat_maior ?? '?'}` : null);
/** O menor e o maior batimento de vários dias. */
function faixaBatimentos(lista) {
  const valores = (k) => lista.map(x => x[k]).filter(v => v != null), menores = valores('bat_menor'), maiores = valores('bat_maior');
  return { bat_menor: menores.length ? Math.min(...menores) : null, bat_maior: maiores.length ? Math.max(...maiores) : null };
}

/** 4 quadros, numa linha só, e o botão de colar. No Início, cada quadro abre a parte dele na aba. No Início e na aba: o último dia com dado; com busca, a data escolhida ou o resumo do período. */
function cartaoRelogio(noInicio) {
  const j = janelaRelogio(), periodo = !noInicio && j.periodo, escolhido = noInicio || periodo ? '' : fimRelogio;
  const quando = el('span', { class: 'suave' }), area = el('div');
  function doPeriodo(dias) {
    const lista = diasDaJanela(j).map(data => ({ data, ...dias.get(data) })), media = (k) => mediaRelogio(lista.map(x => ({ data: x.data, v: x[k] })), k === 'sono_min').valor;
    return { passos: media('passos'), sono_min: media('sono_min'), ...faixaBatimentos(lista), calorias: media('calorias') };
  }
  function desenhar() {
    const dias = relogioPorDia(), d = periodo ? doPeriodo(dias) : escolhido ? dias.get(escolhido) || {} : [...dias.values()].sort((x, y) => (x.data < y.data ? 1 : -1))[0];
    quando.textContent = periodo ? plural(j.n, 'dia', 'dias') : escolhido ? new Date(escolhido + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' })
      : !d ? '' : (d.data === hojeIso() ? 'Hoje' : dataBr(d.data)) + (d.origem === 'atalho' ? `, às ${horaBr(d.lido_em)}` : '');
    const quadro = (nome, valor) => el(noInicio ? 'a' : 'div', noInicio ? { href: `#/relogio/${nome.toLowerCase()}` } : {}, el('small', { text: nome }), el('b', { text: valor ?? 'n/d' }));
    trocarFilhos(area, d ? el('div', { class: 'resumo' }, quadro('Passos', d.passos != null ? milhar(d.passos) : null),
      quadro('Sono', d.sono_min != null ? horasTexto(d.sono_min) : null),
      quadro('Batimentos', faixaTexto(d)),
      quadro('Calorias', d.calorias != null ? milhar(d.calorias) : null))
      : el('p', { class: 'suave', text: 'Nenhum dado ainda. No iPhone, execute o Atalho "Dados do relógio" e toque no botão abaixo.' }),
      periodo ? el('p', { class: 'suave r-legenda', text: 'Passos e calorias: média por dia. Sono: média por noite. Batimentos: o menor e o maior do período.' }) : null);
  }
  desenhar();
  const titulo = noInicio ? 'Relógio' : periodo ? `${dataBr(j.ini)} a ${dataBr(j.fim)}` : escolhido ? dataBr(escolhido) : 'Último dia';
  const cartao = el('section', { class: 'cartao relogio' }, el('div', { class: 'titulo-linha' }, el('h2', { text: titulo }), quando), area,
    escolhido || periodo ? null : colarRelogio(() => { desenhar(); cartao.dispatchEvent(new Event('mudou')); }),
    noInicio ? el('p', { class: 'sem-margem' }, el('a', { href: '#/relogio' }, 'Ver os dias')) : null);
  return cartao;
}

/** Busca por uma data ou por um período. Vale para o quadro de cima, os 4 gráficos e a tabela. */
function buscaRelogio(aoMudar) {
  const campoData = (id) => el('input', { id, type: 'date', min: DATA_MINIMA_RELOGIO, max: hojeIso() });
  const cDia = campoData('r-busca'), cDe = campoData('r-de'), cAte = campoData('r-ate');
  const aviso = el('p', { class: 'suave sem-margem', role: 'status' });
  const modo = (texto, fazer) => el('button', { type: 'button', class: 'filtro', onclick: fazer }, texto);
  const umaData = modo('Uma data', () => ir(fimRelogio || hojeIso()));
  const periodo = modo('Período', () => { const fim = fimRelogio || hojeIso(); if (!iniRelogio) ir(fim, somarDias(fim, -29)); });   // começa com 30 dias
  const botao = (fazer) => el('button', { type: 'button', class: 'botao pequeno', onclick: fazer });
  const antes = botao(() => andar(-1)), hoje = botao(() => andar(0)), depois = botao(() => andar(1));
  hoje.textContent = 'Hoje'; hoje.setAttribute('aria-label', 'Voltar para hoje');

  function ir(fim, ini = '') {
    fimRelogio = fim >= hojeIso() ? '' : fim;
    iniRelogio = ini && ini < DATA_MINIMA_RELOGIO ? DATA_MINIMA_RELOGIO : ini;
    aoMudar();
  }
  /** -1 = volta, 1 = avança, 0 = termina hoje. O período anda pelo tamanho dele e nunca passa de hoje. */
  function andar(lado) {
    const j = janelaRelogio(), novo = lado ? somarDias(j.fim, lado * j.n) : j.hoje, fim = novo > j.hoje ? j.hoje : novo;
    ir(fim, j.periodo ? somarDias(fim, 1 - j.n) : '');
  }
  // No notebook, a data muda a cada tecla: ano pela metade só avisa, sem mudar a tela nem tirar o cursor do campo.
  const vale = (v) => diaValido(v) && v >= DATA_MINIMA_RELOGIO && v <= hojeIso(), limites = `entre ${dataBr(DATA_MINIMA_RELOGIO)} e hoje.`;
  cDia.addEventListener('change', () => {
    if (cDia.value && !vale(cDia.value)) aviso.textContent = `Escolha um dia ${limites}`;
    else ir(cDia.value || hojeIso());
  });
  for (const c of [cDe, cAte]) c.addEventListener('change', () => {
    if (!vale(cDe.value) || !vale(cAte.value)) aviso.textContent = `Escolha as duas datas, ${limites}`;
    else if (cDe.value > cAte.value) aviso.textContent = 'A data "De" está depois da data "Até". Acerte a outra data.';
    else ir(cAte.value, cDe.value);
  });
  const linha = (c, texto) => el('div', { class: 'campo' }, el('label', { for: c.id, text: texto }), c);
  const blocoDia = linha(cDia, 'Data'), blocoPeriodo = el('div', { class: 'r-periodo' }, linha(cDe, 'De'), linha(cAte, 'Até'));
  const cartao = el('section', { class: 'cartao r-busca' }, el('div', { class: 'titulo-linha' }, el('h2', { text: 'Buscar' }),
    el('div', { class: 'filtros', role: 'group', 'aria-label': 'Buscar por' }, umaData, periodo)),
    blocoDia, blocoPeriodo, el('div', { class: 'acoes topo-0' }, antes, hoje, depois), aviso);
  const por = (c, valor) => { if (c.value !== valor) c.value = valor; };
  function atualizar(dias, j) {
    const primeiro = [...dias.keys()].sort()[0];
    cartao.hidden = !dias.size;
    blocoDia.hidden = j.periodo; blocoPeriodo.hidden = !j.periodo;
    umaData.setAttribute('aria-pressed', String(!j.periodo)); periodo.setAttribute('aria-pressed', String(j.periodo));
    por(cDia, j.fim); por(cDe, j.ini); por(cAte, j.fim);
    antes.textContent = j.periodo ? '← Anterior' : '← 7 dias'; antes.setAttribute('aria-label', j.periodo ? 'Período anterior' : '7 dias antes');
    depois.textContent = j.periodo ? 'Próximo →' : '7 dias →'; depois.setAttribute('aria-label', j.periodo ? 'Próximo período' : '7 dias depois');
    hoje.disabled = depois.disabled = !fimRelogio;
    antes.disabled = !primeiro || j.ini <= primeiro;
    aviso.textContent = `Mostrando de ${dataBr(j.ini)} a ${dataBr(j.fim)}${j.periodo ? ` (${plural(j.n, 'dia', 'dias')})` : ''}.` +
      (primeiro && j.fim < primeiro ? ` O primeiro dia com dados é ${dataBr(primeiro)}.` : '');
  }
  return { cartao, atualizar };
}

/** Uma coluna por dia até 31 dias. Período maior vira média por semana (segunda a domingo), mês ou ano, para caber na tela.
    Batimentos não têm média: a coluna vai do menor ao maior do dia ou do grupo. */
function colunasRelogio(lista, chave) {
  const por = lista.length <= 31 ? 'dia' : lista.length <= 190 ? 'semana' : lista.length <= 1100 ? 'mês' : 'ano', grupos = new Map();
  for (const x of lista) {
    const chave = por === 'dia' ? x.data : por === 'semana' ? segundaDaSemana(x.data) : x.data.slice(0, por === 'mês' ? 7 : 4);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(x);
  }
  return { por, colunas: [...grupos.values()].map(g => {
    const comDado = g.filter(x => x.v != null), ini = g[0].data, fim = g.at(-1).data;
    if (chave === 'batimentos') {
      const f = faixaBatimentos(g), pontas = [f.bat_menor, f.bat_maior].filter(v => v != null);
      return { ini, fim, v: pontas.length ? Math.max(...pontas) : null, de: pontas.length ? Math.min(...pontas) : null, texto: faixaTexto(f), n: comDado.length };
    }
    const m = mediaRelogio(g, chave === 'sono_min');   // grupo que só tem hoje: vale o parcial de hoje
    return { ini, fim, v: por === 'dia' ? g[0].v : m.valor ?? comDado[0]?.v ?? null, n: m.n || comDado.length };
  }) };
}

/** Até 7 dias: cada coluna mostra o valor e abre o dia. Mais que isso: só o maior valor escrito (em Batimentos, também o menor); tocar na coluna mostra o dela. */
function graficoRelogio(titulo, chave, formato, dias, j) {
  const NS = 'http://www.w3.org/2000/svg', L = 320, base = 104, alto = 78, ehSono = chave === 'sono_min', ehFaixa = chave === 'batimentos', poucos = j.n <= 7, A = poucos ? 140 : 124;
  const svg = (tag, attrs, texto) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const lista = diasDaJanela(j).map(data => {
    const d = dias.get(data);
    return ehFaixa ? { data, bat_menor: d?.bat_menor ?? null, bat_maior: d?.bat_maior ?? null, v: d?.bat_maior ?? d?.bat_menor ?? null } : { data, v: d?.[chave] ?? null };
  });
  const { por, colunas } = colunasRelogio(lista, chave), passo = L / colunas.length, meia = Math.min(12, passo * 0.36);
  const maior = Math.max(1, ...colunas.map(c => c.v || 0)), pico = colunas.findIndex(c => c.v === maior), pular = Math.ceil(colunas.length / 6);
  // Batimentos: o chão do desenho é o menor do período, não o zero, e sobra um espaço embaixo para o número.
  const menor = ehFaixa ? Math.min(maior, ...colunas.filter(c => c.de != null).map(c => c.de)) : 0, vale = colunas.findIndex(c => c.de === menor), chao = base - 16;
  const altura = (v) => chao - (maior > menor ? (v - menor) / (maior - menor) : 0.5) * (alto - 16);
  const desenho = svg('svg', { viewBox: `0 0 ${L} ${A}`, role: 'group', 'aria-label': `${titulo}, de ${dataBr(j.ini)} a ${dataBr(j.fim)}`, class: 'r-grafico' });
  const detalhe = poucos || !lista.some(x => x.v != null) ? null : el('p', { class: 'suave r-detalhe', role: 'status', text: 'Toque numa coluna para ver o valor.' });
  desenho.append(svg('line', { x1: 0, x2: L, y1: base, y2: base, class: 'r-base' }));
  colunas.forEach(({ ini, fim, v, de, texto, n }, i) => {
    const meio = passo * i + passo / 2, dt = new Date(ini + 'T12:00:00'), semana = (t) => dt.toLocaleDateString('pt-BR', { weekday: t });
    const nome = (por === 'dia' ? `${semana('long')}, ${poucos ? diaMes(ini) : dataBr(ini)}: ` : `${dataBr(ini)} a ${dataBr(fim)}: `) +
      (v == null ? 'sem dado' : ehFaixa ? texto + (por === 'dia' ? '' : `, ${plural(n, 'dia', 'dias')} com dado`) : por === 'dia' ? formato(v) : `média de ${formato(v)}, ${ehSono ? plural(n, 'noite', 'noites') : plural(n, 'dia', 'dias')} com dado`);
    const coluna = poucos ? svg('a', { href: `#/relogio/${ini}`, 'aria-label': nome }) : svg('g', { role: 'img', 'aria-label': nome, class: 'r-toque' });
    coluna.append(svg('title', {}, nome), svg('rect', { x: passo * i, y: 0, width: passo, height: A, class: 'r-alvo' }));
    if (v != null && ehFaixa) {
      const y = altura(v), h = Math.max(3, altura(de) - y), x = Math.min(L - 10, Math.max(10, meio));
      coluna.append(svg('rect', { x: meio - meia, y, width: 2 * meia, height: h, rx: Math.min(4, h / 2, meia), class: 'r-coluna' }));
      if (poucos || i === pico) coluna.append(svg('text', { x, y: y - 5, class: 'r-valor' }, formato(v)));
      if (de < v && (poucos || i === vale)) coluna.append(svg('text', { x, y: y + h + 12, class: 'r-valor' }, formato(de)));
    } else if (v != null) {
      const h = v ? Math.max(3, alto * v / maior) : 0, y = base - h, r = Math.min(4, h, meia), e = meio - meia, d = meio + meia;
      if (h) coluna.append(svg('path', { d: `M${e} ${base}V${y + r}Q${e} ${y} ${e + r} ${y}H${d - r}Q${d} ${y} ${d} ${y + r}V${base}Z`, class: 'r-coluna' }));
      if (poucos || i === pico) coluna.append(svg('text', { x: Math.min(L - 20, Math.max(20, meio)), y: y - 5, class: 'r-valor' }, formato(v)));
    }
    if (poucos) coluna.append(svg('text', { x: meio, y: base + 15, class: ini === j.fim && !j.periodo ? 'r-dia hoje' : 'r-dia' }, ini === j.hoje ? 'hoje' : semana('short').replace('.', '')),
      svg('text', { x: meio, y: base + 29, class: 'r-dia' }, diaMes(ini)));
    else {
      if (i % pular === Math.floor(pular / 2)) coluna.append(svg('text', { x: meio, y: base + 15, class: 'r-dia' },
        por === 'mês' ? `${MES_CURTO[+ini.slice(5, 7) - 1]}/${ini.slice(2, 4)}` : por === 'ano' ? ini.slice(0, 4) : diaMes(ini)));
      coluna.addEventListener('click', () => {
        desenho.querySelector('.r-escolhida')?.classList.remove('r-escolhida');
        coluna.classList.add('r-escolhida');
        if (detalhe) detalhe.textContent = nome[0].toUpperCase() + nome.slice(1) + '.';
      });
    }
    desenho.append(coluna);
  });
  const m = mediaRelogio(lista, ehSono), comDado = lista.filter(x => x.v != null), comHoje = j.fim === j.hoje;
  /** "Menor: 49, em 30/12/2026." Se empatar, o primeiro dia, o mesmo que leva o número no desenho. */
  const extremo = (nome, k, ganha) => { const x = lista.reduce((a, b) => (b[k] != null && (!a || ganha(b[k], a[k])) ? b : a), null); return x ? `${nome}: ${formato(x[k])}, em ${dataBr(x.data)}.` : ''; };
  const topo = poucos ? null : comDado.reduce((a, x) => (!a || x.v > a.v ? x : a), null);
  const frase = ehFaixa && comDado.length ? [extremo('Menor', 'bat_menor', (a, b) => a < b), extremo('Maior', 'bat_maior', (a, b) => a > b)].filter(Boolean).join(' ')
    : m.n && !ehFaixa ? `Média de ${ehSono ? plural(m.n, 'noite', 'noites') : plural(m.n, 'dia', 'dias')} com dado${comHoje && !ehSono ? ', sem contar hoje' : ''}: ${formato(m.valor)}.` + (topo ? ` Maior: ${formato(topo.v)}, em ${dataBr(topo.data)}.` : '')
    : comDado.length ? 'Ainda sem dados para a média.' : j.n === 1 ? 'Sem dados neste dia.' : `Sem dados nestes ${j.n} dias.`;
  const legenda = ehFaixa ? (por === 'dia' ? 'menor e maior do dia' : `menor e maior por ${por}`)
    : [por === 'dia' ? '' : `média por ${por}`, chave === 'calorias' ? 'kcal' : ''].filter(Boolean).join(', ');
  return el('section', { class: 'cartao', id: 'relogio-' + titulo.toLowerCase() }, el('div', { class: 'titulo-linha' }, el('h2', { text: titulo }), legenda ? el('span', { class: 'suave', text: legenda }) : null),
    desenho, detalhe, el('p', { class: 'suave sem-margem', text: frase }));
}

/** Os mesmos dias dos gráficos, do mais novo para o mais velho. Dia sem dado também aparece, para dar para preencher. */
const LINHAS_RELOGIO = 31;
function tabelaRelogio(dias, j) {
  const linha = (data) => {
    const d = dias.get(data);
    return el('tr', {}, el('th', { scope: 'row' }, el('a', { href: `#/relogio/${data}` }, dataBr(data))),
      d ? [el('td', { text: d.passos != null ? milhar(d.passos) : '' }), el('td', { text: d.sono_min != null ? horasTexto(d.sono_min) : '' }),
        el('td', { text: faixaTexto(d) ?? '' }), el('td', { text: d.calorias != null ? milhar(d.calorias) : '' })]
        : el('td', { colspan: 4, class: 'suave', text: 'sem dados' }));
  };
  const todos = diasDaJanela(j).reverse(), corpo = el('tbody', {}, todos.slice(0, LINHAS_RELOGIO).map(linha));
  const mais = todos.length <= LINHAS_RELOGIO ? null : el('button', { type: 'button', class: 'botao r-mais', onclick: () => {
    corpo.append(...todos.slice(LINHAS_RELOGIO).map(linha)); mais.remove();
    corpo.rows[LINHAS_RELOGIO].querySelector('a').focus({ preventScroll: true });
  } }, `Mostrar os ${milhar(todos.length)} dias`);
  return el('section', { class: 'cartao' }, el('h2', { text: 'Dia a dia' }),
    el('table', { class: 'r-tabela' }, el('thead', {}, el('tr', {}, ['Dia', 'Passos', 'Sono', 'Batimentos', 'Calorias'].map(t => el('th', { scope: 'col', text: t })))), corpo),
    mais, el('p', { class: 'suave sem-margem', text: 'Toque num dia para corrigir, preencher ou apagar.' }));
}

/** irPara: 'passos', 'sono', 'batimentos' ou 'calorias', quando a tela é aberta por um dos quadros do Início. */
function telaRelogio(irPara) {
  const quadro = el('div'), area = el('div'), busca = buscaRelogio(refazer);
  function desenhar() {
    const dias = relogioPorDia(), j = janelaRelogio();
    busca.atualizar(dias, j);
    trocarFilhos(area, dias.size ? [graficoRelogio('Passos', 'passos', milhar, dias, j), graficoRelogio('Sono', 'sono_min', horasTexto, dias, j),
      graficoRelogio('Batimentos', 'batimentos', String, dias, j), graficoRelogio('Calorias', 'calorias', milhar, dias, j), tabelaRelogio(dias, j)] : null);
  }
  // Buscar ou importar refaz também o quadro de cima. Colar não refaz, para a frase "Salvo" continuar na tela.
  function refazer() {
    const cartao = cartaoRelogio(false);
    cartao.addEventListener('mudou', desenhar);
    trocarFilhos(quadro, cartao);
    desenhar();
  }
  refazer();
  mostrar(el('h1', { text: 'Relógio' }), quadro, busca.cartao, area, cartaoImportarRelogio(refazer),
    el('section', { class: 'cartao' }, el('h2', { text: 'Como o app conta' }), el('ul', { class: 'r-regras' },
      el('li', { text: 'Passos: os do relógio. Se o iPhone contou mais no dia (relógio sem bateria ou fora do pulso), valem os dele. Nunca somados.' }),
      el('li', { text: 'Pelo Atalho, vale o número que ele copiar.' }),
      el('li', { text: 'Sono: só o da noite, que começa entre 18h e 6h, no dia em que você acordou.' }),
      el('li', { text: 'Batimentos: o menor e o maior do dia.' }),
      el('li', { text: 'Calorias: só as ativas (gastas em movimento), estimadas pelo relógio. As do iPhone não entram.' }),
      el('li', { text: 'Médias: só dos dias com dado, sem os passos e as calorias de hoje, porque o dia não acabou.' })),
      el('p', { class: 'suave sem-margem', text: 'São medidas do relógio e do celular, para ver a tendência. Não servem para diagnóstico.' })));
  if (irPara) document.getElementById('relogio-' + irPara)?.scrollIntoView();   // sem dados, a parte não existe
}

/** Corrigir ou apagar um dia. */
function telaDiaRelogio(data) {
  if (!diaValido(data) || data < DATA_MINIMA_RELOGIO || data > hojeIso()) {
    return mostrar(voltar('#/relogio'), el('p', { class: 'aviso', text: diaValido(data) && data > hojeIso() ? 'Esse dia ainda não chegou.' : 'Data inválida.' }));
  }
  const d = relogioPorDia().get(data);
  const campo = (id, rotulo, valor, dica) => [el('label', { for: id, text: rotulo }), el('input', { id, type: 'text', inputmode: id === 'r-sono' ? 'text' : 'numeric', maxlength: 12, placeholder: dica, value: valor ?? '' })];
  const cPassos = campo('r-passos', 'Passos', d?.passos, 'Ex.: 6500'), cSono = campo('r-sono', 'Sono (horas:minutos)', d?.sono_min != null ? `${Math.floor(d.sono_min / 60)}:${doisDigitos(d.sono_min % 60)}` : '', 'Ex.: 7:30');
  const cMenor = campo('r-menor', 'Batimento menor', d?.bat_menor, 'Ex.: 55'), cMaior = campo('r-maior', 'Batimento maior', d?.bat_maior, 'Ex.: 130');
  const cCalorias = campo('r-calorias', 'Calorias ativas (kcal)', d?.calorias, 'Ex.: 400');
  const botao = el('button', { class: 'botao principal', type: 'submit' }, 'Salvar');
  const form = el('form', { novalidate: true, class: 'cartao' }, [cPassos, cSono, cMenor, cMaior, cCalorias].map(c => el('div', { class: 'campo' }, c)),
    el('div', { class: 'acoes topo-0' }, botao, d ? el('button', { type: 'button', class: 'botao perigo', onclick: apagar }, 'Apagar o dia') : null));
  const origem = { atalho: 'colado do Atalho', arquivo: 'importado do app Saúde', manual: 'corrigido à mão' };

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const valores = { passos: inteiroRelogio(cPassos[1].value), sono_min: lerSono(cSono[1].value), bat_menor: inteiroRelogio(cMenor[1].value), bat_maior: inteiroRelogio(cMaior[1].value), calorias: inteiroRelogio(cCalorias[1].value) };
    const erro = erroRelogio(valores);
    if (erro) return alert(erro);
    if (precisaInternet()) return;
    botao.disabled = true;
    try {
      const linha = { ...valores, origem: 'manual', lido_em: new Date().toISOString() };
      const { error } = await comLimite(d ? sb.from('relogio').update(linha).eq('id', d.id) : sb.from('relogio').insert({ data, ...linha }), 20000);
      if (error) throw error;
      await recarregar();
      location.hash = '#/relogio';
    } catch (e) { alert(erroAmigavel(e)); botao.disabled = false; }
  });
  async function apagar() {
    if (precisaInternet() || !confirm(`Apagar os dados do relógio de ${dataBr(data)}? Não dá para desfazer.`)) return;
    try {
      const { error } = await comLimite(sb.from('relogio').delete().eq('data', data), 20000);
      if (error) throw error;
      await recarregar();
      location.hash = '#/relogio';
    } catch (e) { alert(erroAmigavel(e)); }
  }
  mostrar(voltar('#/relogio', '← Relógio'), el('h1', { text: dataBr(data) }),
    el('p', { class: 'suave', text: d ? `Dado ${origem[d.origem] || 'do relógio'} em ${dataBr(new Date(d.lido_em).toLocaleDateString('sv-SE'))}, às ${horaBr(d.lido_em)}.` : 'Sem dados neste dia. Você pode preencher à mão.' }),
    form);
}

// ---------------------------------------------------------------------
// Evolução da Academia (versão 6, 17/12/2026): gráfico próprio, sem faixas
// de referência (decisão de 17/12), eixo de datas real e até 2 séries
// (cintura do personal e cintura no umbigo, separadas).
// ---------------------------------------------------------------------
const SERIES_ACADEMIA = [['gordura', '% gordura'], ['dobras', 'Soma das dobras'], ['magra', 'Massa magra'], ['musculo', 'Músculo total'], ['peso', 'Peso'], ['cintura', 'Cintura']];
let serieAcademia = 'gordura';

function pontosValidos(lista) {
  return lista.filter(p => p.data && p.valor != null && Number.isFinite(Number(p.valor)) && Number(p.valor) > 0)
    .map(p => ({ data: String(p.data).slice(0, 10), valor: Number(p.valor) }))
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
}

/** Dados de uma série do gráfico, da data mais antiga para a mais recente. */
function dadosSerieAcademia(chave) {
  const avs = avaliacoesDe().map(a => ({ a, r: composicao(a) }));
  const med = estado.dados.medidas || [];
  const daAv = (f) => pontosValidos(avs.map(({ a, r }) => ({ data: a.data, valor: f(a, r) })));
  switch (chave) {
    case 'dobras': return { titulo: 'Soma das 7 dobras', unidade: 'mm', casas: 1, quem: 'avaliação', series: [{ nome: 'Soma', pontos: daAv((a, r) => r.soma) }] };
    case 'magra': return { titulo: 'Massa magra', unidade: 'kg', casas: 1, quem: 'avaliação', series: [{ nome: 'Massa magra', pontos: daAv((a, r) => r.massaMagra) }] };
    case 'musculo': return { titulo: 'Músculo total (estimativa)', unidade: 'kg', casas: 1, quem: 'avaliação', series: [{ nome: 'Músculo total', pontos: daAv((a, r) => r.musculo) }] };
    case 'peso': {
      // Peso: medições do IMC (que já recebem o peso das avaliações) e avaliações sem medição no mesmo dia.
      const datas = new Set(med.map(m => String(m.data).slice(0, 10)));
      const pontos = pontosValidos([...med.map(m => ({ data: m.data, valor: m.peso_kg })),
        ...avs.filter(({ a }) => !datas.has(String(a.data).slice(0, 10))).map(({ a }) => ({ data: a.data, valor: a.peso_kg }))]);
      return { titulo: 'Peso', unidade: 'kg', casas: 1, quem: 'medição', series: [{ nome: 'Peso', pontos }] };
    }
    case 'cintura': return { titulo: 'Cintura', unidade: 'cm', casas: 1, quem: 'medida', series: [
      { nome: 'Cintura do personal', pontos: daAv((a) => a.circunferencias?.cintura) },
      { nome: 'Cintura no umbigo', pontos: pontosValidos(med.map(m => ({ data: m.data, valor: m.cintura_cm }))), tracejada: true }] };
    default: return { titulo: 'Gordura corporal', unidade: '%', casas: 1, quem: 'avaliação', series: [{ nome: 'Gordura', pontos: daAv((a, r) => r.gordura) }] };
  }
}

/** Gráfico de linhas por data (SVG montado no aparelho; sem estilo inline, por causa da CSP). */
function graficoEvolucao(def) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, texto) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const W = 320, H = 165, L = 38, R = 18, T = 20, B = 26;
  const series = def.series.filter(x => x.pontos.length);
  const todos = series.flatMap(x => x.pontos);
  const fmt = (v) => numeroCurto(v, def.casas);
  const dia = (iso) => new Date(iso + 'T12:00:00').getTime();
  const tempos = todos.map(p => dia(p.data)), t0 = Math.min(...tempos), t1 = Math.max(...tempos);
  const vals = todos.map(p => p.valor), mn = Math.min(...vals), mx = Math.max(...vals);
  const folga = (mx - mn) * 0.25 || Math.max(1, mx * 0.08);
  const y0 = Math.max(0, mn - folga), y1 = mx + folga;
  const X = (iso) => t1 === t0 ? (L + W - R) / 2 : L + (W - L - R) * (dia(iso) - t0) / (t1 - t0);
  const Y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const resumo = series.map(x => `${x.nome}: ` + x.pontos.map(p => `${dataBr(p.data)} ${fmt(p.valor)} ${def.unidade}`).join(', ')).join('; ');
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${def.titulo}. ${resumo}` });
  for (const f of [0, 0.5, 1]) {
    const v = y0 + (y1 - y0) * f;
    s.append(svg('line', { x1: L, x2: W - R, y1: Y(v).toFixed(1), y2: Y(v).toFixed(1), class: f ? 'g-grade' : 'g-eixo' }));
    s.append(svg('text', { x: L - 6, y: (Y(v) + 3.5).toFixed(1), 'text-anchor': 'end', class: 'g-rotulo' }, fmt(v)));
  }
  series.forEach((x, si) => {
    const pts = x.pontos;
    if (pts.length > 1) s.append(svg('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.data).toFixed(1)} ${Y(p.valor).toFixed(1)}`).join(' '), class: 'g-linha' + (x.tracejada ? ' b' : '') }));
    pts.forEach((p, i) => {
      const ultimo = i === pts.length - 1;
      s.append(svg('circle', { cx: X(p.data).toFixed(1), cy: Y(p.valor).toFixed(1), r: ultimo ? 4.5 : 3.5, class: 'g-ponto' + (x.tracejada ? ' b' : '') }));
      if (pts.length <= 6 || ultimo) {
        const xi = X(p.data), ancora = xi < L + 20 ? 'start' : xi > W - R - 20 ? 'end' : 'middle';
        // 2ª série: rótulo embaixo do ponto, para não encostar no da 1ª.
        s.append(svg('text', { x: xi.toFixed(1), y: (Y(p.valor) + (si ? 15 : -9)).toFixed(1), 'text-anchor': ancora, class: 'g-valor' }, fmt(p.valor)));
      }
    });
  });
  const datas = [...new Set(todos.map(p => p.data))].sort();
  // Datas no eixo: a mais recente sempre; as outras só se não encostarem na vizinha (cerca de 48 px).
  const mostrarDatas = [];
  for (const d of [...datas].reverse()) {
    if (!mostrarDatas.length || Math.abs(X(mostrarDatas[mostrarDatas.length - 1]) - X(d)) >= 48) mostrarDatas.push(d);
  }
  if (datas.length > 1 && !mostrarDatas.includes(datas[0]) && mostrarDatas.length > 1) mostrarDatas[mostrarDatas.length - 1] = datas[0];
  for (const d of mostrarDatas) {
    const xi = X(d), ancora = datas.length === 1 ? 'middle' : xi < L + 20 ? 'start' : xi > W - R - 20 ? 'end' : 'middle';
    s.append(svg('text', { x: xi.toFixed(1), y: H - 8, 'text-anchor': ancora, class: 'g-rotulo' }, dataBr(d).replace(/\/(\d\d)(\d\d)$/, '/$2')));
  }
  return s;
}

function cartaoEvolucao(proximaAvaliacao) {
  const area = el('div', { class: 'evolucao-area' });
  const botoes = el('div', { class: 'filtros', role: 'group', 'aria-label': 'Escolher a medida do gráfico' });
  const unid = { '%': ' ponto(s)', kg: ' kg', mm: ' mm', cm: ' cm' };
  function desenhar() {
    for (const b of botoes.children) b.setAttribute('aria-pressed', String(b.dataset.serie === serieAcademia));
    const def = dadosSerieAcademia(serieAcademia);
    const comDados = def.series.filter(x => x.pontos.length);
    if (!comDados.length) return area.replaceChildren(el('p', { class: 'suave sem-margem', text: 'Sem dados para esta medida ainda.' }));
    const frases = def.series.map(x => {
      const p = x.pontos, u = p[p.length - 1], a = p[p.length - 2];
      const pre = def.series.length > 1 ? `${x.nome}: ` : '';
      if (!p.length) return `${pre}sem medidas ainda.`;
      const valor = `${numeroCurto(u.valor, def.casas)}${def.unidade === '%' ? '%' : ' ' + def.unidade}`;
      if (!a) return `${pre}${valor} em ${dataBr(u.data)}. A linha aparece com a 2ª ${def.quem}` +
        (def.quem === 'avaliação' && proximaAvaliacao ? `, a partir de ${dataBr(proximaAvaliacao)}.` : '.');
      return `${pre}${valor} em ${dataBr(u.data)} (${variacao(u.valor, a.valor, unid[def.unidade], def.casas)} desde ${dataBr(a.data)}).`;
    });
    area.replaceChildren(
      ...(def.series.length > 1 ? [el('div', { class: 'g-legenda' }, def.series.map(x => el('span', {},
        el('i', { class: 'g-amostra' + (x.tracejada ? ' b' : ''), 'aria-hidden': 'true' }), x.nome)))] : []),
      graficoEvolucao(def),
      ...frases.map(t => el('p', { class: 'suave sem-margem', text: t })));
  }
  for (const [k, nome] of SERIES_ACADEMIA) {
    const b = el('button', { type: 'button', class: 'filtro', 'aria-pressed': 'false' }, nome);
    b.dataset.serie = k;
    b.addEventListener('click', () => { serieAcademia = k; desenhar(); });
    botoes.append(b);
  }
  desenhar();
  return el('section', { class: 'cartao evolucao' }, el('h2', { text: 'Evolução' }), botoes, area);
}

/** Seção 4 do Relatório: resumo da última avaliação do personal e histórico (opção B, 17/12/2026). */
const NOTA_METODO_ACADEMIA = 'Estimativa por dobras cutâneas (7 dobras de Jackson e Pollock, 1978, e fórmula de Siri), medidas pelo personal. Pode diferir cerca de 3 pontos de % de um exame de laboratório (DXA); para acompanhar, vale mais a tendência com o mesmo avaliador.';
function linhasAcademiaRelatorio() {
  return avaliacoesDe().map((a, i, l) => ({ a, r: composicao(a), ant: l[i + 1] || null }));
}
function blocoAcademiaRelatorio() {
  const linhas = linhasAcademiaRelatorio();
  if (!linhas.length) return null;
  const { a, r, ant } = linhas[0], ra = ant ? composicao(ant) : null;
  const v = (atual, antes) => ra && atual != null && antes != null ? el('i', { class: 'variacao', text: ' ' + variacao(atual, antes) }) : null;
  return el('div', { class: 'cartao' },
    el('h3', { text: `Avaliação do personal · ${dataBr(a.data)}` }),
    r.gordura != null ? el('div', { class: 'resumo dois' },
      el('div', {}, el('small', { text: 'Gordura' }), el('b', {}, numeroCurto(r.gordura) + '%', v(r.gordura, ra?.gordura))),
      el('div', {}, el('small', { text: 'Massa magra' }), el('b', {}, numeroCurto(r.massaMagra) + ' kg', v(r.massaMagra, ra?.massaMagra))),
      el('div', {}, el('small', { text: 'Massa gorda' }), el('b', {}, numeroCurto(r.massaGorda) + ' kg', v(r.massaGorda, ra?.massaGorda))),
      el('div', {}, el('small', { text: 'Soma das 7 dobras' }), el('b', {}, numeroCurto(r.soma) + ' mm', v(r.soma, ra?.soma))))
      : el('p', { class: 'suave', text: 'Avaliação sem as 7 dobras completas; o % de gordura não foi calculado.' }),
    el('p', { class: 'suave', text: (ant ? `Variação desde ${dataBr(ant.data)}.` : 'Primeira avaliação; a variação aparece a partir da próxima.') +
      (r.rcq != null ? ` Cintura/quadril ${numeroBr(r.rcq, 2)}.` : '') }),
    el('div', { class: 'tabela-rolagem' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Data', 'Peso (kg)', 'Gordura (%)', 'Massa magra (kg)', 'Soma dobras (mm)'].map((t, i) => el('th', { class: i ? 'num' : null, text: t })))),
      el('tbody', {}, linhas.map(({ a: x, r: rx }) => el('tr', {},
        el('td', { text: dataBr(x.data) }), el('td', { class: 'num', text: numeroCurto(x.peso_kg) }),
        el('td', { class: 'num', text: rx.gordura != null ? numeroCurto(rx.gordura) : '' }),
        el('td', { class: 'num', text: rx.massaMagra != null ? numeroCurto(rx.massaMagra) : '' }),
        el('td', { class: 'num', text: rx.soma != null ? numeroCurto(rx.soma) : '' })))))),
    el('p', { class: 'suave', text: NOTA_METODO_ACADEMIA }));
}

function telaFormularioAvaliacao(idEditar = null) {
  if (estado.semConexao) return mostrar(voltar('#/academia'), el('p', { class: 'aviso', text: 'Sem internet agora. Para registrar a avaliação, conecte-se.' }));
  const lista = avaliacoesDe();
  const existente = idEditar ? lista.find(a => a.id === idEditar) : null;
  if (idEditar && !existente) return mostrar(voltar('#/academia'), el('p', { class: 'aviso', text: 'Avaliação não encontrada.' }));
  const base = existente || null, anterior = lista[0];
  const ultimaMedida = estado.dados.medidas[0];
  // Idade sugerida: a da última avaliação somada aos anos que passaram (dá para corrigir).
  const idadeSugerida = base ? base.idade_anos : anterior ? anterior.idade_anos + Math.floor(diasDesde(anterior.data) / 365.25) : '';

  const entrada = (id, valor, dica, modo = 'decimal') => el('input', { id, type: 'text', inputmode: modo, placeholder: dica, value: valor ?? '' });
  const campoData = el('input', { id: 'a-data', type: 'date', max: hojeIso(), value: base?.data || hojeIso() });
  const campoAvaliador = el('input', { id: 'a-avaliador', type: 'text', maxlength: 120, placeholder: 'Nome do personal', value: base?.avaliador ?? anterior?.avaliador ?? '' });
  const campoIdade = entrada('a-idade', idadeSugerida === '' ? '' : String(idadeSugerida), 'Ex.: 48', 'numeric');
  const campoPeso = entrada('a-peso', base ? numeroCurto(base.peso_kg, 2) : '', 'Ex.: 69');
  const campoObs = el('input', { id: 'a-obs', type: 'text', maxlength: 1000, placeholder: 'Opcional', value: base?.observacoes || '' });
  const circ = Object.fromEntries(CIRCUNFERENCIAS.map(([k]) => [k, entrada('a-c-' + k, base?.circunferencias?.[k] != null ? numeroCurto(base.circunferencias[k], 2) : '', 'cm')]));
  const dob = Object.fromEntries(DOBRAS_TODAS.map(([k]) => {
    const l = leiturasValidas(base?.dobras?.[k]);
    return [k, Array.from({ length: MAX_LEITURAS }, (_, i) => entrada(`a-d-${k}-${i + 1}`, l[i] != null ? numeroCurto(l[i], 2) : '', i ? `${i + 1}ª (opcional)` : '1ª leitura'))];
  }));
  const mediasTexto = Object.fromEntries(DOBRAS_TODAS.map(([k]) => [k, el('small', { class: 'suave' })]));
  // Peso também no IMC (só em avaliação nova; decisão de 17/12/2026).
  const campoNoImc = el('input', { id: 'a-imc', type: 'checkbox', checked: !existente });
  const campoCinturaUmbigo = entrada('a-cintura-umbigo', '', 'Opcional, cm');
  const campoAltura = entrada('a-altura', ultimaMedida ? numeroBr(ultimaMedida.altura_m, 2) : '', 'Ex.: 1,76');
  const previa = el('p', { class: 'previa', role: 'status' });
  const alertaCintura = el('p', { class: 'faixa', role: 'status', id: 'a-alerta-cintura', hidden: true });
  // As duas medidas podem estar certas mesmo assim: a marca fica junto das circunferências e o aviso para de aparecer.
  const campoConferida = el('input', { id: 'a-cintura-conferida', type: 'checkbox', checked: !!base?.circunferencias?.cintura_conferida });
  const caixaConferida = el('label', { class: 'marcar conferida', for: 'a-cintura-conferida', hidden: true }, campoConferida, el('span', { text: 'Conferi: a cintura e o abdômen estão certos' }));

  function lerForm() {
    const circunferencias = {}, dobras = {};
    for (const [k] of CIRCUNFERENCIAS) { const n = lerNumero(circ[k].value); if (n !== null) circunferencias[k] = n; }
    if (campoConferida.checked && avisoCintura(circunferencias)) circunferencias.cintura_conferida = true;
    for (const [k] of DOBRAS_TODAS) { const l = dob[k].map(c => lerNumero(c.value)).filter(n => n !== null); if (l.length) dobras[k] = l; }
    const idade = lerNumero(campoIdade.value);
    return { data: campoData.value, avaliador: campoAvaliador.value.trim() || null, idade_anos: idade, peso_kg: lerNumero(campoPeso.value),
      circunferencias, dobras, observacoes: campoObs.value.trim() || null };
  }
  function calcular() {
    const v = lerForm();
    const alerta = avisoCintura(v.circunferencias);
    alertaCintura.hidden = !alerta; alertaCintura.textContent = alerta || ''; caixaConferida.hidden = !alerta && !v.circunferencias.cintura_conferida;
    for (const [k] of DOBRAS_TODAS) { const md = mediaDobra(v.dobras[k]); mediasTexto[k].textContent = md != null && (v.dobras[k] || []).length > 1 ? `média ${numeroCurto(md)} mm` : ''; }
    const r = composicao(v);
    const faltam = DOBRAS.filter(([k]) => r.medias[k] == null).length;
    previa.textContent = r.gordura != null
      ? `Soma das dobras ${numeroCurto(r.soma)} mm · gordura ${numeroCurto(r.gordura)}% · massa magra ${numeroCurto(r.massaMagra)} kg · massa gorda ${numeroCurto(r.massaGorda)} kg.`
      : faltam ? `Faltam ${faltam} dobra(s) para calcular o % de gordura.` : 'Informe peso e idade para calcular.';
  }
  for (const k of ['cintura', 'abdomen']) circ[k].addEventListener('input', () => { campoConferida.checked = false; });   // número novo: conferir de novo
  for (const c of [campoIdade, campoPeso, ...Object.values(circ), ...Object.values(dob).flat()]) c.addEventListener('input', calcular);
  campoConferida.addEventListener('change', calcular);
  calcular();

  const botao = el('button', { class: 'botao principal', type: 'submit' }, 'Salvar');
  const form = el('form', { novalidate: true },
    el('div', { class: 'linha-campos' },
      el('div', { class: 'campo' }, el('label', { for: 'a-data', text: 'Data da avaliação' }), campoData),
      el('div', { class: 'campo' }, el('label', { for: 'a-avaliador', text: 'Avaliador' }), campoAvaliador)),
    el('div', { class: 'linha-campos' },
      el('div', { class: 'campo' }, el('label', { for: 'a-peso', text: 'Peso (kg)' }), campoPeso),
      el('div', { class: 'campo' }, el('label', { for: 'a-idade', text: 'Idade (anos)' }), campoIdade, el('small', { text: 'Entra na fórmula do % de gordura' }))),
    el('h2', { text: 'Circunferências (cm)' }),
    el('div', { class: 'linha-campos' }, CIRCUNFERENCIAS.map(([k, nome]) => el('div', { class: 'campo' }, el('label', { for: 'a-c-' + k, text: nome }), circ[k],
      ONDE_MEDIR[k] ? el('small', { text: ONDE_MEDIR[k] }) : null))),
    alertaCintura, caixaConferida,
    el('h2', { text: 'Dobras cutâneas (mm)' }),
    el('p', { class: 'suave', text: 'Até 3 leituras por ponto, como o personal anota (ex.: 4/7/8). Vale a média.' }),
    DOBRAS_TODAS.map(([k, nome]) => el('div', { class: 'campo' },
      el('label', { for: `a-d-${k}-1`, text: nome }), el('div', { class: 'leituras' }, dob[k]), mediasTexto[k],
      k === 'panturrilha' ? el('small', { text: 'Parte de dentro da perna, na maior volta. Entra no músculo total, não no % de gordura.' }) : null)),
    previa,
    existente ? null : el('section', { class: 'cartao' },
      el('label', { class: 'campo marcar', for: 'a-imc' }, campoNoImc, el('span', { text: 'Registrar este peso também no IMC' })),
      el('div', { class: 'linha-campos' },
        el('div', { class: 'campo' }, el('label', { for: 'a-cintura-umbigo', text: 'Cintura no umbigo (cm)' }), campoCinturaUmbigo, el('small', { text: 'Mantém a relação cintura/altura do Relatório' })),
        el('div', { class: 'campo' }, el('label', { for: 'a-altura', text: 'Altura (m)' }), campoAltura))),
    el('div', { class: 'campo' }, el('label', { for: 'a-obs', text: 'Observações' }), campoObs),
    existente ? null : el('p', { class: 'suave', text: 'As fotos (frente, lado, costas e ficha) entram depois de salvar, na tela da avaliação.' }),
    el('div', { class: 'acoes' }, botao,
      existente ? el('button', { class: 'botao perigo', type: 'button', onclick: excluir }, 'Excluir') : null,
      el('a', { class: 'botao', href: existente ? `#/academia/ver/${existente.id}` : '#/academia' }, 'Cancelar')));

  async function excluir() {
    const fotos = fotosDe(existente.id);
    if (!confirm(`Excluir a avaliação de ${dataBr(existente.data)}${fotos.length ? ` e as ${fotos.length} foto(s) dela` : ''}? A medição de IMC do mesmo dia, se houver, continua.`)) return;
    try {
      await apagarFotos(fotos);   // primeiro os arquivos; as linhas saem junto com a avaliação
      const { error } = await sb.from('avaliacoes').delete().eq('id', existente.id);
      if (error) throw error;
      await recarregar();
      location.hash = '#/academia';
    } catch (e) { alert(erroAmigavel(e)); }
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = lerForm();
    if (!v.data || v.data > hojeIso()) return alert('Informe a data (não pode ser no futuro).');
    if (!v.peso_kg || v.peso_kg < 20 || v.peso_kg > 400) return alert('Peso inválido. Use kg, ex.: 69');
    if (!Number.isInteger(v.idade_anos) || v.idade_anos < 18 || v.idade_anos > 100) return alert('Idade inválida. Use anos inteiros, ex.: 48');
    for (const [k, nome] of CIRCUNFERENCIAS) if (v.circunferencias[k] != null && (v.circunferencias[k] < 10 || v.circunferencias[k] > 250)) return alert(`${nome}: medida inválida. Use cm, ex.: 91`);
    for (const [k, nome] of DOBRAS_TODAS) if ((v.dobras[k] || []).some(n => n <= 0 || n > 80)) return alert(`${nome}: leitura inválida. Use mm, entre 1 e 80.`);
    const faltam = DOBRAS.filter(([k]) => !v.dobras[k]).map(([, n]) => n);
    if (faltam.length && !confirm(`Faltam dobras (${faltam.join(', ')}). Sem as 7, o app não calcula o % de gordura. Salvar assim mesmo?`)) return;
    const noImc = !existente && campoNoImc.checked;
    const altura = lerNumero(campoAltura.value), cinturaUmbigo = lerNumero(campoCinturaUmbigo.value);
    if (noImc && (!altura || altura < 1 || altura > 2.5)) return alert('Para registrar no IMC, informe a altura em metros, ex.: 1,76');
    if (noImc && cinturaUmbigo !== null && (cinturaUmbigo < 40 || cinturaUmbigo > 250)) return alert('Cintura no umbigo inválida. Use cm, ex.: 82');
    if (!existente && lista.some(a => a.data === v.data) && !confirm(`Já existe uma avaliação em ${dataBr(v.data)}. Gravar outra no mesmo dia?`)) return;
    botao.disabled = true;
    try {
      const { error } = existente ? await sb.from('avaliacoes').update(v).eq('id', existente.id)
                                  : await sb.from('avaliacoes').insert(v);
      if (error) throw error;
      let aviso = '';
      if (noImc) {
        if (estado.dados.medidas.some(x => x.data === v.data)) aviso = `Já havia medição de IMC em ${dataBr(v.data)}; ela foi mantida.`;
        else {
          const { error: e2 } = await sb.from('medidas').insert({ data: v.data, peso_kg: v.peso_kg, altura_m: altura, cintura_cm: cinturaUmbigo,
            observacoes: 'Peso da avaliação do personal' + (v.avaliador ? ` (${v.avaliador})` : '') });
          if (e2) aviso = 'A avaliação foi salva, mas o peso não entrou no IMC: ' + erroAmigavel(e2);
        }
      }
      await recarregar();
      if (aviso) alert(aviso);
      location.hash = existente ? `#/academia/ver/${existente.id}` : '#/academia';
    } catch (e) { alert(erroAmigavel(e)); botao.disabled = false; }
  });

  mostrar(voltar(existente ? `#/academia/ver/${existente.id}` : '#/academia', '← Cancelar'),
    el('h1', { text: existente ? 'Corrigir avaliação' : 'Nova avaliação' }), existente ? null : cartaoPedidos(anterior, true), form);
}

// ---------------------------------------------------------------------
// Academia: fotos (versão 5, entrega 2, 17/12/2026)
// Até 4 fotos por avaliação: frente, lado, costas e a ficha do personal.
// Ficam na pasta privada "laudos", em <uid>/academia/<avaliação>/<foto>.jpg
// (mesmas regras de acesso dos laudos). São reduzidas no aparelho para
// no máximo 1600 px antes do envio (cerca de 200 a 400 KB cada).
// Para exibir, o app baixa a foto pela conexão já autorizada e mostra a
// cópia local (blob:), sem abrir exceção na política de segurança.
// ---------------------------------------------------------------------
const POSICOES_FOTO = [['frente', 'Frente'], ['lado', 'Lado'], ['costas', 'Costas'], ['ficha', 'Ficha']];
const POSICOES_CORPO = POSICOES_FOTO.slice(0, 3);
const LADO_MAX_FOTO = 1600;
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];

const fotosAcademia = () => estado.dados?.fotos_academia || [];
const fotosDe = (avaliacaoId) => fotosAcademia().filter(f => f.avaliacao_id === avaliacaoId);
const rotuloPosicao = (p) => (POSICOES_FOTO.find(([k]) => k === p) || [p, p])[1];

/** Cópias locais das fotos já baixadas nesta sessão (caminho + tamanho -> blob:). */
const cacheFotos = new Map();
function urlFoto(f) {
  const chave = f.caminho + '|' + f.bytes;
  if (!cacheFotos.has(chave)) {
    cacheFotos.set(chave, (async () => {
      const { data, error } = await sb.storage.from(PASTA_LAUDOS).download(f.caminho);
      if (error) throw error;
      return URL.createObjectURL(data);
    })().catch(e => { cacheFotos.delete(chave); throw e; }));
  }
  return cacheFotos.get(chave);
}
function imagemFoto(f, alt) {
  const img = el('img', { class: 'foto', alt });
  if (estado.semConexao) return el('span', { class: 'suave pequeno', text: 'Sem internet' });
  urlFoto(f).then(u => { img.src = u; }).catch(() => img.replaceWith(el('span', { class: 'suave pequeno', text: 'Não carregou' })));
  return img;
}
const nomeFoto = (av, posicao) => `${av.data}_Academia ${rotuloPosicao(posicao).toLowerCase()}.jpg`;

/** Reduz, envia e registra a foto. Se já houver foto nessa posição, substitui. */
async function enviarFoto(av, posicao, arquivo, avisar) {
  if (precisaInternet()) return;
  if (!arquivo) return;
  if (arquivo.type && !arquivo.type.startsWith('image/')) return alert('Escolha uma foto (JPG, PNG, HEIC ou WEBP).');
  try {
    avisar?.('Preparando a foto…');
    let lida;
    try { lida = await paginaDaFoto(arquivo, LADO_MAX_FOTO); }
    catch { avisar?.(''); return alert('Não consegui abrir esta foto neste aparelho. Foto HEIC do iPhone: envie pelo próprio iPhone (ele converte sozinho) ou salve como JPG antes.'); }
    const { blob, url } = lida;
    URL.revokeObjectURL(url);
    const ja = fotosDe(av.id).find(f => f.posicao === posicao);
    avisar?.('Enviando…');
    if (ja) {
      const { error } = await sb.storage.from(PASTA_LAUDOS).upload(ja.caminho, blob, { contentType: 'image/jpeg', upsert: true });
      if (error) throw error;
      for (const k of [...cacheFotos.keys()]) if (k.startsWith(ja.caminho + '|')) cacheFotos.delete(k);
      const { error: e2 } = await sb.from('avaliacao_fotos').update({ bytes: blob.size, tipo: 'image/jpeg', nome: nomeFoto(av, posicao) }).eq('id', ja.id);
      if (e2) throw e2;
    } else {
      const id = crypto.randomUUID();
      const caminho = `${estado.usuario.id}/academia/${av.id}/${id}.jpg`;
      const { error } = await sb.storage.from(PASTA_LAUDOS).upload(caminho, blob, { contentType: 'image/jpeg', upsert: false });
      if (error) throw error;
      const { error: e2 } = await sb.from('avaliacao_fotos').insert({ id, avaliacao_id: av.id, posicao, caminho, nome: nomeFoto(av, posicao), tipo: 'image/jpeg', bytes: blob.size });
      if (e2) { await sb.storage.from(PASTA_LAUDOS).remove([caminho]); throw e2; } // não deixa arquivo solto
    }
    await recarregar();
    avisar?.('');
    rotear();
  } catch (e) { avisar?.(''); alert(erroAmigavel(e)); }
}

async function apagarFotos(lista) {
  const caminhos = lista.map(f => f.caminho).filter(Boolean);
  if (!caminhos.length) return;
  const { error } = await sb.storage.from(PASTA_LAUDOS).remove(caminhos);
  if (error) throw error;
}

function cartaoFotos(av) {
  const fotos = fotosDe(av.id);
  const status = el('p', { class: 'suave', role: 'status' });
  const avisar = (t) => { status.textContent = t; };
  const comFotos = avaliacoesDe().filter(a => fotosDe(a.id).some(f => f.posicao !== 'ficha'));
  return el('section', { class: 'cartao' },
    el('h2', { text: 'Fotos' }),
    el('div', { class: 'fotos-grade' }, POSICOES_FOTO.map(([pos, rot]) => {
      const f = fotos.find(x => x.posicao === pos);
      if (f) return el('a', { class: 'foto-slot', href: `#/academia/foto/${f.id}` }, imagemFoto(f, `${rot}, ${dataBr(av.data)}`), el('span', { text: rot }));
      const entrada = el('input', { id: `foto-${pos}`, type: 'file', accept: 'image/*', class: 'arquivo-oculto',
        onchange: (ev) => { const a = ev.target.files[0]; ev.target.value = ''; enviarFoto(av, pos, a, avisar); } });
      return el('label', { class: 'foto-slot vazio' + (pos === 'ficha' ? ' ficha' : ''), for: `foto-${pos}` },
        el('span', { class: 'mais', 'aria-hidden': 'true', text: pos === 'ficha' ? '📄' : '+' }), el('span', { text: rot }), entrada);
    })),
    status,
    comFotos.length >= 2 ? el('a', { href: '#/academia/comparar' }, '⇆ Comparar fotos entre avaliações')
      : el('p', { class: 'suave sem-margem', text: 'Toque num quadro para tirar ou escolher a foto. Dica: mesma posição, luz e distância a cada avaliação.' }));
}

function telaFoto(id) {
  const f = fotosAcademia().find(x => x.id === id);
  const av = f && avaliacoesDe().find(a => a.id === f.avaliacao_id);
  if (!f || !av) return mostrar(voltar('#/academia'), el('p', { class: 'aviso', text: 'Foto não encontrada.' }));
  const status = el('p', { class: 'suave', role: 'status' });
  const entrada = el('input', { id: 'foto-trocar', type: 'file', accept: 'image/*', class: 'arquivo-oculto',
    onchange: (ev) => { const a = ev.target.files[0]; ev.target.value = ''; enviarFoto(av, f.posicao, a, (t) => { status.textContent = t; }); } });
  async function apagar() {
    if (precisaInternet()) return;
    if (!confirm(`Apagar a foto (${rotuloPosicao(f.posicao).toLowerCase()}) da avaliação de ${dataBr(av.data)}?`)) return;
    try {
      await apagarFotos([f]);
      const { error } = await sb.from('avaliacao_fotos').delete().eq('id', f.id);
      if (error) throw error;
      await recarregar();
      location.hash = `#/academia/ver/${av.id}`;
    } catch (e) { alert(erroAmigavel(e)); }
  }
  mostrar(voltar(`#/academia/ver/${av.id}`),
    el('h1', { text: `${rotuloPosicao(f.posicao)} · ${dataBr(av.data)}` }),
    el('div', { class: 'foto-grande' }, imagemFoto(f, `${rotuloPosicao(f.posicao)}, ${dataBr(av.data)}`)),
    status,
    el('div', { class: 'acoes' },
      el('label', { class: 'botao', for: 'foto-trocar' }, '📷 Trocar foto'), entrada,
      el('button', { class: 'botao perigo', type: 'button', onclick: apagar }, 'Apagar foto')),
    el('p', { class: 'suave', text: `${f.nome} · ${tamanhoTexto(Number(f.bytes))}. Fica só na sua conta e no backup do seu Drive.` }));
}

function telaComparar(idA, idB, posicao) {
  const lista = avaliacoesDe();
  const comFotos = lista.filter(a => fotosDe(a.id).some(f => f.posicao !== 'ficha'));
  if (comFotos.length < 2) {
    return mostrar(voltar('#/academia'), el('h1', { text: 'Comparar fotos' }),
      el('p', { class: 'aviso', text: 'Para comparar, é preciso ter fotos em pelo menos 2 avaliações.' }));
  }
  const b = comFotos.find(a => a.id === idB) || comFotos[0];
  const a = comFotos.find(x => x.id === idA && x.id !== b.id) || comFotos.find(x => x.id !== b.id && x.data <= b.data) || comFotos.find(x => x.id !== b.id);
  const pos = POSICOES_CORPO.some(([k]) => k === posicao) ? posicao : 'frente';
  const ir = (na, nb, np) => { location.hash = `#/academia/comparar/${na}/${nb}/${np}`; };
  const seletor = (id, atual, outro, aoMudar) => el('select', { id, onchange: (ev) => aoMudar(ev.target.value) },
    comFotos.filter(x => x.id !== outro.id).map(x => { const o = el('option', { value: x.id, text: dataBr(x.data) }); if (x.id === atual.id) o.selected = true; return o; }));
  const coluna = (av, rotulo) => {
    const f = fotosDe(av.id).find(x => x.posicao === pos);
    const r = composicao(av);
    return el('figure', { class: 'comparar-coluna' },
      f ? imagemFoto(f, `${rotuloPosicao(pos)}, ${dataBr(av.data)}`) : el('div', { class: 'foto-vazia', text: `Sem foto (${rotuloPosicao(pos).toLowerCase()})` }),
      el('figcaption', {}, el('strong', { text: `${rotulo}: ${dataBr(av.data)}` }), el('br'),
        [r.gordura != null ? numeroCurto(r.gordura) + '% de gordura' : null, numeroCurto(av.peso_kg) + ' kg'].filter(Boolean).join(' · ')));
  };
  const [antes, depois] = a.data <= b.data ? [a, b] : [b, a];
  mostrar(voltar('#/academia'),
    el('h1', { text: 'Comparar fotos' }),
    el('div', { class: 'linha-campos' },
      el('div', { class: 'campo' }, el('label', { for: 'cmp-a', text: 'Avaliação' }), seletor('cmp-a', a, b, (v) => ir(v, b.id, pos))),
      el('div', { class: 'campo' }, el('label', { for: 'cmp-b', text: 'Comparar com' }), seletor('cmp-b', b, a, (v) => ir(a.id, v, pos)))),
    el('div', { class: 'segmentos', role: 'group', 'aria-label': 'Posição da foto' },
      POSICOES_CORPO.map(([k, rot]) => el('a', { class: 'botao pequeno' + (k === pos ? ' principal' : ''), href: `#/academia/comparar/${a.id}/${b.id}/${k}`, 'aria-current': k === pos ? 'true' : null }, rot))),
    el('div', { class: 'comparar' }, coluna(antes, 'Antes'), coluna(depois, 'Depois')),
    el('p', { class: 'suave', text: 'Luz, distância e postura diferentes mudam muito a foto. Para comparar de verdade, use também as medidas e as dobras.' }));
}

// ---------------------------------------------------------------------
// Remédios e suplementos
// ---------------------------------------------------------------------

function cartaoRemedio(r) {
  const linhas = [['Dose', r.dose], ['Horário', r.horario], ['Frequência', r.frequencia], ['Desde', r.desde], ['Até', r.ate], ['Origem', r.origem], ['Obs.', r.observacoes]]
    .filter(([, v]) => v);
  return el('a', { class: 'cartao remedio', href: `#/remedio/${r.id}` },
    el('h3', {}, r.nome, ' ', el('span', { class: 'selo', text: r.tipo === 'remedio' ? 'Remédio' : 'Suplemento' })),
    r.descricao ? el('p', { class: 'suave sem-margem', text: r.descricao }) : null,
    el('dl', {}, linhas.map(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])));
}

function telaRemedios() {
  const { remedios } = estado.dados;
  const emUso = remedios.filter(r => r.em_uso);
  const antes = remedios.filter(r => !r.em_uso);
  mostrar(
    el('h1', { text: 'Remédios e suplementos' }),
    el('div', { class: 'acoes topo-0' },
      el('a', { class: 'botao principal', href: '#/remedio/novo' }, '+ Adicionar'),
      el('button', { class: 'botao', type: 'button', onclick: baixarMarkdownRemedios }, 'Baixar .md'),
      !remedios.length ? el('a', { class: 'botao', href: '#/ajustes' }, 'Importar lista') : null),
    estado.dados.relatorio?.conteudo?.remedios?.nota ? el('p', { class: 'faixa', text: estado.dados.relatorio.conteudo.remedios.nota }) : null,
    el('h2', { text: `Em uso (${emUso.length})` }),
    emUso.length ? emUso.map(cartaoRemedio) : el('p', { class: 'suave', text: 'Nada em uso registrado.' }),
    antes.length ? [el('h2', { text: `Uso anterior (${antes.length})` }), antes.map(cartaoRemedio)] : null,
    el('p', { class: 'suave', text: 'Esta é a lista oficial. O arquivo "Remédios e suplementos.md" do notebook se atualiza sozinho em até 15 minutos (com o notebook ligado). O app só registra o que você informa; iniciar, parar ou mudar dose é decisão do seu médico.' })
  );
}

/**
 * "Remédios e suplementos.md": o texto é montado pelo banco (função
 * remedios_md, script 03), a mesma que atualiza sozinha o arquivo da
 * pasta do notebook. Assim o botão e o arquivo saem sempre iguais.
 */
async function baixarMarkdownRemedios() {
  if (precisaInternet()) return;
  try {
    const { data, error } = await sb.rpc('remedios_md');
    if (error) throw error;
    await entregarArquivo(new Blob([data], { type: 'text/markdown' }), 'Remédios e suplementos.md');
  } catch (e) { alert(erroAmigavel(e)); }
}

/** Entrega um arquivo gerado: menu Compartilhar (iPhone) ou download (Windows). */
async function entregarArquivo(blob, nome) {
  const arquivo = new File([blob], nome, { type: blob.type });
  if (/iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare?.({ files: [arquivo] })) {
    try { await navigator.share({ files: [arquivo] }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = el('a', { download: nome });
  a.href = URL.createObjectURL(blob);
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function telaFormularioRemedio(id) {
  if (estado.semConexao) {
    const r = estado.dados.remedios.find(x => x.id === id);
    return mostrar(voltar('#/remedios'), r ? cartaoRemedio(r) : null, el('p', { class: 'aviso', text: 'Sem internet agora. Para alterar, conecte-se.' }));
  }
  const existente = id === 'novo' ? null : estado.dados.remedios.find(x => x.id === id);
  if (id !== 'novo' && !existente) return mostrar(voltar('#/remedios'), el('p', { class: 'aviso', text: 'Item não encontrado.' }));
  const campos = {};
  const campo = (chave, rotulo, props = {}) => {
    const c = el(props.longo ? 'textarea' : 'input', { id: 'r-' + chave, type: props.longo ? null : 'text', maxlength: props.max || 120, placeholder: props.dica || '' });
    c.value = existente?.[chave] || props.padrao || '';
    campos[chave] = c;
    return el('div', { class: 'campo' }, el('label', { for: 'r-' + chave, text: rotulo }), c);
  };
  const tipo = el('select', { id: 'r-tipo' }, el('option', { value: 'remedio', text: 'Remédio' }), el('option', { value: 'suplemento', text: 'Suplemento' }));
  tipo.value = existente?.tipo || 'suplemento';
  const emUso = el('select', { id: 'r-uso' }, el('option', { value: 'sim', text: 'Em uso' }), el('option', { value: 'nao', text: 'Uso anterior (parou)' }));
  emUso.value = existente && !existente.em_uso ? 'nao' : 'sim';

  const botao = el('button', { class: 'botao principal', type: 'submit' }, 'Salvar');
  const form = el('form', { novalidate: true },
    campo('nome', 'Nome', { dica: 'Ex.: Creatina Soldiers' }),
    campo('descricao', 'Para que serve ou composição', { max: 200, dica: 'Opcional (ex.: antidepressivo)' }),
    el('div', { class: 'linha-campos' },
      el('div', { class: 'campo' }, el('label', { for: 'r-tipo', text: 'Tipo' }), tipo),
      el('div', { class: 'campo' }, el('label', { for: 'r-uso', text: 'Situação' }), emUso)),
    el('div', { class: 'linha-campos' },
      campo('dose', 'Dose', { dica: 'Ex.: 3 g' }),
      campo('horario', 'Horário', { max: 60, dica: 'Ex.: Manhã' }),
      campo('frequencia', 'Frequência', { max: 60, dica: 'Ex.: Todo dia' })),
    el('div', { class: 'linha-campos' },
      campo('desde', 'Desde', { dica: 'Ex.: 03/11/2026' }),
      campo('ate', 'Até', { dica: 'Se parou' })),
    campo('origem', 'Origem', { max: 200, dica: 'Ex.: Por conta própria / Dr. ...' }),
    campo('observacoes', 'Observações', { longo: true, max: 1500 }),
    el('div', { class: 'acoes' }, botao,
      existente ? el('button', { class: 'botao perigo', type: 'button', onclick: excluir }, 'Excluir') : null,
      el('a', { class: 'botao', href: '#/remedios' }, 'Cancelar')));

  // Ao marcar "parou", sugere a data de hoje no campo "Até".
  emUso.addEventListener('change', () => { if (emUso.value === 'nao' && !campos.ate.value) campos.ate.value = dataBr(hojeIso()); });

  async function excluir() {
    if (!confirm(`Excluir "${existente.nome}"? Para guardar o histórico, prefira marcar "Uso anterior".`)) return;
    try {
      const { error } = await sb.from('remedios').delete().eq('id', existente.id);
      if (error) throw error;
      await recarregar();
      location.hash = '#/remedios';
    } catch (e) { alert(erroAmigavel(e)); }
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const valores = Object.fromEntries(Object.entries(campos).map(([k, c]) => [k, c.value.trim() || null]));
    if (!valores.nome) return alert('Informe o nome.');
    valores.tipo = tipo.value;
    valores.em_uso = emUso.value === 'sim';
    botao.disabled = true;
    try {
      if (!existente) valores.ordem = estado.dados.remedios.length;
      const { error } = existente ? await sb.from('remedios').update(valores).eq('id', existente.id)
                                  : await sb.from('remedios').insert(valores);
      if (error) throw error;
      await recarregar();
      location.hash = '#/remedios';
    } catch (e) { alert(erroAmigavel(e)); botao.disabled = false; }
  });

  mostrar(voltar('#/remedios', '← Cancelar'), el('h1', { text: existente ? 'Editar' : 'Adicionar remédio ou suplemento' }), form);
}

// ---------------------------------------------------------------------
// Importar dados (.json preparado pelo Claude no Projeto "Saúde em dia")
// Formato: { app: 'saude-em-dia', tipo: 'importacao', versao_formato: 1,
//            relatorio?: {...}, remedios?: [...], medidas?: [...],
//            avaliacoes?: [...] }
// Os dados de saúde chegam por arquivo, nunca pelo código (o repositório
// do GitHub é público).
// ---------------------------------------------------------------------
function dataIsoDeBr(texto) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(texto || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
const CAMPOS_REMEDIO = ['nome', 'descricao', 'tipo', 'dose', 'horario', 'frequencia', 'desde', 'ate', 'origem', 'observacoes', 'em_uso', 'ordem'];

async function importarDados(arquivo) {
  if (!arquivo) return;
  if (precisaInternet()) return;
  let dados;
  try {
    if (arquivo.size > 2 * 1024 * 1024) throw new Error('grande');
    dados = JSON.parse(await arquivo.text());
  } catch { return alert('Arquivo inválido. Escolha o .json preparado para o app Saúde em dia.'); }
  if (dados?.app !== 'saude-em-dia' || dados?.tipo !== 'importacao' || dados?.versao_formato !== 1) {
    return alert('Este arquivo não é uma importação do app Saúde em dia (versão de formato 1).');
  }
  const relatorio = dados.relatorio && typeof dados.relatorio === 'object' ? dados.relatorio : null;
  const remedios = Array.isArray(dados.remedios) ? dados.remedios : [];
  const medidas = Array.isArray(dados.medidas) ? dados.medidas : [];
  const avaliacoes = Array.isArray(dados.avaliacoes) ? dados.avaliacoes : [];
  const atualRem = estado.dados.remedios.length;
  const partes = [
    relatorio ? `relatório de ${relatorio.atualizado_em || '?'}` : null,
    remedios.length ? `${remedios.length} remédios/suplementos${atualRem ? ` (SUBSTITUI os ${atualRem} atuais)` : ''}` : null,
    medidas.length ? `${medidas.length} medição(ões) de IMC (datas repetidas são ignoradas)` : null,
    avaliacoes.length ? `${avaliacoes.length} avaliação(ões) do personal (datas repetidas são ignoradas)` : null
  ].filter(Boolean);
  if (!partes.length) return alert('O arquivo não tem nada para importar.');
  if (!confirm('Importar:\n- ' + partes.join('\n- ') + '\n\nContinuar?')) return;
  const feitos = [];
  try {
    if (relatorio) {
      const data = dataIsoDeBr(relatorio.atualizado_em);
      if (!data || !relatorio.titulo || !relatorio.resumo || !relatorio.exames) throw new Error('relatório incompleto no arquivo');
      const { error } = await sb.from('relatorios').insert({ atualizado_em: data, conteudo: relatorio });
      if (error) throw error;
      feitos.push('relatório');
    }
    if (remedios.length) {
      const linhas = remedios.map((r, i) => {
        const l = Object.fromEntries(CAMPOS_REMEDIO.filter(k => r[k] !== undefined).map(k => [k, r[k]]));
        if (!l.nome) throw new Error('remédio sem nome no arquivo');
        if (l.ordem === undefined) l.ordem = i;
        return l;
      });
      if (atualRem) {
        const { error } = await sb.from('remedios').delete().eq('dono_id', estado.usuario.id);
        if (error) throw error;
      }
      const { error } = await sb.from('remedios').insert(linhas);
      if (error) throw error;
      feitos.push('remédios');
    }
    if (medidas.length) {
      const existentes = new Set(estado.dados.medidas.map(m => m.data));
      const novas = medidas.filter(m => m.data && !existentes.has(m.data)).map(m => ({
        data: m.data, peso_kg: Number(m.peso_kg), altura_m: Number(m.altura_m),
        cintura_cm: m.cintura_cm == null ? null : Number(m.cintura_cm), observacoes: m.observacoes || null
      }));
      if (novas.length) {
        const { error } = await sb.from('medidas').insert(novas);
        if (error) throw error;
      }
      feitos.push(`${novas.length} medição(ões)`);
    }
    if (avaliacoes.length) {
      const existentes = new Set(avaliacoesDe().map(a => a.data));
      const so = (obj, chaves, lista) => Object.fromEntries(chaves.map(([k]) => [k, obj?.[k]]).filter(([, v]) => v != null)
        .map(([k, v]) => [k, lista ? leiturasValidas(v).slice(0, MAX_LEITURAS) : Number(v)]).filter(([, v]) => lista ? v.length : Number.isFinite(v)));
      const novas = avaliacoes.filter(a => /^\d{4}-\d{2}-\d{2}$/.test(String(a?.data)) && !existentes.has(a.data)).map(a => ({
        data: a.data, avaliador: a.avaliador ? String(a.avaliador).slice(0, 120) : null, idade_anos: Number(a.idade_anos), peso_kg: Number(a.peso_kg),
        circunferencias: so(a.circunferencias, CIRCUNFERENCIAS, false), dobras: so(a.dobras, DOBRAS_TODAS, true),
        observacoes: a.observacoes ? String(a.observacoes).slice(0, 1000) : null
      }));
      if (novas.length) {
        const { error } = await sb.from('avaliacoes').insert(novas);
        if (error) throw error;
      }
      feitos.push(`${novas.length} avaliação(ões)`);
    }
    await recarregar();
    alert('Importado: ' + feitos.join(', ') + '.');
    location.hash = relatorio ? '#/relatorio' : avaliacoes.length ? '#/academia' : '#/';
  } catch (e) {
    alert((feitos.length ? `Parte importada (${feitos.join(', ')}). ` : '') + erroAmigavel(e));
    recarregar().catch(() => {});
  }
}

// ---------------------------------------------------------------------
// Restaurar backup (versão 3)
// Lê o arquivo backup-saude-em-dia-AAAA-MM-DD.json (do Drive ou do
// botão "Gerar backup agora") e os laudos da subpasta "laudos" do Drive,
// e grava tudo de volta COMO O USUÁRIO LOGADO: as mesmas regras de
// segurança (RLS) de sempre valem; nenhuma permissão nova no banco.
// Dois modos:
//   completar  = só acrescenta o que falta; não altera nem apaga nada.
//   substituir = o app fica igual ao backup (atualiza e apaga o que não
//                está nele). Exige baixar antes uma cópia dos dados atuais.
// Pode rodar de novo quantas vezes quiser: o que já está no app é pulado.
// ---------------------------------------------------------------------
const COLUNAS_RESTAURO = {
  exames: ['id', 'data', 'descricao', 'laboratorio', 'observacoes', 'criado_em', 'atualizado_em'],
  exame_arquivos: ['id', 'exame_id', 'nome', 'tipo', 'bytes', 'ordem', 'criado_em'],
  medidas: ['id', 'data', 'peso_kg', 'altura_m', 'cintura_cm', 'observacoes', 'criado_em'],
  remedios: ['id', ...CAMPOS_REMEDIO, 'criado_em', 'atualizado_em'],
  relatorios: ['id', 'atualizado_em', 'conteudo', 'criado_em'],
  avaliacoes: ['id', 'data', 'avaliador', 'idade_anos', 'peso_kg', 'circunferencias', 'dobras', 'observacoes', 'criado_em', 'atualizado_em'],
  avaliacao_fotos: ['id', 'avaliacao_id', 'posicao', 'nome', 'tipo', 'bytes', 'criado_em'],
  treinos: ['id', 'data', 'tipo', 'duracao_min', 'observacoes', 'criado_em', 'atualizado_em'],
  relogio: ['id', 'data', 'passos', 'sono_min', 'bat_menor', 'bat_maior', 'calorias', 'origem', 'lido_em', 'criado_em', 'atualizado_em']
};
/** Tabelas de arquivos: cada linha precisa do arquivo escolhido do Drive. */
const PAI_ARQUIVO = { exame_arquivos: ['exame_id', 'exames'], avaliacao_fotos: ['avaliacao_id', 'avaliacoes'] };
const TABELAS_RESTAURO = Object.keys(COLUNAS_RESTAURO);
const NOMES_TABELA = { exames: 'Exames', exame_arquivos: 'Laudos (arquivos)', medidas: 'Medidas (IMC)', remedios: 'Remédios e suplementos', relatorios: 'Relatórios', avaliacoes: 'Avaliações do personal', avaliacao_fotos: 'Fotos da academia', treinos: 'Treinos', relogio: 'Dias do relógio' };
const ID_SEGURO = /^[0-9A-Za-z-]{1,64}$/;   // uuid; impede caminhos estranhos no Storage
const SEM_DATAS = new Set(['criado_em', 'atualizado_em']);

/** Lê todas as linhas atuais do servidor, no mesmo formato do backup do Drive. */
async function lerTudo() {
  const [exames, exame_arquivos, medidas, remedios, relatorios, avaliacoes, avaliacao_fotos, treinos, relogio] = await Promise.all([
    lerTabela('exames', 'data', true), lerTabela('exame_arquivos', 'ordem', true), lerTabela('medidas', 'data', true),
    lerTabela('remedios', 'ordem', true), lerTabela('relatorios', 'atualizado_em', true), lerTabelaOpcional('avaliacoes', 'data', true),
    lerTabelaOpcional('avaliacao_fotos', 'criado_em', true), lerTabelaOpcional('treinos', 'data', true),
    lerTabelaOpcional('relogio', 'data', true, lerTabelaToda)]);
  return { app: 'saude-em-dia', versao_backup: 1, origem: 'app', gerado_em: new Date().toISOString(), exames, exame_arquivos, medidas, remedios, relatorios, avaliacoes, avaliacao_fotos, treinos, relogio };
}

/** Confere e organiza o conteúdo do arquivo de backup. */
function lerArquivoBackup(obj) {
  if (obj?.app !== 'saude-em-dia' || obj?.versao_backup !== 1) throw new Error('formato');
  const lista = (k) => (Array.isArray(obj[k]) ? obj[k] : []).filter(x => x && typeof x === 'object' && ID_SEGURO.test(String(x.id || '')));
  const b = { gerado_em: obj.gerado_em || null, exames: lista('exames'), exame_arquivos: lista('exame_arquivos'), medidas: lista('medidas'), remedios: lista('remedios'), relatorios: lista('relatorios'), avaliacoes: lista('avaliacoes'), avaliacao_fotos: lista('avaliacao_fotos'), treinos: lista('treinos'), relogio: lista('relogio') };
  // Arquivo antigo do botão "Gerar backup agora" (só o relatório mais recente).
  if (!Array.isArray(obj.relatorios) && obj.relatorio && ID_SEGURO.test(String(obj.relatorio.id || ''))) b.relatorios = [obj.relatorio];
  const idsExames = new Set(b.exames.map(e => e.id));
  b.exame_arquivos = b.exame_arquivos.filter(a => idsExames.has(a.exame_id) && ID_SEGURO.test(String(a.exame_id)) && TIPOS_ACEITOS.includes(a.tipo) && Number(a.bytes) > 0);
  const idsAval = new Set(b.avaliacoes.map(a => a.id));
  b.avaliacao_fotos = b.avaliacao_fotos.filter(f => idsAval.has(f.avaliacao_id) && ID_SEGURO.test(String(f.avaliacao_id)) && TIPOS_FOTO.includes(f.tipo) &&
    POSICOES_FOTO.some(([k]) => k === f.posicao) && Number(f.bytes) > 0 && String(f.nome || '').trim());
  b.treinos = b.treinos.filter(t => diaValido(t.data) && TIPOS_TREINO.some(([k]) => k === t.tipo));
  // Backup de antes da versão 10 não tem a lista: isso não quer dizer "nenhum treino", então nada é apagado.
  b.semTreinos = !Array.isArray(obj.treinos);
  // O mesmo vale para os dados do relógio (versão 11).
  b.relogio = b.relogio.filter(r => diaValido(r.data) && r.data >= DATA_MINIMA_RELOGIO && ORIGENS_RELOGIO.includes(r.origem) && !Number.isNaN(Date.parse(r.lido_em)) && !erroRelogio(r));
  b.semRelogio = !Array.isArray(obj.relogio);
  if (!TABELAS_RESTAURO.some(t => b[t].length)) throw new Error('vazio');
  return b;
}

/** Só as colunas que o app grava (sem dono, sem caminho, sem IMC calculado). */
function linhaRestauro(tabela, r, comDatas = true) {
  return Object.fromEntries(COLUNAS_RESTAURO[tabela].filter(k => r[k] !== undefined && (comDatas || !SEM_DATAS.has(k))).map(k => [k, r[k]]));
}
/** Coluna que o backup não traz (feito antes de ela existir, como as calorias) não conta como diferença. */
function conteudoIgual(t, doBackup, doApp) {
  const a = linhaRestauro(t, doBackup, false);
  return JSON.stringify(a) === JSON.stringify(Object.fromEntries(Object.keys(a).map(k => [k, doApp[k]])));
}
const textoChave = (s) => String(s ?? '').normalize('NFC').trim().toLowerCase();

/** "Mesmo registro com outro código" (ex.: remédios reimportados depois do backup). */
const EQUIVALENTE = {
  exames: (e) => `${e.data}|${textoChave(e.descricao)}`,
  medidas: (m) => String(m.data),
  remedios: (r) => textoChave(r.nome),
  relatorios: (r) => `${r.atualizado_em}|${JSON.stringify(r.conteudo)}`,
  avaliacoes: (a) => String(a.data),
  treinos: (t) => `${t.data}|${t.tipo}`,
  relogio: (r) => String(r.data)
};

/** O que vai acontecer em cada tabela. */
function planejarRestauro(b, atual, modo) {
  const p = { inserir: {}, atualizar: {}, apagar: {}, iguais: {} };
  const final = { exames: new Set(atual.exames.map(e => e.id)), avaliacoes: new Set(atual.avaliacoes.map(a => a.id)) };
  for (const t of TABELAS_RESTAURO) {
    const porId = new Map(atual[t].map(x => [x.id, x]));
    const equivalentes = EQUIVALENTE[t] ? new Set(atual[t].map(EQUIVALENTE[t])) : new Set();
    p.inserir[t] = []; p.atualizar[t] = []; p.iguais[t] = 0;
    for (const r of b[t]) {
      const ja = porId.get(r.id);
      if (ja) {
        if (modo === 'substituir' && !conteudoIgual(t, r, ja)) p.atualizar[t].push(r); else p.iguais[t]++;
      } else if (PAI_ARQUIVO[t] && !final[PAI_ARQUIVO[t][1]].has(r[PAI_ARQUIVO[t][0]])) {
        p.iguais[t]++;   // o exame (ou a avaliação) dele já existe no app com outro código: fica como está
      } else if (modo === 'completar' && EQUIVALENTE[t] && equivalentes.has(EQUIVALENTE[t](r))) {
        p.iguais[t]++;
      } else {
        p.inserir[t].push(r);
        if (final[t]) final[t].add(r.id);
      }
    }
    const noBackup = new Set(b[t].map(x => x.id));
    p.apagar[t] = modo === 'substituir' ? atual[t].filter(x => !noBackup.has(x.id)) : [];
  }
  if (b.semTreinos) p.apagar.treinos = [];
  if (b.semRelogio) p.apagar.relogio = [];
  // Laudos de exames que serão apagados saem junto com o exame.
  const exApagados = new Set(p.apagar.exames.map(e => e.id));
  p.laudosDeExamesApagados = atual.exame_arquivos.filter(a => exApagados.has(a.exame_id));
  p.apagar.exame_arquivos = p.apagar.exame_arquivos.filter(a => !exApagados.has(a.exame_id));
  // Fotos de avaliações que serão apagadas saem junto com a avaliação.
  const avApagadas = new Set(p.apagar.avaliacoes.map(a => a.id));
  p.fotosDeAvaliacoesApagadas = atual.avaliacao_fotos.filter(f => avApagadas.has(f.avaliacao_id));
  p.apagar.avaliacao_fotos = p.apagar.avaliacao_fotos.filter(f => !avApagadas.has(f.avaliacao_id));
  return p;
}

/** Junta cada laudo do backup com um arquivo escolhido (nome e tamanho exatos). */
function casarLaudos(precisam, arquivos) {
  const livres = [...arquivos];
  const mapa = new Map();
  const tirar = (a, teste) => { const i = livres.findIndex(teste); if (i >= 0) { mapa.set(a.id, livres[i]); livres.splice(i, 1); } };
  // "Laudo (1).pdf" = cópia com nome repetido baixada do Drive.
  const semCopia = (n) => textoChave(n).replace(/\s*\(\d+\)(?=\.[^.]+$)/, '');
  for (const a of precisam) tirar(a, f => f.name.normalize('NFC') === String(a.nome).normalize('NFC') && f.size === Number(a.bytes));
  for (const a of precisam) if (!mapa.has(a.id)) tirar(a, f => semCopia(f.name) === semCopia(a.nome) && f.size === Number(a.bytes));
  // Nome trocado: aceita só se o tamanho for único dos dois lados.
  for (const a of precisam) {
    if (mapa.has(a.id)) continue;
    const mesmos = livres.filter(f => f.size === Number(a.bytes));
    const rivais = precisam.filter(o => !mapa.has(o.id) && Number(o.bytes) === Number(a.bytes));
    if (mesmos.length === 1 && rivais.length === 1) tirar(a, f => f === mesmos[0]);
  }
  return mapa;
}

async function inserirLinhas(tabela, linhas) {
  for (let i = 0; i < linhas.length; i += 200) {
    const lote = linhas.slice(i, i + 200).map(r => ({ ...linhaRestauro(tabela, r), dono_id: estado.usuario.id }));
    const { error } = await sb.from(tabela).insert(lote);
    if (error) throw error;
  }
}
async function atualizarLinhas(tabela, linhas) {
  for (const r of linhas) {
    const { id, criado_em, ...campos } = linhaRestauro(tabela, r);
    if (tabela === 'exame_arquivos') { delete campos.exame_id; delete campos.tipo; delete campos.bytes; }
    if (tabela === 'avaliacao_fotos') { delete campos.avaliacao_id; delete campos.tipo; delete campos.bytes; }
    const { error } = await sb.from(tabela).update(campos).eq('id', id);
    if (error) throw error;
  }
}
async function apagarLinhas(tabela, linhas) {
  const ids = linhas.map(r => r.id);
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await sb.from(tabela).delete().in('id', ids.slice(i, i + 100));
    if (error) throw error;
  }
}
async function apagarArquivosStorage(lista) {
  const caminhos = lista.map(a => a.caminho).filter(Boolean);
  for (let i = 0; i < caminhos.length; i += 100) {
    const { error } = await sb.storage.from(PASTA_LAUDOS).remove(caminhos.slice(i, i + 100));
    if (error) throw error;
  }
}

/** Envia 1 laudo do backup com o MESMO código e registra no banco. */
async function restaurarLaudo(a, arquivo) {
  const caminho = `${estado.usuario.id}/${a.exame_id}/${a.id}.${extensaoDoTipo(a.tipo)}`;
  const { error } = await sb.storage.from(PASTA_LAUDOS).upload(caminho, arquivo, { contentType: a.tipo, upsert: true });
  if (error) throw error;
  const { error: e2 } = await sb.from('exame_arquivos').insert({ ...linhaRestauro('exame_arquivos', a), bytes: arquivo.size, caminho, dono_id: estado.usuario.id });
  if (e2) {
    await sb.storage.from(PASTA_LAUDOS).remove([caminho]); // não deixa arquivo solto
    throw e2;
  }
}

/** Envia 1 foto da academia do backup com o MESMO código e registra no banco. */
async function restaurarFoto(f, arquivo) {
  const caminho = `${estado.usuario.id}/academia/${f.avaliacao_id}/${f.id}.${extensaoDoTipo(f.tipo)}`;
  const { error } = await sb.storage.from(PASTA_LAUDOS).upload(caminho, arquivo, { contentType: f.tipo, upsert: true });
  if (error) throw error;
  const { error: e2 } = await sb.from('avaliacao_fotos').insert({ ...linhaRestauro('avaliacao_fotos', f), bytes: arquivo.size, caminho, dono_id: estado.usuario.id });
  if (e2) {
    await sb.storage.from(PASTA_LAUDOS).remove([caminho]);
    throw e2;
  }
}

/** Executa o plano. Primeiro grava, por último apaga (se parar no meio, nada some). */
async function executarRestauro(plano, mapaLaudos, avisar) {
  const feito = { inseridos: 0, atualizados: 0, apagados: 0, laudos: 0, faltaram: [] };
  for (const t of ['exames', 'medidas', 'remedios', 'relatorios', 'avaliacoes', 'treinos', 'relogio']) {
    if (plano.inserir[t].length) { avisar(`${NOMES_TABELA[t]}: gravando ${plano.inserir[t].length}…`); await inserirLinhas(t, plano.inserir[t]); feito.inseridos += plano.inserir[t].length; }
    if (plano.atualizar[t].length) { avisar(`${NOMES_TABELA[t]}: atualizando ${plano.atualizar[t].length}…`); await atualizarLinhas(t, plano.atualizar[t]); feito.atualizados += plano.atualizar[t].length; }
  }
  const laudos = plano.inserir.exame_arquivos;
  for (let i = 0; i < laudos.length; i++) {
    const a = laudos[i], arquivo = mapaLaudos.get(a.id);
    if (!arquivo) { feito.faltaram.push(a.nome); continue; }
    avisar(`Laudos: enviando ${i + 1} de ${laudos.length} (${a.nome})…`);
    await restaurarLaudo(a, arquivo);
    feito.laudos++;
  }
  if (plano.atualizar.exame_arquivos.length) { await atualizarLinhas('exame_arquivos', plano.atualizar.exame_arquivos); feito.atualizados += plano.atualizar.exame_arquivos.length; }
  const fotos = plano.inserir.avaliacao_fotos;
  for (let i = 0; i < fotos.length; i++) {
    const f = fotos[i], arquivo = mapaLaudos.get(f.id);
    if (!arquivo) { feito.faltaram.push(f.nome); continue; }
    avisar(`Fotos da academia: enviando ${i + 1} de ${fotos.length} (${f.nome})…`);
    await restaurarFoto(f, arquivo);
    feito.laudos++;
  }
  if (plano.atualizar.avaliacao_fotos.length) { await atualizarLinhas('avaliacao_fotos', plano.atualizar.avaliacao_fotos); feito.atualizados += plano.atualizar.avaliacao_fotos.length; }
  // Apagar (só no modo substituir): laudos soltos, exames (com os laudos), demais tabelas.
  if (plano.apagar.exame_arquivos.length) {
    avisar('Apagando laudos que não estão no backup…');
    await apagarArquivosStorage(plano.apagar.exame_arquivos);
    await apagarLinhas('exame_arquivos', plano.apagar.exame_arquivos);
    feito.apagados += plano.apagar.exame_arquivos.length;
  }
  if (plano.apagar.exames.length) {
    avisar('Apagando exames que não estão no backup…');
    await apagarArquivosStorage(plano.laudosDeExamesApagados);
    await apagarLinhas('exames', plano.apagar.exames);
    feito.apagados += plano.apagar.exames.length;
  }
  if (plano.apagar.avaliacao_fotos.length) {
    avisar('Apagando fotos que não estão no backup…');
    await apagarArquivosStorage(plano.apagar.avaliacao_fotos);
    await apagarLinhas('avaliacao_fotos', plano.apagar.avaliacao_fotos);
    feito.apagados += plano.apagar.avaliacao_fotos.length;
  }
  if (plano.apagar.avaliacoes.length) await apagarArquivosStorage(plano.fotosDeAvaliacoesApagadas);
  for (const t of ['medidas', 'remedios', 'relatorios', 'avaliacoes', 'treinos', 'relogio']) {
    if (plano.apagar[t].length) { await apagarLinhas(t, plano.apagar[t]); feito.apagados += plano.apagar[t].length; }
  }
  return feito;
}

/** Troca o conteúdo de um elemento ignorando itens vazios (null, false). */
function trocarFilhos(no, ...filhos) {
  no.replaceChildren(...filhos.flat(Infinity).filter(f => f !== null && f !== undefined && f !== false));
}
const rotuloExame = (e) => `${dataBr(e.data)}: ${e.descricao}`;
const ROTULO = {
  exames: rotuloExame, exame_arquivos: (a) => a.nome, medidas: (m) => `medição de ${dataBr(m.data)}`,
  remedios: (r) => r.nome, relatorios: (r) => `relatório de ${dataBr(r.atualizado_em)}`,
  avaliacoes: (a) => `avaliação de ${dataBr(a.data)}`,
  avaliacao_fotos: (f) => f.nome,
  treinos: (t) => `treino de ${dataBr(t.data)} (${nomeTipoTreino(t.tipo)})`,
  relogio: (r) => `relógio de ${dataBr(r.data)}`
};

function telaRestaurar() {
  if (estado.semConexao) {
    return mostrar(el('h1', { text: 'Restaurar backup' }), voltar('#/ajustes'), el('p', { class: 'aviso', text: 'Precisa de internet para restaurar.' }));
  }
  const r = { backup: null, atual: null, copia: null, copiaFeita: false, arquivos: [], modo: 'completar', rodando: false };

  const situacao = el('p', { class: 'suave', role: 'status' });
  const cartaoLaudos = el('section', { class: 'cartao', hidden: true });
  const cartaoModo = el('section', { class: 'cartao', hidden: true });
  const resumo = el('div');
  const cartaoFim = el('section', { class: 'cartao', hidden: true });
  const progresso = el('p', { class: 'suave', role: 'status' });
  const botaoRestaurar = el('button', { class: 'botao principal', type: 'button' }, 'Restaurar agora');
  const confirmar = el('input', { id: 'rest-confirmar', type: 'text', autocomplete: 'off', autocapitalize: 'characters', placeholder: 'SUBSTITUIR' });
  const caixaSubst = el('div', { hidden: true });

  async function escolherJson(arquivo) {
    if (!arquivo) return;
    try {
      if (arquivo.size > 10 * 1024 * 1024) throw new Error('grande');
      r.backup = lerArquivoBackup(JSON.parse(await arquivo.text()));
    } catch (e) {
      r.backup = null; cartaoLaudos.hidden = true; cartaoModo.hidden = true;
      situacao.className = 'erro';
      situacao.textContent = e?.message === 'vazio' ? 'O arquivo não tem nada para restaurar.'
        : 'Arquivo inválido. Escolha o backup-saude-em-dia-AAAA-MM-DD.json da pasta Backups > Saúde em dia do Drive.';
      return;
    }
    situacao.className = 'suave';
    situacao.textContent = 'Lendo os dados atuais do app…';
    try {
      r.atual = await comLimite(lerTudo(), 30000);
      r.copia = new Blob([JSON.stringify(r.atual, null, 2)], { type: 'application/json' });
    } catch (e) { situacao.className = 'erro'; situacao.textContent = erroAmigavel(e); return; }
    const b = r.backup;
    situacao.textContent = `Backup de ${b.gerado_em ? new Date(b.gerado_em).toLocaleString('pt-BR') : 'data desconhecida'}: ` +
      `${b.exames.length} exames, ${b.exame_arquivos.length} laudos, ${b.medidas.length} medições, ${b.remedios.length} remédios/suplementos, ${b.relatorios.length} relatórios, ${b.avaliacoes.length} avaliações, ${b.avaliacao_fotos.length} fotos da academia` +
      (b.semTreinos ? '' : `, ${b.treinos.length} treinos`) + (b.semRelogio ? '' : `, ${plural(b.relogio.length, 'dia', 'dias')} do relógio`) + '.' +
      (b.semTreinos ? ' Este backup é de antes da versão 10 e não tem treinos: os que estão no app não mudam.' : '') +
      (b.semRelogio ? ' Este backup não tem dados do relógio: os que estão no app não mudam.' : '');
    cartaoLaudos.hidden = false; cartaoModo.hidden = false; cartaoFim.hidden = true;
    desenhar();
  }

  function desenhar() {
    if (!r.backup || !r.atual) return;
    const plano = planejarRestauro(r.backup, r.atual, r.modo);
    const precisam = [...plano.inserir.exame_arquivos, ...plano.inserir.avaliacao_fotos];
    const mapa = casarLaudos(precisam, r.arquivos);
    const faltam = precisam.filter(a => !mapa.has(a.id));

    // Cartão 2: laudos
    trocarFilhos(cartaoLaudos, 
      el('h2', { text: '2. Laudos e fotos' }),
      precisam.length
        ? el('p', { text: `${precisam.length} arquivo(s) do backup não estão no app. Escolha os arquivos das subpastas "laudos" e "academia" do Drive (pode selecionar todos; o app usa só os que precisa, pelo nome e tamanho).` })
        : el('p', { class: 'suave', text: 'Todos os laudos e fotos do backup já estão no app. Não precisa escolher arquivos.' }),
      precisam.length ? el('label', { class: 'botao', for: 'rest-laudos' }, '📄 Escolher laudos') : null,
      precisam.length ? el('p', {}, selo(faltam.length ? 'warn' : 'ok', `Encontrados ${mapa.size} de ${precisam.length}`), faltam.length ? ` Faltam ${faltam.length}:` : '') : null,
      faltam.length ? el('ul', { class: 'suave' }, faltam.slice(0, 30).map(a => el('li', { text: `${a.nome} (${tamanhoTexto(Number(a.bytes))})` })), faltam.length > 30 ? el('li', { text: `e mais ${faltam.length - 30}` }) : null) : null,
      faltam.length ? el('p', { class: 'suave', text: 'Sem o arquivo, o exame volta sem o laudo (e a avaliação, sem a foto). Dá para rodar a restauração de novo depois, só com os arquivos que faltaram.' }) : null,
      el('input', { id: 'rest-laudos', type: 'file', multiple: true, class: 'arquivo-oculto', accept: 'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp',
        onchange: (ev) => { r.arquivos = [...ev.target.files].filter(f => f.size <= LIMITE_ARQUIVO); ev.target.value = ''; desenhar(); } }));

    // Cartão 3: modo e resumo
    const linhas = TABELAS_RESTAURO.map(t => {
      const partes = [];
      const novos = PAI_ARQUIVO[t] ? plano.inserir[t].filter(x => mapa.has(x.id)).length : plano.inserir[t].length;
      if (novos) partes.push(`${novos} a restaurar`);
      const semArquivo = PAI_ARQUIVO[t] ? plano.inserir[t].filter(x => !mapa.has(x.id)).length : 0;
      if (semArquivo) partes.push(`${semArquivo} sem arquivo`);
      if (plano.atualizar[t].length) partes.push(`${plano.atualizar[t].length} a atualizar`);
      if (plano.iguais[t]) partes.push(`${plano.iguais[t]} já no app`);
      const apagar = plano.apagar[t].length + (t === 'exame_arquivos' ? plano.laudosDeExamesApagados.length : t === 'avaliacao_fotos' ? plano.fotosDeAvaliacoesApagadas.length : 0);
      if (apagar) partes.push(`${apagar} a APAGAR`);
      return el('li', { text: `${NOMES_TABELA[t]}: ${partes.join(', ') || 'nada'}` });
    });
    const apagarTudo = ['exames', 'exame_arquivos', 'medidas', 'remedios', 'relatorios', 'avaliacoes', 'avaliacao_fotos', 'treinos', 'relogio'].flatMap(t => plano.apagar[t].map(x => ROTULO[t](x)));
    const nada = TABELAS_RESTAURO.every(t => !plano.atualizar[t].length && !plano.apagar[t].length && (PAI_ARQUIVO[t] ? !plano.inserir[t].some(x => mapa.has(x.id)) : !plano.inserir[t].length));
    trocarFilhos(resumo, 
      el('ul', {}, linhas),
      apagarTudo.length ? el('div', { class: 'faixa' },
        el('strong', { text: 'Será apagado (não está no backup):' }),
        el('ul', {}, apagarTudo.slice(0, 20).map(x => el('li', { text: x })),
          apagarTudo.length > 20 ? el('li', { text: `e mais ${apagarTudo.length - 20}` }) : null)) : null,
      nada ? el('p', {}, faltam.length ? selo('warn', 'Só faltam os laudos do item 2: escolha os arquivos') : selo('ok', 'O app já tem tudo o que está neste backup.')) : null);
    caixaSubst.hidden = r.modo !== 'substituir';
    const okSubst = r.modo !== 'substituir' || (r.copiaFeita && confirmar.value.trim().toUpperCase() === 'SUBSTITUIR');
    botaoRestaurar.disabled = r.rodando || nada || !okSubst;
    botaoRestaurar._plano = plano; botaoRestaurar._mapa = mapa;
  }

  async function baixarCopia() {
    // O arquivo já está pronto: o iPhone abre o Compartilhar no mesmo toque.
    await entregarArquivo(r.copia, `antes-de-restaurar-${hojeIso()}.json`);
    r.copiaFeita = true;
    botaoCopia.textContent = 'Cópia dos dados atuais gerada ✓';
    desenhar();
  }
  const botaoCopia = el('button', { class: 'botao', type: 'button', onclick: baixarCopia }, '💾 1º: baixar cópia dos dados atuais');

  async function restaurar() {
    const plano = botaoRestaurar._plano, mapa = botaoRestaurar._mapa;
    if (!plano || r.rodando || precisaInternet()) return;
    if (!confirm(r.modo === 'substituir'
      ? 'Substituir os dados do app pelo backup? O que não está no backup será APAGADO.'
      : 'Restaurar o que falta? Nada do que já está no app será alterado ou apagado.')) return;
    r.rodando = true; desenhar();
    const segurar = (ev) => { ev.preventDefault(); ev.returnValue = ''; };
    window.addEventListener('beforeunload', segurar);
    progresso.className = 'suave';
    let feito = null, erro = null;
    try { feito = await executarRestauro(plano, mapa, (t) => { progresso.textContent = t; }); }
    catch (e) { erro = e; }
    window.removeEventListener('beforeunload', segurar);
    try { await recarregar(); r.atual = await comLimite(lerTudo(), 30000); } catch { /* mostra o resultado mesmo assim */ }
    r.rodando = false;
    progresso.textContent = '';
    cartaoFim.hidden = false;
    trocarFilhos(cartaoFim, 
      el('h2', { text: erro ? 'Restauração interrompida' : 'Restauração concluída' }),
      erro ? el('p', { class: 'erro', text: erroAmigavel(erro) }) : null,
      erro ? el('p', { text: 'O que já foi gravado ficou no app. Toque em "Restaurar agora" de novo: ele continua do ponto em que parou.' }) : null,
      feito ? el('p', { text: `Gravados: ${feito.inseridos} registro(s) e ${feito.laudos} arquivo(s) (laudos e fotos). Atualizados: ${feito.atualizados}. Apagados: ${feito.apagados}.` }) : null,
      feito?.faltaram.length ? el('p', { class: 'suave', text: `Voltaram sem laudo (${feito.faltaram.length}): ${feito.faltaram.join('; ')}. Escolha esses arquivos e restaure de novo no modo "Completar".` }) : null,
      el('p', { class: 'suave', text: 'A lista "Remédios e suplementos.md" do notebook se atualiza sozinha em até 15 minutos.' }),
      el('a', { class: 'botao', href: '#/exames' }, 'Ver exames'));
    cartaoFim.scrollIntoView?.({ block: 'start' });
    desenhar();
  }
  botaoRestaurar.addEventListener('click', restaurar);
  confirmar.addEventListener('input', desenhar);

  const opcao = (valor, titulo, texto) => {
    const radio = el('input', { type: 'radio', name: 'rest-modo', value: valor, checked: valor === r.modo,
      onchange: () => { r.modo = valor; desenhar(); } });
    return el('label', { class: 'campo marcar' }, radio, el('span', {}, el('strong', { text: titulo }), el('br'), el('small', { text: texto })));
  };
  caixaSubst.append(
    el('p', { class: 'faixa', text: 'Antes de substituir, guarde uma cópia dos dados atuais (arquivo .json). Com ela dá para desfazer, restaurando essa cópia.' }),
    botaoCopia,
    el('div', { class: 'campo mt' }, el('label', { for: 'rest-confirmar', text: '2º: para confirmar, digite SUBSTITUIR' }), confirmar));
  cartaoModo.append(
    el('h2', { text: '3. Como restaurar' }),
    opcao('completar', 'Completar (recomendado)', 'Só acrescenta o que falta no app. Não altera nem apaga nada.'),
    opcao('substituir', 'Substituir tudo pelo backup', 'O app fica igual ao backup: atualiza o que mudou e APAGA o que não está nele.'),
    resumo, caixaSubst,
    el('div', { class: 'acoes' }, botaoRestaurar), progresso);

  mostrar(
    el('h1', { text: 'Restaurar backup' }),
    voltar('#/ajustes'),
    el('section', { class: 'cartao' },
      el('h2', { text: '1. Arquivo do backup' }),
      el('p', { text: 'No Google Drive: Backups > Saúde em dia > backup-saude-em-dia-AAAA-MM-DD.json (o de data mais recente). Também serve o arquivo do botão "Gerar backup agora".' }),
      el('label', { class: 'botao principal', for: 'rest-json' }, '📥 Escolher arquivo do backup'),
      el('input', { id: 'rest-json', type: 'file', class: 'arquivo-oculto', accept: 'application/json,.json,text/plain',
        onchange: (ev) => { escolherJson(ev.target.files[0]); ev.target.value = ''; } }),
      situacao),
    cartaoLaudos, cartaoModo, cartaoFim);
}

// ---------------------------------------------------------------------
// Relatório para o médico: as mesmas 7 seções do painel aprovado em
// 14/11/2026. Seções 1, 2, 3, 5 e 6 vêm do relatório importado; 4 (IMC)
// e 7 (remédios) vêm ao vivo das tabelas do app.
// ---------------------------------------------------------------------

/** Texto com trechos **em negrito** (marcação simples, sem HTML). */
function textoRico(tag, texto, props = {}) {
  const partes = String(texto || '').split(/\*\*(.+?)\*\*/g);
  return el(tag, props, partes.map((p, i) => i % 2 ? el('strong', { text: p }) : p));
}
const selo = (tipo, texto) => el('span', { class: `pilula ${['alert', 'warn', 'ok', 'info'].includes(tipo) ? tipo : 'info'}`, text: texto });

/** Gráfico de linha em SVG, montado elemento por elemento (sem HTML). */
function grafico(g) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs, texto) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const W = 320, H = 150, L = 40, R = 14, T = 16, B = 26;
  const pts = g.pontos || [];
  const vals = pts.map(p => Number(p.valor));
  const fmt = (v) => numeroBr(v, g.casas ?? 1);
  let mn = Math.min(...vals, g.min > 0 ? g.min : Math.min(...vals));
  const mx = Math.max(...vals, g.max);
  const pad = (mx - mn) * 0.15 || 1;
  let y0 = Math.max(0, mn - pad); const y1 = mx + pad;
  if (g.min === 0) y0 = Math.max(0, Math.min(...vals) - (mx - Math.min(...vals)) * 0.6);
  const X = (i) => L + (pts.length === 1 ? 0 : (W - L - R) * i / (pts.length - 1));
  const Y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const fora = (v) => v > g.max || v < g.min;
  const ultimo = vals[vals.length - 1];
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${g.titulo}: ` + pts.map(p => `${p.data} ${fmt(p.valor)}`).join(', ') });
  const topo = Y(Math.min(g.max, y1)), base = Y(Math.max(g.min, y0));
  s.append(svg('rect', { x: L, y: topo.toFixed(1), width: W - L - R, height: Math.max(0, base - topo).toFixed(1), class: 'g-faixa' }));
  s.append(svg('line', { x1: L, x2: W - R, y1: Y(g.max).toFixed(1), y2: Y(g.max).toFixed(1), class: 'g-limite' }));
  s.append(svg('text', { x: L - 6, y: (Y(g.max) + 4).toFixed(1), 'text-anchor': 'end', class: 'g-rotulo' }, String(g.max).replace('.', ',')));
  s.append(svg('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.valor).toFixed(1)}`).join(' '), class: 'g-linha' }));
  pts.forEach((p, i) => {
    const ancora = i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle';
    s.append(svg('circle', { cx: X(i).toFixed(1), cy: Y(p.valor).toFixed(1), r: i === pts.length - 1 ? 4.5 : 3.5, class: fora(p.valor) ? 'g-ponto fora' : 'g-ponto' }));
    s.append(svg('text', { x: X(i).toFixed(1), y: (Y(p.valor) - 9).toFixed(1), 'text-anchor': ancora, class: 'g-valor' }, fmt(p.valor)));
    s.append(svg('text', { x: X(i).toFixed(1), y: H - 8, 'text-anchor': ancora, class: 'g-rotulo' }, p.data));
  });
  return el('div', { class: 'grafico' },
    el('div', { class: 'grafico-titulo' }, el('b', { text: g.titulo }), el('span', { text: g.unidade + (fora(ultimo) ? ' · fora da faixa' : '') })),
    s, el('p', { text: g.nota || '' }));
}

function proximaMedicao(iso) {
  const d = new Date(iso + 'T12:00:00');
  d.setMonth(d.getMonth() + 3);
  return d.toLocaleDateString('pt-BR');
}

/** Seção 4 (IMC), ao vivo. Mesmos textos e cálculos do painel. */
function secaoImc(r) {
  const lista = estado.dados.medidas; // mais recente primeiro
  const u = lista[0], p = lista[1];
  // Medição feita só com o peso (ex.: avaliação do personal): mostra a última cintura medida, com a data.
  const uc = lista.find(m => m.cintura_cm != null) || null;
  let ultima;
  if (!u) {
    ultima = el('p', { class: 'vazio', text: 'Nenhuma medição registrada ainda. Ao informar data, peso, altura e cintura, o primeiro cálculo aparece aqui e na tabela.' });
  } else {
    const imc = Number(u.imc);
    let mudanca = '';
    if (p) {
      const dk = Number(u.peso_kg) - Number(p.peso_kg);
      mudanca = ` Desde ${dataBr(p.data)}: IMC ${sinal(u.imc - p.imc)}, peso ${sinal(dk)} kg` +
        (u.cintura_cm != null && p.cintura_cm != null ? `, cintura ${sinal(Number(u.cintura_cm) - Number(p.cintura_cm))} cm` : '') + '.';
    }
    const cat = imc < 18.5 ? 'abaixo de 18,5' : imc < 25 ? 'faixa de 18,5 a 24,9' : imc < 30 ? 'faixa de 25 a 29,9' : '30 ou mais';
    ultima = el('div', {},
      el('div', { class: 'imc-grande' }, el('strong', { text: numeroBr(imc, 1) }),
        el('span', { text: `kg/m² em ${dataBr(u.data)} (${numeroBr(u.peso_kg, 1)} kg, ${numeroBr(u.altura_m, 2)} m)` })),
      el('p', { class: 'suave' }, `Pela tabela da OMS para adultos, ${cat}. O número sozinho não descreve a saúde: compare com a cintura e com a evolução ao longo do tempo.${mudanca}`),
      uc ? el('p', { class: 'suave' }, el('strong', { text: `Cintura ${numeroBr(uc.cintura_cm, 1)} cm` }), uc !== u ? ` (última medida, em ${dataBr(uc.data)})` : '', ', relação cintura/altura ',
        el('strong', { text: numeroBr(uc.cintura_altura, 2) }), ` (${Number(uc.cintura_altura) < 0.5 ? 'abaixo de 0,5, a referência do NICE' : 'igual ou acima de 0,5, a referência do NICE'}).`) : null,
      u.observacoes ? el('p', { class: 'suave', text: 'Obs.: ' + u.observacoes }) : null,
      el('p', { class: 'suave', text: `Próxima medição sugerida: a partir de ${proximaMedicao(u.data)}.` }));
  }
  const linhas = lista.map((m, i) => el('tr', {},
    el('td', { text: dataBr(m.data) }), el('td', { class: 'num', text: numeroBr(m.peso_kg, 1) }), el('td', { class: 'num', text: numeroBr(m.altura_m, 2) }),
    el('td', { class: 'num' }, el('strong', { text: numeroBr(m.imc, 1) })), el('td', { class: 'num', text: lista[i + 1] ? sinal(m.imc - lista[i + 1].imc) : 'primeira' }),
    el('td', { class: 'num', text: m.cintura_cm != null ? numeroBr(m.cintura_cm, 1) : '' }), el('td', { class: 'num', text: m.cintura_altura != null ? numeroBr(m.cintura_altura, 2) : '' })));
  return [
    r?.imc?.intro ? el('p', { text: r.imc.intro }) : null,
    blocoAcademiaRelatorio(),
    el('div', { class: 'cartao' }, el('h3', { text: 'Medição mais recente' }), ultima,
      el('a', { class: 'botao pequeno nao-imprimir', href: '#/medidas/nova' }, '⚖ Registrar medição')),
    el('div', { class: 'cartao' }, el('h3', { text: 'Histórico' }),
      el('div', { class: 'tabela-rolagem' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Data', 'Peso (kg)', 'Altura (m)', 'IMC', 'Variação IMC', 'Cintura (cm)', 'Cintura/altura'].map((t, i) => el('th', { class: i ? 'num' : null, text: t })))),
        el('tbody', {}, linhas.length ? linhas : el('tr', {}, el('td', { colspan: 7, class: 'suave', text: 'Sem registros. A meta é uma medição a cada 3 meses.' }))))),
      (r?.imc?.referencias || []).map(t => el('p', { class: 'suave', text: t })))
  ];
}

/** Seção 7 (remédios e suplementos), ao vivo da lista oficial. */
function secaoRemedios(r) {
  const { remedios } = estado.dados;
  const emUso = remedios.filter(x => x.em_uso), antes = remedios.filter(x => !x.em_uso);
  const datas = remedios.map(x => String(x.atualizado_em || '').slice(0, 10)).filter(Boolean).sort();
  const intro = String(r?.remedios?.intro || 'Tudo o que Rafael toma hoje, conforme informado por ele.').replace(/\s*Situação em [\d/]+\.?\s*$/, '');
  const linha = (x) => el('div', { class: 'cartao remedio' },
    el('h3', {}, x.nome), x.descricao ? el('p', { class: 'suave sem-margem', text: x.descricao }) : null,
    el('dl', {}, [['Dose', x.dose], ['Horário', x.horario], ['Frequência', x.frequencia], ['Desde', x.desde], ['Origem', x.origem], ['Observações', x.observacoes]]
      .filter(([, v]) => v).map(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])));
  return [
    el('p', {}, intro, datas.length ? ` Situação em ${dataBr(datas[datas.length - 1])}.` : ''),
    emUso.length ? emUso.map(linha) : el('p', { class: 'vazio', text: 'Nenhum item em uso registrado.' }),
    r?.remedios?.nota ? el('p', { class: 'suave', text: r.remedios.nota }) : null,
    antes.length ? [el('h3', { text: 'Uso anterior' }),
      el('div', { class: 'tabela-rolagem' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Período' }), el('th', { text: 'Item' }), el('th', { text: 'Detalhes' }))),
        el('tbody', {}, antes.map(x => el('tr', {}, el('td', { text: [x.desde, x.ate].filter(Boolean).join(' a ') }), el('td', { class: 'quebra', text: x.nome }), el('td', { class: 'quebra', text: x.observacoes || '' }))))))] : null,
    el('a', { class: 'botao pequeno nao-imprimir', href: '#/remedios' }, 'Editar lista')
  ];
}

// ---------------------------------------------------------------------
// PDF do relatório, montado no próprio aparelho.
// Motivo: no iPhone, o app instalado na tela de início não abre a tela de
// impressão (window.print não faz nada). O PDF é entregue pelo menu
// Compartilhar (WhatsApp, Arquivos, Imprimir) ou baixado no Windows.
// Fonte Helvetica padrão do PDF (codificação WinAnsi, com acentos).
// ---------------------------------------------------------------------
const LARGURAS_PDF = { n: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 761, 556, 556, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 556, 611, 556, 556, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 556, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500], b: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 761, 556, 611, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 611, 611, 611, 611, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 611, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556] };
const TROCAS_PDF = { 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2026: 0x85, 0x20AC: 0x80, 0x03BC: 0xB5 };

/** Texto -> códigos WinAnsi (0 a 255). Caractere sem equivalente vira "?". */
function codigosPdf(t) {
  const s = String(t ?? '').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/→/g, '->').replace(/−/g, '-').replace(/[  ]/g, ' ').replace(/[\r\n\t]+/g, ' ');
  const out = [];
  for (const ch of s) {
    const c = ch.codePointAt(0);
    out.push((c >= 32 && c <= 126) || (c >= 160 && c <= 255) ? c : (TROCAS_PDF[c] ?? 63));
  }
  return out;
}
function larguraPdf(t, negrito, tam) {
  const tab = negrito ? LARGURAS_PDF.b : LARGURAS_PDF.n;
  return codigosPdf(t).reduce((s, c) => s + (tab[c - 32] ?? 556), 0) * tam / 1000;
}
function textoPdf(t) {
  return '(' + codigosPdf(t).map(c => c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : String.fromCharCode(c)).join('') + ')';
}

/** sel: seções escolhidas (ids de SECOES). Sem sel = todas. */
function gerarPdfRelatorio(sel = new Set(['resumo', 'exames', 'evolucao', 'imc', 'medico', 'limites', 'uso'])) {
  const rel = estado.dados.relatorio, r = rel.conteudo;
  const W = 595.28, H = 841.89, M = 42, LARG = W - 2 * M;
  const COR = { texto: '0.12 0.16 0.16', suave: '0.36 0.42 0.40', destaque: '0.12 0.48 0.43', alerta: '0.70 0.27 0.18', aviso: '0.60 0.38 0', ok: '0.18 0.48 0.29', linha: '0.85 0.89 0.88', faixa: '0.91 0.94 0.94' };
  const COR_TIPO = { alert: COR.alerta, warn: COR.aviso, ok: COR.ok, info: COR.destaque };
  const paginas = [];
  let ops, y;
  const novaPagina = () => { ops = []; paginas.push(ops); y = H - M; };
  const garantir = (h) => { if (y - h < M + 18) novaPagina(); };
  novaPagina();

  /** Escreve um parágrafo com trechos (negrito/cor) e quebra de linha. */
  function paragrafo(trechos, { tam = 10, x = M, largura = LARG, cor = COR.texto, antes = 0, depois = 5 } = {}) {
    if (typeof trechos === 'string') trechos = String(trechos).split(/\*\*(.+?)\*\*/g).map((t, i) => ({ t, b: i % 2 === 1 }));
    const palavras = [];
    for (const tr of trechos) {
      for (const p of String(tr.t ?? '').split(/(\s+)/)) {
        if (!p) continue;
        if (/^\s+$/.test(p)) { palavras.push({ t: ' ', b: tr.b, c: tr.c, espaco: true }); continue; }
        // Palavra maior que a linha (ex.: link): quebra por caractere.
        let resto = p;
        while (larguraPdf(resto, tr.b, tam) > largura) {
          let n = resto.length - 1;
          while (n > 1 && larguraPdf(resto.slice(0, n), tr.b, tam) > largura) n--;
          palavras.push({ t: resto.slice(0, n), b: tr.b, c: tr.c });
          palavras.push({ quebra: true });
          resto = resto.slice(n);
        }
        palavras.push({ t: resto, b: tr.b, c: tr.c });
      }
    }
    const linhas = [[]];
    let usado = 0;
    for (const p of palavras) {
      if (p.quebra) { linhas.push([]); usado = 0; continue; }
      const w = larguraPdf(p.t, p.b, tam);
      if (p.espaco) { if (usado > 0) { linhas[linhas.length - 1].push(p); usado += w; } continue; }
      if (usado > 0 && usado + w > largura) { linhas.push([]); usado = 0; }
      linhas[linhas.length - 1].push(p); usado += w;
    }
    const alt = tam * 1.38;
    y -= antes;
    for (const linha of linhas) {
      while (linha.length && linha[linha.length - 1].espaco) linha.pop();
      if (!linha.length) continue;
      garantir(alt);
      y -= alt;
      let s = `BT ${x.toFixed(2)} ${(y + tam * 0.3).toFixed(2)} Td`;
      for (const p of linha) s += ` /${p.b ? 'F2' : 'F1'} ${tam} Tf ${p.c || cor} rg ${textoPdf(p.t)} Tj`;
      ops.push(s + ' ET');
    }
    y -= depois;
  }
  const linhaH = (cor = COR.linha) => { ops.push(`${cor} RG 0.6 w ${M} ${y.toFixed(2)} m ${W - M} ${y.toFixed(2)} l S`); };
  function secao(n, titulo) {
    garantir(60);
    y -= 14;
    paragrafo([{ t: `${n}  `, b: true, c: COR.suave }, { t: titulo, b: true, c: COR.destaque }], { tam: 14, depois: 2 });
    linhaH(); y -= 8;
  }
  const selo = (tipo, texto) => ({ t: String(texto).toUpperCase() + '  ', b: true, c: COR_TIPO[tipo] || COR.destaque });

  /** Gráfico de linha (mesma lógica da tela). */
  function grafico(g, x, topo, w, h) {
    const pts = g.pontos || [], vals = pts.map(p => Number(p.valor));
    const fmt = (v) => numeroBr(v, g.casas ?? 1);
    let mn = Math.min(...vals, g.min > 0 ? g.min : Math.min(...vals));
    const mx = Math.max(...vals, g.max);
    const pad = (mx - mn) * 0.15 || 1;
    let y0 = Math.max(0, mn - pad); const y1 = mx + pad;
    if (g.min === 0) y0 = Math.max(0, Math.min(...vals) - (mx - Math.min(...vals)) * 0.6);
    const L = x + 26, R = x + w - 8, T = topo - 12, B = topo - h + 16;
    const X = (i) => L + (pts.length === 1 ? 0 : (R - L) * i / (pts.length - 1));
    const Y = (v) => B + (T - B) * (v - y0) / (y1 - y0);
    const yt = Y(Math.min(g.max, y1)), yb = Y(Math.max(g.min, y0));
    ops.push(`${COR.faixa} rg ${L.toFixed(2)} ${yb.toFixed(2)} ${(R - L).toFixed(2)} ${Math.max(0, yt - yb).toFixed(2)} re f`);
    ops.push(`${COR.suave} RG 0.5 w [2 2] 0 d ${L.toFixed(2)} ${Y(g.max).toFixed(2)} m ${R.toFixed(2)} ${Y(g.max).toFixed(2)} l S [] 0 d`);
    const rot = (tx, xx, yy, tam, cor, ancora, neg = false) => {
      const dx = ancora === 'end' ? -larguraPdf(tx, neg, tam) : ancora === 'middle' ? -larguraPdf(tx, neg, tam) / 2 : 0;
      ops.push(`BT /${neg ? 'F2' : 'F1'} ${tam} Tf ${cor} rg ${(xx + dx).toFixed(2)} ${yy.toFixed(2)} Td ${textoPdf(tx)} Tj ET`);
    };
    rot(String(g.max).replace('.', ','), L - 3, Y(g.max) - 2.5, 6.5, COR.suave, 'end');
    ops.push(`${COR.destaque} RG 1.3 w ` + pts.map((p, i) => `${X(i).toFixed(2)} ${Y(p.valor).toFixed(2)} ${i ? 'l' : 'm'}`).join(' ') + ' S');
    pts.forEach((p, i) => {
      const fora = p.valor > g.max || p.valor < g.min;
      const anc = i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle';
      ops.push(`${fora ? COR.alerta : COR.destaque} rg ${(X(i) - 2.2).toFixed(2)} ${(Y(p.valor) - 2.2).toFixed(2)} 4.4 4.4 re f`);
      rot(fmt(p.valor), X(i), Y(p.valor) + 5, 7, COR.texto, anc, true);
      rot(p.data, X(i), topo - h + 4, 6.5, COR.suave, anc);
    });
  }

  // Cabeçalho
  paragrafo([{ t: (r.subtitulo || '').toUpperCase(), b: true, c: COR.destaque }], { tam: 8, depois: 2 });
  paragrafo([{ t: r.titulo, b: true }], { tam: 18, depois: 4 });
  paragrafo((r.meta || []).join('   ·   '), { tam: 8.5, cor: COR.suave, depois: 4 });
  paragrafo(r.aviso || '', { tam: 8.5, cor: COR.suave, depois: 2 });
  const nomesSel = SECOES.map(([id, nome], i) => [id, `${i + 1}. ${nome}`]).filter(([id]) => sel.has(id)).map(([, n]) => n);
  paragrafo(`PDF gerado pelo app em ${dataBr(hojeIso())}. Relatório de ${dataBr(rel.atualizado_em)}; IMC e remédios conforme o app nesta data.` +
    (nomesSel.length < SECOES.length ? ` Seções incluídas: ${nomesSel.join(', ')}.` : ''), { tam: 8, cor: COR.suave });

  // 1. Resumo
  if (sel.has('resumo')) {
    secao(1, 'Resumo simples');
    paragrafo(r.resumo.texto, { tam: 10.5, depois: 8 });
    for (const c of r.resumo.cartoes || []) {
      paragrafo([selo(c.tipo, c.selo), { t: c.titulo, b: true }], { depois: 1 });
      paragrafo(c.texto, { tam: 9.5, x: M + 10, largura: LARG - 10, depois: 7 });
    }
    for (const c of r.resumo.contexto || []) paragrafo([{ t: c.rotulo + ': ', b: true, c: COR.suave }, { t: c.texto }], { tam: 9, depois: 2 });
  }

  // 2. Exames
  if (sel.has('exames')) {
    secao(2, 'Exames');
    paragrafo(r.exames.intro || '', { tam: 9, cor: COR.suave, depois: 6 });
    const SINAIS = { hi: ['acima', 'alert'], lo: ['abaixo', 'warn'], lim: ['atenção', 'warn'] };
    for (const x of r.exames.itens || []) {
      const s = SINAIS[x.sinal];
      garantir(40);
      paragrafo([{ t: x.nome, b: true }, { t: `  (${x.data})   ` , c: COR.suave }, { t: x.resultado, b: true }, s ? { t: '   ' + s[0].toUpperCase(), b: true, c: COR_TIPO[s[1]] } : { t: '' }], { tam: 9.5, depois: 0 });
      paragrafo((x.referencia ? 'ref. ' + x.referencia + '. ' : '') + x.explicacao, { tam: 8.5, cor: COR.suave, x: M + 10, largura: LARG - 10, depois: 5 });
    }
  }

  // 3. Evolução
  if (sel.has('evolucao')) {
    secao(3, 'Evolução');
    paragrafo(r.evolucao?.intro || '', { tam: 9, cor: COR.suave, depois: 6 });
    const gs = r.evolucao?.graficos || [];
    const gw = (LARG - 14) / 2, gh = 110;
    for (let i = 0; i < gs.length; i += 2) {
      garantir(gh + 60);
      const topo = y;
      let fundo = y;
      for (let k = 0; k < 2 && i + k < gs.length; k++) {
        const g = gs[i + k], gx = M + k * (gw + 14);
        y = topo;
        paragrafo([{ t: g.titulo, b: true }, { t: '  ' + g.unidade, c: COR.suave }], { tam: 9, x: gx, largura: gw, depois: 2 });
        grafico(g, gx, y, gw, gh);
        y -= gh + 2;
        paragrafo(g.nota || '', { tam: 7.5, cor: COR.suave, x: gx, largura: gw, depois: 10 });
        fundo = Math.min(fundo, y);
      }
      y = fundo;
    }
    for (const t of r.evolucao?.tendencias || []) paragrafo([selo(t.tipo, t.selo), ...String(t.texto).split(/\*\*(.+?)\*\*/g).map((s, j) => ({ t: s, b: j % 2 === 1 }))], { tam: 9.5, depois: 5 });
  }

  // 4. IMC (ao vivo)
  if (sel.has('imc')) {
    secao(4, tituloSecaoImc());
    if (r.imc?.intro) paragrafo(r.imc.intro, { tam: 9, cor: COR.suave, depois: 6 });
    const academia = linhasAcademiaRelatorio();
    if (academia.length) {
      const { a, r: ra0, ant } = academia[0], rant = ant ? composicao(ant) : null;
      const vv = (x, z, u) => rant && x != null && z != null ? ` (${variacao(x, z, u)})` : '';
      paragrafo([{ t: `Avaliação do personal em ${dataBr(a.data)}`, b: true, c: COR.destaque }], { tam: 10.5, depois: 2 });
      paragrafo(ra0.gordura != null
        ? [{ t: `Gordura ${numeroCurto(ra0.gordura)}%`, b: true }, { t: vv(ra0.gordura, rant?.gordura, ' ponto(s)') + '; ' },
          { t: `massa magra ${numeroCurto(ra0.massaMagra)} kg`, b: true }, { t: vv(ra0.massaMagra, rant?.massaMagra, ' kg') + '; ' },
          { t: `massa gorda ${numeroCurto(ra0.massaGorda)} kg` }, { t: vv(ra0.massaGorda, rant?.massaGorda, ' kg') + '; ' },
          { t: `soma das 7 dobras ${numeroCurto(ra0.soma)} mm` }, { t: vv(ra0.soma, rant?.soma, ' mm') + '.' }]
        : 'Avaliação sem as 7 dobras completas; o % de gordura não foi calculado.', { tam: 10, depois: 2 });
      paragrafo((ant ? `Variação desde ${dataBr(ant.data)}.` : 'Primeira avaliação; a variação aparece a partir da próxima.') +
        (ra0.rcq != null ? ` Cintura/quadril ${numeroBr(ra0.rcq, 2)}.` : ''), { tam: 9, cor: COR.suave, depois: 2 });
      const colA = [['Data', 0], ['Peso (kg)', 80], ['Gordura (%)', 160], ['Massa magra (kg)', 250], ['Soma dobras (mm)', 360]];
      const linhaA = (vals, neg, cor) => { garantir(14); y -= 13; ops.push(`BT ${M} ${(y + 3).toFixed(2)} Td ` + vals.map((v, i) => `/${neg ? 'F2' : 'F1'} 8.5 Tf ${cor} rg ${i ? (colA[i][1] - colA[i - 1][1]) + ' 0 Td ' : ''}${textoPdf(v)} Tj`).join(' ') + ' ET'); };
      linhaA(colA.map(c => c[0]), true, COR.suave);
      for (const { a: x, r: rx } of academia) linhaA([dataBr(x.data), numeroCurto(x.peso_kg), rx.gordura != null ? numeroCurto(rx.gordura) : '', rx.massaMagra != null ? numeroCurto(rx.massaMagra) : '', rx.soma != null ? numeroCurto(rx.soma) : ''], false, COR.texto);
      y -= 4;
      paragrafo(NOTA_METODO_ACADEMIA, { tam: 8, cor: COR.suave, depois: 8 });
    }
    const med = estado.dados.medidas;
    if (!med.length) paragrafo('Nenhuma medição registrada.', { tam: 9.5 });
    else {
      const u = med[0];
      paragrafo([{ t: `IMC ${numeroBr(u.imc, 1)} kg/m²`, b: true }, { t: ` em ${dataBr(u.data)} (${numeroBr(u.peso_kg, 1)} kg, ${numeroBr(u.altura_m, 2)} m)` + (u.cintura_cm != null ? `; cintura ${numeroBr(u.cintura_cm, 1)} cm, cintura/altura ${numeroBr(u.cintura_altura, 2)}` : '') + '.' }], { tam: 10.5, depois: 2 });
      paragrafo(`Próxima medição sugerida: a partir de ${proximaMedicao(u.data)}.`, { tam: 9, cor: COR.suave, depois: 6 });
      const cols = [['Data', 0], ['Peso (kg)', 80], ['Altura (m)', 150], ['IMC', 220], ['Variação', 270], ['Cintura (cm)', 330], ['Cint./alt.', 410]];
      const linhaTab = (vals, neg, cor) => { garantir(14); y -= 13; ops.push(`BT ${M} ${(y + 3).toFixed(2)} Td ` + vals.map((v, i) => `/${neg ? 'F2' : 'F1'} 8.5 Tf ${cor} rg ${i ? (cols[i][1] - cols[i - 1][1]) + ' 0 Td ' : ''}${textoPdf(v)} Tj`).join(' ') + ' ET'); };
      linhaTab(cols.map(c => c[0]), true, COR.suave);
      med.forEach((m, i) => linhaTab([dataBr(m.data), numeroBr(m.peso_kg, 1), numeroBr(m.altura_m, 2), numeroBr(m.imc, 1), med[i + 1] ? sinal(m.imc - med[i + 1].imc) : 'primeira', m.cintura_cm != null ? numeroBr(m.cintura_cm, 1) : '', m.cintura_altura != null ? numeroBr(m.cintura_altura, 2) : ''], false, COR.texto));
      y -= 6;
    }
    for (const t of r.imc?.referencias || []) paragrafo(t, { tam: 8, cor: COR.suave, depois: 3 });
  }

  // 5. Médico
  if (sel.has('medico')) {
    secao(5, 'O que conversar com o médico');
    (r.medico || []).forEach((q, i) => paragrafo([{ t: `${i + 1}.  `, b: true, c: COR.destaque }, ...String(q).split(/\*\*(.+?)\*\*/g).map((s, j) => ({ t: s, b: j % 2 === 1 }))], { tam: 9.5, depois: 4 }));
  }

  // 6. Limitações e fontes
  if (sel.has('limites')) {
    secao(6, 'Limitações');
    for (const t of r.limitacoes || []) paragrafo([{ t: '•  ', c: COR.destaque }, ...String(t).split(/\*\*(.+?)\*\*/g).map((s, j) => ({ t: s, b: j % 2 === 1 }))], { tam: 9.5, depois: 3 });
    if ((r.fontes || []).length) {
      paragrafo([{ t: 'Fontes de informação geral', b: true }], { tam: 9.5, antes: 6, depois: 2 });
      for (const f of r.fontes) paragrafo(`${f.titulo}: ${f.url}`, { tam: 7.5, cor: COR.suave, depois: 1 });
    }
  }

  // 7. Remédios (ao vivo)
  if (sel.has('uso')) {
    secao(7, 'Remédios e suplementos em uso');
    const datas = estado.dados.remedios.map(x => String(x.atualizado_em || '').slice(0, 10)).filter(Boolean).sort();
    paragrafo(String(r.remedios?.intro || '').replace(/\s*Situação em [\d/]+\.?\s*$/, '') + (datas.length ? ` Situação em ${dataBr(datas[datas.length - 1])}.` : ''), { tam: 9, cor: COR.suave, depois: 6 });
    for (const x of estado.dados.remedios.filter(x => x.em_uso)) {
      garantir(40);
      paragrafo([{ t: x.nome, b: true }, x.descricao ? { t: ': ' + x.descricao, c: COR.suave } : { t: '' }], { tam: 10, depois: 1 });
      paragrafo([['Dose', x.dose], ['Horário', x.horario], ['Frequência', x.frequencia], ['Desde', x.desde], ['Origem', x.origem]].filter(([, v]) => v).flatMap(([k, v]) => [{ t: k + ': ', b: true, c: COR.suave }, { t: v + '.  ' }]), { tam: 8.5, x: M + 10, largura: LARG - 10, depois: 1 });
      if (x.observacoes) paragrafo([{ t: 'Obs.: ', b: true, c: COR.suave }, { t: x.observacoes }], { tam: 8.5, x: M + 10, largura: LARG - 10, depois: 6 });
    }
    if (r.remedios?.nota) paragrafo(r.remedios.nota, { tam: 8.5, cor: COR.suave, antes: 2, depois: 6 });
    const antes = estado.dados.remedios.filter(x => !x.em_uso);
    if (antes.length) {
      paragrafo([{ t: 'Uso anterior', b: true }], { tam: 10, antes: 4, depois: 2 });
      for (const x of antes) paragrafo([{ t: [x.desde, x.ate].filter(Boolean).join(' a ') + ': ', b: true, c: COR.suave }, { t: x.nome + (x.observacoes ? '. ' + x.observacoes : '') }], { tam: 8.5, depois: 3 });
    }
  }

  y -= 8;
  for (const t of r.rodape || []) paragrafo(t, { tam: 7.5, cor: COR.suave, depois: 1 });

  // Rodapé de cada página e montagem do arquivo PDF
  const total = paginas.length;
  paginas.forEach((p, i) => p.push(`BT /F1 7.5 Tf ${COR.suave} rg ${M} 24 Td ${textoPdf(`${r.titulo} · página ${i + 1} de ${total}`)} Tj ET`));
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const kids = [];
  paginas.forEach((p, i) => {
    const np = 5 + i * 2, nc = np + 1;
    const conteudo = p.join('\n');
    kids.push(`${np} 0 R`);
    objs[np] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${nc} 0 R >>`;
    objs[nc] = `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Count ${total} /Kids [${kids.join(' ')}] >>`;
  let pdf = '%PDF-1.4\n%âãÏÓ\n';
  const offsets = [];
  for (let n = 1; n < objs.length; n++) { offsets[n] = pdf.length; pdf += `${n} 0 obj\n${objs[n]}\nendobj\n`; }
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info << /Title ${textoPdf(r.titulo)} /Producer (Saude em dia) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff; // tudo é WinAnsi (1 byte por caractere)
  return new Blob([bytes], { type: 'application/pdf' });
}

async function compartilharPdfRelatorio(sel) {
  try {
    const parcial = sel && sel.size < SECOES.length ? ' (parcial)' : '';
    const nome = `Saúde em dia, ${estado.dados.relatorio.conteudo.titulo.replace(/^Saúde em dia:\s*/, '')} (${dataBr(hojeIso()).replace(/\//g, '-')})${parcial}.pdf`;
    await entregarArquivo(gerarPdfRelatorio(sel), nome);
  } catch (e) { alert('Não foi possível gerar o PDF: ' + (e?.message || e)); }
}

/** Painel para escolher as seções do PDF (todas marcadas no início). */
function painelPdf() {
  const caixas = SECOES.map(([id, nome], i) => {
    const c = el('input', { type: 'checkbox', checked: true });
    c.dataset.secao = id;
    return el('label', { class: 'campo marcar sem-margem' }, c, `${i + 1}. ${nome}`);
  });
  const lista = el('div', { class: 'lista-secoes' }, caixas);
  const marcadas = () => new Set([...lista.querySelectorAll('input:checked')].map(c => c.dataset.secao));
  const botaoGerar = el('button', { class: 'botao principal', type: 'button' }, '📄 Gerar e enviar PDF');
  const atualizar = () => {
    const n = marcadas().size;
    botaoGerar.disabled = n === 0;
    botaoGerar.textContent = n === SECOES.length ? '📄 Gerar e enviar PDF (completo)' : `📄 Gerar e enviar PDF (${n} de ${SECOES.length})`;
  };
  lista.addEventListener('change', atualizar);
  // O PDF é montado e entregue no mesmo toque (o iPhone exige isso para abrir o Compartilhar).
  botaoGerar.addEventListener('click', () => compartilharPdfRelatorio(marcadas()));
  const todas = (v) => { for (const c of lista.querySelectorAll('input')) c.checked = v; atualizar(); };
  const painel = el('section', { class: 'cartao painel-pdf nao-imprimir', hidden: true },
    el('h3', { text: 'O que vai no PDF?' }),
    el('div', { class: 'acoes topo-0' },
      el('button', { class: 'botao pequeno', type: 'button', onclick: () => todas(true) }, 'Marcar todas'),
      el('button', { class: 'botao pequeno', type: 'button', onclick: () => todas(false) }, 'Desmarcar todas')),
    lista,
    el('p', { class: 'suave', text: 'O cabeçalho (nome, datas e aviso) sempre vai. As seções saem com a mesma numeração do relatório.' }),
    el('div', { class: 'acoes' }, botaoGerar, el('button', { class: 'botao', type: 'button', onclick: () => { painel.hidden = true; } }, 'Fechar')));
  atualizar();
  return painel;
}

const tituloSecaoImc = () => avaliacoesDe().length ? 'IMC e composição corporal' : 'IMC';
const SECOES = [['resumo', 'Resumo simples'], ['exames', 'Exames'], ['evolucao', 'Evolução'], ['imc', 'IMC e composição'], ['medico', 'Conversar com o médico'], ['limites', 'Limitações'], ['uso', 'Remédios e suplementos']];

function telaRelatorio(irPara) {
  const rel = estado.dados.relatorio;
  const r = rel?.conteudo;
  if (!r) {
    return mostrar(el('h1', { text: 'Relatório para o médico' }),
      el('p', { class: 'aviso', text: 'Nenhum relatório importado ainda. Em Ajustes > Importar dados, escolha o arquivo .json preparado pelo Claude.' }),
      el('a', { class: 'botao principal', href: '#/ajustes' }, 'Ir para Ajustes'));
  }
  const secao = (id, n, titulo, ...conteudo) => el('section', { id: 'sec-' + id, class: 'secao' },
    el('div', { class: 'secao-titulo' }, el('span', { class: 'secao-num', text: String(n) }), el('h2', { text: titulo })), ...conteudo);

  // 2. Exames, com filtros
  const listaEx = el('div', { class: 'lista-exames' });
  const SINAIS = { hi: ['acima', 'alert'], lo: ['abaixo', 'warn'], lim: ['atenção', 'warn'] };
  const filtros = el('div', { class: 'filtros', role: 'group', 'aria-label': 'Filtrar exames' });
  function desenharExames(f) {
    for (const b of filtros.children) b.setAttribute('aria-pressed', String(b.dataset.f === f));
    listaEx.replaceChildren(...(r.exames.itens || []).filter(x => f === 'todos' ? true : f === 'atencao' ? !!x.sinal : x.grupo === f).map(x =>
      el('div', { class: 'exame-linha' },
        el('div', { class: 'exame-cab' }, el('strong', { text: x.nome }), el('span', { class: 'suave', text: x.data })),
        el('div', { class: 'exame-res' }, x.resultado, x.sinal && SINAIS[x.sinal] ? [' ', selo(SINAIS[x.sinal][1], SINAIS[x.sinal][0])] : null),
        x.referencia ? el('div', { class: 'suave', text: 'ref. ' + x.referencia }) : null,
        el('p', { class: 'sem-margem', text: x.explicacao }))));
  }
  for (const f of r.exames.filtros || []) {
    const b = el('button', { type: 'button', class: 'filtro', 'aria-pressed': 'false' }, f.nome);
    b.dataset.f = f.id;
    b.addEventListener('click', () => desenharExames(f.id));
    filtros.append(b);
  }
  desenharExames('todos');

  const painel = painelPdf();
  const sumario = el('nav', { class: 'sumario nao-imprimir', 'aria-label': 'Seções do relatório' },
    SECOES.map(([id, nome], i) => el('button', { type: 'button', class: 'filtro', onclick: () => document.getElementById('sec-' + id)?.scrollIntoView({ behavior: 'smooth' }) }, `${i + 1}. ${nome}`)));

  mostrar(
    el('header', { class: 'relatorio-topo' },
      el('div', { class: 'sobretitulo', text: r.subtitulo || '' }),
      el('h1', { text: r.titulo }),
      el('div', { class: 'meta' }, (r.meta || []).map(m => el('span', { text: m }))),
      el('p', { class: 'nota', text: r.aviso || '' }),
      el('div', { class: 'acoes topo-0 nao-imprimir' },
        el('button', { class: 'botao pequeno principal', type: 'button', onclick: () => { painel.hidden = !painel.hidden; if (!painel.hidden) painel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } }, '📄 PDF para enviar ou imprimir')),
      painel),
    sumario,
    secao('resumo', 1, 'Resumo simples',
      textoRico('p', r.resumo.texto, { class: 'destaque-texto' }),
      (r.resumo.cartoes || []).map(c => el('div', { class: 'ponto' }, selo(c.tipo, c.selo), el('div', {}, el('h3', { text: c.titulo }), textoRico('p', c.texto, { class: 'sem-margem' })))),
      el('div', { class: 'contexto' }, (r.resumo.contexto || []).map(c => el('div', { class: 'ctx' }, el('span', { text: c.rotulo }), c.texto)))),
    secao('exames', 2, 'Exames', el('p', { text: r.exames.intro || '' }), filtros, listaEx,
      el('p', { class: 'suave' }, 'Laudos completos em ', el('a', { href: '#/exames' }, 'Exames'), '.')),
    secao('evolucao', 3, 'Evolução', el('p', { text: r.evolucao?.intro || '' }),
      el('div', { class: 'graficos' }, (r.evolucao?.graficos || []).map(grafico)),
      el('div', { class: 'tendencias' }, (r.evolucao?.tendencias || []).map(t => el('div', { class: 'tendencia' }, selo(t.tipo, t.selo), textoRico('p', t.texto, { class: 'sem-margem' }))))),
    secao('imc', 4, tituloSecaoImc(), secaoImc(r)),
    secao('medico', 5, 'O que conversar com o médico', el('ol', { class: 'perguntas' }, (r.medico || []).map(q => textoRico('li', q)))),
    secao('limites', 6, 'Limitações',
      el('ul', { class: 'limites' }, (r.limitacoes || []).map(t => textoRico('li', t))),
      (r.fontes || []).length ? el('div', { class: 'fontes' }, el('strong', { text: 'Fontes de informação geral' }),
        r.fontes.map(f => el('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer' }, f.titulo))) : null),
    secao('uso', 7, 'Remédios e suplementos em uso', secaoRemedios(r)),
    el('footer', { class: 'relatorio-rodape' }, (r.rodape || []).map(t => el('span', { text: t })),
      el('span', { text: `Relatório de ${dataBr(rel.atualizado_em)}; IMC e remédios atualizados em tempo real pelo app.` }))
  );
  if (irPara) document.getElementById('sec-' + irPara)?.scrollIntoView();
}

// ---------------------------------------------------------------------
// Compartilhar no WhatsApp (texto). O laudo em si é enviado pela tela
// de cada exame ("Preparar para enviar").
// ---------------------------------------------------------------------
function textoParaCompartilhar(partes) {
  const { exames, medidas, remedios, relatorio } = estado.dados;
  const r = relatorio?.conteudo;
  const semMarcas = (t) => String(t || '').replace(/\*\*(.+?)\*\*/g, '$1');
  const nome = estado.usuario?.user_metadata?.full_name || '';
  const l = [`*Saúde em dia${nome ? ', ' + nome : ''}* (${dataBr(hojeIso())})`];
  if (partes.resumo && r) {
    l.push('', `*Resumo dos exames* (análise de ${dataBr(relatorio.atualizado_em)})`, semMarcas(r.resumo?.texto));
    const fora = (r.exames?.itens || []).filter(x => x.sinal);
    if (fora.length) {
      l.push('', '*Resultados que pedem atenção*');
      const SIN = { hi: 'acima', lo: 'abaixo', lim: 'no limite' };
      for (const x of fora) l.push(`- ${x.nome} (${x.data}): ${x.resultado}, ${SIN[x.sinal] || 'atenção'}${x.referencia ? ' (ref. ' + x.referencia + ')' : ''}`);
    }
  }
  if (partes.medidas) {
    l.push('', '*Medidas (IMC)*');
    if (!medidas.length) l.push('Sem registros.');
    for (const m of medidas.slice(0, 8)) {
      l.push(`- ${dataBr(m.data)}: peso ${numeroBr(m.peso_kg, 1)} kg, altura ${numeroBr(m.altura_m, 2)} m, IMC ${numeroBr(m.imc, 1)}` +
        (m.cintura_cm != null ? `, cintura ${numeroBr(m.cintura_cm, 1)} cm (cintura/altura ${numeroBr(m.cintura_altura, 2)})` : ''));
    }
  }
  if (partes.remedios) {
    l.push('', '*Remédios e suplementos em uso*');
    const emUso = remedios.filter(x => x.em_uso);
    if (!emUso.length) l.push('Nenhum registrado.');
    for (const x of emUso) l.push(`- ${x.nome}: ${[x.dose, x.horario, x.frequencia, x.desde ? 'início: ' + x.desde : ''].filter(Boolean).join(', ')}`);
  }
  if (partes.exames) {
    l.push('', '*Laudos guardados no app*');
    if (!exames.length) l.push('Nenhum.');
    for (const x of exames) l.push(`- ${dataBr(x.data)}: ${x.descricao}${x.laboratorio ? ' (' + x.laboratorio + ')' : ''}`);
  }
  return l.join('\n');
}

function telaCompartilhar() {
  const marcar = (chave, rotulo) => el('label', { class: 'campo marcar' },
    el('input', { type: 'checkbox', checked: true, 'data-parte': chave }), rotulo);
  const opcoes = el('div', {},
    estado.dados.relatorio ? marcar('resumo', 'Resumo dos exames e resultados que pedem atenção (do Relatório)') : null,
    marcar('medidas', 'Medidas e IMC (últimas 8)'), marcar('remedios', 'Remédios e suplementos em uso'),
    marcar('exames', 'Laudos guardados no app (datas e descrições)'));
  const previa = el('pre', { class: 'cartao previa' });
  const partes = () => Object.fromEntries([...opcoes.querySelectorAll('input')].map(c => [c.dataset.parte, c.checked]));
  const atualizar = () => { previa.textContent = textoParaCompartilhar(partes()); };
  opcoes.addEventListener('change', atualizar);
  atualizar();

  async function enviar() {
    const texto = textoParaCompartilhar(partes());
    // 1º: menu Compartilhar do aparelho (WhatsApp aparece nele).
    if (navigator.share) {
      try { await navigator.share({ text: texto }); return; }
      catch (e) { if (e?.name === 'AbortError') return; }
    }
    // Sem menu Compartilhar (ex.: alguns navegadores do Windows): link do WhatsApp.
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  }
  async function copiar(ev) {
    try { await navigator.clipboard.writeText(textoParaCompartilhar(partes())); ev.target.textContent = 'Copiado ✓'; }
    catch { alert('Não foi possível copiar. Selecione o texto da prévia e copie.'); }
  }

  mostrar(
    el('h1', { text: 'Enviar no WhatsApp' }),
    el('p', { class: 'suave', text: 'Escolha o que vai no texto. Para mandar o relatório completo, use "PDF para enviar ou imprimir" na tela Relatório; para mandar um laudo, abra o exame e use "Preparar para enviar".' }),
    opcoes,
    el('div', { class: 'acoes' },
      el('button', { class: 'botao principal', type: 'button', onclick: enviar }, '💬 Enviar'),
      el('button', { class: 'botao', type: 'button', onclick: copiar }, 'Copiar texto')),
    el('h2', { text: 'Prévia' }), previa);
}

// ---------------------------------------------------------------------
// Ajustes: conta, cópia de segurança e sair
// ---------------------------------------------------------------------
function telaAjustes() {
  // Todas as versões do relatório (a tela só guarda a mais recente). Lidas
  // ao abrir Ajustes para o botão entregar o arquivo no mesmo toque.
  let relatoriosTodos = null;
  if (!estado.semConexao) lerTabela('relatorios', 'atualizado_em', true).then(l => { relatoriosTodos = l; }).catch(() => {});
  async function exportar(ev) {
    // Backup só dos DADOS (sem os laudos), no mesmo formato do backup do Drive.
    const d = estado.dados;
    const conteudo = JSON.stringify({ app: 'saude-em-dia', versao_backup: 1, origem: 'app', gerado_em: new Date().toISOString(),
      exames: d.exames, exame_arquivos: d.arquivos, medidas: d.medidas, remedios: d.remedios,
      relatorios: relatoriosTodos || (d.relatorio ? [d.relatorio] : []), avaliacoes: d.avaliacoes || [], avaliacao_fotos: d.fotos_academia || [], treinos: d.treinos, relogio: d.relogio }, null, 2);
    await entregarArquivo(new Blob([conteudo], { type: 'application/json' }), `backup-saude-em-dia-${hojeIso()}.json`);
    ev.target.textContent = 'Backup gerado ✓';
  }
  async function sair() {
    if (!confirm('Sair da conta? A cópia guardada neste aparelho será apagada.')) return;
    await limparLocal();
    await sb.auth.signOut().catch(() => {});
    estado.usuario = null; estado.dados = null;
    telaLogin();
  }
  mostrar(
    el('h1', { text: 'Ajustes' }),
    el('section', { class: 'cartao' },
      el('h2', { text: 'Conta' }),
      el('p', { text: estado.usuario?.email || '' }),
      estado.dados?.salva_em ? el('p', { class: 'suave', text: `Dados atualizados em ${new Date(estado.dados.salva_em).toLocaleString('pt-BR')}.` }) : null),
    el('section', { class: 'cartao' },
      el('h2', { text: 'Importar dados' }),
      el('p', { class: 'suave', text: 'Arquivo .json preparado pelo Claude no Projeto "Saúde em dia" (relatório atualizado, remédios, medidas ou avaliações do personal). Os dados de saúde nunca ficam no código do app.' }),
      el('label', { class: 'botao', for: 'imp-arquivo' }, '📥 Escolher arquivo .json'),
      el('input', { id: 'imp-arquivo', type: 'file', accept: 'application/json,.json', class: 'arquivo-oculto', onchange: (ev) => { importarDados(ev.target.files[0]); ev.target.value = ''; } })),
    el('section', { class: 'cartao' },
      el('h2', { text: 'Cópia de segurança' }),
      el('p', { class: 'suave', text: 'Automático: toda segunda e quinta, uma cópia dos dados, dos laudos e das fotos da academia vai para o Google Drive (Backups > Saúde em dia; subpastas "laudos" e "academia"). "Gerar backup agora" cria na hora um arquivo JSON só com os dados (sem laudos e fotos).' }),
      el('div', { class: 'acoes' },
        el('button', { class: 'botao', type: 'button', onclick: exportar }, 'Gerar backup agora'),
        el('a', { class: 'botao', href: '#/restaurar' }, '♻️ Restaurar backup'))),
    el('section', { class: 'cartao' },
      el('h2', { text: 'Sobre' }),
      el('p', { class: 'suave', text: `Saúde em dia, versão ${VERSAO}. Organiza informações; não substitui avaliação médica.` }),
      el('p', { class: 'suave sem-margem' }, 'Corpo 3D adaptado de ', el('a', { href: 'https://github.com/cadenburleson/fitnit-anatomy', target: '_blank', rel: 'noopener noreferrer' }, 'Fitnit Anatomy, de Caden Burleson'),
        ' (', el('a', { href: 'https://creativecommons.org/licenses/by/4.0/deed.pt-br', target: '_blank', rel: 'noopener noreferrer' }, 'CC BY 4.0'), '). BodyParts3D, © The Database Center for Life Science, licença CC Atribuição 4.0 Internacional.')),
    el('button', { class: 'botao perigo', type: 'button', onclick: sair }, 'Sair da conta'));
}

// ---------------------------------------------------------------------
// Rotas (endereços depois do #)
// ---------------------------------------------------------------------
function marcarRodape(rota) {
  for (const a of rodape.querySelectorAll('a')) a.classList.toggle('ativa', a.dataset.rota === rota);
}

async function rotear() {
  diaDaTela = hojeIso();
  if (!estado.usuario) return telaLogin();
  if (!estado.dados) return mensagem('Carregando…');
  topo.hidden = false; rodape.hidden = false;
  const partes = (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean);
  const [a, b, c, d, e] = partes;
  if (a !== 'relogio') fimRelogio = iniRelogio = '';   // ao voltar para a aba Relógio, ela abre em hoje
  // Sair de um exame em montagem descarta as páginas escaneadas.
  if (a !== 'exame-novo' && a !== 'exame-editar' && estado.rascunho?.paginas.length) {
    if (!confirm('Sair sem salvar? As páginas escaneadas serão descartadas.')) { history.back(); return; }
  }
  if (a !== 'exame-novo' && a !== 'exame-editar') limparRascunho();
  marcarRodape({ relatorio: 'relatorio', exames: 'exames', exame: 'exames', 'exame-novo': 'exames', 'exame-editar': 'exames', medidas: 'academia', academia: 'academia', treino: 'academia', relogio: 'relogio', remedios: 'remedios', remedio: 'remedios' }[a] || (a ? '' : 'inicio'));
  try {
    if (a === 'exames') return telaExames();
    if (a === 'exame' && b) return await telaExame(b);
    if (a === 'exame-novo') return await telaFormularioExame(b);
    if (a === 'exame-editar' && b) return await telaFormularioExame('arquivo', b);
    if (a === 'medidas' && b === 'nova') return telaFormularioMedidas();
    if (a === 'medidas' && b === 'editar' && c) return telaFormularioMedidas(c);
    if (a === 'medidas') return telaMedidas();
    if (a === 'academia' && b === 'nova') return telaFormularioAvaliacao();
    if (a === 'academia' && b === 'editar' && c) return telaFormularioAvaliacao(c);
    if (a === 'academia' && b === 'ver' && c) return telaAcademia(c);
    if (a === 'academia' && b === 'foto' && c) return telaFoto(c);
    if (a === 'academia' && b === 'comparar') return telaComparar(c, d, e);
    if (a === 'academia') return telaAcademia();
    if (a === 'treino' && b) return telaTreino(b);
    if (a === 'relogio') return b && !PARTES_RELOGIO.includes(b) ? telaDiaRelogio(b) : telaRelogio(b);
    if (a === 'remedios') return telaRemedios();
    if (a === 'relatorio') return telaRelatorio(b);
    if (a === 'remedio' && b) return telaFormularioRemedio(b);
    if (a === 'compartilhar') return telaCompartilhar();
    if (a === 'ajustes') return telaAjustes();
    if (a === 'restaurar') return telaRestaurar();
    return telaInicio();
  } catch (e) {
    mensagem(erroAmigavel(e), 'erro');
  }
}

// ---------------------------------------------------------------------
// Sem internet e inicialização
// ---------------------------------------------------------------------
async function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('service-worker.js');
    navigator.storage?.persist?.().catch(() => {});
  } catch { /* o app funciona só com internet */ }
}

function mostrarFaixa() {
  let faixa = document.getElementById('faixa-offline');
  if (!estado.semConexao || !estado.dados) { faixa?.remove(); return; }
  if (!faixa) { faixa = el('div', { id: 'faixa-offline', class: 'faixa-offline', role: 'status' }); topo.after(faixa); }
  faixa.replaceChildren(
    estado.semSessao ? 'Sessão vencida: mostrando a cópia deste aparelho. ' : `Sem internet: mostrando a cópia de ${new Date(estado.dados.salva_em).toLocaleString('pt-BR')}. `,
    estado.semSessao ? el('button', { class: 'botao pequeno', type: 'button', onclick: () => { estado.semConexao = false; estado.semSessao = false; estado.usuario = null; mostrarFaixa(); telaLogin(); } }, 'Entrar') : '');
}

async function tentarReconectar() {
  if (!estado.semConexao || estado.semSessao || !estado.usuario) return;
  try { await comLimite(atualizarDados(), 15000); rotear(); } catch { /* continua com a cópia */ }
}

async function iniciar() {
  if (!configurado) {
    return mensagem('Falta configurar o endereço e a chave pública do Supabase no app.js (passo 3 do roteiro).', 'erro');
  }
  registrarServiceWorker();
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const erroLogin = params.get('error_description') || new URLSearchParams(location.search).get('error_description');
  const voltouComCodigo = new URLSearchParams(location.search).has('code');
  const local = await lerLocal('colecao');
  let sessao = null;
  try { sessao = (await sb.auth.getSession()).data.session; } catch { /* sem internet para renovar */ }
  if (location.hash.includes('access_token') || erroLogin) history.replaceState(null, '', location.pathname + '#/');
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);

  window.addEventListener('hashchange', rotear);
  window.addEventListener('online', tentarReconectar);
  // App aberto desde ontem: ao voltar para ele, a tela passa a valer para hoje.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && estado.dados && diaDaTela !== hojeIso() && !estado.rascunho && !document.querySelector('form')) rotear();
  });
  window.addEventListener('offline', () => { if (estado.dados) { estado.semConexao = true; mostrarFaixa(); } });

  if (!sessao && voltouComCodigo && !erroLogin) {
    return telaLogin('O login não terminou neste aparelho. Toque em "Entrar com Google" de novo.');
  }
  if (!sessao) {
    if (local && !erroLogin) {
      estado.usuario = { id: local.usuario_id, email: local.email };
      estado.dados = local;
      estado.semConexao = true; estado.semSessao = true;
      mostrarFaixa();
      return rotear();
    }
    return telaLogin(erroLogin ? 'Não foi possível entrar com essa conta.' : null);
  }
  estado.usuario = sessao.user;
  if (local && local.usuario_id === sessao.user.id) {
    // Abre na hora com a cópia e atualiza por trás.
    estado.dados = local;
    if (!navigator.onLine) estado.semConexao = true;
    mostrarFaixa();
    await rotear();
    try { await comLimite(atualizarDados(), 15000); if (!estado.rascunho && !document.querySelector('form')) rotear(); }
    catch { estado.semConexao = true; mostrarFaixa(); }
    return;
  }
  if (local) await limparLocal(); // cópia de outra conta: apaga
  try {
    mensagem('Carregando…');
    await comLimite(atualizarDados(), 30000);
  } catch (e) {
    return mensagem(erroAmigavel(e), 'erro');
  }
  rotear();
}

if (sb) {
  sb.auth.onAuthStateChange((evento, sessao) => {
    if (evento === 'SIGNED_OUT') {
      if (estado.semSessao) return;
      estado.usuario = null;
      telaLogin();
    } else if (sessao) {
      estado.usuario = sessao.user;
    }
  });
}

iniciar();
