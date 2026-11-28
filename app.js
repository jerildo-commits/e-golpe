// É Golpe? — etapas 1 e 2. Tudo roda no aparelho: sem servidor, sem IA, sem custo.
'use strict';

// Troque o nome do app aqui (vale para o título e o topo).
const NOME_APP = 'É Golpe?';
// Número da versão mostrado no rodapé. Ao subir versão nova, mude aqui E a VERSAO do sw.js (mesmo número).
const VERSAO_APP = 11;
// Endereço da lista de golpes. No futuro pode apontar para um arquivo online.
const URL_REGRAS = 'golpes.json';
// Divulgação: endereço do app no ar e perfil do autor.
const URL_APP = 'https://jerildo-commits.github.io/e-golpe/';
const PERFIL_IG = '@jerildooficial';
const MSG_MANDAR_APP = 'Instala o app ' + NOME_APP + ' no seu celular: ele avisa se uma mensagem é golpe. É grátis e não pede cadastro.\n' + URL_APP;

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
    nomes: achados.map(a => (REGRAS.sinais.find(s => s.id === a.id) || {}).nome || (a.id === 'link' ? 'Link estranho' : '')).filter(Boolean),
    motivos: achados.map(a => a.motivo),
    fazer: achados.map(a => a.fazer),
  };
}

// ---------- telas ----------
function mostrarTela(id) {
  document.querySelectorAll('.tela').forEach(t => { t.hidden = t.id !== id; });
  if (id === 'tela-video') iniciarVideo();
  if (id === 'tela-contatos') montarFormContatos();
  window.speechSynthesis && speechSynthesis.cancel();
  window.scrollTo(0, 0);
  const titulo = document.querySelector('#' + id + ' h2, #' + id + ' .pergunta');
  if (titulo) { titulo.tabIndex = -1; titulo.focus({ preventScroll: true }); }
}

const ICONES = { golpe: '🔴', suspeito: '🟡', normal: '🟢' };

let ultimoResultado = null;

function mostrarResultado(nivel, motivos, fazer, dica, nomes) {
  ultimoResultado = { nivel, motivos, fazer, nomes: nomes || [] };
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

  montarBotoesContatos(nivel);
  document.getElementById('res-alerta').hidden = nivel === 'normal';
  document.getElementById('alerta-aviso').hidden = true;
  document.getElementById('alerta-previa').hidden = true;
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

let videoTexto = ''; // link e legenda do vídeo (colados ou recebidos pelo Compartilhar)

function iniciarVideo() {
  videoIndice = 0;
  videoRespostas = [];
  if (videoTexto) { comecarPerguntasVideo(); return; }
  document.getElementById('texto-video').value = '';
  document.getElementById('video-etapa-link').hidden = false;
  document.getElementById('video-etapa-perguntas').hidden = true;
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
      ? { peso: v.pesoLinkSuspeito, motivo: v.motivoLinkSuspeito, fazer: REGRAS.links.fazer, nome: 'Link estranho' }
      : { peso: v.pesoLinkForaDaRede, motivo: v.motivoLinkForaDaRede, fazer: REGRAS.links.fazer, nome: 'Link estranho' });
    break; // um aviso de link já basta
  }

  // Legenda / texto que veio junto (sem os links, que já foram vistos acima)
  let pontos = achados.reduce((s, a) => s + a.peso, 0);
  let legenda = texto;
  for (const l of links) legenda = legenda.split(l).join(' ');
  if (legenda.trim().length > 3) {
    const r = analisarMensagem(legenda);
    pontos += r.pontos;
    r.motivos.forEach((m, i) => achados.push({ motivo: m, fazer: r.fazer[i], nome: r.nomes[i] }));
  }
  return { pontos, achados, plataforma };
}

function mostrarPerguntaVideo() {
  const perguntas = REGRAS.video.perguntas;
  document.getElementById('video-progresso').textContent = 'Pergunta ' + (videoIndice + 1) + ' de ' + perguntas.length;
  document.getElementById('video-pergunta').textContent = perguntas[videoIndice].texto;
  document.getElementById('btn-video-anterior').hidden = videoIndice === 0;
}

function voltarPerguntaVideo() {
  if (videoIndice === 0) return;
  videoIndice--;
  videoRespostas.pop();
  mostrarPerguntaVideo();
}

function responderVideo(sim) {
  videoRespostas.push(sim);
  videoIndice++;
  if (videoIndice < REGRAS.video.perguntas.length) { mostrarPerguntaVideo(); return; }
  const r = analisarVideo(videoRespostas, videoTexto);
  // Para "Perguntar para [nome]": diz de onde é o vídeo, mas NUNCA manda o link do golpe adiante.
  textoSuspeito = 'Vi um vídeo ' + (r.plataforma ? 'no ' + r.plataforma : 'na internet') + '.';
  videoTexto = '';
  mostrarResultado(r.nivel, r.motivos, r.fazer, REGRAS.video.dica, r.nomes);
}

