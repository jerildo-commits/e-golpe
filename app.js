// É Golpe? — a verificação por regras roda no aparelho, sem servidor e sem custo.
// Opcional: nos casos 🟡, a pessoa pode pedir uma análise com IA (Groq, via Cloudflare Worker; ver URL_IA).
'use strict';

// Troque o nome do app aqui (vale para o título e o topo).
const NOME_APP = 'É Golpe?';
// Número da versão mostrado no rodapé. Ao subir versão nova, mude aqui E a VERSAO do sw.js (mesmo número).
const VERSAO_APP = 29;
// Endereço da lista de golpes. No futuro pode apontar para um arquivo online.
const URL_REGRAS = 'golpes.json';
// Divulgação: endereço do app no ar e perfil do autor.
// Endereço curto (Cloudflare Pages, só redireciona para o GitHub). Usado em "Mandar o app" e no cartão de alerta.
const URL_APP = 'https://egolpe.pages.dev';
const PERFIL_IG = '@jerildooficial';
const MSG_MANDAR_APP = 'Instala o app ' + NOME_APP + ' no seu celular: ele avisa se uma mensagem é golpe. É grátis e não pede cadastro.\n' + URL_APP;
// Endereço do intermediário da IA (Cloudflare Worker). Vazio = sem IA: o app usa só as regras.
// Ex.: 'https://e-golpe-ia.SEU-NOME.workers.dev'
const URL_IA = 'https://e-golpe.jerildothome.workers.dev/';
const TEMPO_IA_MS = 11000; // depois disso, vale o resultado das regras

let REGRAS = null;
let ultimaVerificacao = 'tela-mensagem';
let textoParaOuvir = '';

// ---------- utilidades ----------
function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function escaparRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Procura o termo como palavra inteira (evita achar "pix" dentro de outra palavra).
function contemTermo(textoNorm, termo) {
  const t = normalizar(termo);
  const re = new RegExp('(^|[^a-z0-9])' + escaparRegex(t) + '($|[^a-z0-9])');
  return re.test(textoNorm);
}

// ---------- links ----------
function acharLinks(textoOriginal) {
  const re = /\b((?:https?:\/\/|www\.)[^\s]+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|xyz|top|online|site|click|info|shop|live|buzz|icu|vip|store|fun|ly|gd|co|at|me|io|cc|ee|dev|ai|app)(?:\/[^\s]*)?)/gi;
  const links = [];
  for (const m of textoOriginal.matchAll(re)) {
    // Parte de um e-mail (nome@site.com): não é link. O @ dentro de um link continua valendo (TikTok, endereço disfarçado).
    const semInicio = !/^(https?:\/\/|www\.)/i.test(m[0]);
    if (semInicio && (textoOriginal[m.index - 1] === '@' || textoOriginal[m.index + m[0].length] === '@')) continue;
    links.push(m[0]);
  }
  return links;
}

// Só a parte do site, antes da primeira barra.
function enderecoDe(link) {
  return link.toLowerCase().replace(/^https?:\/\//, '').split(/[\/\\?#]/)[0];
}

function hostDe(link) {
  // Em "https://caixa.gov.br@site-falso.com", o site de verdade é o que vem DEPOIS do @.
  const s = enderecoDe(link).split('@').pop().replace(/^www\./, '');
  return s.split(':')[0].replace(/[.,;!)]+$/, '');
}

function avaliarLink(link, cfg) {
  const host = hostDe(link);
  if (enderecoDe(link).includes('@')) return { suspeito: true, host }; // site disfarçado com @
  const oficial = cfg.dominiosOficiais.some(d => host === d || host.endsWith('.' + d));
  if (oficial) return { suspeito: false, oficial: true, host };
  if (cfg.encurtadores.some(e => host === e || host.endsWith('.' + e))) return { suspeito: true, host };
  if (cfg.finaisSuspeitos.some(f => host.endsWith(f))) return { suspeito: true, host };
  const partes = host.split(/[.\-]/);
  const semTraco = host.replace(/-/g, ''); // banco-do-brasil… = bancodobrasil
  const imita = cfg.marcasImitadas.some(m =>
    m.length <= 3 ? partes.includes(m) : partes.some(p => p.includes(m)) || (m.length > 8 && semTraco.includes(m)));
  return { suspeito: imita, host };
}

// ---------- detector de mensagem ----------
// "padroes" (opcional no golpes.json): frases com partes que mudam, como "me ajuda com 850 reais".
function contemPadrao(textoNorm, padrao) {
  try { return new RegExp(padrao).test(textoNorm); }
  catch (e) { console.warn('padrão inválido no golpes.json:', padrao); return false; }
}

// "ignorar" (opcional no golpes.json): trechos legítimos, como "não compartilhe este código", que não contam para aquele sinal.
function semAvisos(textoNorm, lista) {
  return (lista || []).reduce((t, p) => {
    try { return t.replace(new RegExp(p, 'g'), ' '); }
    catch (e) { console.warn('ignorar inválido no golpes.json:', p); return t; }
  }, textoNorm);
}

function analisarMensagem(texto) {
  const norm = normalizar(texto);
  const achados = []; // { id, peso, motivo, fazer }

  for (const s of REGRAS.sinais) {
    const limpo = semAvisos(norm, s.ignorar);
    if (s.termos.some(t => contemTermo(limpo, t)) || (s.padroes || []).some(p => contemPadrao(limpo, p))) {
      achados.push({ id: s.id, peso: s.peso, motivo: s.motivo, fazer: s.fazer, porque: s.porque, passos: s.passos });
    }
  }

  const cfgL = REGRAS.links;
  const links = acharLinks(texto);
  if (links.length) {
    const avaliados = links.map(l => avaliarLink(l, cfgL));
    const algumSuspeito = avaliados.some(a => a.suspeito);
    const todosOficiais = avaliados.every(a => a.oficial);
    if (algumSuspeito) {
      achados.push({ id: 'link', peso: cfgL.pesoLinkSuspeito, motivo: cfgL.motivoSuspeito, fazer: cfgL.fazer, porque: cfgL.porqueSuspeito, passos: cfgL.passos });
    } else if (!todosOficiais) {
      achados.push({ id: 'link', peso: cfgL.pesoLinkComum, motivo: cfgL.motivoComum, fazer: cfgL.fazer, porque: cfgL.porqueComum, passos: cfgL.passos });
    }
  }

  const ids = new Set(achados.map(a => a.id));
  let pontos = achados.reduce((soma, a) => soma + a.peso, 0);
  for (const c of REGRAS.combinacoes) {
    if (c.sinais.every(id => ids.has(id))) pontos += c.bonus;
  }

  const nivel = pontos >= REGRAS.limites.golpe ? 'golpe'
    : pontos >= REGRAS.limites.suspeito ? 'suspeito' : 'normal';

  // Mais graves primeiro
  achados.sort((a, b) => b.peso - a.peso);
  return {
    nivel,
    pontos,
    sinais: [...ids],
    nomes: achados.map(a => (REGRAS.sinais.find(s => s.id === a.id) || {}).nome || (a.id === 'link' ? 'Link estranho' : '')).filter(Boolean),
    motivos: achados.map(a => a.motivo),
    fazer: achados.map(a => a.fazer),
    // versão curta (o que aparece na tela): uma linha por sinal e passos de poucas palavras
    porques: achados.map(a => a.porque).filter(Boolean),
    passos: achados.flatMap(a => a.passos || []),
    itens: achados,
  };
}

// ---------- telas ----------
// O botão Voltar do celular volta uma tela (e não sai do app): cada tela entra no histórico.
// state = { tela, n: quantas telas depois do início, p: número da pergunta (só no vídeo) }
function estadoAtual() { return history.state && history.state.tela ? history.state : { tela: 'tela-inicio', n: 0 }; }

function guardarNoHistorico(tela, p) {
  const atual = estadoAtual();
  history.pushState({ tela, p, n: atual.n + 1 }, '');
}

function aoVoltar(ev) {
  const e = ev.state && ev.state.tela ? ev.state : { tela: 'tela-inicio', n: 0 };
  const jaNaTela = document.body.dataset.tela === e.tela;
  if (e.tela === 'tela-inicio' && jaNaTela) return; // já mostrado por mostrarTela('tela-inicio')
  if (!jaNaTela) mostrarTela(e.tela, true);
  if (e.tela === 'tela-video') restaurarVideo(e.p);
}

function mostrarTela(id, peloVoltar) {
  const antes = document.body.dataset.tela;
  // Versão nova esperando: voltar ao início é o momento seguro para trocar.
  if (id === 'tela-inicio' && atualizacaoPendente) { aplicarAtualizacao(); return; }
  document.querySelectorAll('.tela').forEach(t => { t.hidden = t.id !== id; });
  // Botão "🏠 Início" no topo: sempre no mesmo lugar, em todas as telas menos no início.
  document.getElementById('btn-topo-inicio').hidden = id === 'tela-inicio';
  // No início, "Mandar o app" já tem botão próprio: o do rodapé some ali para não repetir.
  document.body.dataset.tela = id;
  if (!peloVoltar) {
    const n = estadoAtual().n;
    if (id === 'tela-inicio') { if (n > 0) history.go(-n); }
    else if (id !== antes) guardarNoHistorico(id);
    if (id === 'tela-video') iniciarVideo();
  }
  // Voltou para o resultado depois de cadastrar alguém: o botão "Perguntar para…" já aparece.
  if (id === 'tela-resultado' && ultimoResultado) montarBotoesContatos(ultimoResultado.nivel);
  if (id === 'tela-print') limparFoto(); // entrou ou voltou: pronta para outra foto
  if (id === 'tela-contatos') montarFormContatos();
  if (id === 'tela-socorro-passos') montarContatosSocorro();
  pararFala();
  window.scrollTo(0, 0);
  const titulo = document.querySelector('#' + id + ' h2, #' + id + ' .pergunta');
  if (titulo) { titulo.tabIndex = -1; titulo.focus({ preventScroll: true }); }
}

const ICONES = { golpe: '🔴', suspeito: '🟡', normal: '🟢' };

