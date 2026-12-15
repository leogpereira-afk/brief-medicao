const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const raiz = path.join(__dirname, '..');
const snippet = readFileSync(path.join(raiz, 'snippets/entrada-google.js'), 'utf8');
const app = readFileSync(path.join(raiz, 'app.js'), 'utf8');
const auth = readFileSync(path.join(raiz, 'auth.js'), 'utf8');
const index = readFileSync(path.join(raiz, 'index.html'), 'utf8');
const layout = readFileSync(path.join(raiz, 'layout.html'), 'utf8');

function memoria(inicial) {
  const map = new Map(inicial || []);
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    _map: map,
  };
}

function carregar(opts) {
  const box = memoria(opts.inicial);
  let fetches = 0;
  const contexto = {
    localStorage: box,
    fetch: async (url, init) => {
      fetches += 1;
      return opts.fetch(url, init, fetches);
    },
    setTimeout,
    clearTimeout,
    document: {
      head: { appendChild(tag) { if (tag.onerror) tag.onerror(); } },
      createElement() { return {}; },
    },
  };
  contexto.window = contexto;
  if (opts.google) contexto.google = opts.google;
  vm.createContext(contexto);
  vm.runInContext(snippet, contexto);
  return { box, EntradaGoogle: contexto.EntradaGoogle, fetches: () => fetches, google: contexto.google };
}