// respostas: SIM/NÃO das perguntas. texto (opcional): link e legenda do vídeo.
function analisarVideo(respostas, texto) {
  const v = REGRAS.video;
  const t = analisarTextoVideo(texto || '');
  let pontos = t.pontos;
  const motivos = t.achados.map(a => a.motivo);
  const fazer = t.achados.map(a => a.fazer).filter(Boolean);
  const nomes = t.achados.map(a => a.nome).filter(Boolean);
  v.perguntas.forEach((p, i) => { if (respostas[i]) { pontos += p.peso; motivos.push(p.motivo); } });
  fazer.unshift(v.fazerPadrao);
  if (!nomes.length) nomes.push('Vídeo suspeito');
  const nivel = pontos >= v.limites.golpe ? 'golpe' : pontos >= v.limites.suspeito ? 'suspeito' : 'normal';
  if (t.plataforma) motivos.push(v.avisoPlataforma.replace('{rede}', t.plataforma));
  return { nivel, pontos, motivos, fazer: [...new Set(fazer)], nomes: [...new Set(nomes)], plataforma: t.plataforma };
}

// Junta o que o celular mandou pelo botão Compartilhar (título, texto, link).
function lerCompartilhado() {
  const q = new URLSearchParams(location.search);
  if (!['title', 'text', 'url'].some(k => q.has(k))) return '';
  const partes = [q.get('title'), q.get('text'), q.get('url')].map(s => (s || '').trim()).filter(Boolean);
  // Tira os dados da barra de endereço: se recarregar, não repete, e o link não fica salvo no histórico.
  history.replaceState(null, '', location.pathname);
  return [...new Set(partes)].join('\n');
}

// ---------- golpes da semana ----------
function formatarData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

function montarSemana() {
  const box = document.getElementById('lista-semana');
  box.innerHTML = '';
  // Do mais novo para o mais antigo. Golpe sem data vai para o fim.
  const lista = [...REGRAS.golpesDaSemana].sort((a, b) => (b.data || '').localeCompare(a.data || ''));
  for (const g of lista) {
    const div = document.createElement('div');
    div.className = 'cartao';
    const data = formatarData(g.data);
    div.innerHTML = (data ? '<p class="data">📅 ' + data + '</p>' : '') +
      '<h3>⚠️ ' + escaparHtml(g.titulo) + '</h3><p>' + escaparHtml(g.como) +
      '</p><p class="defesa">✅ ' + escaparHtml(g.defesa) + '</p>';
    if (/^https:\/\//.test(g.video || '')) {
      const a = document.createElement('a');
      a.className = 'btn grande video';
      a.href = g.video; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = '▶️ Ver vídeo do Jerildo';
      div.appendChild(a);
    }
    box.appendChild(div);
  }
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

function montarFormContatos() {
  const box = document.getElementById('lista-contatos');
  const atuais = lerContatos();
  box.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const c = atuais[i] || { nome: '', tel: '' };
    const div = document.createElement('div');
    div.className = 'contato-form';
    div.innerHTML = '<h3>Pessoa ' + (i + 1) + '</h3>' +
      '<label class="rotulo" for="ct-nome-' + i + '">Nome:</label>' +
      '<input id="ct-nome-' + i + '" type="text" autocomplete="off" placeholder="Ex.: Ana (filha)">' +
      '<label class="rotulo" for="ct-tel-' + i + '">WhatsApp com DDD:</label>' +
      '<input id="ct-tel-' + i + '" type="tel" inputmode="numeric" placeholder="Ex.: 11 98765-4321">';
    box.appendChild(div);
    document.getElementById('ct-nome-' + i).value = c.nome;
    document.getElementById('ct-tel-' + i).value = c.tel;
  }
  document.getElementById('contatos-aviso').hidden = true;
}

function salvarContatos() {
  const lista = [];
  const aviso = document.getElementById('contatos-aviso');
  aviso.hidden = false;
  for (let i = 0; i < 3; i++) {
    const nome = document.getElementById('ct-nome-' + i).value.trim();
    const tel = document.getElementById('ct-tel-' + i).value.trim();
    if (!nome && !tel) continue;
    const n = numeroWhats(tel);
    if (!nome || n.length < 10 || n.length > 11) {
      aviso.className = 'erro';
      aviso.textContent = 'Confira a pessoa ' + (i + 1) + ': precisa do nome e do WhatsApp com DDD (ex.: 11 98765-4321).';
      return;
    }
    lista.push({ nome, tel });
  }
  try { localStorage.setItem(CHAVE_CONTATOS, JSON.stringify(lista)); } catch (e) {
    aviso.className = 'erro'; aviso.textContent = 'Não consegui salvar neste celular.'; return;
  }
  aviso.className = 'rotulo';
  aviso.textContent = lista.length ? '✅ Salvo! ' + lista.length + ' pessoa(s) cadastrada(s).' : 'Nenhuma pessoa cadastrada.';
}