let ultimoResultado = null;

// curto = { porques: [...], passos: [...], tipo: 'video' } → o que aparece na tela (curto e direto).
// motivos e fazer (textos longos) ficam em "Ver mais detalhes".
function mostrarResultado(nivel, motivos, fazer, dica, nomes, sinais, curto) {
  curto = curto || {};
  ultimoResultado = { nivel, motivos, fazer, nomes: nomes || [], sinais: sinais || [], dica, curto };
  const r = REGRAS.respostas[nivel];
  const caixa = document.getElementById('resultado-caixa');
  caixa.className = 'resultado ' + nivel;
  document.getElementById('res-icone').textContent = ICONES[nivel];
  document.getElementById('res-titulo').textContent = r.titulo;
  document.getElementById('res-resumo').textContent = r.resumo;

  // Por quê: 1 ou 2 linhas curtas. 🟢 tem uma frase própria.
  const porqueNormal = curto.tipo === 'video' ? REGRAS.video.porqueNormal : r.porque;
  const porques = nivel === 'normal' ? [porqueNormal || r.resumo]
    : [...new Set(curto.porques || [])].slice(0, 2);
  if (!porques.length) porques.push(r.resumo);
  const boxPorque = document.getElementById('res-porque');
  boxPorque.innerHTML = '';
  for (const p of porques) { const el = document.createElement('p'); el.textContent = p; boxPorque.appendChild(el); }

  // O que fazer agora: no máximo 2 passos, primeiro os do golpe encontrado, depois o padrão do nível.
  const passos = [...new Set([...(nivel === 'normal' ? [] : (curto.passos || [])), ...(r.passos || [])])].filter(Boolean).slice(0, 2);
  preencherLista('res-passos', passos);

  const listaMotivos = motivos.length ? motivos : ['O app não achou nenhum sinal conhecido. Isso não garante que a mensagem é segura.'];
  const listaFazer = [...new Set([r.fazerPadrao, ...fazer.slice(0, 3)])].filter(Boolean);

  preencherLista('res-motivos', listaMotivos);
  preencherLista('res-fazer', listaFazer);
  document.getElementById('res-detalhes').open = false;
  document.getElementById('res-fazer-box').hidden = !listaFazer.length;
  montarVideoDoResultado(nivel, sinais || []);

  const elDica = document.getElementById('res-dica');
  if (dica) { elDica.hidden = false; elDica.innerHTML = '<p><strong>Dica sobre vídeos:</strong> ' + escaparHtml(dica) + '</p>'; }
  else { elDica.hidden = true; elDica.textContent = ''; }

  montarBotoesContatos(nivel);
  document.getElementById('btn-res-socorro').hidden = nivel !== 'golpe';
  document.getElementById('res-alerta').hidden = nivel === 'normal';
  document.getElementById('alerta-aviso').hidden = true;
  document.getElementById('alerta-previa').hidden = true;
  // Lê só a versão curta: título, por quê e os passos (cada frase tem um áudio gravado no ElevenLabs).
  falasResultado = [r.titulo, ...porques, 'O que fazer agora:', ...passos];
  textoParaOuvir = [r.titulo + '.', ...porques, 'O que fazer agora:', ...passos.map(p => p + '.')].join(' ');
  mostrarTela('tela-resultado');
}

function preencherLista(id, itens) {
  const ul = document.getElementById(id);
  ul.innerHTML = '';
  for (const t of itens) { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); }
}

function escaparHtml(s) {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// ---------- conferência com IA (automática, se a pessoa aceitou na primeira abertura) ----------
// 🔴 pelas regras: resultado na hora, sem IA. 🟡 e 🟢: a IA confere antes de mostrar, e sai um resultado só.
// O texto sai do celular SEM telefone, CPF, e-mail, cartão e números longos.
// Sem aceite, sem internet, IA fora do ar ou no limite: vale o resultado das regras, sem mensagem de erro.
const CHAVE_IA = 'egolpe-ia';   // { resposta: 'sim' | 'nao', dia, texto: versão do aviso aceito }
const VERSAO_AVISO_IA = 1;      // suba se o aviso mudar (ex.: outra empresa ou outro país): o app pergunta de novo
let escolhaIA = null;           // reserva para celulares que não deixam guardar
let conferencia = null;         // { ctrl } enquanto a IA está conferindo

function lerEscolhaIA() {
  const e = lerGuardado(CHAVE_IA) || escolhaIA;
  return e && e.texto === VERSAO_AVISO_IA && ['sim', 'nao'].includes(e.resposta) ? e.resposta : '';
}

function guardarEscolhaIA(resposta) {
  escolhaIA = { resposta, dia: diaLocal(), texto: VERSAO_AVISO_IA };
  guardarNoCelular(CHAVE_IA, escolhaIA);
  mostrarEscolhaIA();
}

// Linha pequena embaixo do Verificar e botão de ligar/desligar em "Sobre o app".
function mostrarEscolhaIA() {
  const sim = lerEscolhaIA() === 'sim';
  document.querySelectorAll('.nota-ia').forEach(el => { el.hidden = !sim; });
  document.getElementById('ia-estado').textContent = sim ? '✅ Ligada: a inteligência artificial ajuda a conferir.' : '⚪ Desligada: o app confere só no seu celular.';
  document.getElementById('btn-ia-trocar').textContent = sim ? 'Desligar a inteligência artificial' : 'Ligar a inteligência artificial';
}

// Celulares antigos não têm showModal: o CSS mostra a janela do mesmo jeito.
function abrirJanela(d) { if (d.open) return; if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
function fecharJanela(d) { if (d.close) { if (d.open) d.close(); } else d.removeAttribute('open'); }

// Pergunta uma vez só. Fechou sem responder (botão Voltar): segue sem IA e pergunta na próxima abertura.
function perguntarIA() {
  if (!URL_IA || lerEscolhaIA()) return Promise.resolve();
  const d = document.getElementById('janela-ia');
  abrirJanela(d);
  return new Promise(ok => {
    const responder = r => { pararFala(); if (r) guardarEscolhaIA(r); fecharJanela(d); ok(); };
    document.getElementById('btn-ia-sim').onclick = () => responder('sim');
    document.getElementById('btn-ia-nao').onclick = () => responder('nao');
    d.oncancel = () => responder('');
  });
}

function limparDados(texto) {
  return String(texto || '')
    // links: fica só o endereço do site (o resto pode ter códigos pessoais)
    .replace(/\b(?:https?:\/\/|www\.)[^\s]+/gi, l => hostDe(l) + '/…')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[e-mail]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[chave pix]')
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]')
    .replace(/\b\d{1,2}\.\d{3}\.\d{3}-?[\dx]\b/gi, '[RG]')
    .replace(/\b(?:\d{4}[ .-]?){3}\d{1,4}\b/g, '[cartão]')
    .replace(/(?:\+?55[\s.-]?)?\(?\b\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g, '[telefone]')
    .replace(/\b9?\d{4}[\s.-]\d{4}\b/g, '[telefone]')
    .replace(/\b\d{6,}\b/g, '[número]');
}

// Devolve a resposta da IA, ou null (sem aceite, sem internet, erro, demora ou a pessoa voltou).
async function consultarIA(textoIA) {
  if (!URL_IA || lerEscolhaIA() !== 'sim' || !navigator.onLine) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TEMPO_IA_MS);
  const d = document.getElementById('janela-conferindo');
  conferencia = { ctrl };
  d.oncancel = () => ctrl.abort(); // botão Voltar: não espera a IA, mostra o resultado das regras
  abrirJanela(d);
  try {
    const resp = await fetch(URL_IA, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto: limparDados(textoIA).slice(0, 2000) }),
      signal: ctrl.signal,
    });
    const r = await resp.json();
    if (!resp.ok || !['golpe', 'suspeito', 'normal'].includes(r.nivel) || !r.motivo) throw new Error(r.erro || ('HTTP ' + resp.status));
    return r;
  } catch (e) {
    console.warn('IA:', e);
    return null;
  } finally { clearTimeout(timer); conferencia = null; fecharJanela(d); }
}

// Mensagem curta que pode ser verdadeira e não traz como pagar nem onde clicar é 🟡 e não 🔴, mesmo se a IA disser golpe:
// "Pai, me empresta um dinheiro" (pode ser mesmo o filho) e "Sua conta de luz vence hoje" (pode ser mesmo a empresa).
function pedidoSimples(base, r, texto) {
  const t = String(texto || '').trim(), norm = normalizar(t);
  if (base.nivel !== 'suspeito' || t.length > 80 || /\d/.test(t) || acharLinks(t).length) return false;
  if (/\b(pix|chave|boleto|taxa|senha|codigo|clique|acesse|deposit\w*|transfer\w*|ligue|advogad\w*)\b/.test(norm)) return false;
  const so = (...ids) => base.sinais.length > 0 && base.sinais.every(id => ids.includes(id));
  if (so('dinheiro')) return t.length <= 60 && !/\bconta\b/.test(norm) && ['dinheiro', 'parente', null].includes(r.sinal);
  return so('falsa_cobranca', 'urgencia') && base.sinais.includes('falsa_cobranca');
}

// base = resultado das regras. Junta com a resposta da IA e devolve um resultado só.
// A IA pode SUBIR o nível ou manter. Nunca desce (🟡 não vira 🟢): errar para o lado do cuidado é mais seguro.
function juntarIA(base, r, texto) {
  const eraNormal = base.nivel === 'normal';
  const nivel = r.nivel === 'golpe' && !pedidoSimples(base, r, texto) ? 'golpe' : (eraNormal && r.nivel === 'normal') ? 'normal' : 'suspeito';
  const sinalIA = REGRAS.sinais.find(s => s.id === r.sinal) || {};
  const nomeIA = sinalIA.nome || (r.sinal === 'link' ? 'Link estranho' : '');
  let curto = base.curto;
  // Saiu do 🟢: as regras não tinham porquê, então usa o do sinal que a IA apontou.
  if (eraNormal && nivel !== 'normal') {
    const s = r.sinal === 'link' ? { porque: REGRAS.links.porqueComum, passos: REGRAS.links.passos } : sinalIA;
    curto = { ...curto, porques: [s.porque || 'Tem jeito de golpe.'], passos: s.passos || [] };
  }
  return {
    ...base, nivel, curto,
    motivos: ['🤖 A inteligência artificial disse: ' + r.motivo, ...base.motivos],
    fazer: [r.fazer, ...base.fazer].filter(Boolean),
    nomes: [...new Set([nomeIA, ...base.nomes].filter(Boolean))],
    sinais: [...new Set([r.sinal, ...base.sinais].filter(Boolean))],
  };
}

