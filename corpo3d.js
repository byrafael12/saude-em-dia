/* =====================================================================
   Saúde em dia · corpo3d.js (versão 9: corpo 3D em metal, com botões de grupo de músculos)

   Desenha um corpo em 3D que gira, com a forma ajustada às circunferências
   e pintado conforme as dobras (gordura) e a volta de músculo.
   Código próprio em WebGL2 (desenho feito pela placa de vídeo do aparelho),
   sem biblioteca externa. O modelo fica em corpo3d-modelo.js, carregado só
   quando a aba Academia abre.

   Nenhum dado de saúde fica neste arquivo: as medidas chegam por parâmetro.
   Texto entra sempre com textContent, nunca com innerHTML.

   Modelo adaptado de Fitnit Anatomy, de Caden Burleson (CC BY 4.0), feito
   sobre BodyParts3D, © The Database Center for Life Science, licença
   CC Atribuição 4.0 Internacional. Ver CREDITOS-corpo3d.md.
   ===================================================================== */
'use strict';

window.Corpo3D = (() => {
  const ALTURA_MODELO = 1.71919;           // metros
  const ERRO_CIRC = 0.0277;                // mudança mínima na fita: 2,8%
  const ERRO_DOBRA = 0.1386;               // mudança mínima na dobra: 14% (e pelo menos 1 mm)
  const AMPLIA = 5;                        // aumento opcional da diferença de forma
  // Músculo em laranja, gordura em amarelo, cinza (o metal) sem medida. Decisão de 27/12/2026.
  const COR = { melhor: '#35c08a', igual: '#8db4f0', pior: '#e5484d', fita: '#4fc4b1', musculo: '#ff6b14', nada: '#87929b' };
  const AMARELO = ['#fff1b8', '#ffd84a', '#f0b000'];   // dobra fina, média e grossa

  // Partes do modelo, na ordem gravada no arquivo.
  const GRUPOS = ['pele', 'peito', 'serratil', 'abdomen', 'obliquo', 'escapula', 'dorsal', 'trapezio', 'ombro', 'biceps', 'triceps', 'gluteo',
    'quadriceps', 'posterior', 'adutor', 'lateral', 'perna', 'pescoco', 'osso', 'antebraco', 'cabeca', 'coluna', 'bacia'];
  const SEM_MUSCULO = new Set(['pele', 'osso', 'cabeca', 'bacia']);
  // Qual dobra pinta cada grupo (modo Gordura) e qual circunferência (modo Músculo).
  const DOBRA_DO_GRUPO = { peito: 'peitoral', serratil: 'axilar_media', obliquo: 'suprailiaca', abdomen: 'abdominal', triceps: 'triceps', escapula: 'subescapular', dorsal: 'subescapular', quadriceps: 'coxa', perna: 'panturrilha' };
  const MUSCULO_DO_GRUPO = { peito: 'torax', serratil: 'torax', escapula: 'torax', dorsal: 'torax', biceps: 'braco', triceps: 'braco', gluteo: 'quadril', quadriceps: 'coxa', posterior: 'coxa', adutor: 'coxa', lateral: 'coxa', perna: 'panturrilha', antebraco: 'antebraco' };
  const DOIS_LADOS = new Set(['braco', 'antebraco', 'coxa', 'panturrilha']);

  // Circunferências: altura da fita no modelo (m), parte (0 tronco, 1 braço, 2 perna) e lado (1 = esquerdo).
  // Cintura na parte mais estreita e abdômen na linha do umbigo (pontos do ACSM).
  const FITA = { torax: [1.262, 0], cintura: [1.075, 0], abdomen: [1.01, 0], quadril: [0.925, 0], braco_d: [1.235, 1, -1], braco_e: [1.235, 1, 1],
    antebraco_d: [1.055, 1, -1], antebraco_e: [1.055, 1, 1], coxa_d: [0.69, 2, -1], coxa_e: [0.69, 2, 1], panturrilha_d: [0.33, 2, -1], panturrilha_e: [0.33, 2, 1] };
  const NOMES_FITA = { torax: 'Tórax', cintura: 'Cintura', abdomen: 'Abdômen', quadril: 'Quadril', braco_d: 'Braço direito', braco_e: 'Braço esquerdo',
    antebraco_d: 'Antebraço direito', antebraco_e: 'Antebraço esquerdo', coxa_d: 'Coxa direita', coxa_e: 'Coxa esquerda', panturrilha_d: 'Panturrilha direita', panturrilha_e: 'Panturrilha esquerda' };
  const DOBRAS3D = [['abdominal', 'Barriga', 'abdominal'], ['coxa', 'Frente da coxa', 'da coxa'], ['subescapular', 'Costas, abaixo da escápula', 'subescapular'], ['triceps', 'Atrás do braço', 'do tríceps'],
    ['axilar_media', 'Lado do tórax', 'axilar média'], ['suprailiaca', 'Lado da cintura', 'suprailíaca'], ['peitoral', 'Peito', 'peitoral'], ['panturrilha', 'Panturrilha', 'da panturrilha']];
  // Músculo: circunferência menos π × dobra. Antebraço entra sem dobra (como na fórmula de Kerr).
  const MUSCULOS = [['torax', 'Tórax e costas', 'subescapular'], ['braco_d', 'Braço direito', 'triceps'], ['braco_e', 'Braço esquerdo', 'triceps'], ['antebraco_d', 'Antebraço direito', null], ['antebraco_e', 'Antebraço esquerdo', null],
    ['coxa_d', 'Coxa direita', 'coxa'], ['coxa_e', 'Coxa esquerda', 'coxa'], ['panturrilha_d', 'Panturrilha direita', 'panturrilha'], ['panturrilha_e', 'Panturrilha esquerda', 'panturrilha'], ['quadril', 'Glúteos', 'gluteo']];
  // Botões de grupo, abaixo do corpo: as partes que cada um acende em cada modo e de onde olhar
  // (ângulo; null deixa girando, porque o grupo aparece na frente e nas costas). Só aparece o grupo que tem medida.
  // Em Medidas não há botões: os rótulos ao lado das fitas já servem para escolher.
  const BOTOES_GRUPO = [
    { nome: 'Peito e costas', musculo: ['torax'], gordura: ['peitoral', 'axilar_media', 'subescapular'], vista: { musculo: null, gordura: null } },
    { nome: 'Braços', musculo: ['braco_d', 'braco_e'], gordura: ['triceps'], vista: { musculo: 0, gordura: Math.PI } },
    { nome: 'Antebraços', musculo: ['antebraco_d', 'antebraco_e'], gordura: [], vista: { musculo: 0 } },
    { nome: 'Barriga e cintura', musculo: [], gordura: ['abdominal', 'suprailiaca'], vista: { gordura: 0 } },
    { nome: 'Glúteos', musculo: ['quadril'], gordura: [], vista: { musculo: Math.PI } },
    { nome: 'Coxas', musculo: ['coxa_d', 'coxa_e'], gordura: ['coxa'], vista: { musculo: 0, gordura: 0 } },
    { nome: 'Panturrilhas', musculo: ['panturrilha_d', 'panturrilha_e'], gordura: ['panturrilha'], vista: { musculo: Math.PI, gordura: Math.PI } }
  ];
  // Rótulo ao lado da fita: texto, lado (1 direita da tela, -1 esquerda, ±2 acompanha o corpo) e altura do texto.
  const ROTULOS = { torax: ['Tórax', 1, 1.43], cintura: ['Cintura', 1, 1.01], abdomen: ['Abdômen', -1, 1.01], quadril: ['Quadril', -1, 0.87], braco_d: ['Braço D', -2, 1.29], braco_e: ['Braço E', 2, 1.29],
    antebraco_d: ['Antebraço D', -2, 1.15], antebraco_e: ['Antebraço E', 2, 1.15], coxa_d: ['Coxa D', -2, 0.69], coxa_e: ['Coxa E', 2, 0.69], panturrilha_d: ['Panturrilha D', -2, 0.33], panturrilha_e: ['Panturrilha E', 2, 0.33] };

  // ---------- utilidades ----------
  const num = (n) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const sinal = (n) => (n > 0 ? '+' : '') + num(n);
  const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const suave = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  const valido = (n) => n != null && Number.isFinite(Number(n)) && Number(n) > 0;
  function cria(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto != null) n.textContent = texto;
    return n;
  }
  function svg(tag, atributos) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, String(v));
    return n;
  }

  // ---------- contas da avaliação (sem tela; usadas também nos testes) ----------
  function dobra(av, k) {
    if (k === 'gluteo') return valido(av.dobras.suprailiaca) && valido(av.dobras.coxa) ? (av.dobras.suprailiaca + av.dobras.coxa) / 2 : null;
    return valido(av.dobras[k]) ? av.dobras[k] : null;
  }
  /** Volta de músculo e osso, em cm: circunferência menos π × dobra (dobra em mm). */
  function semGordura(av, k, d) {
    if (!valido(av?.circ[k])) return null;
    if (!d) return av.circ[k];
    const m = dobra(av, d);
    return m == null ? null : av.circ[k] - Math.PI * m / 10;
  }
  function corDaEscala(v, lo, hi) {
    const p = Math.min(1, Math.max(0, (v - lo) / Math.max(1, hi - lo))), [a, b, c] = AMARELO.map(rgb);
    const m = p < 0.5 ? a.map((x, i) => x + (b[i] - x) * p * 2) : b.map((x, i) => x + (c[i] - x) * (p - 0.5) * 2);
    return '#' + m.map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  }
  /**
   * Regiões de um modo. Sem comparação: valor de hoje. Comparando: valor de hoje,
   * diferença para a anterior e se ela passa do erro normal de quem mede.
   */
  function regioes(modo, atual, anterior, comparar) {
    const monta = (k, nome, extra, v, a, unidade, limite, bom) => {
      if (v == null) return null;
      const r = { k, nome, ...extra, v, unidade, a: comparar ? a : null, d: null, claro: false, cor: COR.igual };
      if (comparar && a != null) {
        r.d = v - a; r.claro = Math.abs(r.d) > limite;
        if (r.claro) r.cor = bom === 0 ? COR.fita : Math.sign(r.d) === bom ? COR.melhor : COR.pior;
      }
      return r;
    };
    if (modo === 'medidas') return Object.keys(FITA).map(k => {
      const v = valido(atual.circ[k]) ? atual.circ[k] : null, a = valido(anterior?.circ[k]) ? anterior.circ[k] : null;
      const r = monta(k, NOMES_FITA[k], {}, v, a, 'cm', ERRO_CIRC * (a || 0), 0);
      if (r && !comparar) r.cor = COR.fita;
      return r;
    }).filter(Boolean);
    if (modo === 'gordura') {
      const vs = DOBRAS3D.map(([k]) => dobra(atual, k)).filter(v => v != null), lo = Math.min(...vs), hi = Math.max(...vs);
      return DOBRAS3D.map(([k, nome, ponto]) => {
        const v = dobra(atual, k), a = anterior ? dobra(anterior, k) : null, r = monta(k, nome, { ponto }, v, a, 'mm', Math.max(1, ERRO_DOBRA * (a || 0)), -1);
        if (r && !comparar) r.cor = corDaEscala(v, lo, hi);
        return r;
      }).filter(Boolean);
    }
    return MUSCULOS.map(([k, nome, d]) => {
      const v = semGordura(atual, k, d), a = anterior ? semGordura(anterior, k, d) : null;
      const erro = a == null ? 0 : Math.hypot(ERRO_CIRC * anterior.circ[k], d ? Math.PI * ERRO_DOBRA * dobra(anterior, d) / 10 : 0);
      const r = monta(k, nome, { fita: atual.circ[k] }, v, a, 'cm', erro, 1);
      if (r && !comparar) r.cor = COR.musculo;
      return r;
    }).filter(Boolean);
  }

  // ---------- modelo ----------
  let modeloPronto = null;
  function carregarScript(src) {
    return new Promise((ok, falhar) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => falhar(new Error('modelo não carregou'));
      document.head.append(s);
    });
  }
  async function lerModelo() {
    if (!window.CORPO3D_MODELO) await carregarScript('corpo3d-modelo.js');
    const bin = Uint8Array.from(atob(window.CORPO3D_MODELO), c => c.charCodeAt(0));
    window.CORPO3D_MODELO = null;            // libera a memória do texto
    const buf = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const u = new Uint8Array(buf), [nv, nt] = new Uint32Array(buf, 0, 2), ni = nt * 3;
    let o = 8;
    const base = new Float32Array(nv * 3);
    for (let k = 0; k < 3; k++) {            // posições: diferenças de 16 bits
      let ac = 0;
      for (let i = 0; i < nv; i++) { ac = (ac + ((u[o + i] | u[o + nv + i] << 8) << 16 >> 16)) << 16 >> 16; base[i * 3 + k] = ac / 32000 * ALTURA_MODELO; }
      o += 2 * nv;
    }
    const pega = () => { const r = u.slice(o, o + nv); o += nv; return r; };
    const grupo = pega(), wBraco = pega(), wPerna = pega(), tendao = pega(), idx = new Uint32Array(ni);
    for (let i = 0, ac = 0; i < ni; i++) { const z = u[o + i] | u[o + ni + i] << 8 | u[o + 2 * ni + i] << 16; ac += (z >>> 1) ^ -(z & 1); idx[i] = ac; }
    o += 3 * ni;
    const sombra = pega(), m = { nv, ni, base, grupo, wBraco, wPerna, tendao, sombra, idx, ref: {} };
    m.fibra = fibras(m);
    for (const k of Object.keys(FITA)) m.ref[k] = perimetro(contorno(m, base, k));
    return m;
  }
  /**
   * Direção das fibras: em cada músculo, acha o eixo do comprimento e a posição de cada
   * ponto na volta dele. O desenho usa isso para traçar as fibras de uma ponta à outra.
   */
  const EIXO = { peito: [1, 0.28, -0.35], dorsal: [0.45, 0.9, 0.2], gluteo: [0.75, -0.62, 0.1], obliquo: [-0.45, -0.85, 0.3], serratil: [0.2, 0.25, -1] };
  function fibras({ nv, ni, base: P, grupo, idx }) {
    const pai = Int32Array.from({ length: nv }, (_, i) => i), raiz = (i) => { while (pai[i] !== i) i = pai[i] = pai[pai[i]]; return i; };
    for (let i = 0; i < ni; i += 3) { const a = raiz(idx[i]); pai[raiz(idx[i + 1])] = a; pai[raiz(idx[i + 2])] = raiz(a); }
    const pecas = new Map();
    for (let i = 0; i < nv; i++) { const r = raiz(i); if (pecas.has(r)) pecas.get(r).push(i); else pecas.set(r, [i]); }
    const F = new Float32Array(nv * 4), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], norm = (v) => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
    for (const vs of pecas.values()) {
      const ce = [0, 0, 0], M = [0, 0, 0, 0, 0, 0], nome = GRUPOS[grupo[vs[0]]];
      for (const i of vs) for (let k = 0; k < 3; k++) ce[k] += P[i * 3 + k] / vs.length;
      for (const i of vs) { const x = P[i * 3] - ce[0], y = P[i * 3 + 1] - ce[1], z = P[i * 3 + 2] - ce[2]; M[0] += x * x; M[1] += x * y; M[2] += x * z; M[3] += y * y; M[4] += y * z; M[5] += z * z; }
      const mul = (v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[1] * v[0] + M[3] * v[1] + M[4] * v[2], M[2] * v[0] + M[4] * v[1] + M[5] * v[2]];
      let e1 = [0.2, 1, 0.1];
      if (EIXO[nome]) e1 = norm([EIXO[nome][0] * (ce[0] > 0 ? 1 : -1), EIXO[nome][1], EIXO[nome][2]]); else for (let k = 0; k < 40; k++) e1 = norm(mul(e1));
      let e2 = Math.abs(e1[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0];
      for (let k = 0; k < 30; k++) { e2 = mul(e2); const d = dot(e2, e1); e2 = norm(e2.map((x, j) => x - d * e1[j])); }
      const e3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const q = vs.map(i => { const v = [P[i * 3] - ce[0], P[i * 3 + 1] - ce[1], P[i * 3 + 2] - ce[2]]; return [dot(v, e1), dot(v, e2), dot(v, e3)]; });
      let lo = 1e9, hi = -1e9; for (const p of q) { lo = Math.min(lo, p[0]); hi = Math.max(hi, p[0]); }
      // Largura e centro do músculo em fatias ao longo do comprimento.
      const L = (hi - lo) || 1, K = Math.max(3, Math.min(14, Math.round(L / 0.022))), fx = Array.from({ length: K }, () => [1e9, -1e9, 1e9, -1e9]);
      for (const p of q) { const b = (p[0] - lo) / L * (K - 1); for (const k of [Math.floor(b), Math.ceil(b)]) { const r = fx[k]; r[0] = Math.min(r[0], p[1]); r[1] = Math.max(r[1], p[1]); r[2] = Math.min(r[2], p[2]); r[3] = Math.max(r[3], p[2]); } }
      let s = fx.map(r => r[1] > r[0] ? [(r[0] + r[1]) / 2, (r[1] - r[0]) / 2, (r[2] + r[3]) / 2, (r[3] - r[2]) / 2] : null);
      for (let k = 0; k < K; k++) s[k] ??= s[k - 1] || s.find(Boolean) || [0, 0, 0, 0];
      for (let v = 0; v < 2; v++) s = s.map((r, k) => r.map((x, j) => (s[Math.max(0, k - 1)][j] + 2 * x + s[Math.min(K - 1, k + 1)][j]) / 4));
      const chapa = nome === 'abdomen', passos = Math.max(6, Math.round(Math.PI * Math.max(...s.map(r => r[1] + r[3])) / 0.0052)) * (chapa ? 1.7 : 1);
      vs.forEach((i, j) => {
        const p = q[j], b = Math.min(K - 1.001, (p[0] - lo) / L * (K - 1)), k = Math.floor(b), t = b - k, r = s[k].map((x, z) => x + (s[k + 1][z] - x) * t);
        F[i * 4] = (p[1] - r[0]) / (r[1] + 0.003); F[i * 4 + 1] = chapa ? 0.9 : (p[2] - r[2]) / (r[3] + 0.003); F[i * 4 + 2] = p[0] * 42 + ce[0] * 30; F[i * 4 + 3] = passos;
      });
    }
    return F;
  }
  /** Contorno (casca convexa) do corpo na altura de uma fita, cortando os triângulos. */
  function contorno(m, p, k, dy = 0) {
    const [y0, parte, lado] = FITA[k], y = y0 + dy, pts = [], { idx, base, wBraco, wPerna } = m;
    const serve = (i) => parte === 0 ? (wBraco[i] < 128 && wPerna[i] < 200) : (parte === 1 ? wBraco[i] : wPerna[i]) > 127 && base[i * 3] * lado > 0;
    for (let i = 0; i < m.ni; i += 3) for (let e = 0; e < 3; e++) {
      const a = idx[i + e], b = idx[i + (e + 1) % 3], ya = p[a * 3 + 1], yb = p[b * 3 + 1];
      if ((ya < y) === (yb < y) || !serve(a) || !serve(b)) continue;
      const s = (y - ya) / (yb - ya);
      pts.push([p[a * 3] + (p[b * 3] - p[a * 3]) * s, p[a * 3 + 2] + (p[b * 3 + 2] - p[a * 3 + 2]) * s]);
    }
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const meio = (q) => {
      const s = [];
      for (const c of q) {
        while (s.length > 1) { const a = s[s.length - 2], b = s[s.length - 1]; if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0) s.pop(); else break; }
        s.push(c);
      }
      s.pop(); return s;
    };
    return [...meio(pts), ...meio(pts.slice().reverse())];
  }
  const perimetro = (h) => h.reduce((s, a, i) => { const b = h[(i + 1) % h.length]; return s + Math.hypot(a[0] - b[0], a[1] - b[1]); }, 0);

  /** Aplica um fator a cada medida (1 = modelo original) e recalcula as normais (direção da luz). */
  function deformar(m, f, pos, nor) {
    const { base, wBraco, wPerna, idx, nv, ni } = m, g = (k) => f[k] ?? 1;
    const pts = [[0.80, g('quadril')], [0.925, g('quadril')], [1.01, g('abdomen')], [1.075, g('cintura')], [1.262, g('torax')], [1.40, 1 + (g('torax') - 1) * 0.6], [1.48, 1]];
    const tronco = (y) => {
      if (y <= pts[0][0]) return pts[0][1];
      for (let i = 1; i < pts.length; i++) if (y <= pts[i][0]) { const [a, p] = pts[i - 1], [b, q] = pts[i]; return p + (q - p) * suave(a, b, y); }
      return 1;
    };
    const ombro = tronco(1.386) - 1, bacia = g('quadril') - 1;
    for (let i = 0; i < nv; i++) {
      const j = i * 3, x = base[j], y = base[j + 1], z = base[j + 2], l = x > 0 ? 1 : -1, s = l > 0 ? '_e' : '_d';
      const a = wBraco[i] / 255, p = wPerna[i] / 255, t = 1 - a - p;
      let dx = 0, dz = 0;
      if (t > 0.004) { const e = tronco(y) - 1; dx += t * x * e; dz += t * (z - 0.088) * e; }
      if (a > 0.004) {
        const v = (1.388 - y) / 0.276, ex = l * (0.162 + 0.029 * Math.min(1.2, Math.max(0, v))), e = (g('braco' + s) - 1) * suave(0.05, 0.45, v) * (1 - suave(0.7, 1.05, v));
        const w = (1.11 - y) / 0.239, cx = l * (0.191 + 0.039 * w), cz = 0.076 + 0.043 * w, h = (g('antebraco' + s) - 1) * suave(-0.05, 0.15, w) * (1 - suave(0.45, 0.95, w));
        dx += a * ((x - ex) * e + (x - cx) * h + l * 0.162 * ombro + l * Math.max(0, 1.388 - y) * 0.085);
        dz += a * ((z - 0.076) * e + (z - cz) * h);
      }
      if (p > 0.004) {
        const v = (0.883 - y) / 0.423, ex = l * (0.088 - 0.014 * Math.min(1, Math.max(0, v))), e = (g('coxa' + s) - 1) * suave(-0.15, 0.3, v) * (1 - suave(0.7, 1.05, v));
        const w = (0.458 - y) / 0.395, h = (g('panturrilha' + s) - 1) * suave(-0.05, 0.2, w) * (1 - suave(0.5, 0.95, w));
        dx += p * ((x - ex) * e + (x - l * 0.073) * h + l * 0.088 * bacia);
        dz += p * ((z - 0.079) * e + (z - 0.077) * h);
      }
      pos[j] = x + dx; pos[j + 1] = y; pos[j + 2] = z + dz;
    }
    nor.fill(0);
    for (let i = 0; i < ni; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      for (const q of [a, b, c]) { nor[q] += x; nor[q + 1] += y; nor[q + 2] += z; }
    }
  }
  /** Fatores que levam o modelo às medidas informadas (cm) para a altura da pessoa; confere e corrige 2 vezes. */
  function ajustar(m, circ, altura, pos, nor) {
    const esc = altura / ALTURA_MODELO * 100, ks = Object.keys(FITA).filter(k => valido(circ[k])), f = {};
    // Limite de segurança: um valor digitado errado não pode estourar o desenho.
    for (const k of ks) f[k] = Math.min(1.8, Math.max(0.55, circ[k] / (m.ref[k] * esc)));
    for (let v = 0; v < 2; v++) {
      deformar(m, f, pos, nor);
      for (const k of ks) f[k] = Math.min(1.8, Math.max(0.55, f[k] * circ[k] / (perimetro(contorno(m, pos, k)) * esc)));
    }
    return f;
  }

  // ---------- desenho ----------
  // Corpo em metal: reflexo de estúdio, fibras traçadas no próprio desenho e sombra entre os músculos.
  // Só as partes com medida acendem, na cor da paleta. As outras ficam no cinza do metal.
  const VS = `#version 300 es
in vec3 p;in vec3 n;in vec4 fb;in float zona;in float gr;in float te;in float ao;uniform mat4 vp;uniform mat3 r;uniform sampler2D pal;
out vec3 vn;out vec3 vq;out vec3 po;out vec3 vf;flat out float vk;out float vt;out float va;out vec4 vc;out float vl;flat out int vz;flat out int vg;
void main(){gl_Position=vp*vec4(p,1.);vn=r*n;vq=r*p;po=p;vf=fb.xyz;vk=fb.w;vt=te;va=ao;vz=int(zona+.5);vg=int(gr+.5);vc=texelFetch(pal,ivec2(vz,0),0);vl=texelFetch(pal,ivec2(vz,1),0).r;}`;
  // fibra: quanto as fibras aparecem. 1 é o nível suave, escolhido em 27/12/2026 (menor que 1 deixa mais liso).
  const FS = `#version 300 es
precision highp float;precision highp int;
in vec3 vn;in vec3 vq;in vec3 po;in vec3 vf;flat in float vk;in float vt;in float va;in vec4 vc;in float vl;flat in int vz;flat in int vg;
const float fibra=1.;uniform bool toque;uniform float pulso;out vec4 o;
float hs(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float rd(vec2 q,float w){vec2 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);float a=mod(i.x,w),b=mod(i.x+1.,w);return mix(mix(hs(vec2(a,i.y)),hs(vec2(b,i.y)),f.x),mix(hs(vec2(a,i.y+1.)),hs(vec2(b,i.y+1.)),f.x),f.y);}
// Estudio de luz: teto claro, uma faixa de cada lado, chao escuro.
vec3 amb(vec3 d,float a){float y=d.y,z=atan(d.x,d.z),s=smoothstep(-.8,.15,y);
  vec3 c=mix(vec3(.020,.030,.040),vec3(.10,.15,.20),smoothstep(-.45,.85,y))+vec3(.95,1.05,1.15)*smoothstep(.55-a,.95+a,y)*.50;
  c+=vec3(1.05,1.15,1.25)*exp(-pow((z+.95)/(.20+a),2.))*s*1.25+vec3(.75,.92,1.10)*exp(-pow((z-1.25)/(.16+a),2.))*s*.95;
  return c+vec3(.55,.7,.85)*exp(-pow(y/(.10+a*.6),2.))*.14;}
// Um feixe de fibras: x = inclinacao do relevo, y = sulco escuro entre feixes, z = brilho proprio.
vec3 feixe(float x,float w){float i=mod(floor(x),w),f=fract(x);return vec3(sin(6.2831853*f),pow(.5+.5*cos(6.2831853*f),3.),hs(vec2(i,w)));}
void main(){
  if(toque){o=vec4(float(vz)/255.,0.,0.,1.);return;}
  vec3 n=normalize(vn);float X=fibra*mix(.55,1.,vl)*(vg==3?.6:1.),FB=.55*X,SU=.45*X*X,TO=.6*X,FI=.5*X;bool liso=vg==0||vg==18||vg==20||vg==22;float painel=vg==4?1.-smoothstep(.905,.965,po.y):0.;
  float th=atan(vf.y,vf.x)/6.2831853+.5,sulco=0.,tom=1.,forca=liso?0.:(1.-painel)*smoothstep(.12,.42,length(vf.xy));
  vec2 dv=vec2(dFdx(vf.x)*vf.y-dFdx(vf.y)*vf.x,dFdy(vf.x)*vf.y-dFdy(vf.y)*vf.x)/max(dot(vf.xy,vf.xy),1e-3)/6.2831853;float larg=length(dv);
  if(forca>0.){
    float w1=max(5.,floor(vk*.60)),w2=w1*2.,w3=w1*5.,wo=max(3.,floor(w1*.5)),on=(rd(vec2(th*wo,vf.z*.13),wo)-.5)*2.2;
    float a1=1.-smoothstep(.25,.60,larg*w1),a2=1.-smoothstep(.22,.55,larg*w2),a3=1.-smoothstep(.20,.50,larg*w3);
    float vai=rd(vec2(th*w1+on,vf.z*.20),w1),fio=rd(vec2(th*w3+on*5.,vf.z*.35),w3); // cada fibra aparece e some ao longo do musculo
    vec3 f1=feixe(th*w1+on,w1),f2=feixe(th*w2+on*2.+(vai-.5)*.9,w2);
    float m1=mix(.45,1.,vai)*a1,m2=mix(1.,.25,vai)*a2;
    float inc=(f1.x*.46*m1+f2.x*.34*m2)*FB+(fio-.5)*.50*a3*FI;
    sulco=clamp(f1.y*.85*m1+f2.y*.55*m2,0.,1.)*SU;tom=1.+((f1.z-.5)*.34*a1+(f2.z-.5)*.34*a2)*TO+(fio-.5)*.75*a3*FI;
    vec3 dx=dFdx(vq),dy=dFdy(vq),r1=cross(dy,n),r2=cross(n,dx);float det=dot(dx,r1);
    vec3 dir=sign(det)*(dv.x*r1+dv.y*r2);dir/=max(length(dir),1e-12);n=n-dir*inc*forca;
    if(vg==3){vec3 up=sign(det)*(dFdx(po.y)*r1+dFdy(po.y)*r2);up/=max(length(up),1e-12);
      for(int i=0;i<3;i++){float q=po.y-(1.035+float(i)*.062+.006*sin(po.x*40.)),g=exp(-pow(q/.0065,2.));n-=up*q/.012*exp(-pow(q/.014,2.))*.50;sulco=max(sulco,g*.40);}}
    n=normalize(n);
    sulco*=forca;tom=mix(1.,tom,forca);
  }
  float oc=max(mix(.04,1.,smoothstep(.12,.95,va)),max(painel*.8,vg==22?.55:0.))*mix(1.,.30,sulco);
  vec3 v=vec3(0,0,1),r=reflect(-v,n),L=normalize(vec3(-.45,.60,.70));float fr=pow(1.-max(n.z,0.),4.),dif=max(dot(n,L),0.),tend=smoothstep(.45,1.,vt);
  vec3 base=liso?vec3(.44,.49,.54):mix(mix(vec3(.38,.44,.50),vec3(.60,.65,.69),tend),vec3(.62,.68,.74),painel);
  vec3 esp=amb(r,liso?.05:.13)*mix(base,vec3(1.),fr*.6)*tom;
  float br=pow(max(dot(n,normalize(L+v)),0.),liso?90.:40.);
  vec3 c=esp*oc*1.12+base*(dif*.20+.025+painel*.09)*oc*tom+vec3(1.,1.05,1.1)*br*(liso?.75:.45)*oc;
  if(vl>0.){ // parte com medida: acende na cor da paleta
    vec3 k=pow(vc.rgb,vec3(2.2));float e=clamp((-.12+.50*max(n.z,0.)+.52*dif)*mix(.25,1.,oc)*tom-sulco*.16,0.,1.2);
    vec3 q=mix(k*vec3(.10,.045,.03),k*vec3(.86,.72,.60),smoothstep(.02,.60,e));q=mix(q,k*1.35+vec3(.12,.07,.025),smoothstep(.62,1.15,e));
    q=q*mix(.30,1.,oc)+esp*mix(k,vec3(1.),.18)*.75*oc+k*br*.5*oc;q*=1.+vc.a*pulso;
    c=mix(c,q,vl*mix(1.,.62,tend));}
  c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);o=vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),1.);
}`;
  const VF = `#version 300 es
in vec3 p;in vec3 n;in vec3 cor;uniform mat4 vp;uniform mat3 r;out vec3 vn;out vec3 c;void main(){gl_Position=vp*vec4(p,1.);vn=r*n;c=cor;}`;
  const FF = `#version 300 es
precision highp float;in vec3 vn;in vec3 c;out vec4 o;void main(){vec3 n=normalize(vn);o=vec4(c*(.55+.55*max(n.z*.8+n.y*.2-n.x*.25,0.)),1.);}`;

  function criarPintor(canvas, m) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) throw new Error('sem WebGL2');
    const programa = (v, f) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
        const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
        if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h));
        gl.attachShader(p, h);
      }
      gl.linkProgram(p); return p;
    };
    const buffer = (d, uso = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, uso); return b; };
    const atributo = (p, nome, b, n, tipo, norm = false, passo = 0, ini = 0) => {
      const l = gl.getAttribLocation(p, nome); if (l < 0) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, tipo, norm, passo, ini);
    };
    // Zonas: 0 nada, 1 osso e cabeça, depois uma por combinação de dobra e músculo.
    const zonas = [{}, { osso: true }], mapa = new Map(), zona = new Uint8Array(m.nv);
    for (let i = 0; i < m.nv; i++) {
      const g = GRUPOS[m.grupo[i]];
      if (SEM_MUSCULO.has(g)) { zona[i] = 1; continue; }
      const c = MUSCULO_DO_GRUPO[g], mus = c && DOIS_LADOS.has(c) ? c + (m.base[i * 3] > 0 ? '_e' : '_d') : c || null, gor = DOBRA_DO_GRUPO[g] || null, ch = gor + '|' + mus;
      if (!mapa.has(ch)) { mapa.set(ch, zonas.length); zonas.push({ gordura: gor, musculo: mus }); }
      zona[i] = mapa.get(ch);
    }
    const pc = programa(VS, FS), pf = programa(VF, FF), N = 64;
    const vc = gl.createVertexArray(); gl.bindVertexArray(vc);
    const bPos = buffer(new Float32Array(m.nv * 3), gl.DYNAMIC_DRAW); atributo(pc, 'p', bPos, 3, gl.FLOAT);
    const bNor = buffer(new Float32Array(m.nv * 3), gl.DYNAMIC_DRAW); atributo(pc, 'n', bNor, 3, gl.FLOAT);
    atributo(pc, 'zona', buffer(zona), 1, gl.UNSIGNED_BYTE); atributo(pc, 'te', buffer(m.tendao), 1, gl.UNSIGNED_BYTE, true); atributo(pc, 'ao', buffer(m.sombra), 1, gl.UNSIGNED_BYTE, true);
    atributo(pc, 'gr', buffer(m.grupo), 1, gl.UNSIGNED_BYTE); atributo(pc, 'fb', buffer(m.fibra), 4, gl.FLOAT);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    const vf = gl.createVertexArray(); gl.bindVertexArray(vf);
    const bF = buffer(new Float32Array(9), gl.DYNAMIC_DRAW); atributo(pf, 'p', bF, 3, gl.FLOAT, false, 36, 0); atributo(pf, 'n', bF, 3, gl.FLOAT, false, 36, 12); atributo(pf, 'cor', bF, 3, gl.FLOAT, false, 36, 24);
    gl.bindVertexArray(null);
    const pal = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, pal);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const u = (p, n) => gl.getUniformLocation(p, n), uc = { vp: u(pc, 'vp'), r: u(pc, 'r'), toque: u(pc, 'toque'), pulso: u(pc, 'pulso') }, uf = { vp: u(pf, 'vp'), r: u(pf, 'r') };
    let nF = 0;
    return {
      gl, zonas, N,
      forma(pos, nor) { gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos); gl.bindBuffer(gl.ARRAY_BUFFER, bNor); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nor); },
      fitas(v) { nF = v.length / 9; gl.bindBuffer(gl.ARRAY_BUFFER, bF); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); },
      paleta(bytes) { gl.bindTexture(gl.TEXTURE_2D, pal); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes); },
      desenhar({ V, R }, pulso, toque) {
        gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
        gl.useProgram(pc); gl.uniformMatrix4fv(uc.vp, false, V); gl.uniformMatrix3fv(uc.r, false, R); gl.uniform1i(uc.toque, toque ? 1 : 0); gl.uniform1f(uc.pulso, pulso);
        gl.bindTexture(gl.TEXTURE_2D, pal); gl.bindVertexArray(vc); gl.drawElements(gl.TRIANGLES, m.ni, gl.UNSIGNED_INT, 0);
        if (nF && !toque) { gl.useProgram(pf); gl.uniformMatrix4fv(uf.vp, false, V); gl.uniformMatrix3fv(uf.r, false, R); gl.bindVertexArray(vf); gl.drawArrays(gl.TRIANGLES, 0, nF); }
        gl.bindVertexArray(null);
      },
      zonaEm(x, y) { const p = new Uint8Array(4); gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); return p[3] ? zonas[p[0]] : null; },
      soltar() { gl.getExtension('WEBGL_lose_context')?.loseContext(); }
    };
  }
  function camera(yaw, pitch, aspecto) {
    const d = Math.max(4.35, 1.75 / aspecto), F = 1 / Math.tan(0.235), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), R = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy];
    const oy = -0.83, oz = -0.09, tx = R[3] * oy + R[6] * oz, ty = R[4] * oy + R[7] * oz, tz = R[5] * oy + R[8] * oz - d, a = -13 / 11, b = -24 / 11;
    return { R, V: [R[0] * F / aspecto, R[1] * F, R[2] * a, -R[2], R[3] * F / aspecto, R[4] * F, R[5] * a, -R[5], R[6] * F / aspecto, R[7] * F, R[8] * a, -R[8], tx * F / aspecto, ty * F, tz * a + b, -tz] };
  }

  // ---------- textos ----------
  const TITULO = { gordura: 'Dobras de gordura', musculo: 'Volta de músculo, sem a gordura', medidas: 'Medidas com a fita' };
  const RESUMO = { gordura: 'Gordura: a grossura das dobras que o personal mediu com a pinça.', musculo: 'Músculo: a medida da fita, tirando a gordura da dobra.', medidas: 'Medidas: por onde passou a fita e quanto deu.' };
  function explicacao(modo, r, av) {
    if (modo === 'medidas') return 'Volta medida com a fita, com músculo e gordura juntos. Sozinha, não diz qual dos dois mudou.';
    if (modo === 'gordura') return 'É a grossura da pele com a gordura que fica logo abaixo dela, medida pelo personal com a pinça (adipômetro). Quanto maior o número, mais gordura nesse ponto.' +
      (r.k === 'abdominal' && valido(av.circ.cintura) && valido(av.circ.abdomen) ? ` Nessa região a fita deu ${num(av.circ.cintura)} cm na cintura e ${num(av.circ.abdomen)} cm no abdômen.` : '');
    if (r.k.startsWith('antebraco')) return 'Medida da fita, sem desconto: não há dobra no antebraço.';
    return `Conta: medida da fita (${num(r.fita)} cm) menos a gordura da dobra. Sobra a volta de músculo e osso.` +
      (r.k === 'quadril' ? ' Aqui é estimativa: não há dobra nos glúteos, então entra a média das dobras da coxa e da suprailíaca.' : '');
  }

  /**
   * Monta o cartão. atual e anterior: { data: 'dd/mm/aaaa', circ: {cm}, dobras: {mm, já em média} }.
   * Devolve o elemento; o desenho para sozinho quando ele sai da tela.
   */
  function montar({ atual, anterior = null, altura = 1.75, avisoSemAnterior = '' }) {
    let modo = 'gordura', comparar = false, amplia = true, sel = null, grupo = null, girando = true, yaw = -0.45, pitch = 0.06, alvo = null, arrasto = null, pintor = null, m = null, visivel = true, sujo = true;
    if (!regioes('gordura', atual, null, false).length) modo = 'medidas';

    const no = cria('div', 'c3');
    const botao = (texto, aoTocar) => { const b = cria('button', '', texto); b.type = 'button'; b.addEventListener('click', aoTocar); return b; };
    const grupoBotoes = (rotulo, lista) => { const g = cria('div', 'c3-seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', rotulo); g.append(...lista); return g; };
    const bModo = { medidas: 'Medidas', gordura: 'Gordura', musculo: 'Músculo' };
    for (const k of Object.keys(bModo)) bModo[k] = botao(bModo[k], () => { modo = k; sel = null; olharGrupo(); tela(); });   // o grupo escolhido continua, se existir no modo novo
    const bHoje = botao(atual.data, () => { comparar = false; tela(); }), bMudou = anterior ? botao(`Mudou desde ${anterior.data}`, () => { comparar = true; tela(); }) : null;
    const palco = cria('div', 'c3-palco'), canvas = cria('canvas'), faixa = cria('p', 'c3-faixa', 'Carregando o corpo...'), rotulos = cria('div', 'c3-rotulos');
    canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Corpo em 3D pintado conforme a avaliação. A lista abaixo traz os mesmos valores.');
    const mira = svg('svg', { viewBox: '0 0 400 400', class: 'c3-mira', 'aria-hidden': 'true' });
    mira.append(svg('circle', { cx: 200, cy: 200, r: 170, class: 'fina' }), svg('circle', { cx: 200, cy: 200, r: 186, class: 'riscos' }));
    const linhas = svg('svg', { class: 'c3-linhas', 'aria-hidden': 'true' });
    const vistas = cria('div', 'c3-vistas');
    const bGirar = botao('Girar', () => { girando = !girando; alvo = null; tela(); });
    vistas.append(botao('Frente', () => { girando = false; alvo = 0; tela(); }), botao('Costas', () => { girando = false; alvo = Math.PI; tela(); }), bGirar);
    palco.append(mira, canvas, linhas, rotulos, faixa, vistas);
    const grupos = cria('div', 'c3-grupos'); grupos.setAttribute('role', 'group'); grupos.setAttribute('aria-label', 'Grupo de músculos');
    const bGrupo = BOTOES_GRUPO.map(g => [g, botao(g.nome, () => escolherGrupo(g))]);
    grupos.append(...bGrupo.map(([, b]) => b));
    // Uma parte (toque no corpo ou na lista) ou um grupo inteiro (botões): nunca os dois juntos.
    const aceso = (k) => grupo ? !!grupo[modo]?.includes(k) : sel === k, temEscolha = () => !!(sel || grupo);
    const caixaAmplia = cria('label', 'c3-amplia'), campoAmplia = cria('input');
    campoAmplia.type = 'checkbox'; campoAmplia.checked = true; campoAmplia.addEventListener('change', () => { amplia = campoAmplia.checked; tela(); });
    caixaAmplia.append(campoAmplia, cria('span', '', `Aumentar ${AMPLIA} vezes a diferença de forma, para dar para ver`));
    const detalhe = cria('div', 'c3-detalhe'), legenda = cria('div', 'c3-legenda'), lista = cria('details', 'c3-lista'), tituloLista = cria('summary'), ul = cria('ul');
    detalhe.setAttribute('aria-live', 'polite'); lista.append(tituloLista, ul);
    no.append(grupoBotoes('O que mostrar', Object.values(bModo)));
    if (bMudou) no.append(grupoBotoes('Avaliação ou mudança', [bHoje, bMudou]));
    no.append(palco, grupos, caixaAmplia, detalhe, legenda, lista);
    if (!anterior && avisoSemAnterior) no.append(cria('p', 'suave', avisoSemAnterior));

    // Medidas que dão a forma: as de hoje ou, comparando, a diferença aumentada.
    function medidasDaForma() {
      const o = {};
      for (const k of Object.keys(FITA)) {
        if (!valido(atual.circ[k])) continue;
        const a = anterior?.circ[k];
        o[k] = comparar && amplia && valido(a) ? a + (atual.circ[k] - a) * AMPLIA : atual.circ[k];
      }
      return o;
    }
    let pos, nor, fAtual = {}, fAlvo = {}, palAtual, palAlvo, palBytes, centro = {};
    function recalcularForma() { const p = new Float32Array(m.nv * 3), n = new Float32Array(m.nv * 3); fAlvo = ajustar(m, medidasDaForma(), altura, p, n); }
    function pintar(rs) {
      const por = Object.fromEntries(rs.map(r => [r.k, r]));
      pintor.zonas.forEach((z, i) => {
        const r = modo === 'medidas' ? null : por[z[modo]], marcado = r && aceso(r.k);
        palAlvo.set([...rgb(r ? r.cor : COR.nada), marcado ? 1 : 0], i * 4);
        palAlvo[(pintor.N + i) * 4] = !r ? 0 : !temEscolha() || marcado ? 1 : 0.4;   // quanto a parte acende; com uma escolhida, as outras baixam
      });
    }
    function montarFitas(rs) {
      const v = [], N = 96; centro = {};
      if (modo === 'medidas') for (const r of rs) {
        const cortes = [0, -0.01, 0.01].map(d => contorno(m, pos, r.k, d)), h = cortes[0], y = FITA[r.k][0], marcado = sel === r.k, alt = marcado ? 0.013 : 0.008, cor = rgb(marcado ? '#ffffff' : r.cor);
        if (h.length < 3) continue;
        const cx = h.reduce((s, p) => s + p[0], 0) / h.length, cz = h.reduce((s, p) => s + p[1], 0) / h.length, raio = [];
        for (let a = 0; a < N; a++) {
          const dx = Math.cos(a / N * 2 * Math.PI), dz = Math.sin(a / N * 2 * Math.PI); let q = 0;
          for (const H of cortes) for (let i = 0; i < H.length; i++) {
            const A = H[i], B = H[(i + 1) % H.length], ex = B[0] - A[0], ez = B[1] - A[1], d = dx * ez - dz * ex;
            if (Math.abs(d) < 1e-9) continue;
            const s = ((A[0] - cx) * ez - (A[1] - cz) * ex) / d, w = ((A[0] - cx) * dz - (A[1] - cz) * dx) / d;
            if (s > 0 && w >= -1e-6 && w <= 1 + 1e-6) q = Math.max(q, s);
          }
          raio.push(q + 0.005);
        }
        centro[r.k] = [cx, y, cz, raio.reduce((a, b) => a + b) / N];
        const P = raio.map((s, a) => [cx + Math.cos(a / N * 2 * Math.PI) * s, cz + Math.sin(a / N * 2 * Math.PI) * s]);
        for (let a = 0; a < N; a++) {
          const p = P[a], s = P[(a + 1) % N], o = P[(a + N - 1) % N], z = P[(a + 2) % N], n1 = [s[1] - o[1], 0, o[0] - s[0]], n2 = [z[1] - p[1], 0, p[0] - z[0]];
          const w = (q, yy, n) => v.push(q[0], yy, q[1], ...n, ...cor);
          w(p, y - alt, n1); w(s, y - alt, n2); w(s, y + alt, n2); w(p, y - alt, n1); w(s, y + alt, n2); w(p, y + alt, n1);
        }
      }
      pintor.fitas(v);
    }
    const nosRotulo = {};
    function posicionarRotulos(cam) {
      const ligado = modo === 'medidas'; rotulos.hidden = !ligado; linhas.classList.toggle('c3-oculto', !ligado);
      if (!ligado) return;
      const W = canvas.clientWidth, H = canvas.clientHeight, V = cam.V, frente = Math.cos(yaw) >= 0 ? 1 : -1;
      const proj = (x, y, z) => { const w = V[3] * x + V[7] * y + V[11] * z + V[15]; return [(1 + (V[0] * x + V[4] * y + V[8] * z + V[12]) / w) * W / 2, (1 - (V[1] * x + V[5] * y + V[9] * z + V[13]) / w) * H / 2]; };
      const esc = proj(0, 1, 0)[1] - proj(0, 2, 0)[1], colunas = { 1: [], '-1': [] };
      for (const [k, [texto, l, yTexto]] of Object.entries(ROTULOS)) {
        const c = centro[k]; if (!c) continue;
        if (!nosRotulo[k]) {
          const b = botao(texto, () => escolher(k)); b.append(cria('b', '', num(atual.circ[k]) + ' cm')); b.tabIndex = -1;
          const linha = svg('polyline', {}); rotulos.append(b); linhas.append(linha); nosRotulo[k] = { b, linha, w: 0 };
        }
        const lado = Math.abs(l) === 2 ? Math.sign(l) * frente : l;
        colunas[lado].push({ k, c, lado, y: proj(c[0], yTexto, c[2])[1], ...nosRotulo[k] });
      }
      // Em cada lado, afasta os rótulos para um não ficar em cima do outro.
      for (const col of Object.values(colunas)) {
        col.sort((a, b) => a.y - b.y);
        const topo = 52, base = H - 84, passo = Math.min(42, (base - topo) / Math.max(1, col.length - 1));
        col.forEach((r, i) => { r.y = Math.max(r.y, i ? col[i - 1].y + passo : topo); });
        for (let i = col.length - 1; i >= 0; i--) col[i].y = Math.min(col[i].y, i < col.length - 1 ? col[i + 1].y - passo : base);
        for (const { k, c, lado, y, b, linha } of col) {
          const p = proj(c[0], c[1], c[2]), apagado = sel && sel !== k;
          b.className = 'c3-rotulo' + (lado > 0 ? ' direita' : '') + (apagado ? ' apagado' : ''); b.style.top = y.toFixed(1) + 'px';
          nosRotulo[k].w ||= b.offsetWidth;
          const fim = lado > 0 ? W - 20 - nosRotulo[k].w : 20 + nosRotulo[k].w;
          linha.setAttribute('points', `${fim.toFixed(1)},${y.toFixed(1)} ${(fim - lado * 10).toFixed(1)},${y.toFixed(1)} ${(p[0] + lado * c[3] * esc * 0.95).toFixed(1)},${p[1].toFixed(1)}`);
          linha.setAttribute('class', apagado ? 'apagado' : '');
        }
      }
    }

    function mostrarDetalhe(rs, semMedida = false) {
      const r = rs.find(x => x.k === sel); detalhe.replaceChildren();
      if (semMedida) return detalhe.append(cria('strong', '', 'Sem medida aqui'), cria('p', 'suave', 'O personal não mediu essa parte, então o app não inventa um valor.'));
      if (grupo) {
        const ul = cria('ul', 'c3-valores');
        const doGrupo = rs.filter(x => aceso(x.k));
        for (const x of doGrupo) {
          const li = cria('li'), v = cria('b', '', `${num(x.v)} ${x.unidade}`);
          if (comparar) v.append(cria('small', '', mudou(x)));
          li.append(amostra(x.cor), cria('span', '', x.nome), v); ul.append(li);
        }
        // Uma medida só, ou antebraço (que não tem dobra): vale a explicação da própria parte.
        const propria = doGrupo.length === 1 || doGrupo[0].k.startsWith('antebraco');
        return detalhe.append(cria('strong', '', grupo.nome), ul, cria('p', 'suave', propria ? explicacao(modo, doGrupo[0], atual) : RESUMO[modo]));
      }
      if (!r) return detalhe.append(cria('strong', '', grupos.hidden ? 'Toque numa parte do corpo' : 'Toque num grupo ou numa parte do corpo'), cria('p', 'suave', RESUMO[modo]));
      detalhe.append(cria('strong', '', r.ponto ? `${r.nome} (dobra ${r.ponto})` : r.nome), cria('p', 'c3-num', `${num(r.v)} ${r.unidade}`));
      if (comparar) detalhe.append(cria('p', '', r.a == null ? `Não foi medido em ${anterior.data}, então ainda não dá para comparar.`
        : r.claro ? `Era ${num(r.a)} em ${anterior.data}. Mudou ${sinal(r.d)} ${r.unidade}.`
          : `Era ${num(r.a)} em ${anterior.data}. A diferença de ${sinal(r.d)} ${r.unidade} é pequena demais para afirmar que mudou: medir de novo já pode dar isso.`));
      detalhe.append(cria('p', 'suave', explicacao(modo, r, atual)));
    }
    const mudou = (r) => r.a == null ? 'sem comparação' : r.claro ? `${sinal(r.d)} ${r.unidade}` : 'sem mudança clara';
    const amostra = (cor) => { const q = cria('i', 'c3-cor'); q.style.backgroundColor = cor; return q; };
    function mostrarLegenda(rs) {
      const item = (cor, texto) => { const d = cria('div'); d.append(amostra(cor), cria('span', '', texto)); legenda.append(d); };
      legenda.replaceChildren(cria('strong', '', 'O que as cores querem dizer'));
      if (modo === 'gordura' && !comparar && rs.length) {
        const vs = rs.map(r => r.v), p = cria('p', 'c3-pontas');
        p.append(cria('span', '', `${num(Math.min(...vs))} mm: menos gordura`), cria('span', '', `${num(Math.max(...vs))} mm: mais gordura`));
        legenda.append(cria('div', 'c3-escala'), p, cria('p', 'suave', 'Amarelo claro é a dobra mais fina desta avaliação, amarelo forte é a mais grossa.'));
      } else if (modo === 'musculo' && !comparar) item(COR.musculo, 'Tem medida e dá para acompanhar o músculo.');
      else if (modo === 'medidas') item(COR.fita, comparar ? 'A medida mudou.' : 'Por onde a fita passou.');
      else { item(COR.melhor, modo === 'gordura' ? 'Gordura diminuiu.' : 'Músculo aumentou.'); item(COR.pior, modo === 'gordura' ? 'Gordura aumentou.' : 'Músculo diminuiu.'); }
      if (comparar) item(COR.igual, 'Sem mudança clara: a diferença cabe no erro normal de quem mede.');
      if (modo !== 'medidas') item(COR.nada, 'O personal não mediu essa parte.');
    }
    function tela(semMedida = false) {
      const rs = regioes(modo, atual, anterior, comparar);
      const temGrupo = (g) => !!g[modo]?.some(k => rs.some(r => r.k === k));
      if (grupo && !temGrupo(grupo)) grupo = null;
      for (const [g, b] of bGrupo) { b.hidden = !temGrupo(g); b.setAttribute('aria-pressed', String(g === grupo)); }
      grupos.hidden = !bGrupo.some(([, b]) => !b.hidden);
      for (const [k, b] of Object.entries(bModo)) b.setAttribute('aria-pressed', String(k === modo));
      bHoje.setAttribute('aria-pressed', String(!comparar)); bMudou?.setAttribute('aria-pressed', String(comparar)); bGirar.setAttribute('aria-pressed', String(girando));
      caixaAmplia.hidden = !comparar; tituloLista.textContent = `Ver em lista: ${TITULO[modo].toLowerCase()}`;
      ul.replaceChildren(...rs.map(r => {
        const li = cria('li'), b = botao('', () => escolher(r.k)), v = cria('b', '', `${num(r.v)} ${r.unidade}`);
        if (comparar) v.append(cria('small', '', mudou(r)));
        b.setAttribute('aria-pressed', String(aceso(r.k))); b.append(amostra(r.cor), cria('span', '', r.nome), v); li.append(b); return li;
      }));
      mostrarLegenda(rs); mostrarDetalhe(rs, semMedida);
      if (!pintor) return;
      faixa.textContent = comparar && amplia ? `Diferença de forma aumentada ${AMPLIA} vezes` : `Forma ajustada às medidas de ${atual.data}`;
      recalcularForma(); pintar(rs); montarFitas(rs); sujo = true;
    }
    const VISTA = { subescapular: Math.PI, triceps: Math.PI - 0.5, quadril: Math.PI, axilar_media: -0.95, suprailiaca: -0.8, panturrilha: Math.PI };
    function escolherGrupo(g) {
      grupo = grupo === g ? null : g; sel = null;
      olharGrupo(); tela();
      if (grupo && !visivel) palco.scrollIntoView({ block: 'nearest' });   // corpo fora da tela: volta até ele
    }
    /** Vira o corpo para o lado em que o grupo aparece; sem lado definido, deixa girando. */
    function olharGrupo() { if (grupo?.[modo]?.length) { alvo = grupo.vista[modo]; girando = alvo === null; } }
    function escolher(k, girar = true) {
      sel = sel === k ? null : k; grupo = null;
      if (sel) { girando = false; if (girar) alvo = modo === 'medidas' ? (k.endsWith('_d') ? 0.35 : k.endsWith('_e') ? -0.35 : -0.2) : VISTA[k] ?? (k.startsWith('panturrilha') ? Math.PI : k.endsWith('_d') ? 0.35 : -0.3); }
      tela();
    }

    canvas.addEventListener('pointerdown', (e) => { arrasto = { x: e.clientX, y: e.clientY, total: 0 }; alvo = null; try { canvas.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ } });
    canvas.addEventListener('pointermove', (e) => {
      if (!arrasto) return;
      const dx = e.clientX - arrasto.x, dy = e.clientY - arrasto.y; arrasto.total += Math.abs(dx) + Math.abs(dy); arrasto.x = e.clientX; arrasto.y = e.clientY;
      yaw += dx * 0.011; if (e.pointerType === 'mouse') pitch = Math.min(0.6, Math.max(-0.35, pitch + dy * 0.005)); sujo = true;
    });
    canvas.addEventListener('pointercancel', () => { arrasto = null; });
    canvas.addEventListener('pointerup', (e) => {
      const total = arrasto ? arrasto.total : 99; arrasto = null;
      if (total > 8 || !pintor) return;
      const q = canvas.getBoundingClientRect(), s = canvas.width / q.width;
      pintor.desenhar(camera(yaw, pitch, canvas.width / canvas.height), 0, true);
      const z = pintor.zonaEm(Math.round((e.clientX - q.left) * s), Math.round(canvas.height - (e.clientY - q.top) * s)), k = z && z[modo];
      sujo = true;
      if (k && regioes(modo, atual, anterior, comparar).some(r => r.k === k)) escolher(k, false);
      else { sel = grupo = null; tela(!!z && !z.osso && modo !== 'medidas'); }
    });

    // Nitidez: até 3 pontos por pixel no celular. Se o aparelho não acompanhar (menos de 25 quadros por segundo), baixa sozinha.
    let ultimo = 0, larg = 0, nitidez = 3, seguidos = 0, soma = 0;
    function quadro(h) {
      if (!no.isConnected) { pintor.soltar(); observador?.disconnect(); return; }   // saiu da tela: libera a memória
      requestAnimationFrame(quadro);
      const dt = Math.min(0.05, (h - ultimo) / 1000); ultimo = h;
      if (!visivel) return;
      const dp = Math.min(nitidez, canvas.clientWidth < 520 ? 3 : 2, window.devicePixelRatio || 1), w = Math.round(canvas.clientWidth * dp), a = Math.round(canvas.clientHeight * dp);
      if (!w || !a) return;
      if (canvas.width !== w || canvas.height !== a) { canvas.width = w; canvas.height = a; sujo = true; if (w !== larg) { larg = w; for (const r of Object.values(nosRotulo)) r.w = 0; } }
      if (alvo !== null) { let d = alvo - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); yaw += d * Math.min(1, dt * 7); if (Math.abs(d) < 0.004) alvo = null; sujo = true; }
      else if (girando && !arrasto) { yaw += dt * 0.55; sujo = true; }
      let mudou = false;
      for (const k in fAlvo) { const d = fAlvo[k] - (fAtual[k] ?? fAlvo[k]); if (Math.abs(d) > 0.0004) { fAtual[k] += d * Math.min(1, dt * 6); mudou = true; } else fAtual[k] ??= fAlvo[k]; }
      if (mudou) { deformar(m, fAtual, pos, nor); pintor.forma(pos, nor); montarFitas(regioes(modo, atual, anterior, comparar)); sujo = true; }
      let cor = false;
      for (let i = 0; i < palAtual.length; i++) { const d = palAlvo[i] - palAtual[i]; if (Math.abs(d) > 0.002) { palAtual[i] += d * Math.min(1, dt * 8); cor = true; } palBytes[i] = Math.round(palAtual[i] * 255); }
      if (cor) { pintor.paleta(palBytes); sujo = true; }
      if (!sujo && !temEscolha()) { seguidos = soma = 0; return; }                // nada mudou: não gasta bateria
      sujo = false; soma += dt;
      if (++seguidos === 24) { if (soma / 24 > 0.04 && nitidez > 1.5) nitidez = Math.max(1.5, Math.min(nitidez, dp) - 0.5); seguidos = soma = 0; }
      const cam = camera(yaw, pitch, w / a);
      pintor.desenhar(cam, 0.22 + 0.20 * Math.sin(h / 300), false); posicionarRotulos(cam);
    }
    let observador = null;
    const falhou = (e) => {
      console.warn('Corpo 3D:', e?.message || e); palco.classList.add('c3-sem'); palco.replaceChildren(cria('p', '', 'O corpo 3D não abriu neste aparelho. A lista abaixo traz os mesmos valores.')); lista.open = true;
    };
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (no.isConnected) falhou('a placa de vídeo parou'); });

    tela();
    (async () => {
      try {
        modeloPronto ||= lerModelo().catch(e => { modeloPronto = null; throw e; });
        m = await modeloPronto;
        // Espera o cartão entrar na página; se a tela já mudou, não desenha.
        for (let i = 0; i < 20 && !no.isConnected; i++) await new Promise(r => setTimeout(r, 25));
        if (!no.isConnected) return;
        pos = new Float32Array(m.nv * 3); nor = new Float32Array(m.nv * 3);
        const p = criarPintor(canvas, m); palAtual = new Float32Array(p.N * 8); palAlvo = new Float32Array(p.N * 8); palBytes = new Uint8Array(p.N * 8);
        recalcularForma(); fAtual = { ...fAlvo }; deformar(m, fAtual, pos, nor); p.forma(pos, nor);
        pintor = p; tela(); palAtual.set(palAlvo); palAtual.forEach((v, i) => { palBytes[i] = Math.round(v * 255); }); p.paleta(palBytes);
        if ('IntersectionObserver' in window) { observador = new IntersectionObserver(([x]) => { visivel = x.isIntersecting; sujo = true; }); observador.observe(palco); }
        no.dataset.pronto = '1';
        requestAnimationFrame((h) => { ultimo = h; quadro(h); });
      } catch (e) { falhou(e); }
    })();
    // Leitura do estado, só para os testes automáticos.
    no.estado = () => ({ nitidez, modo, comparar, sel, grupo: grupo?.nome ?? null, girando, yaw, pronto: !!pintor, perimetros: m && pos ? Object.fromEntries(Object.keys(FITA).map(k => [k, perimetro(contorno(m, pos, k)) * altura / ALTURA_MODELO * 100])) : null });
    return no;
  }

  return { montar, regioes, semGordura };
})();
