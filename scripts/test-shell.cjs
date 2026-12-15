const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const read=f=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',f),'utf8');
const src=read('sw.js');
const shell=JSON.parse(JSON.stringify(vm.runInNewContext(src.match(/const SHELL = (\[[\s\S]+?\]);/)[1])));
test('Brief e Layout guardam uma cópia por caminho e a versão pedida da prancha',()=>{
 const nomes=shell.map(x=>new URL(x,'https://teste/brief/').pathname);
 assert.equal(nomes.length,new Set(nomes).size);
 for (const doc of ['index.html','layout.html']){
  for(const [,x] of read(doc).matchAll(/(?:href|src)="([^"]+\.(?:js|css)(?:\?[^"]+)?)"/g))assert.ok(shell.includes(x)||shell.includes('./'+x),x);
 }
 assert.ok(shell.includes(read('app.js').match(/carregarScript\('(prancha\.js[^']+)'/)[1]));
 for(const x of ['pdf.js','libs/jspdf.umd.min.js','libs/pdf-assets.js','libs/zip.js','layout.html'])assert.ok(shell.includes(x));
});
test('ativação remove somente a versão anterior do Brief',async()=>{
 const ouvintes={},removidos=[];let fim;
 const self={location:new URL('https://teste/brief/sw.js'),clients:{claim(){}},addEventListener:(k,v)=>ouvintes[k]=v};
 vm.runInNewContext(src,{self,URL,caches:{keys:async()=>['brief-shell-v62','dre-shell-v151','compras-shell-v34','pops-shell-v30-google','outro'],delete:k=>removidos.push(k)}});
 ouvintes.activate({waitUntil:p=>fim=p});await fim;
 assert.deepEqual(removidos,['brief-shell-v62']);
 for (const url of ['https://teste/dre/app.js','https://teste.supabase.co/f','https://fonts.googleapis.com/a']){
  ouvintes.fetch({request:{url,method:'GET'},respondWith:()=>assert.fail(url)});
 }
});