// Caminho único das três verificações (mensagem, foto e vídeo).
// base = { nivel, motivos, fazer, dica, nomes, sinais, curto }. sinaisContador = só para o contador anônimo.
async function concluirVerificacao(tipo, base, texto, textoIA, sinaisContador) {
  if (conferencia) return; // tocou duas vezes
  const telaAntes = document.body.dataset.tela;
  const r = base.nivel === 'golpe' ? null : await consultarIA(textoIA);
  if (document.body.dataset.tela !== telaAntes) return; // a pessoa saiu da tela enquanto esperava
  const f = r ? juntarIA(base, r, texto) : base;
  mostrarResultado(f.nivel, f.motivos, f.fazer, f.dica, f.nomes, f.sinais, f.curto);
  registrarVerificacao(tipo, base.nivel, sinaisContador, texto);
  if (r) {
    const sinal = REGRAS.sinais.some(s => s.id === r.sinal) || r.sinal === 'link' ? r.sinal : verificacaoAtual.sinal;
    verificacaoAtual = { ...verificacaoAtual, nivel: f.nivel, sinal, sinais: f.sinais };
    contar('ia', base.nivel);
  }
}

function verificarTexto(tipo, texto) {
  const r = analisarMensagem(texto);
  return concluirVerificacao(tipo, { nivel: r.nivel, motivos: r.motivos, fazer: r.fazer, dica: null, nomes: r.nomes, sinais: r.sinais, curto: r },
    texto, texto, r.itens.map(i => i.id));
}

// Vídeo: a IA não assiste o vídeo. Ela recebe o link, a legenda e as respostas SIM/NÃO da pessoa.
function descreverVideoParaIA(respostas, texto) {
  const linhas = ['[A pessoa viu um VÍDEO numa rede social. Isto NÃO é uma mensagem: abaixo estão o link, a legenda (se houver) e as respostas dela sobre o que aparece no vídeo.]'];
  if (texto && texto.trim()) linhas.push('Link e legenda: ' + texto.trim());
  else linhas.push('Link e legenda: (a pessoa não trouxe o link)');
  linhas.push('Respostas da pessoa:');
  REGRAS.video.perguntas.forEach((p, i) => linhas.push('- ' + p.texto + ' ' + (respostas[i] ? 'SIM' : 'NÃO')));
  return linhas.join('\n');
}

// ---------- contador anônimo, "Isso ajudou você?" e Sugestões ----------
// O contador manda só tipo, resultado e tipo de golpe (nunca o texto). 
// Fica numa fila no celular e é enviado quando houver internet, com o dia em que aconteceu.
let verificacaoAtual = null; // { tipo, nivel, sinal, sinais, texto } da última verificação
let sugestao = null;         // { tipo, base } do que a pessoa está enviando

function enviarDados(caminho, dados) {
  if (!URL_IA) return Promise.reject(new Error('sem endereço'));
  return fetch(URL_IA.replace(/\/$/, '') + caminho, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ ...dados, versao: VERSAO_APP }),
  });
}

function contar(evento, antes) {
  if (!verificacaoAtual) return;
  const { tipo, nivel, sinal } = verificacaoAtual;
  anotar({ evento, tipo, nivel, sinal, antes: antes || '' });
}

// ---------- fila do contador ----------
// { lote: { id, itens } | null, novos: [] }. O lote guarda o mesmo número até o envio dar certo:
// se a resposta se perder e o app mandar de novo, o servidor percebe e não conta duas vezes.
const CHAVE_FILA = 'egolpe-fila';
const CHAVE_USO = 'egolpe-uso';
const MAX_FILA = 300;
let enviandoFila = false;

function lerGuardado(chave) { try { return JSON.parse(localStorage.getItem(chave)); } catch (e) { return null; } }
function guardarNoCelular(chave, valor) { try { localStorage.setItem(chave, JSON.stringify(valor)); return true; } catch (e) { return false; } }
function lerFila() {
  const f = lerGuardado(CHAVE_FILA) || {};
  return { lote: f.lote && Array.isArray(f.lote.itens) ? f.lote : null, novos: Array.isArray(f.novos) ? f.novos : [] };
}
function diaLocal() {
  const d = new Date(), dois = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate());
}
function numeroDoLote() { // número sorteado a cada envio: não identifica o aparelho
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}

function anotar(...eventos) {
  const fila = lerFila();
  for (const e of eventos) fila.novos.push({ ...e, dia: diaLocal(), versao: VERSAO_APP });
  fila.novos = fila.novos.slice(-MAX_FILA);
  guardarNoCelular(CHAVE_FILA, fila);
  enviarFila();
}

async function enviarFila() {
  if (enviandoFila || !navigator.onLine) return;
  enviandoFila = true;
  try {
    for (;;) {
      const fila = lerFila();
      if (!fila.lote) {
        if (!fila.novos.length) break;
        fila.lote = { id: numeroDoLote(), itens: fila.novos.splice(0, 50) };
        if (!guardarNoCelular(CHAVE_FILA, fila)) break;
      }
      const resp = await enviarDados('/contar', { lote: fila.lote.id, lista: fila.lote.itens });
      if (!resp.ok && resp.status !== 400) break; // tenta de novo mais tarde (400 = lista inválida: descarta)
      const depois = lerFila();                   // pode ter chegado coisa nova durante o envio
      if (depois.lote && depois.lote.id === fila.lote.id) depois.lote = null;
      if (!guardarNoCelular(CHAVE_FILA, depois)) break;
    }
  } catch (e) { /* sem internet: continua guardado */ }
  finally { enviandoFila = false; }
}

// Quantos aparelhos usaram: o próprio celular lembra se já foi contado hoje e neste mês, e manda só "+1".
function registrarUso() {
  const uso = lerGuardado(CHAVE_USO);
  const dia = diaLocal(), mes = dia.slice(0, 7);
  if (uso && uso.dia === dia) return;
  if (!guardarNoCelular(CHAVE_USO, { dia, mes })) return; // celular não deixa guardar: melhor não contar do que repetir
  const eventos = [{ evento: 'aparelho_dia' }];
  if (!uso) eventos.unshift({ evento: 'aparelho_novo' });
  if (!uso || uso.mes !== mes) eventos.push({ evento: 'aparelho_mes' });
  anotar(...eventos);
}

function ligarContador() {
  registrarUso();
  enviarFila();
  window.addEventListener('online', enviarFila);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { registrarUso(); enviarFila(); }
  });
}


// Chamada uma vez por verificação, com o nível das regras. Se a IA conferiu, o contador 'ia' leva o nível final.
function registrarVerificacao(tipo, nivel, sinais, texto) {
  verificacaoAtual = { tipo, nivel, sinais, sinal: sinais[0] || '', texto };
  document.getElementById('ajudou-texto').textContent = 'Isso ajudou você?';
  document.getElementById('ajudou-botoes').hidden = false;
  contar('verificacao');
}

function responderAjudou(sim) {
  contar(sim ? 'ajudou_sim' : 'ajudou_nao');
  document.getElementById('ajudou-botoes').hidden = true;
  document.getElementById('ajudou-texto').textContent = sim ? 'Obrigado pela resposta! 💙'
    : 'Obrigado! Se quiser, conte o que faltou em 💡 Sugestões.';
}

// base = verificação de onde a pessoa veio (o texto já aparece preenchido), ou null pelo rodapé.
function abrirSugestoes(base) {
  sugestao = { tipo: '', base };
  mostrarTela('tela-sugestoes');
}

function escolherSugestao(tipo) {
  const base = sugestao && sugestao.base;
  sugestao = { tipo, base };
  const ideia = tipo === 'ideia';
  const $ = id => document.getElementById(id);
  $('sugestao-titulo').textContent = { era_golpe: 'Uma mensagem que era golpe', nao_era_golpe: 'Uma mensagem que não era golpe', ideia: 'Uma ideia para o app' }[tipo];
  $('sugestao-rotulo').textContent = ideia ? 'Escreva a sua ideia:' : 'Confira a mensagem antes de enviar:';
  $('sugestao-colar').hidden = ideia;
  $('texto-sugestao').value = !ideia && base ? limparDados(base.texto).slice(0, 2000) : '';
  $('texto-sugestao').placeholder = ideia ? 'Escreva aqui' : 'A mensagem aparece aqui';
  $('colar-aviso-texto-sugestao').hidden = true;
  $('sugestao-form').hidden = false; $('sugestao-ok').hidden = true;
  erroCampo('texto-sugestao', '');
  mostrarTela('tela-sugestao-texto');
}

async function enviarSugestao() {
  const texto = limparDados(document.getElementById('texto-sugestao').value).trim();
  if (texto.length < 3) { erroCampo('texto-sugestao', 'A caixa está vazia. Escreva ou cole o texto.'); return; }
  if (!navigator.onLine) { erroCampo('texto-sugestao', 'Sem internet agora. Seu texto continua aqui: tente de novo depois.'); return; }
  const btn = document.getElementById('btn-enviar-sugestao');
  const { tipo, base } = sugestao;
  btn.disabled = true; btn.textContent = '⏳ Enviando…';
  try {
    const veioDaVerificacao = tipo !== 'ideia' && base;
    const resp = await enviarDados('/sugestao', { tipo, texto,
      ...(veioDaVerificacao ? { origem: base.tipo, nivel: base.nivel, sinais: base.sinais } : {}) });
    const r = await resp.json().catch(() => ({}));
    if (!resp.ok || !r.ok) throw new Error(r.erro || 'HTTP ' + resp.status);
    document.getElementById('texto-sugestao').value = '';
    document.getElementById('sugestao-form').hidden = true;
    document.getElementById('sugestao-ok').hidden = false;
  } catch (e) {
    console.warn('sugestão:', e);
    erroCampo('texto-sugestao', 'Não deu para enviar agora. Seu texto continua aqui: tente de novo mais tarde.');
  } finally { btn.disabled = false; btn.textContent = 'Enviar'; }
}

