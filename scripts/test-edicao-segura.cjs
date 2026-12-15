const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const fonte = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8').replace(/boot\(\);\s*$/,'');

function tela() {
  const inicial = {id:'A',responsavel:'Contato',cliente:'Loja',osNumero:'222',itens:[{id:'item',fotos:[{id:'antes'}]}]};
  const state = {atual:structuredClone(inicial),avisos:[],gps:null};
  const store = {
    getUser:()=>({nome:'Teste',usuario:'teste',papel:'admin'}),on(){},onSync(fn){state.sync=fn},onConflict(){},
    getOS:()=>structuredClone(state.atual),
    saveOS(os,opcoes) { if (state.cheio) return false; state.atual=structuredClone(os);state.opcoes=opcoes; return true; },
    apiFn:async()=>({encontrado:true,os:{cliente:'Consulta antiga',contato:'Teste',numero:'222'}}),
  };
  const ctx = vm.createContext({
    STORE:store,document:{documentElement:{dataset:{}},querySelector:()=>null},
    window:{addEventListener(){}},location:{},navigator:{geolocation:{getCurrentPosition:fn=>state.gps=fn}},
    console, setTimeout,clearTimeout,state
  });
  vm.runInContext(fonte,ctx);
  const run=s=>vm.runInContext(s,ctx);
  run("toast=t=>state.avisos.push(t);renderApp=()=>{};ROTA={nome:'editor',id:'A'};BRIEF=STORE.getOS('A');_baseEdicao=STORE.getOS('A');");
  return {state,run};
}

test('a gravação imediata e o autosave preservam alterações independentes e o número oficial',()=>{
  const {state,run} = tela();
  state.atual.responsavel='Outro contato';state.atual.numeroBrief=456;
  run('BRIEF.cliente="Loja nova"; salvarRascunho(); flushSalvar()');
  assert.equal(state.atual.responsavel,'Outro contato');
  assert.equal(state.atual.numeroBrief,456);
  assert.equal(state.atual.cliente,'Loja nova');
  run('BRIEF.telefone="Telefone"; salvarRascunho(true)');
  assert.equal(state.atual.responsavel,'Outro contato');
});

test('conflito no mesmo campo preserva a versão persistida e o texto da tela',()=>{
  const {state,run} = tela();
  state.atual.cliente='Cliente de outra aba';
  assert.equal(run('BRIEF.cliente="Minha digitação"; salvarRascunho(true)'),false);
  assert.equal(state.atual.cliente,'Cliente de outra aba');
  assert.equal(run('BRIEF.cliente'),'Minha digitação');
  assert.match(state.avisos.join(' '),/outra aba/i);
  assert.equal(run('flushSalvar()'),false);
});

test('o manipulador do item antigo não pode substituir uma medição de outra aba',()=>{
  const {state,run}=tela();
  run("state.itemVisivel=BRIEF.itens[0]");
  state.atual.itens[0].medidas=[{largura:120}];
  assert.equal(run('BRIEF.cliente="Nova loja"; salvarRascunho(true)'),true);
  assert.equal(run('state.itemVisivel.medidas=[{largura:90}]; salvarRascunho(true)'),false);
  assert.equal(state.atual.itens[0].medidas[0].largura,120);
  assert.equal(run('BRIEF.itens[0].medidas[0].largura'),90);
});

test('a remoção de foto é enviada com o briefing, somente quando a edição puder ser salva',()=>{
  const {state,run}=tela();
  state.cheio=true;
  assert.equal(run('BRIEF.itens[0].fotos=[]; salvarRascunho(true)'),false);
  assert.equal(state.atual.itens[0].fotos.length,1);
  state.cheio=false;
  assert.equal(run('flushSalvar()'),true);
  assert.deepEqual(Array.from(state.opcoes.fotosRemovidas),['antes']);
});

test('resultado da O.S. e do GPS não pulam para outra visita', async()=>{
  const {state,run}=tela();
  const busca=run('usarLocalizacao(); buscarOS({})');
  run("ROTA.id='B';BRIEF={id:'B',osNumero:'222',cliente:'',itens:[]}");
  await state.gps({coords:{latitude:1,longitude:2}});
  await busca;
  assert.equal(run('BRIEF.cliente'),'');
  assert.equal(run('BRIEF.geo'),undefined);
});

test('trocar o número em cada modo do Layout descarta o retorno antigo',async()=>{
  for (const [modo,variavel,fn] of [['projeto','PROJ','buscarOSProjeto'],['producao','PROD','buscarOSProducao']]) {
    const {run}=tela();
    const busca=run("ROTA={nome:'layout',modo:'"+modo+"'};"+variavel+".osNumero='222';"+fn+"()");
    run(variavel+".osNumero='333'");
    await busca;
    assert.equal(run(variavel+'.cliente'),'');
    assert.equal(run(variavel+'.buscando'),false);
  }
});

test('sincronização sem mudança não redesenha a lista, mas o último envio atualiza o selo',()=>{
  const {run,state}=tela();
  run("BRIEF=null;ROTA={nome:'lista'};state.desenhos=0;_refreshCards=()=>state.desenhos++");
  state.sync('ok',0);state.sync('ok',0);
  assert.equal(state.desenhos,0);
  state.sync('pending',1);state.sync('ok',0);
  assert.equal(state.desenhos,2);
});
