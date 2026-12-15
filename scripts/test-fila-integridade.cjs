const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'store.js'), 'utf8');
const OS = 'app_sync_os', FILA = 'app_sync_fila', CFG = 'app_sync_cfg', STAMPS = 'app_sync_stamps';
const visita = (id, versao = 1) => ({id, cliente: 'Teste ' + versao, atualizadoEm:'2026-12-0' + versao + 'T12:00:00Z'});

function ambiente() {
  const dados = new Map(), fotos = new Map(), recusadas = new Set(), escritas = [];
  const rede = {onLine:false}, respostas = [], tentativas = [], avisos = [];
  const localStorage = {
    getItem: chave => dados.get(chave) ?? null,
    removeItem: chave => dados.delete(chave),
    setItem(chave, valor) {
      if (recusadas.has(chave)) throw new DOMException('Quota', 'QuotaExceededError');
      dados.set(chave, valor);
      escritas.push(chave);
    }
  };
  const indexedDB = {open() {
    const evento = {result:{transaction() {
      const tx = {objectStore: () => ({
        put(foto) { fotos.set(foto.id, foto); queueMicrotask(() => tx.oncomplete()); },
        delete(id) { fotos.delete(id); queueMicrotask(() => tx.oncomplete()); },
        get(id) { const r = {}; queueMicrotask(() => r.onsuccess({target:{result:fotos.get(id)}})); return r; }
      })};
      return tx;
    }}};
    queueMicrotask(() => evento.onsuccess({target:evento}));
    return evento;
  }};
  const ctx = {
    window:{addEventListener(){}}, navigator:rede, localStorage, indexedDB,
    console:{error(){},warn(){}}, AbortController, API_BASE:'https://exemplo.invalid', crypto,
    setTimeout(){}, clearTimeout(){}, fetch:async (_url, req) => {
      const corpo = JSON.parse(req.body);
      tentativas.push(corpo);
      const proxima = respostas.shift();
      if (!proxima) throw Error('Sem rede no ensaio');
      const dados = typeof proxima === 'function' ? await proxima(corpo) : proxima;
      return {ok:true, status:200, json:async()=>dados};
    }
  };
  const store = vm.runInNewContext(fonte + '\nSTORE', ctx);
  store.onSync((s, n) => avisos.push([s, n]));
  return {store, dados, fotos, recusadas, respostas, rede, tentativas, escritas, avisos};
}

test('falta de espaço na fila mantém a última visita e a configuração confirmada', () => {
  const {store,dados,recusadas} = ambiente();
  dados.set(OS, JSON.stringify([visita('A')]));
  dados.set(CFG, '{"tema":"anterior"}');
  recusadas.add(FILA);
  assert.equal(store.saveOS(visita('A',2)), false);
  assert.equal(store.getOS('A').cliente, 'Teste 1');
  assert.equal(store.deleteOS('A'), false);
  assert.equal(store.getOS('A').cliente, 'Teste 1');
  assert.equal(store.saveCFG({tema:'novo'}), false);
  assert.equal(store.getCFG().tema,'anterior');
  assert.equal(store.getQueue().length,0);
});

test('fila cheia não deixa referência órfã nem apaga foto original', async () => {
  const {store,fotos,recusadas} = ambiente();
  recusadas.add(FILA);
  assert.equal(await store.salvarFotoBase64('data:image/png;base64,AAAA','image/png','foto-nova'), null);
  assert.equal(fotos.has('foto-nova'),false);
  await store.putFoto('foto-antiga','antiga');
  assert.equal(store.delFotoSync('foto-antiga'),false);
  assert.equal(fotos.has('foto-antiga'),true);
});

test('nenhum retorno inválido ou confirmação de outra visita dá baixa no item', async () => {
  for (const resposta of [{}, {ok:false}, {ok:true}, {ok:true,os:{id:'A'}}, {ok:true,os:visita('B')}, {ok:false,os:visita('A')}]) {
    const {store,rede,respostas} = ambiente();
    assert.equal(store.saveOS(visita('A')),true);
    respostas.push(resposta); rede.onLine=true;
    await store.trySync();
    assert.equal(store.getQueue().length,1);
    assert.equal(store.getQueue()[0].os.id,'A');
    assert.equal(store.filaComErro(),1);
  }
});