// ---------- voz (grátis, do próprio navegador) ----------
// Prefere vozes mais naturais (Google, Microsoft "Natural"/"Online", Apple "Luciana") em pt-BR
function escolherVoz() {
  const vozes = speechSynthesis.getVoices().filter(v => v.lang && v.lang.toLowerCase().replace("_", "-").startsWith("pt"));
  const nota = v => {
    let n = 0;
    const nome = v.name.toLowerCase();
    if (v.lang.toLowerCase().replace("_", "-") === "pt-br") n += 10;
    if (/natural|online|neural|premium|enhanced|aprimorad/.test(nome)) n += 8;
    if (/google/.test(nome)) n += 6;
    if (/luciana|francisca|thalita|antonio/.test(nome)) n += 4;
    if (v.localService === false) n += 2;
    return n;
  };
  return vozes.sort((a, b) => nota(b) - nota(a))[0] || null;
}
if ("speechSynthesis" in window) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }

// ---------- voz gravada (ElevenLabs) para o resultado ----------
// Cada frase curta tem um arquivo audios/<frase-sem-acento>.mp3. Se faltar algum (ou estiver sem internet),
// só aquela frase sai com a voz do celular. Um único <audio> é reutilizado: o iPhone só deixa tocar em
// sequência se for o mesmo elemento que a pessoa "liberou" ao tocar no botão.
let falasResultado = [];
let filaFalas = [];
let tocando = false;
const audioEl = typeof Audio !== 'undefined' ? new Audio() : null;