function linkWhats(contato) {
  const trecho = textoSuspeito.trim().slice(0, 1200);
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
    div.innerHTML = '<p><strong>Na dúvida, pergunte a alguém de confiança.</strong> Cadastre um filho, neto ou amigo para perguntar com um toque.</p>';
    const b = document.createElement('button');
    b.className = 'btn grande'; b.textContent = '👨‍👩‍👧 Cadastrar pessoa de confiança';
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
    rec.onend = () => {
      rec = null; btn.textContent = '🎤 Falar a mensagem';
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
  } else {
    el.className = '';
    el.textContent = 'Versão ' + VERSAO_APP + (data ? ' · Lista de golpes de ' + data : '');
  }
}

function mostrarFaixaAtualizar() {
  const faixa = document.getElementById('faixa-atualizar');
  faixa.hidden = false;
  document.getElementById('versao-status').hidden = true;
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
      await reg.update();
      if (reg.installing || reg.waiting) { dizer('Baixando a versão nova… aguarde um instante.'); return; }
      // A versão nova pode terminar de instalar logo depois: espera um pouco antes de dizer "atualizado".
      await new Promise(r => setTimeout(r, 1500));
      if (!document.getElementById('faixa-atualizar').hidden) { status.hidden = true; return; }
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
  // Recarrega a página: a versão nova já está guardada no celular.
  document.getElementById('faixa-atualizar').addEventListener('click', () => location.reload());
  if (!('serviceWorker' in navigator)) return;
  // Só avisa se já havia uma versão rodando (na 1ª instalação não há o que atualizar).
  const tinhaVersao = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinhaVersao) mostrarFaixaAtualizar(); });
  // App deixado aberto: ao voltar para ele, procura versão nova.
  document.addEventListener('visibilitychange', () => {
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
  ['texto-msg', 'texto-video', 'texto-print'].forEach(id =>
    document.getElementById(id).addEventListener('input', () => erroCampo(id, '')));
  if (!('speechSynthesis' in window)) {
    document.getElementById('btn-ouvir').hidden = true;
    document.getElementById('btn-ouvir-pergunta').hidden = true;
  }
  document.getElementById('btn-video-anterior').addEventListener('click', voltarPerguntaVideo);
  document.getElementById('btn-verificar').addEventListener('click', () => {
    const texto = document.getElementById('texto-msg').value;
    if (!texto.trim()) { erroCampo('texto-msg', 'A caixa está vazia. Toque em "📋 Colar"' + (document.getElementById('btn-falar').hidden ? '.' : ' ou fale a mensagem.')); return; }
    ultimaVerificacao = 'tela-mensagem';
    textoSuspeito = texto;
    const r = analisarMensagem(texto);
    mostrarResultado(r.nivel, r.motivos, r.fazer, null, r.nomes);
  });
  document.getElementById('btn-sim').addEventListener('click', () => { ultimaVerificacao = 'tela-video'; textoSuspeito = 'Vi um vídeo na internet que parece golpe.'; responderVideo(true); });
  document.getElementById('btn-nao').addEventListener('click', () => { ultimaVerificacao = 'tela-video'; textoSuspeito = 'Vi um vídeo na internet que parece golpe.'; responderVideo(false); });
  document.getElementById('btn-video-continuar').addEventListener('click', () => {
    const texto = document.getElementById('texto-video').value;
    if (!texto.trim()) { erroCampo('texto-video', 'A caixa está vazia. Toque em "📋 Colar" ou em "Não tenho o link".'); return; }
    videoTexto = texto;
    comecarPerguntasVideo();
  });
  document.getElementById('btn-video-sem-link').addEventListener('click', () => { videoTexto = ''; comecarPerguntasVideo(); });
  document.getElementById('btn-ouvir').addEventListener('click', () => ouvir());
  document.getElementById('btn-ouvir-pergunta').addEventListener('click', () => ouvir(document.getElementById('video-pergunta').textContent));
  document.getElementById('foto-print').addEventListener('change', aoEscolherFoto);
  document.getElementById('foto-camera').addEventListener('change', aoEscolherFoto);
  document.getElementById('btn-verificar-print').addEventListener('click', () => {
    const texto = document.getElementById('texto-print').value;
    if (!texto.trim()) { erroCampo('texto-print', 'A caixa está vazia. Escolha outro print ou escreva a mensagem.'); return; }
    ultimaVerificacao = 'tela-print';
    textoSuspeito = texto;
    const r = analisarMensagem(texto);
    mostrarResultado(r.nivel, r.motivos, r.fazer, null, r.nomes);
  });
  ligarFala();
  document.getElementById('btn-mandar-app').addEventListener('click', mandarApp);
  document.getElementById('btn-alerta').addEventListener('click', () => compartilharAlerta().catch(e => console.error(e)));
  document.getElementById('btn-salvar-contatos').addEventListener('click', salvarContatos);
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
  ligarAtualizacao();
  mostrarVersao();
  try {
    REGRAS = await carregarRegras();
    montarSemana();
    mostrarVersao();
    // Veio pelo botão Compartilhar de outro app (Instagram, TikTok, WhatsApp...)?
    const compartilhado = lerCompartilhado();
    if (compartilhado) { videoTexto = compartilhado; ultimaVerificacao = 'tela-video'; mostrarTela('tela-video'); }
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