test('foto ausente ou fileId divergente continuam pendentes e sinalizados', async () => {
  for (const ausente of [false,true]) {
    const {store,rede,respostas,fotos,avisos} = ambiente();
    await store.salvarFotoBase64('data:image/png;base64,AAAA','image/png','foto-a');
    if (ausente) fotos.delete('foto-a');
    respostas.push({fileId:'foto-b'}); rede.onLine=true;
    await store.trySync();
    assert.equal(store.getQueue()[0]?.fileId,'foto-a');
    assert.equal(store.filaComErro(),1);
    assert.deepEqual(avisos.at(-1),['pending',1]);
  }
});

test('envio imediato com ID incorreto cria pendência para a imagem original', async () => {
  const {store,rede,respostas} = ambiente();
  rede.onLine=true; respostas.push({fileId:'outra'});
  assert.equal(await store.salvarFotoBase64('dados','image/png','original'),'original');
  assert.equal(store.getQueue()[0]?.fileId,'original');
});

test('uma edição mais recente enquanto a confirmação viaja mantém conteúdo e base', async () => {
  const {store,rede,respostas} = ambiente();
  store.saveOS(visita('A'));
  respostas.push(({os}) => {
    store.saveOS(visita('A',2));
    return {ok:true,os:{...os,numeroBrief:10}};
  });
  rede.onLine=true; await store.trySync();
  assert.equal(store.getQueue().length,1);
  assert.equal(store.getQueue()[0].os.cliente,'Teste 2');
  assert.equal(store.getQueue()[0].baseAtualizadoEm,visita('A').atualizadoEm);
  assert.equal(store.getOS('A').numeroBrief,10);
});

test('só remove foto, visita e configuração com confirmação válida', async () => {
  const {store,rede,respostas,dados} = ambiente();
  dados.set(OS, JSON.stringify([visita('B')]));
  assert.equal(store.saveOS(visita('A')),true);
  assert.equal(store.saveCFG({tema:'novo'}),true);
  assert.equal(store.deleteOS('B'),true);
  assert.equal(await store.salvarFotoBase64('dados','image/png','nova'),'nova');
  assert.equal(store.delFotoSync('velha'),true);
  respostas.push({fileId:'nova'},{ok:true,os:visita('A')},{ok:true},{ok:true},{ok:true});
  rede.onLine=true; await store.trySync();
  assert.equal(store.getQueue().length,0);
});

test('confirmação recebida com falha no cache conserva a pendência', async () => {
  const {store,rede,recusadas,respostas} = ambiente();
  store.saveOS(visita('A'));
  recusadas.add(OS); respostas.push({ok:true,os:{...visita('A'),numeroBrief:2}});
  rede.onLine=true;await store.trySync();
  assert.equal(store.getQueue().length,1);
});

test('a leitura sem espaço não anuncia atualização nem avança o relógio', async () => {
  const {store,rede,recusadas,respostas,avisos} = ambiente();
  recusadas.add(OS);respostas.push({os:[visita('nova')]});
  rede.onLine=true;let redesenhos=0;
  const antes=store.getLastSync();
  const leitura=await store.pull(()=>redesenhos++);
  assert.equal(redesenhos,0);assert.equal(store.getLastSync(),antes);
  assert.ok(!leitura?.updated);assert.notEqual(avisos.at(-1)?.[0],'ok');
  await store.trySync();
  assert.notEqual(avisos.at(-1)?.[0],'ok');
  recusadas.clear(); respostas.push({os:[visita('nova')]});
  assert.equal((await store.pull()).updated,true);assert.equal(avisos.at(-1)?.[0],'ok');
});

test('várias páginas fazem uma única escrita de versões sem alterar a base de itens pendentes', async () => {
  const {store,rede,dados,escritas,respostas} = ambiente();
  const lista = Array.from({length:400},(_,i) => visita('visita-'+i));
  dados.set(OS,JSON.stringify(lista));store.saveOS(visita('visita-0',2));escritas.length=0;
  const atualizados=lista.map(x=>visita(x.id,3));
  respostas.push({os:atualizados.slice(0,200),nextOffset:200},{os:atualizados.slice(200)});
  rede.onLine=true;assert.equal((await store.pull()).updated,true);
  assert.equal(escritas.filter(k=>k===STAMPS).length,1);
  assert.equal(store.getOS('visita-0').cliente,'Teste 2');
  assert.equal(store.getOS('visita-399').cliente,'Teste 3');
  assert.ok(!JSON.parse(dados.get(STAMPS))['visita-0'].includes(visita('visita-0',3).atualizadoEm));
});