function nomeAudio(texto) {
  return normalizar(texto).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function atualizarBotaoOuvir() {
  for (const id of ['btn-ouvir', 'btn-ouvir-socorro']) document.getElementById(id).textContent = tocando ? '⏹ Parar' : '🔊 Ouvir';
}

function pararFala() {
  tocando = false;
  filaFalas = [];
  if (audioEl) { audioEl.onended = audioEl.onerror = null; audioEl.pause(); }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  atualizarBotaoOuvir();
}

function falarComCelular(texto, depois) {
  if (!('speechSynthesis' in window)) { depois(); return; }
  const fala = new SpeechSynthesisUtterance(texto);
  fala.lang = 'pt-BR'; fala.rate = 0.95;
  const voz = escolherVoz(); if (voz) fala.voice = voz;
  fala.onend = depois; fala.onerror = depois;
  speechSynthesis.speak(fala);
}

function tocarProxima() {
  if (!tocando) return;
  const texto = filaFalas.shift();
  if (texto === undefined) { pararFala(); return; }
  let feito = false;
  const seguir = () => { if (feito) return; feito = true; tocarProxima(); };
  const reserva = () => { if (feito) return; feito = true; if (tocando) falarComCelular(texto, tocarProxima); };
  if (!audioEl) { reserva(); return; }
  audioEl.onended = seguir;
  audioEl.onerror = reserva;
  audioEl.src = 'audios/' + nomeAudio(texto) + '.mp3';
  const p = audioEl.play();
  if (p && p.catch) p.catch(reserva);
}

function ouvirFrases(frases) {
  if (tocando) { pararFala(); return; }
  if (!frases.length) return;
  tocando = true;
  filaFalas = [...frases];
  atualizarBotaoOuvir();
  tocarProxima();
}

function ouvir(texto) {
  if (!('speechSynthesis' in window)) return; // sem leitura em voz, os botões 🔊 ficam escondidos
  speechSynthesis.cancel();
  const fala = new SpeechSynthesisUtterance(typeof texto === 'string' ? texto : textoParaOuvir);
  fala.lang = 'pt-BR';
  fala.rate = 0.95;
  fala.pitch = 1;
  const voz = escolherVoz();
  if (voz) fala.voice = voz;
  speechSynthesis.speak(fala);
}

// ---------- fluxo do vídeo ----------
let videoIndice = 0;
let videoRespostas = [];

let videoTexto = '';    // link e legenda do vídeo desta verificação
let videoRecebido = ''; // o que chegou pelo botão Compartilhar (usado uma vez só)

function iniciarVideo() {
  videoIndice = 0;
  videoRespostas = [];
  videoTexto = videoRecebido; videoRecebido = ''; // sempre do zero: o vídeo anterior não volta
  if (videoTexto) { comecarPerguntasVideo(); history.replaceState({ ...estadoAtual(), p: 0 }, ''); return; }
  document.getElementById('texto-video').value = '';
  document.getElementById('video-etapa-link').hidden = false;
  document.getElementById('video-etapa-perguntas').hidden = true;
}

// Voltar do celular dentro do vídeo: volta uma pergunta, ou volta para a parte do link.
function restaurarVideo(p) {
  if (p === undefined) {
    document.getElementById('video-etapa-link').hidden = false;
    document.getElementById('video-etapa-perguntas').hidden = true;
    return;
  }
  videoIndice = Math.min(p, videoRespostas.length, REGRAS.video.perguntas.length - 1);
  videoRespostas.length = videoIndice;
  comecarPerguntasVideo();
}

function comecarPerguntasVideo() {
  const aviso = document.getElementById('video-recebido');
  const links = acharLinks(videoTexto);
  if (links.length) {
    const plat = plataformaDe(links[0]);
    aviso.hidden = false;
    aviso.textContent = plat
      ? '✅ Recebemos o link do vídeo do ' + plat + '. Agora responda sobre o que aparece nele.'
      : '⚠️ Recebemos o link, mas ele NÃO é de uma rede de vídeos conhecida. Responda as perguntas para ver o resultado.';
  } else if (videoTexto) {
    aviso.hidden = false;
    aviso.textContent = '✅ Recebemos o texto do vídeo. Agora responda sobre o que aparece nele.';
  } else {
    aviso.hidden = true;
  }
  document.getElementById('video-etapa-link').hidden = true;
  document.getElementById('video-etapa-perguntas').hidden = false;
  mostrarPerguntaVideo();
}

// Devolve o nome da rede (Instagram, TikTok...) ou null se o link não for de uma.
function plataformaDe(link) {
  const host = hostDe(link);
  const p = (REGRAS.video.plataformas || []).find(pl => pl.dominios.some(d => host === d || host.endsWith('.' + d)));
  return p ? p.nome : null;
}

// Olha o link e a legenda que vieram junto com o vídeo.
function analisarTextoVideo(texto) {
  const v = REGRAS.video;
  const achados = []; // { peso, motivo, fazer, nome }
  let plataforma = null;
  if (!texto || !texto.trim()) return { pontos: 0, achados, plataforma };

  const links = acharLinks(texto);
  for (const l of links) {
    const plat = plataformaDe(l);
    if (plat) { plataforma = plataforma || plat; continue; }
    const a = avaliarLink(l, REGRAS.links);
    if (a.oficial) continue;
    achados.push(a.suspeito
      ? { peso: v.pesoLinkSuspeito, motivo: v.motivoLinkSuspeito, fazer: REGRAS.links.fazer, nome: 'Link estranho', porque: v.porqueLinkSuspeito, passos: REGRAS.links.passos }
      : { peso: v.pesoLinkForaDaRede, motivo: v.motivoLinkForaDaRede, fazer: REGRAS.links.fazer, nome: 'Link estranho', porque: v.porqueLinkForaDaRede, passos: REGRAS.links.passos });
    break; // um aviso de link já basta
  }

  // Legenda / texto que veio junto (sem os links, que já foram vistos acima)
  let pontos = achados.reduce((s, a) => s + a.peso, 0);
  let legenda = texto;
  for (const l of links) legenda = legenda.split(l).join(' ');
  if (legenda.trim().length > 3) {
    const r = analisarMensagem(legenda);
    pontos += r.pontos;
    r.itens.forEach((it, i) => achados.push({ motivo: it.motivo, fazer: it.fazer, nome: r.nomes[i], porque: it.porque, passos: it.passos }));
  }
  return { pontos, achados, plataforma };
}

function entrarNasPerguntas() {
  videoIndice = 0; videoRespostas = [];
  guardarNoHistorico('tela-video', 0);
  comecarPerguntasVideo();
}

function mostrarPerguntaVideo() {
  const perguntas = REGRAS.video.perguntas;
  document.getElementById('video-progresso').textContent = 'Pergunta ' + (videoIndice + 1) + ' de ' + perguntas.length;
  document.getElementById('video-pergunta').textContent = perguntas[videoIndice].texto;
  document.getElementById('btn-video-anterior').hidden = videoIndice === 0;
}

function voltarPerguntaVideo() {
  if (videoIndice > 0) history.back(); // quem volta a pergunta é o aoVoltar → restaurarVideo
}

function responderVideo(sim) {
  if (conferencia) return;
  videoRespostas.push(sim);
  videoIndice++;
  if (videoIndice < REGRAS.video.perguntas.length) { guardarNoHistorico('tela-video', videoIndice); mostrarPerguntaVideo(); return; }
  const r = analisarVideo(videoRespostas, videoTexto);
  // Para "Perguntar para [nome]": diz de onde é o vídeo, mas NUNCA manda o link do golpe adiante.
  textoSuspeito = 'Vi um vídeo ' + (r.plataforma ? 'no ' + r.plataforma : 'na internet') + '.';
  // A IA recebe o link, a legenda e as respostas (não assiste o vídeo).
  concluirVerificacao('video', { nivel: r.nivel, motivos: r.motivos, fazer: r.fazer, dica: REGRAS.video.dica, nomes: r.nomes, sinais: [], curto: { tipo: 'video', porques: r.porques, passos: r.passos } },
    videoTexto, descreverVideoParaIA(videoRespostas, videoTexto), []);
}

// respostas: SIM/NÃO das perguntas. texto (opcional): link e legenda do vídeo.
function analisarVideo(respostas, texto) {
  const v = REGRAS.video;
  const t = analisarTextoVideo(texto || '');
  let pontos = t.pontos;
  const motivos = t.achados.map(a => a.motivo);
  const fazer = t.achados.map(a => a.fazer).filter(Boolean);
  const nomes = t.achados.map(a => a.nome).filter(Boolean);
  const porques = t.achados.map(a => a.porque).filter(Boolean);
  const passos = t.achados.flatMap(a => a.passos || []);
  // perguntas com SIM: as de peso maior primeiro na versão curta
  const sim = v.perguntas.filter((p, i) => respostas[i]);
  sim.forEach(p => { pontos += p.peso; motivos.push(p.motivo); });
  porques.unshift(...[...sim].sort((a, b) => b.peso - a.peso).map(p => p.porque).filter(Boolean));
  passos.unshift(...(v.passos || []));
  fazer.unshift(v.fazerPadrao);
  if (!nomes.length) nomes.push('Vídeo suspeito');
  const nivel = pontos >= v.limites.golpe ? 'golpe' : pontos >= v.limites.suspeito ? 'suspeito' : 'normal';
  if (t.plataforma) motivos.push(v.avisoPlataforma.replace('{rede}', t.plataforma));
  return { nivel, pontos, motivos, fazer: [...new Set(fazer)], nomes: [...new Set(nomes)], plataforma: t.plataforma, porques, passos };
}

// ---------- botão Compartilhar do celular ----------
// Novo (v14): chega por POST, o sw.js guarda texto e foto no cache e abre "?compartilhado=1".
// Antigo (celulares que ainda têm o manifest velho): chega na barra de endereço (?title=&text=&url=).
function juntarPartes(o) {
  const partes = [o.title, o.text, o.url].map(s => (s || '').trim()).filter(Boolean);
  return [...new Set(partes)].join('\n');
}

async function lerCompartilhado() {
  const q = new URLSearchParams(location.search);
  let texto = '', imagem = null;
  if (q.has('compartilhado') && 'caches' in window) {
    try {
      const cache = await caches.open('golpe-compartilhado');
      const rt = await cache.match('texto');
      if (rt) texto = juntarPartes(await rt.json());
      const ri = await cache.match('imagem');
      if (ri) { const b = await ri.blob(); imagem = new File([b], 'compartilhada', { type: b.type || 'image/png' }); }
      await cache.delete('texto'); await cache.delete('imagem'); // não guarda nada do que a pessoa mandou
    } catch (e) { console.warn(e); }
  } else if (['title', 'text', 'url'].some(k => q.has(k))) {
    texto = juntarPartes({ title: q.get('title'), text: q.get('text'), url: q.get('url') });
  } else {
    return null;
  }
  // Tira os dados da barra de endereço: se recarregar, não repete, e nada fica no histórico.
  history.replaceState({ tela: 'tela-inicio', n: 0 }, '', location.pathname);
  return { texto, imagem };
}

// Decide para onde vai o que foi compartilhado.
function abrirCompartilhado(c) {
  if (!c) return;
  if (c.imagem) {                          // foto ou print → lê a foto (a pessoa confere o texto)
    ultimaVerificacao = 'tela-print';
    mostrarTela('tela-print');
    processarFoto(c.imagem);
    return;
  }
  if (!c.texto) return;
  const links = acharLinks(c.texto);
  if (links.some(l => plataformaDe(l))) {  // link de Instagram, TikTok, YouTube… → perguntas do vídeo
    videoRecebido = c.texto; ultimaVerificacao = 'tela-video'; mostrarTela('tela-video');
    return;
  }
  // mensagem (do WhatsApp, SMS, e-mail…) → já mostra o resultado
  mostrarTela('tela-mensagem');
  document.getElementById('texto-msg').value = c.texto;
  document.getElementById('btn-verificar').click();
}

// ---------- golpes da semana ----------
function formatarData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

// Do mais novo para o mais antigo. Golpe sem data vai para o fim.
function golpesOrdenados() {
  return [...(REGRAS.golpesDaSemana || [])].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
}

function linkOk(u) { return /^https:\/\//.test(u || ''); }
function temVideo(g) { return linkOk(g.video) || linkOk(g.youtube); }

// Golpe postado há 7 dias ou menos ganha o selo "NOVO".
function ehNovo(g) {
  const t = Date.parse((g.data || '') + 'T12:00:00');
  return !isNaN(t) && (Date.now() - t) <= 7 * 864e5;
}

// Botão do vídeo + o lembrete de como voltar (muitos idosos se perdem ao sair do app).
function botaoVideo(g, texto) {
  const frag = document.createDocumentFragment();
  const b = document.createElement('button');
  b.className = 'btn grande video';
  b.textContent = texto || '▶️ Ver vídeo';
  b.addEventListener('click', () => abrirVideo(g.video, g.youtube));
  frag.appendChild(b);
  const p = document.createElement('p');
  p.className = 'lembrete-voltar';
  p.textContent = 'Depois do vídeo, toque na seta ◀ do celular para voltar aqui.';
  frag.appendChild(p);
  return frag;
}

function montarSemana() {
  const box = document.getElementById('lista-semana');
  box.innerHTML = '';
  for (const g of golpesOrdenados()) {
    const div = document.createElement('div');
    div.className = 'cartao';
    const data = formatarData(g.data);
    div.innerHTML = (data ? '<p class="data">📅 ' + data + (ehNovo(g) ? ' <span class="selo-novo">NOVO</span>' : '') + '</p>' : '') +
      '<h3>⚠️ ' + escaparHtml(g.titulo) + '</h3><p>' + escaparHtml(g.como) +
      '</p><p class="defesa">✅ ' + escaparHtml(g.defesa) + '</p>';
    if (temVideo(g)) div.appendChild(botaoVideo(g));
    box.appendChild(div);
  }
  montarDestaque();
}

// Botão "Golpes da semana" do início: mostra o nome do golpe mais novo e o selo NOVO.
function montarDestaque() {
  const g = golpesOrdenados()[0];
  document.getElementById('semana-ultimo').textContent = g ? g.titulo + (temVideo(g) ? ' · tem vídeo ▶️' : '') : '';
  document.getElementById('semana-selo').hidden = !(g && ehNovo(g));
}

// No resultado: se o golpe encontrado tem vídeo do Jerildo, mostra o botão ali mesmo.
function montarVideoDoResultado(nivel, sinais) {
  const box = document.getElementById('res-video-jerildo');
  box.innerHTML = '';
  const g = nivel !== 'normal' && golpesOrdenados().find(x => x.sinal && sinais.includes(x.sinal) && temVideo(x));
  if (!g) { box.hidden = true; return; }
  box.hidden = false;
  box.className = 'video-jerildo';
  box.innerHTML = '<p><strong>🎬 Veja este golpe explicado em vídeo:</strong> ' + escaparHtml(g.titulo) + '</p>';
  box.appendChild(botaoVideo(g));
}

// ---------- abrir vídeo: Instagram se tiver o app, senão YouTube ----------
// Um site não consegue ver a lista de apps do celular. Então:
// - Android: pede ao Chrome "abra no app do Instagram; se não tiver, abra o YouTube" (intent com fallback).
// - iPhone: tenta abrir o app do Instagram; se em 2 s nada aconteceu, abre o YouTube.
// - Dentro do próprio Instagram: abre o Instagram. Computador: YouTube (o Instagram pede login no navegador).
function ehAndroid() { return /android/i.test(navigator.userAgent); }
function ehIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function dentroDoInstagram() { return /Instagram/i.test(navigator.userAgent); }

function abrirFora(url) {
  const w = window.open(url, '_blank', 'noopener');
  if (!w) location.href = url; // se o navegador bloquear a janela nova
}

// Converte o código do reel (ex.: DfclJSvKkof) no número que o app do iPhone usa.
function idDoInstagram(url) {
  const m = /instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/.exec(url);
  if (!m || typeof BigInt === 'undefined') return null;
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = BigInt(0);
  for (const c of m[1].slice(0, 11)) id = id * BigInt(64) + BigInt(alfabeto.indexOf(c));
  return id.toString();
}

// Endereço do app do Instagram no iPhone (vídeo ou perfil).
function esquemaInstagramIOS(url) {
  const id = idDoInstagram(url);
  if (id) return 'instagram://media?id=' + id;
  const perfil = /instagram\.com\/([A-Za-z0-9_.]+)\/?$/.exec(url.split('?')[0]);
  return perfil ? 'instagram://user?username=' + perfil[1] : null;
}

function abrirVideo(ig, yt) {
  ig = linkOk(ig) ? ig : ''; yt = linkOk(yt) ? yt : '';
  if (!ig && !yt) return;
  if (!ig) { abrirFora(yt); return; }
  if (!yt || dentroDoInstagram()) { abrirFora(ig); return; }
  if (ehAndroid()) {
    const u = new URL(ig);
    location.href = 'intent://' + u.host + u.pathname + u.search +
      '#Intent;scheme=https;package=com.instagram.android;S.browser_fallback_url=' + encodeURIComponent(yt) + ';end';
    return;
  }
  if (ehIOS()) {
    const esquema = esquemaInstagramIOS(ig);
    if (!esquema) { abrirFora(yt); return; }
    let saiu = false;
    const marcar = () => { if (document.hidden) saiu = true; };
    document.addEventListener('visibilitychange', marcar);
    window.addEventListener('pagehide', marcar);
    location.href = esquema;
    setTimeout(() => {
      document.removeEventListener('visibilitychange', marcar);
      window.removeEventListener('pagehide', marcar);
      if (!saiu && !document.hidden) location.href = yt; // o Instagram não abriu: vai para o YouTube
    }, 2000);
    return;
  }
  abrirFora(yt); // computador
}

// ---------- etapa 4: pessoas de confiança ----------
const CHAVE_CONTATOS = 'golpenao-contatos';
let textoSuspeito = '';

function lerContatos() {
  try { return JSON.parse(localStorage.getItem(CHAVE_CONTATOS)) || []; } catch (e) { return []; }
}

function numeroWhats(tel) {
  let n = (tel || '').replace(/\D/g, '');
  if (n.startsWith('55') && n.length >= 12) n = n.slice(2);
  return n.replace(/^0+/, '');
}

const MAX_CONTATOS = 3;

function gravarContatos(lista) {
  try { localStorage.setItem(CHAVE_CONTATOS, JSON.stringify(lista)); return true; } catch (e) { return false; }
}

// Uma pessoa por vez: as já salvas aparecem em cima, e embaixo só um formulário curto.
function montarFormContatos(msgOk) {
  const box = document.getElementById('lista-contatos');
  const atuais = lerContatos();
  box.innerHTML = '';
  atuais.forEach((c, i) => {
    const div = document.createElement('div');
    div.className = 'contato-salvo';
    const p = document.createElement('p');
    p.innerHTML = '<strong>✅ ' + escaparHtml(c.nome) + '</strong><br>' + escaparHtml(c.tel);
    const b = document.createElement('button');
    b.className = 'btn limpar';
    b.textContent = '🗑️ Tirar';
    b.setAttribute('aria-label', 'Tirar ' + c.nome + ' da lista');
    b.addEventListener('click', () => {
      if (!confirm('Tirar ' + c.nome + ' da lista?')) return;
      const lista = lerContatos(); lista.splice(i, 1); gravarContatos(lista);
      montarFormContatos(c.nome + ' saiu da lista.');
    });
    div.append(p, b);
    box.appendChild(div);
  });
  const cheio = atuais.length >= MAX_CONTATOS;
  document.getElementById('form-contato').hidden = cheio;
  document.getElementById('form-contato-titulo').textContent = atuais.length ? 'Cadastrar mais uma pessoa' : 'Cadastrar uma pessoa';
  document.getElementById('ct-nome').value = '';
  document.getElementById('ct-tel').value = '';
  document.getElementById('contatos-aviso').hidden = true;
  const ok = document.getElementById('contatos-ok');
  const texto = msgOk || (cheio ? 'Você já cadastrou ' + MAX_CONTATOS + ' pessoas. Para trocar, tire uma da lista.' : '');
  ok.textContent = texto; ok.hidden = !texto;
}

function salvarContato() {
  const aviso = document.getElementById('contatos-aviso');
  const nome = document.getElementById('ct-nome').value.trim();
  const tel = document.getElementById('ct-tel').value.trim();
  const n = numeroWhats(tel);
  const erro = t => { aviso.textContent = t; aviso.hidden = false; };
  if (!nome) { erro('Escreva o nome da pessoa.'); document.getElementById('ct-nome').focus(); return; }
  if (n.length < 10 || n.length > 11) { erro('Confira o WhatsApp: precisa do DDD e do número. Ex.: 11 98765-4321.'); document.getElementById('ct-tel').focus(); return; }
  const lista = lerContatos();
  if (lista.length >= MAX_CONTATOS) return;
  lista.push({ nome, tel });
  if (!gravarContatos(lista)) { erro('Não consegui salvar neste celular.'); return; }
  montarFormContatos('✅ ' + nome + ' foi salvo(a)! Agora, quando ficar na dúvida, é só tocar em "Perguntar para ' + nome + '".');
}

// O link do golpe não vai clicável para a família: "site.com/x" vira "[link: site ponto com]".
function esconderLinks(texto) {
  const links = [...new Set(acharLinks(texto))].sort((a, b) => b.length - a.length);
  for (const l of links) texto = texto.split(l).join('[link: ' + hostDe(l).split('.').join(' ponto ') + ']');
  return texto;
}

function linkWhats(contato) {
  const trecho = esconderLinks(textoSuspeito.trim()).slice(0, 1200);
  const msg = 'Oi ' + contato.nome + ', recebi isto e fiquei na dúvida se é golpe. Pode me ajudar a conferir antes de eu fazer qualquer coisa?' +
    (trecho ? '\n\n"' + trecho + '"' : '');
  return 'https://wa.me/55' + numeroWhats(contato.tel) + '?text=' + encodeURIComponent(msg);
}

function montarBotoesContatos(nivel) {
  const box = document.getElementById('res-contatos');
  box.innerHTML = '';
  // Aparece também no 🟢: o app pode errar, e perguntar para alguém é sempre a melhor defesa.
  box.hidden = false;
  const contatos = lerContatos();
  if (!contatos.length) {
    const div = document.createElement('div');
    div.className = 'convite';
    div.innerHTML = '<p><strong>Tenha alguém para perguntar com um toque.</strong></p>';
    const b = document.createElement('button');
    b.className = 'btn grande'; b.textContent = '👨‍👩‍👧 Cadastrar filho, neto ou amigo';
    b.addEventListener('click', () => mostrarTela('tela-contatos'));
    div.appendChild(b);
    box.appendChild(div);
    return;
  }
  const h = document.createElement('h3');
  h.textContent = nivel === 'normal' ? 'Ainda ficou na dúvida? Pergunte:' : 'Pergunte antes de fazer qualquer coisa:';
  box.appendChild(h);
  for (const c of contatos) {
    const a = document.createElement('a');
    a.className = 'btn grande whats';
    a.href = linkWhats(c); a.target = '_blank'; a.rel = 'noopener';
    a.textContent = '📲 Perguntar para ' + c.nome;
    box.appendChild(a);
  }
}

// ---------- "Já caí no golpe" ----------
// Os passos ficam no golpes.json (campo socorro): dá para corrigir uma orientação sem mexer no app.
let falasSocorro = [];

function abrirSocorro(id) {
  const caso = REGRAS.socorro.casos[id];
  document.getElementById('socorro-titulo').textContent = caso.titulo;
  const ol = document.getElementById('socorro-passos');
  ol.innerHTML = '';
  for (const [frase, explica] of caso.passos) {
    const li = document.createElement('li');
    li.textContent = frase;
    const s = document.createElement('span');
    s.className = 'explica'; s.textContent = explica;
    li.appendChild(s);
    ol.appendChild(li);
  }
  document.getElementById('socorro-cuidado').textContent = '⚠️ ' + REGRAS.socorro.cuidado;
  falasSocorro = [caso.titulo, ...caso.passos.flat(), REGRAS.socorro.cuidado];
  mostrarTela('tela-socorro-passos');
}

// Aqui é ligação, e não WhatsApp: é mais rápido e funciona mesmo se a pessoa perdeu o WhatsApp.
function montarContatosSocorro() {
  const box = document.getElementById('socorro-contatos');
  box.innerHTML = '';
  const contatos = lerContatos();
  if (!contatos.length) {
    const b = document.createElement('button');
    b.className = 'btn secundario'; b.textContent = '👨‍👩‍👧 Cadastrar alguém para me ajudar';
    b.addEventListener('click', () => mostrarTela('tela-contatos'));
    box.appendChild(b);
    return;
  }
  const h = document.createElement('h3');
  h.textContent = 'Peça ajuda a alguém:';
  box.appendChild(h);
  for (const c of contatos) {
    const a = document.createElement('a');
    a.className = 'btn grande whats';
    a.href = 'tel:+55' + numeroWhats(c.tel);
    a.textContent = '📞 Ligar para ' + c.nome;
    box.appendChild(a);
  }
}

// ---------- divulgação: mandar o app e cartão de alerta ----------
function abrirWhatsTexto(texto) {
  window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
}

async function mandarApp() {
  if (navigator.share) {
    try { await navigator.share({ title: NOME_APP, text: MSG_MANDAR_APP }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  abrirWhatsTexto(MSG_MANDAR_APP);
}

// Quebra o texto em linhas que cabem na largura.
function quebrarLinhas(ctx, texto, largura) {
  const linhas = [];
  let atual = '';
  for (const palavra of texto.split(/\s+/)) {
    const teste = atual ? atual + ' ' + palavra : palavra;
    if (ctx.measureText(teste).width > largura && atual) { linhas.push(atual); atual = palavra; }
    else atual = teste;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

function escreverBloco(ctx, texto, x, y, largura, alturaLinha, maxLinhas) {
  let linhas = quebrarLinhas(ctx, texto, largura);
  if (maxLinhas && linhas.length > maxLinhas) {
    linhas = linhas.slice(0, maxLinhas);
    linhas[maxLinhas - 1] = linhas[maxLinhas - 1].replace(/\s*\S*$/, '') + '…';
  }
  linhas.forEach((l, i) => ctx.fillText(l, x, y + i * alturaLinha));
  return y + linhas.length * alturaLinha;
}

// Cartão 1080x1350 (4:5). Não inclui o texto da mensagem da pessoa (privacidade).
function desenharCartao(r) {
  const W = 1080, H = 1350, M = 80;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const golpe = r.nivel === 'golpe';
  const cor = golpe ? '#b3001e' : '#7a5a00';
  const fundo = golpe ? '#fde6ea' : '#fff4c7';
  const fonte = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  ctx.fillStyle = fundo; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = cor; ctx.fillRect(0, 0, W, 300);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.font = '800 96px ' + fonte;
  ctx.fillText(golpe ? '⚠️ CUIDADO!' : '⚠️ ATENÇÃO!', W / 2, 60);
  ctx.font = '700 52px ' + fonte;
  ctx.fillText(golpe ? 'Golpe circulando' : 'Mensagem suspeita', W / 2, 185);

  ctx.textAlign = 'left';
  let y = 360;
  const nome = r.nomes[0] || (golpe ? 'Golpe' : 'Suspeito');
  ctx.fillStyle = cor; ctx.font = '800 72px ' + fonte;
  y = escreverBloco(ctx, nome, M, y, W - 2 * M, 84, 2) + 30;

  ctx.fillStyle = '#14213d'; ctx.font = '500 46px ' + fonte;
  y = escreverBloco(ctx, r.motivos[0] || '', M, y, W - 2 * M, 60, 5) + 40;

  const conselho = (r.fazer[0] || 'Não mande dinheiro antes de confirmar por telefone.');
  ctx.fillStyle = '#0a7a3a'; ctx.font = '800 48px ' + fonte;
  escreverBloco(ctx, '✅ ' + conselho, M, y, W - 2 * M, 62, 5);

  // Rodapé com o app e o perfil
  ctx.fillStyle = '#0b3d91'; ctx.fillRect(0, H - 230, W, 230);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
  ctx.font = '700 44px ' + fonte;
  ctx.fillText('Na dúvida, confira grátis no app ' + NOME_APP, W / 2, H - 200);
  ctx.font = '800 46px ' + fonte;
  ctx.fillText(URL_APP.replace(/^https:\/\//, '').replace(/\/$/, ''), W / 2, H - 140);
  ctx.font = '600 40px ' + fonte;
  ctx.fillText('Dicas toda semana: ' + PERFIL_IG, W / 2, H - 75);
  return c;
}

async function compartilharAlerta() {
  if (!ultimoResultado) return;
  const aviso = document.getElementById('alerta-aviso');
  const previa = document.getElementById('alerta-previa');
  const canvas = desenharCartao(ultimoResultado);
  const texto = '⚠️ Cuidado com este golpe! Confira mensagens suspeitas no app grátis ' + NOME_APP + ': ' + URL_APP;
  const blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
  previa.src = canvas.toDataURL('image/png'); previa.hidden = false;
  const arquivo = blob && new File([blob], 'alerta-golpe.png', { type: 'image/png' });
  if (arquivo && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
    try { await navigator.share({ files: [arquivo], text: texto }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  // Sem compartilhamento de imagem: baixa a imagem e mostra como mandar.
  const a = document.createElement('a');
  a.href = previa.src; a.download = 'alerta-golpe.png';
  document.body.appendChild(a); a.click(); a.remove();
  aviso.hidden = false;
  aviso.textContent = 'A imagem foi salva no aparelho (ou segure o dedo nela para salvar). Depois é só mandar no WhatsApp.';
}

// ---------- etapa 2: ler print (OCR no aparelho, Tesseract.js grátis) ----------
const URL_TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let promessaTesseract = null;

function carregarTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (promessaTesseract) return promessaTesseract;
  promessaTesseract = new Promise((ok, falha) => {
    const s = document.createElement('script');
    s.src = URL_TESSERACT;
    s.onload = () => ok(window.Tesseract);
    s.onerror = () => { promessaTesseract = null; s.remove(); falha(new Error('download')); };
    document.head.appendChild(s);
  });
  return promessaTesseract;
}

// Recebe File/Blob/dataURL e devolve { texto, confianca } (confianca: 0 a 100, dada pelo leitor).
async function lerImagem(imagem, aoProgredir) {
  const T = await carregarTesseract();
  const r = await T.recognize(imagem, 'por', {
    logger: m => { if (aoProgredir && typeof m.progress === 'number') aoProgredir(m.status, m.progress); },
  });
  return { texto: (r.data.text || '').replace(/\n{3,}/g, '\n\n').trim(), confianca: r.data.confidence || 0 };
}

// Foto mal lida não pode virar 🟢: sem palavras de verdade, ou com muita dúvida do leitor, pede outra foto.
// Se mesmo assim apareceu sinal de golpe, o aviso vale e a verificação segue.
function leituraRuim(texto, confianca) {
  const palavras = normalizar(texto).match(/[a-z]{3,}/g) || [];
  const boas = palavras.filter(p => /[aeiou]/.test(p) && /[^aeiou]/.test(p));
  if (boas.length >= 4 && confianca >= 55) return false;
  return analisarMensagem(texto).nivel === 'normal';
}

function erroPrint(msg) {
  document.getElementById('print-lendo').hidden = true;
  const e = document.getElementById('print-erro');
  e.textContent = msg; e.hidden = !msg;
}

async function aoEscolherFoto(ev) {
  const arq = ev.target.files && ev.target.files[0];
  if (!arq) return;
  try { await processarFoto(arq); } finally { ev.target.value = ''; }
}

// Tira a foto anterior da tela. Se ela ainda estava sendo lida, o resultado dessa leitura é ignorado.
let leituraAtual = 0;
function limparFoto() {
  leituraAtual++;
  const mini = document.getElementById('print-miniatura');
  if (mini.src) URL.revokeObjectURL(mini.src);
  mini.removeAttribute('src'); mini.hidden = true;
  document.getElementById('texto-print').value = '';
  document.getElementById('print-texto-box').hidden = true;
  erroCampo('texto-print', '');
  erroPrint('');
}

// Lê a foto (escolhida na galeria, tirada na hora ou recebida pelo Compartilhar).
async function processarFoto(arq) {
  limparFoto();
  const minha = leituraAtual;
  const mini = document.getElementById('print-miniatura');
  mini.src = URL.createObjectURL(arq); mini.hidden = false;
  document.getElementById('print-lendo').hidden = false;
  const barra = document.getElementById('print-progresso');
  const etapa = document.getElementById('print-etapa');
  barra.value = 0; etapa.textContent = 'Preparando… (a primeira vez demora um pouco)';
  try {
    const { texto, confianca } = await lerImagem(arq, (status, p) => {
      if (minha === leituraAtual && status === 'recognizing text') { barra.value = Math.round(p * 100); etapa.textContent = barra.value + '%'; }
    });
    if (minha !== leituraAtual) return; // a pessoa saiu da tela ou escolheu outra foto
    document.getElementById('print-lendo').hidden = true;
    if (!texto || leituraRuim(texto, confianca)) { erroPrint('Não consegui ler bem essa foto, então não dá para dizer se é golpe. Tente uma foto mais nítida, só da mensagem, ou copie e cole a mensagem.'); return; }
    document.getElementById('texto-print').value = texto;
    document.getElementById('print-texto-box').hidden = false;
  } catch (e) {
    console.error(e);
    if (minha !== leituraAtual) return;
    erroPrint(e.message === 'download'
      ? 'Não consegui baixar o leitor de print. Verifique a internet e tente de novo.'
      : 'Não consegui ler essa imagem. Tente outra foto, ou copie e cole a mensagem.');
  }
}

// ---------- etapa 2: falar a mensagem (reconhecimento de voz do navegador) ----------
function ligarFala() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('btn-falar');
  if (!SR) return; // sem suporte: o botão continua escondido
  btn.hidden = false;
  const status = document.getElementById('falar-status');
  let rec = null;
  btn.addEventListener('click', () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = 'pt-BR'; rec.interimResults = false; rec.continuous = false;
    const caixa = document.getElementById('texto-msg');
    rec.onresult = e => {
      const dito = Array.from(e.results).map(r => r[0].transcript).join(' ');
      caixa.value = (caixa.value ? caixa.value + ' ' : '') + dito;
    };
    rec.onerror = e => { status.hidden = false; status.textContent = e.error === 'not-allowed'
      ? 'Precisa permitir o microfone para falar a mensagem.' : 'Não entendi. Toque e tente de novo.'; };
    rec.onend = () => {
      rec = null; btn.textContent = '🎤 Ou fale a mensagem em voz alta';
      // Só some o "estou ouvindo"; se deu erro, a mensagem de erro fica na tela.
      if (status.textContent === 'Pode falar… estou ouvindo.') status.hidden = true;
    };
    status.hidden = false; status.textContent = 'Pode falar… estou ouvindo.';
    btn.textContent = '⏹ Parar';
    rec.start();
  });
}

// ---------- início ----------
let regrasOffline = false;

async function carregarRegras() {
  const resp = await fetch(URL_REGRAS, { cache: 'no-cache' });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  regrasOffline = resp.headers.get('X-Golpe-Offline') === '1';
  return resp.json();
}

// ---------- versão e atualização ----------
function mostrarVersao() {
  const el = document.getElementById('versao-info');
  const data = REGRAS ? formatarData(REGRAS.versao) : '';
  if (regrasOffline) {
    el.className = 'offline';
    el.textContent = '⚠️ Sem internet: usando a lista de golpes de ' + (data || 'antes') + ' · Versão ' + VERSAO_APP;
    document.getElementById('aviso-offline').hidden = false;
  } else {
    document.getElementById('aviso-offline').hidden = true;
    el.className = '';
    el.textContent = 'Versão ' + VERSAO_APP + (data ? ' · Lista de golpes de ' + data : '');
  }
}

// ---------- atualização automática ----------
// A versão nova é baixada em segundo plano (sw.js). Para aparecer, a página precisa recarregar.
// Idosos não entendem "toque para atualizar", então o app recarrega sozinho, mas só quando
// não atrapalha: na tela inicial, ao sair do app, ou quando a pessoa pediu ("Verificar se está atualizado").
let atualizacaoPendente = false;
let atualizacaoPedida = false;
let recarregando = false;

function aplicarAtualizacao() {
  if (recarregando) return;
  recarregando = true;
  location.reload();
}

function momentoSeguroParaAtualizar() {
  return document.body.dataset.tela === 'tela-inicio' || document.visibilityState === 'hidden' || atualizacaoPedida;
}

async function verificarAtualizacao() {
  const status = document.getElementById('versao-status');
  const btn = document.getElementById('btn-checar-versao');
  const dizer = t => { status.hidden = false; status.textContent = t; };
  if (!navigator.onLine) { dizer('Sem internet agora. Conecte no Wi-Fi ou nos dados e toque de novo.'); return; }
  btn.disabled = true;
  dizer('Verificando…');
  try {
    // Lista de golpes: baixa de novo e atualiza a data
    try { REGRAS = await carregarRegras(); montarSemana(); mostrarVersao(); } catch (e) { console.warn(e); }
    const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
    if (reg) {
      // A pessoa pediu: se chegar versão nova, o app recarrega na hora, mesmo fora do início.
      atualizacaoPedida = true;
      if (atualizacaoPendente) { dizer('Versão nova pronta. Atualizando…'); aplicarAtualizacao(); return; }
      await reg.update();
      if (reg.installing || reg.waiting) { dizer('Baixando a versão nova… o app vai atualizar sozinho.'); return; }
      // A versão nova pode terminar de instalar logo depois: espera um pouco antes de dizer "atualizado".
      await new Promise(r => setTimeout(r, 1500));
      if (recarregando) return;
      atualizacaoPedida = false;
    }
    if (regrasOffline) dizer('Não consegui falar com o servidor. Tente de novo mais tarde.');
    else dizer('✅ Seu app está atualizado (versão ' + VERSAO_APP + ').');
  } catch (e) {
    console.warn(e);
    dizer('Não consegui verificar agora. Tente de novo mais tarde.');
  } finally {
    btn.disabled = false;
  }
}

function ligarAtualizacao() {
  document.getElementById('btn-checar-versao').addEventListener('click', verificarAtualizacao);
  if (!('serviceWorker' in navigator)) return;
  // Na 1ª instalação não há versão antiga na tela: nada a recarregar.
  const tinhaVersao = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinhaVersao) return;
    atualizacaoPendente = true;
    if (momentoSeguroParaAtualizar()) aplicarAtualizacao();
    // Senão, espera: mostrarTela('tela-inicio') ou sair do app aplicam a versão nova.
  });
  document.addEventListener('visibilitychange', () => {
    // Saiu do app no meio de algo: troca agora, sem ninguém ver.
    if (document.visibilityState === 'hidden' && atualizacaoPendente) { aplicarAtualizacao(); return; }
    // App deixado aberto: ao voltar para ele, procura versão nova.
    if (document.visibilityState === 'visible') navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
  });
}

// Mostra (ou esconde, com msg vazia) o aviso em vermelho logo acima do botão, no lugar do alert().
function erroCampo(idCaixa, msg) {
  const el = document.getElementById('erro-' + idCaixa);
  el.textContent = msg || ''; el.hidden = !msg;
  if (msg) document.getElementById(idCaixa).focus();
}

// Botão "📋 Colar": colar segurando o dedo é o passo que mais trava quem tem pouca prática.
async function colarNaCaixa(idCaixa) {
  const caixa = document.getElementById(idCaixa);
  const aviso = document.getElementById('colar-aviso-' + idCaixa);
  aviso.hidden = true;
  try {
    const texto = navigator.clipboard && navigator.clipboard.readText ? await navigator.clipboard.readText() : null;
    if (texto === null) throw new Error('sem suporte');
    if (!texto.trim()) {
      aviso.textContent = 'Não há nada copiado. Volte na mensagem, segure o dedo em cima dela e toque em "Copiar".';
      aviso.hidden = false; return;
    }
    caixa.value = texto;
    erroCampo(idCaixa, '');
  } catch (e) {
    aviso.textContent = 'Este celular não deixou colar pelo botão. Segure o dedo dentro da caixa abaixo e toque em "Colar".';
    aviso.hidden = false;
    caixa.focus();
  }
}

function ligarBotoes() {
  document.querySelectorAll('[data-ir]').forEach(b => b.addEventListener('click', () => mostrarTela(b.dataset.ir)));
  document.querySelectorAll('[data-colar]').forEach(b => b.addEventListener('click', () => colarNaCaixa(b.dataset.colar)));
  document.querySelectorAll('[data-limpar]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.limpar;
    document.getElementById(id).value = '';
    document.getElementById('colar-aviso-' + id).hidden = true;
    erroCampo(id, '');
    document.getElementById(id).focus();
  }));
  // Ao digitar ou colar na caixa, o aviso vermelho some.
  ['texto-msg', 'texto-video', 'texto-print', 'texto-sugestao'].forEach(id =>
    document.getElementById(id).addEventListener('input', () => erroCampo(id, '')));
  // Sem voz do celular: o "Ouvir" do resultado continua (usa os áudios gravados); o da pergunta do vídeo some.
  if (!('speechSynthesis' in window)) document.getElementById('btn-ouvir-pergunta').hidden = true;
  document.getElementById('btn-video-anterior').addEventListener('click', voltarPerguntaVideo);
  document.getElementById('btn-verificar').addEventListener('click', () => {
    const texto = document.getElementById('texto-msg').value;
    if (!texto.trim()) { erroCampo('texto-msg', 'A caixa está vazia. Toque em "📋 Colar"' + (document.getElementById('btn-falar').hidden ? '.' : ' ou fale a mensagem.')); return; }
    ultimaVerificacao = 'tela-mensagem';
    textoSuspeito = texto;
    verificarTexto('mensagem', texto);
  });
  document.getElementById('btn-sim').addEventListener('click', () => { ultimaVerificacao = 'tela-video'; textoSuspeito = 'Vi um vídeo na internet que parece golpe.'; responderVideo(true); });
  document.getElementById('btn-nao').addEventListener('click', () => { ultimaVerificacao = 'tela-video'; textoSuspeito = 'Vi um vídeo na internet que parece golpe.'; responderVideo(false); });
  document.getElementById('btn-video-continuar').addEventListener('click', () => {
    const texto = document.getElementById('texto-video').value;
    if (!texto.trim()) { erroCampo('texto-video', 'A caixa está vazia. Toque em "📋 Colar" ou em "Não sei pegar o link".'); return; }
    videoTexto = texto;
    entrarNasPerguntas();
  });
  document.getElementById('btn-video-sem-link').addEventListener('click', () => { videoTexto = ''; entrarNasPerguntas(); });
  document.getElementById('btn-ouvir').addEventListener('click', () => ouvirFrases(falasResultado));
  document.querySelectorAll('[data-ajudou]').forEach(b => b.addEventListener('click', () => responderAjudou(b.dataset.ajudou === 'sim')));
  document.getElementById('btn-res-sugestoes').addEventListener('click', () => abrirSugestoes(verificacaoAtual));
  document.getElementById('btn-sugestoes').addEventListener('click', () => abrirSugestoes(null));
  document.querySelectorAll('[data-sugestao]').forEach(b => b.addEventListener('click', () => escolherSugestao(b.dataset.sugestao)));
  document.getElementById('btn-enviar-sugestao').addEventListener('click', enviarSugestao);
  document.getElementById('btn-ouvir-socorro').addEventListener('click', () => ouvirFrases(falasSocorro));
  document.querySelectorAll('[data-socorro]').forEach(b => b.addEventListener('click', () => abrirSocorro(b.dataset.socorro)));
  document.getElementById('btn-ouvir-pergunta').addEventListener('click', () => ouvir(document.getElementById('video-pergunta').textContent));
  document.getElementById('foto-print').addEventListener('change', aoEscolherFoto);
  document.getElementById('foto-camera').addEventListener('change', aoEscolherFoto);
  document.getElementById('btn-verificar-print').addEventListener('click', () => {
    const texto = document.getElementById('texto-print').value;
    if (!texto.trim()) { erroCampo('texto-print', 'Não consegui ler essa foto. Escolha outra foto, ou copie e cole a mensagem.'); return; }
    ultimaVerificacao = 'tela-print';
    textoSuspeito = texto;
    verificarTexto('foto', texto);
  });
  ligarFala();
  document.getElementById('btn-mandar-app').addEventListener('click', mandarApp);
  document.getElementById('btn-mandar-app-inicio').addEventListener('click', mandarApp);
  document.getElementById('btn-alerta').addEventListener('click', () => compartilharAlerta().catch(e => console.error(e)));
  document.getElementById('btn-salvar-contato').addEventListener('click', salvarContato);
  document.getElementById('btn-ia-trocar').addEventListener('click', () => {
    if (lerEscolhaIA() === 'sim') { guardarEscolhaIA('nao'); return; }
    escolhaIA = null; guardarNoCelular(CHAVE_IA, null); // ligar de novo mostra o aviso completo
    perguntarIA();
  });
  document.getElementById('btn-ouvir-ia').addEventListener('click', () => ouvir(document.getElementById('janela-ia-texto').textContent.replace(/\s+/g, ' ')));
  mostrarEscolhaIA();
  // Perfil do Jerildo no rodapé: app do Instagram se tiver; senão o canal do YouTube (se configurado).
  document.getElementById('link-ig').addEventListener('click', ev => {
    const yt = REGRAS && REGRAS.canalYoutube;
    if (!linkOk(yt)) return; // sem canal configurado: abre o link normal do Instagram
    ev.preventDefault();
    abrirVideo(ev.currentTarget.href, yt);
  });
  document.getElementById('btn-de-novo').addEventListener('click', () => {
    if (ultimaVerificacao === 'tela-mensagem') document.getElementById('texto-msg').value = '';
    mostrarTela(ultimaVerificacao);
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  document.title = NOME_APP;
  document.querySelectorAll('.nome-app').forEach(el => { el.textContent = NOME_APP; });
  // Recarregou (ex.: versão nova) no meio do histórico: volta para o começo dele.
  const n = estadoAtual().n;
  if (n > 0) history.go(-n); else history.replaceState({ tela: 'tela-inicio', n: 0 }, '');
  window.addEventListener('popstate', aoVoltar);
  ligarBotoes();
  ligarAtualizacao();
  ligarContador();
  mostrarVersao();
  try {
    REGRAS = await carregarRegras();
    montarSemana();
    mostrarVersao();
    // Veio pelo botão Compartilhar de outro app (Instagram, TikTok, WhatsApp...)?
    const compartilhado = await lerCompartilhado();
    await perguntarIA(); // só na primeira abertura
    abrirCompartilhado(compartilhado);
  } catch (e) {
    console.error(e);
    document.getElementById('erro-regras').hidden = false;
    document.querySelectorAll('.tela button').forEach(b => { if (!b.dataset.ir || b.dataset.ir !== 'tela-inicio') b.disabled = true; });
  }
});

// Para testes no console
window.GolpeNao = { analisarMensagem, analisarVideo, normalizar, lerImagem, leituraRuim, limparDados, acharLinks, avaliarLink, esconderLinks };

// Etapa 3: funciona offline e pode ser instalado
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW não registrou:', err));
  });
}
