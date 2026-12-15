const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../sw.js'),'utf8');

// Domínio fictício. A rede e a cota de armazenamento são simuladas.
function ensaio({falhas=0, assinado=true, divergente=false}={}) {
  const base='https://teste.invalid/app/';
  const shell=vm.runInNewContext(src.match(/const SHELL\s*=\s*(\[[\s\S]+?\]);/)[1]);
  const mapa=Object.fromEntries(shell.map(nome=>[nome,'sha256-'+Buffer.from(nome).toString('base64')]));
  const worker=assinado ? src.replace('const INTEGRIDADE = {};','const INTEGRIDADE = '+JSON.stringify(mapa)+';') : src;
  const eventos={},lotes=[],leituras=[],avulsas=[];
  let ativou=false;
  class Pedido extends Request {
    constructor(u,opcoes){super(typeof u==='string'?new URL(u,base):u,opcoes);}
  }
  const cache={
    async addAll(lista) {
      lotes.push(lista);
      if(lotes.length<=falhas)throw Error('cota simulada');
    },
    async put(url){avulsas.push(url);},
    async match(){return undefined;}
  };
  const sim={
    self:{location:new URL('sw.js',base),addEventListener:(tipo,fn)=>{eventos[tipo]=fn;},skipWaiting:()=>{ativou=true;}},
    Request:Pedido,URL,Response,setTimeout,clearTimeout,
    caches:{open:async()=>cache,match:async()=>undefined},
    fetch:async req=>{
      leituras.push(req);
      if(divergente && req.url?.includes('/store.js') && req.cache==='only-if-cached')throw Error('conteúdo divergente');
      return {ok:true,type:'basic',status:200,clone(){return this;}};
    }
  };
  vm.runInNewContext(worker,sim);
  async function instalar(){
    let fim;
    eventos.install({waitUntil:promessa=>{fim=promessa;}});
    await fim;
  }
  async function ler(caminho){
    let fim;
    eventos.fetch({request:{method:'GET',url:new URL(caminho,base).href},respondWith:p=>{fim=p;}});
    await fim;
    return !!fim;
  }
  return {instalar,ler,shell,mapa,lotes,leituras,avulsas,ativou:()=>ativou};
}

test('a casca verifica o lote inteiro, inclusive HTML, sem gravar resposta avulsa',async()=>{
  const t=ensaio();
  await t.instalar();
  assert.equal(t.ativou(),true);
  assert.equal(t.lotes.length,1);
  assert.equal(t.lotes[0].length,t.shell.length);
  t.shell.forEach((url,i)=>assert.equal(t.lotes[0][i].integrity,t.mapa[url]));
  assert.equal(t.avulsas.length,0);
});

test('divergência consulta só o cache antes de buscar o arquivo antigo',async()=>{
  const t=ensaio({divergente:true});
  await t.instalar();
  assert.equal(t.ativou(),true);
  assert.equal(t.lotes.length,1);
  assert.equal(t.leituras.length,t.shell.length);
  assert.ok(t.leituras.every(r=>r.mode==='same-origin' && r.cache==='only-if-cached'));
  t.shell.forEach((url,i)=>{
    const pedido=t.lotes[0][i];
    assert.equal(pedido.integrity,t.mapa[url]);
    assert.equal(pedido.cache,url.split('?')[0].endsWith('store.js')?'reload':'force-cache');
  });
});

test('uma falha persistente não ativa outra versão nem sobrescreve parte do lote',async()=>{
  const t=ensaio({falhas:1});
  await assert.rejects(t.instalar(),/cota simulada/);
  assert.equal(t.ativou(),false);
  assert.equal(t.avulsas.length,0);
});

test('originais sem assinatura usam a rede e navegação mantém a casca íntegra',async()=>{
  const t=ensaio({assinado:false});
  await t.instalar();
  assert.ok(t.lotes[0].every(r=>r.cache==='reload'&&!r.integrity));
  assert.equal(await t.ler('/outro/app.js'),false);
  assert.equal(await t.ler('app.js'),true);
  assert.equal(await t.ler('index.html'),true);
  assert.equal(t.avulsas.length,0);
});