test('a atualização de configuração iniciada antes de uma edição não sobrepõe a fila', async () => {
  const {store,rede,respostas} = ambiente();
  respostas.push(() => {rede.onLine=false;store.saveCFG({tema:'local'});return{cfg:{tema:'remoto'}}});
  rede.onLine=true;await store.pullCFG();
  assert.equal(store.getCFG().tema,'local');
});

test('falha ao importar backup preserva cache e fila anteriores', async () => {
  const {store,dados,recusadas} = ambiente();
  store.saveOS(visita('A'));
  const fila=dados.get(FILA);recusadas.add(FILA);
  await assert.rejects(store.importarBackup({os:[visita('B')]}));
  assert.equal(dados.get(FILA),fila);
  assert.equal(store.getOS('A')?.cliente,'Teste 1');
});

test('itens sem identificador ou repetidos invalidam a importação antes de substituir os dados',async()=>{
  for (const os of [[{}],[visita('Y'),visita('Y',2)]]) {
    const {store}=ambiente();
    store.saveOS(visita('X'));
    await assert.rejects(store.importarBackup({os}));
    assert.equal(store.getOS('X').cliente,'Teste 1');
    assert.equal(store.getQueue()[0].os.id,'X');
  }
});

test('uma exclusão pendente não reaparece após a listagem', async () => {
  const {store,rede,dados,respostas} = ambiente();
  dados.set(OS,JSON.stringify([visita('X')]));
  store.deleteOS('X');
  rede.onLine=true; respostas.push({os:[visita('X'),visita('Y')]});
  await store.pull();
  assert.equal(store.getOS('X'),null);
  assert.equal(store.getOS('Y').id,'Y');
});

test('uma imagem pendente segura apenas a própria visita e a remoção de sua foto anterior', async () => {
  const {store,rede,respostas,tentativas} = ambiente();
  await store.salvarFotoBase64('dados','image/jpeg','foto-x');
  store.saveOS({...visita('X'),itens:[{fotos:[{id:'foto-x'}]}]},{fotosRemovidas:['anterior']});
  store.saveOS(visita('Y'));
  respostas.push({fileId:'errado'},{ok:true,os:visita('Y')});
  rede.onLine=true; await store.trySync();
  assert.deepEqual(tentativas.map(x=>x.os?.id || x.fileId),['foto-x','Y']);
  assert.deepEqual(Array.from(store.getQueue(),x=>x.action),['putPhoto','upsert','deletePhoto']);
});

test('outra aba enviando o mesmo lote não dispara nova escrita em paralelo',async()=>{
  const {store,rede,respostas,tentativas}=ambiente();
  store.saveOS(visita('A'));
  respostas.push({ok:true,os:visita('A')});
  rede.onLine=true;
  rede.locks={request:async(_nome,_opcoes,fn)=>fn(null)};
  await store.trySync();
  assert.equal(tentativas.length,0);
  assert.equal(store.getQueue().length,1);
  rede.locks.request=async(_nome,_opcoes,fn)=>fn({name:'sync'});
  await store.trySync();
  assert.equal(tentativas.length,1);
  assert.equal(store.getQueue().length,0);
});

test('uma resposta de conflito atrasada nunca oferece a versão anterior no lugar da nova',async()=>{
  const {store,rede,respostas}=ambiente();
  const conflitos=[];
  store.onConflict(local=>conflitos.push(local));
  store.saveOS(visita('A'));
  respostas.push(()=>{
    store.saveOS(visita('A',2));
    return {conflito:true,servidor:visita('A',3)};
  });
  rede.onLine=true;
  await store.trySync();
  assert.ok(conflitos.every(v=>v.cliente==='Teste 2'));
  assert.equal(store.getQueue()[0].os.cliente,'Teste 2');
  assert.equal(store.getOS('A').cliente,'Teste 2');
});

test('um cursor repetido ou a listagem incompleta não apagam o cache',async()=>{
  for (const resposta of [[{os:[],total:2}],[{os:[visita('Y')],nextAfter:'Y'},{os:[visita('Y')],nextAfter:'Y'}]]) {
    const {store,dados,rede,respostas,avisos,tentativas}=ambiente();
    dados.set(OS,JSON.stringify([visita('X')]));
    rede.onLine=true; respostas.push(...resposta);
    await store.pull();
    await store.trySync();
    assert.equal(store.getOS('X')?.id,'X');
    assert.equal(store.getOS('Y'),null);
    assert.notEqual(avisos.at(-1)[0],'ok');
    assert.equal(tentativas.length,resposta.length);
  }
});
