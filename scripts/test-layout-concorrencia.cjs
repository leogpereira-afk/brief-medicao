const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const fonte = nome => fs.readFileSync(path.join(__dirname, '..', nome), 'utf8');

function banco() {
  const registros = new Map([['v1:a',{version:1, cliente:'antigo'}]]);
  const indexedDB = { open() {
    const r = {result:{transaction() {
      const tx = { objectStore:()=>({
        get(key) {
          const pedido = {result:registros.get(key)};
          queueMicrotask(()=>pedido.onsuccess());
          return pedido;
        },
        put(valor,key) { registros.set(key,valor); queueMicrotask(()=>tx.oncomplete()); }
      }), abort(){queueMicrotask(()=>tx.onabort())} };
      return tx;
    }}};
    queueMicrotask(()=>r.onsuccess()); return r;
  }};
  return vm.runInNewContext(fonte('layout-drafts.js') + '\nLAYOUT_DRAFTS', {indexedDB});
}

test('rascunho sem revisão migra com a primeira escrita e rejeita a aba antiga', async()=>{
  const db = banco();
  const existente = await db.read('v1:a');
  assert.equal(existente.cliente,'antigo');
  await db.write('v1:a',{...existente,cliente:'novo'},0);
  assert.equal((await db.read('v1:a')).revision,1);
  await assert.rejects(db.write('v1:a',{cliente:'outra aba'},0), {name:'ConflitoRascunho'});
  assert.equal((await db.read('v1:a')).cliente,'novo');
  await db.write('v1:a',{cliente:'mais novo'},1);
  assert.equal((await db.read('v1:a')).revision,2);
  await db.write('v1:b',{cliente:'outro usuário'},0);
  assert.equal((await db.read('v1:b')).cliente,'outro usuário');
});

test('uma sequência de 20 edições grava apenas o estado final do mesmo usuário', async()=>{
  const gravados=[];
  const ctx=vm.createContext({
    STORE:{getUser:()=>({papel:'admin',usuario:'a'}),on(){},onSync(){},onConflict(){}},
    window:{addEventListener(){}},document:{documentElement:{dataset:{sistema:'layout'}},querySelector:()=>null},
    location:{},console,setTimeout,clearTimeout,
    LAYOUT_DRAFTS:{read:async()=>null,write:async(k,v,r)=>{gravados.push({k,v,r})}}
  });
  vm.runInContext(fonte('app.js').replace(/boot\(\);\s*$/,''),ctx);
  const run = s=>vm.runInContext(s,ctx);
  await run('recuperarLayouts()');
  run('for(let i=0;i<20;i++){PROJ.cliente="Cliente "+i; salvarLayouts()}');
  await run('draftQueue');
  assert.equal(gravados.length,1);
  assert.equal(gravados[0].v.projeto.cliente,'Cliente 19');
  assert.equal(gravados[0].r,0);
  run('PROJ.cliente="Não misturar"; salvarLayouts(); SESSAO={papel:"admin",usuario:"b"}; PROJ=projVazio()');
  await run('draftQueue');
  assert.ok(gravados.every(x=>x.k==='v1:a' && x.v.projeto.cliente !== ''));
});

test('login de outra conta na mesma janela liga o rascunho do segundo perfil',async()=>{
  const ctx=vm.createContext({
    STORE:{getUser:()=>({papel:'admin',usuario:'a'}),on(){},onSync(){},onConflict(){}},
    window:{addEventListener(){}},document:{documentElement:{dataset:{sistema:'layout'}},querySelector:()=>null},
    location:{},console,setTimeout,clearTimeout,
    LAYOUT_DRAFTS:{read:async key=>({version:1,producao:{setores:[]},projeto:{imagens:[],cliente:key}})}
  });
  vm.runInContext(fonte('app.js').replace(/boot\(\);\s*$/,''),ctx);
  const run = s=>vm.runInContext(s,ctx);
  await run('recuperarLayouts()');
  assert.equal(run('PROJ.cliente'),'v1:a');
  await run("renderApp=()=>{};servicosDeSessaoLigados=true;zerarEstadoDeTela();SESSAO={usuario:'b',papel:'admin'};ligarServicosDeSessao()");
  assert.equal(run('PROJ.cliente'),'v1:b');
});
