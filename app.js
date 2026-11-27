// Golpe Não — etapas 1 e 2. Tudo roda no aparelho: sem servidor, sem IA, sem custo.
'use strict';

// Troque o nome do app aqui (vale para o título e o topo).
const NOME_APP = 'Golpe Não';
// Endereço da lista de golpes. No futuro pode apontar para um arquivo online.
const URL_REGRAS = 'golpes.json';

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
  const re = /\b((?:https?:\/\/|www\.)[^\s]+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|xyz|top|online|site|click|info|shop|live|buzz|icu|vip|store|fun|ly|gd|co|at|me|io|cc|ee|dev|ai)(?:\/[^\s]*)?)/gi;
  return (textoOriginal.match(re) || []).filter(l => !/@/.test(l));
}

function hostDe(link) {
  let s = link.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
  return s.split(/[\/?#:]/)[0].replace(/[.,;!)]+$/, '');
}

function avaliarLink(link, cfg) {
  const host = hostDe(link);
  const oficial = cfg.dominiosOficiais.some(d => host === d || host.endsWith('.' + d));
  if (oficial) return { suspeito: false, oficial: true, host };
  if (cfg.encurtadores.some(e => host === e || host.endsWith('.' + e))) return { suspeito: true, host };
  if (cfg.finaisSuspeitos.some(f => host.endsWith(f))) return { suspeito: true, host };
  const partes = host.split(/[.\-]/);
  const imita = cfg.marcasImitadas.some(m =>
    m.length <= 3 ? partes.includes(m) : partes.some(p => p.includes(m)));
  return { suspeito: imita, host };
}

// ---------- detector de mensagem ----------
function analisarMensagem(texto) {
  const norm = normalizar(texto);
  const achados = []; // { id, peso, motivo, fazer }

  for (const s of REGRAS.sinais) {
    if (s.termos.some(t => contemTermo(norm, t))) {
      achados.push({ id: s.id, peso: s.peso, motivo: s.motivo, fazer: s.fazer });
    }
  }

  const cfgL = REGRAS.links;
  const links = acharLinks(texto);
  if (links.length) {
    const avaliados = links.map(l => avaliarLink(l, cfgL));
    const algumSuspeito = avaliados.some(a => a.suspeito);
    const todosOficiais = avaliados.every(a => a.oficial);
    if (algumSuspeito) {
      achados.push({ id: 'link', peso: cfgL.pesoLinkSuspeito, motivo: cfgL.motivoSuspeito, fazer: cfgL.fazer });
    } else if (!todosOficiais) {
      achados.push({ id: 'link', peso: cfgL.pesoLinkComum, motivo: cfgL.motivoComum, fazer: cfgL.fazer });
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
    motivos: achados.map(a => a.motivo),
    fazer: achados.map(a => a.fazer),
  };
}

// ---------- telas ----------
function mostrarTela(id) {
  document.querySelectorAll('.tela').forEach(t => { t.hidden = t.id !== id; });
  if (id === 'tela-video') iniciarVideo();
  window.speechSynthesis && speechSynthesis.cancel();
  window.scrollTo(0, 0);
  const titulo = document.querySelector('#' + id + ' h2, #' + id + ' .pergunta');
  if (titulo) { titulo.tabIndex = -1; titulo.focus({ preventScroll: true }); }
}

const ICONES = { golpe: '🔴', suspeito: '🟡', normal: '🟢' };

function mostrarResultado(nivel, motivos, fazer, dica) {
  const r = REGRAS.respostas[nivel];
  const caixa = document.getElementById('resultado-caixa');
  caixa.className = 'resultado ' + nivel;
  document.getElementById('res-icone').textContent = ICONES[nivel];
  document.getElementById('res-titulo').textContent = r.titulo;
  document.getElementById('res-resumo').textContent = r.resumo;

  const listaMotivos = motivos.length ? motivos : ['Não achamos pedido de dinheiro, senha, link estranho nem pressa.'];
  const listaFazer = [...new Set([...fazer.slice(0, 3), r.fazerPadrao])];

  preencherLista('res-motivos', listaMotivos);
  preencherLista('res-fazer', listaFazer);

  const elDica = document.getElementById('res-dica');
  if (dica) { elDica.hidden = false; elDica.innerHTML = '<p><strong>Dica sobre vídeos:</strong> ' + escaparHtml(dica) + '</p>'; }
  else { elDica.hidden = true; elDica.textContent = ''; }

  textoParaOuvir = [r.titulo + '.', r.resumo, 'Por quê:', ...listaMotivos, 'O que fazer:', ...listaFazer, dica || ''].join(' ');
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

// ---------- voz (grátis, do próprio navegador) ----------
function ouvir(texto) {
  if (!('speechSynthesis' in window)) { alert('Seu aparelho não tem leitura em voz.'); return; }
  speechSynthesis.cancel();
  const fala = new SpeechSynthesisUtterance(typeof texto === 'string' ? texto : textoParaOuvir);
  fala.lang = 'pt-BR';
  fala.rate = 0.9;
  const voz = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('pt'));
  if (voz) fala.voice = voz;
  speechSynthesis.speak(fala);
}

// ---------- fluxo do vídeo ----------
let videoIndice = 0;
let videoRespostas = [];

function iniciarVideo() {
  videoIndice = 0;
  videoRespostas = [];
  mostrarPerguntaVideo();
}

function mostrarPerguntaVideo() {
  const perguntas = REGRAS.video.perguntas;
  document.getElementById('video-progresso').textContent = 'Pergunta ' + (videoIndice + 1) + ' de ' + perguntas.length;
  document.getElementById('video-pergunta').textContent = perguntas[videoIndice].texto;
}

function responderVideo(sim) {
  videoRespostas.push(sim);
  videoIndice++;
  if (videoIndice < REGRAS.video.perguntas.length) { mostrarPerguntaVideo(); return; }
  const r = analisarVideo(videoRespostas);
  mostrarResultado(r.nivel, r.motivos, [REGRAS.video.fazerPadrao], REGRAS.video.dica);
}

function analisarVideo(respostas) {
  const v = REGRAS.video;
  let pontos = 0;
  const motivos = [];
  v.perguntas.forEach((p, i) => { if (respostas[i]) { pontos += p.peso; motivos.push(p.motivo); } });
  const nivel = pontos >= v.limites.golpe ? 'golpe' : pontos >= v.limites.suspeito ? 'suspeito' : 'normal';
  return { nivel, pontos, motivos };
}

// ---------- golpes da semana ----------
function montarSemana() {
  const box = document.getElementById('lista-semana');
  box.innerHTML = '';
  for (const g of REGRAS.golpesDaSemana) {
    const div = document.createElement('div');
    div.className = 'cartao';
    div.innerHTML = '<h3>⚠️ ' + escaparHtml(g.titulo) + '</h3><p>' + escaparHtml(g.como) +
      '</p><p class="defesa">✅ ' + escaparHtml(g.defesa) + '</p>';
    box.appendChild(div);
  }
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

// Recebe File/Blob/dataURL e devolve o texto lido.
async function lerImagem(imagem, aoProgredir) {
  const T = await carregarTesseract();
  const r = await T.recognize(imagem, 'por', {
    logger: m => { if (aoProgredir && typeof m.progress === 'number') aoProgredir(m.status, m.progress); },
  });
  return (r.data.text || '').replace(/\n{3,}/g, '\n\n').trim();
}

function erroPrint(msg) {
  document.getElementById('print-lendo').hidden = true;
  const e = document.getElementById('print-erro');
  e.textContent = msg; e.hidden = !msg;
}

async function aoEscolherFoto(ev) {
  const arq = ev.target.files && ev.target.files[0];
  if (!arq) return;
  const mini = document.getElementById('print-miniatura');
  mini.src = URL.createObjectURL(arq); mini.hidden = false;
  erroPrint('');
  document.getElementById('print-texto-box').hidden = true;
  document.getElementById('print-lendo').hidden = false;
  const barra = document.getElementById('print-progresso');
  const etapa = document.getElementById('print-etapa');
  barra.value = 0; etapa.textContent = 'Preparando… (a primeira vez demora um pouco)';
  try {
    const texto = await lerImagem(arq, (status, p) => {
      if (status === 'recognizing text') { barra.value = Math.round(p * 100); etapa.textContent = barra.value + '%'; }
    });
    document.getElementById('print-lendo').hidden = true;
    if (!texto) { erroPrint('Não consegui ler nenhuma letra nessa foto. Tente um print mais nítido, ou copie e cole a mensagem.'); return; }
    document.getElementById('texto-print').value = texto;
    document.getElementById('print-texto-box').hidden = false;
  } catch (e) {
    console.error(e);
    erroPrint(e.message === 'download'
      ? 'Não consegui baixar o leitor de print. Verifique a internet e tente de novo.'
      : 'Não consegui ler essa imagem. Tente outra foto, ou copie e cole a mensagem.');
  } finally { ev.target.value = ''; }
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
    rec.onend = () => { rec = null; btn.textContent = '🎤 Falar a mensagem'; };
    status.hidden = false; status.textContent = 'Pode falar… estou ouvindo.';
    btn.textContent = '⏹ Parar';
    rec.start();
  });
}

// ---------- início ----------
async function carregarRegras() {
  const resp = await fetch(URL_REGRAS, { cache: 'no-cache' });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  return resp.json();
}

function ligarBotoes() {
  document.querySelectorAll('[data-ir]').forEach(b => b.addEventListener('click', () => mostrarTela(b.dataset.ir)));
  document.getElementById('btn-verificar').addEventListener('click', () => {
    const texto = document.getElementById('texto-msg').value;
    if (!texto.trim()) { alert('Cole a mensagem na caixa antes de verificar.'); return; }
    ultimaVerificacao = 'tela-mensagem';
    const r = analisarMensagem(texto);
    mostrarResultado(r.nivel, r.motivos, r.fazer, null);
  });
  document.getElementById('btn-sim').addEventListener('click', () => { ultimaVerificacao = 'tela-video'; responderVideo(true); });
  document.getElementById('btn-nao').addEventListener('click', () => { ultimaVerificacao = 'tela-video'; responderVideo(false); });
  document.getElementById('btn-ouvir').addEventListener('click', () => ouvir());
  document.getElementById('btn-ouvir-pergunta').addEventListener('click', () => ouvir(document.getElementById('video-pergunta').textContent));
  document.getElementById('foto-print').addEventListener('change', aoEscolherFoto);
  document.getElementById('btn-verificar-print').addEventListener('click', () => {
    const texto = document.getElementById('texto-print').value;
    if (!texto.trim()) { alert('A caixa está vazia. Escolha outro print ou escreva a mensagem.'); return; }
    ultimaVerificacao = 'tela-print';
    const r = analisarMensagem(texto);
    mostrarResultado(r.nivel, r.motivos, r.fazer, null);
  });
  ligarFala();
  document.getElementById('btn-de-novo').addEventListener('click', () => {
    if (ultimaVerificacao === 'tela-mensagem') document.getElementById('texto-msg').value = '';
    if (ultimaVerificacao === 'tela-print') { document.getElementById('texto-print').value = ''; document.getElementById('print-texto-box').hidden = true; document.getElementById('print-miniatura').hidden = true; }
    mostrarTela(ultimaVerificacao);
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  document.title = NOME_APP;
  document.querySelectorAll('.nome-app').forEach(el => { el.textContent = NOME_APP; });
  ligarBotoes();
  try {
    REGRAS = await carregarRegras();
    montarSemana();
  } catch (e) {
    console.error(e);
    document.getElementById('erro-regras').hidden = false;
    document.querySelectorAll('.tela button').forEach(b => { if (!b.dataset.ir || b.dataset.ir !== 'tela-inicio') b.disabled = true; });
  }
});

// Para testes no console
window.GolpeNao = { analisarMensagem, analisarVideo, normalizar, lerImagem };

// Etapa 3: funciona offline e pode ser instalado
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW não registrou:', err));
  });
}