(async () => {
  const ja = carregar({
    inicial: [['app_sync_cracha', 'cracha-pronto']],
    fetch: () => { throw new Error('não deveria chamar a rede'); },
  });
  const pronto = await ja.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha');
  assert.equal(pronto.token, 'cracha-pronto');
  assert.equal(ja.fetches(), 0);

  const sem = carregar({
    inicial: [['impresilk_google_sem_auto', '1']],
    fetch: () => { throw new Error('não deveria chamar a rede'); },
  });
  const parado = await sem.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha');
  assert.equal(parado.motivo, 'sem-auto');
  assert.equal(sem.fetches(), 0);

  const semId = carregar({
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  });
  const semClient = await semId.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha');
  assert.equal(semClient.motivo, 'sem-client-id');
  assert.equal(semId.box._map.has('app_sync_cracha'), false);

  let gis;
  gis = {
    initialize(opts) { this.opts = opts; },
    prompt(cb) { this.opts.callback({ credential: 'id-token' }); cb({ isNotDisplayed() { return false; }, isSkippedMoment() { return false; }, isDismissedMoment() { return false; } }); },
    cancel() {},
    disableAutoSelect() { this.desligou = true; },
  };
  const ok = carregar({
    inicial: [['impresilk_google_sem_auto', '1']],
    google: { accounts: { id: gis } },
    fetch: async (url, init) => {
      const corpo = JSON.parse(init.body);
      if (corpo.action === 'configGoogle') return { ok: true, status: 200, json: async () => ({ clientId: 'abc.apps.googleusercontent.com' }) };
      assert.equal(corpo.action, 'entrarGoogle');
      assert.equal(corpo.idToken, 'id-token');
      return { ok: true, status: 200, json: async () => ({ crachas: { pcp: { token: 'nao' }, brief: { token: 'cracha-brief' } } }) };
    },
  });
  // sem-auto ainda está ligado: o silêncio não roda. O botão é outro caminho.
  assert.equal((await ok.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha')).motivo, 'sem-auto');
  ok.box.removeItem('impresilk_google_sem_auto');
  const entrou = await ok.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha');
  assert.equal(entrou.token, 'cracha-brief');
  assert.equal(ok.box.getItem('app_sync_cracha'), 'cracha-brief');
  assert.equal(ok.box.getItem('impresilk_google_sem_auto'), null);
  assert.equal(gis.opts.auto_select, true);
  assert.equal(gis.opts.use_fedcm_for_prompt, true);

  const pulou = carregar({
    google: { accounts: { id: {
      initialize() {},
      prompt(cb) { cb({ isNotDisplayed() { return true; }, isSkippedMoment() { return false; }, isDismissedMoment() { return false; } }); },
      cancel() {},
    } } },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ clientId: 'abc.apps.googleusercontent.com' }) }),
  });
  const silencio = await pulou.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha');
  assert.equal(silencio.motivo, 'silencio');
  assert.equal(pulou.box._map.has('app_sync_cracha'), false);

  // A tela de login reutiliza o client id consultado durante a entrada automática.
  assert.equal(await pulou.EntradaGoogle.clientId(), 'abc.apps.googleusercontent.com');
  assert.equal(pulou.fetches(), 1);

  // A senha tem prioridade mesmo quando já há uma troca de token em voo.
  for (const fase of ['configGoogle', 'prompt', 'entrarGoogle']) {
    let liberar, avisar;
    const esperando = new Promise(resolve => { avisar = resolve; });
    const atrasada = new Promise(resolve => { liberar = resolve; });
    const id = {
      initialize(opcoes) { this.opcoes = opcoes; },
      prompt() {
        const responder = () => this.opcoes.callback({ credential: 'atrasada' });
        if (fase === 'prompt') { avisar(); atrasada.then(responder); }
        else responder();
      },
      cancel() { this.cancelou = true; },
    };
    const teste = carregar({
      google: { accounts: { id } },
      fetch: async (_, init) => {
        const { action } = JSON.parse(init.body);
        if (action === fase) { avisar(); await atrasada; }
        return { ok: true, json: async () => action === 'configGoogle'
          ? { clientId: 'abc.apps.googleusercontent.com' }
          : { crachas: { brief: { token: 'atrasado' } } } };
      },
    });
    const controle = new AbortController();
    const tentativa = teste.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha', controle.signal);
    await esperando;
    controle.abort();
    teste.box.setItem('app_sync_cracha', 'senha');
    liberar();
    assert.equal((await tentativa).motivo, 'cancelado');
    assert.equal(teste.box.getItem('app_sync_cracha'), 'senha');
    if (fase === 'prompt') assert.equal(id.cancelou, true);
    assert.equal(teste.fetches(), fase === 'entrarGoogle' ? 2 : 1);
  }
  const recusa = carregar({
    google: { accounts: { id: {
      initialize(opts) { this.opts = opts; },
      prompt() { this.opts.callback({ credential: 'id-token' }); },
      cancel() {},
    } } },
    fetch: async (url, init) => {
      const corpo = JSON.parse(init.body);
      if (corpo.action === 'configGoogle') return { ok: true, status: 200, json: async () => ({ clientId: 'abc.apps.googleusercontent.com' }) };
      return { ok: false, status: 403, json: async () => ({ motivo: 'pendente', erro: 'Aguardando a direção.' }) };
    },
  });
  const negado = await recusa.EntradaGoogle.entrarSistema('brief', 'app_sync_cracha');
  assert.equal(negado.motivo, 'pendente');
  assert.equal(negado.erro, 'Aguardando a direção.');
  assert.equal(recusa.box._map.has('app_sync_cracha'), false);

  const saida = carregar({
    google: { accounts: { id: gis } },
    fetch: async () => { throw new Error('nao'); },
  });
  saida.EntradaGoogle.aoSair();
  assert.equal(saida.box.getItem('impresilk_google_sem_auto'), '1');
  assert.equal(gis.desligou, true);

  assert.match(snippet, /8000/);
  assert.match(app, /EntradaGoogle\.entrarSistema\('brief', CHAVE_CRACHA, controle\.signal\)/);
  assert.match(app, /id="lg-usar-senha"/);
  assert.equal(app.match(/sairDoGoogle\(\);/g).length, 4);
  assert.match(app, /Não tem Google\? Entrar com usuário e senha/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /aria-controls="login-senha"/);
  assert.match(app, /Entrando…/);
  assert.match(app, /Não consegui carregar o botão do Google/);
  assert.match(app, /AUTH\.login\(usuario, senha\)/);
  assert.match(index, /snippets\/entrada-google\.js/);
  assert.match(layout, /snippets\/entrada-google\.js/);
  assert.match(auth, /const K_TOKEN = 'app_sync_cracha'/);
  assert.doesNotMatch(auth, /entrarGoogle|configGoogle/);

  const { webcrypto } = require('node:crypto');
  const pedidos = [];
  const ctx = vm.createContext({
    API_BASE: 'https://example.invalid',
    crypto: webcrypto,
    TextEncoder,
    STORE: { getUser: () => null, setUser() {} },
    localStorage: memoria(),
    fetch: async (url, init) => {
      pedidos.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ token: 'tok-senha', usuario: 'ana', nome: 'Ana', papel: 'designer' }) };
    },
  });
  vm.runInContext(auth, ctx);
  const login = await vm.runInContext('AUTH.login("ana", "segredo")', ctx);
  assert.equal(pedidos[0].acao, 'login');
  assert.equal(pedidos[0].sistema, 'brief');
  assert.equal(pedidos[0].usuario, 'ana');
  assert.equal(pedidos[0].senha, 'segredo');
  assert.equal(login.token, 'tok-senha');
  assert.equal(ctx.localStorage.getItem('app_sync_cracha'), 'tok-senha');

  console.log('entrada Google do Brief conferida.');
})().catch(e => { console.error(e); process.exitCode = 1; });
