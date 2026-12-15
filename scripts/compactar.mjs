// Executado somente sobre a pasta pública preparada pelo workflow.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {Script} from 'node:vm';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const dir=resolve('dist');
const ler=nome=>readFileSync(join(dir,nome),'utf8');
const paginas=['index.html','layout.html'].filter(x=>existsSync(join(dir,x)));
const recursos=new Set();
for(const pagina of paginas){
 for(const [,url] of ler(pagina).matchAll(/(?:src|href)="((?:\.\/)?[\w./-]+\.(?:css|js))(?:\?[^"]+)?"/g)){
  if(url.includes('..')||url.startsWith('/'))throw Error(url);
  recursos.add(url.replace(/^\.\//,''));
 }
}
if(!recursos.has('app.js'))throw Error('Entrada não encontrada');
let antes=0,depois=0;
for(const nome of recursos){
 const entrada=ler(nome);
 const saida=execFileSync('esbuild',['--minify-syntax','--minify-whitespace','--legal-comments=inline','--target=esnext','--charset=utf8','--loader='+nome.split('.').pop()],{input:entrada,encoding:'utf8',maxBuffer:8*1024*1024});
 if(nome.endsWith('.js'))new Script(saida,{filename:nome});
 const a=gzipSync(entrada).length,b=gzipSync(saida).length;
 antes+=a;depois+=Math.min(a,b);
 if(b<a)writeFileSync(join(dir,nome),saida);
}
// O instalador pode reutilizar uma resposta HTTP somente com o conteúdo esperado.
const sw=ler('sw.js'),marca='const INTEGRIDADE = {};';
const arquivos=[...sw.match(/const SHELL\s*=\s*\[([\s\S]+?)\];/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1]);
const hashes={};
for(const url of arquivos){
 const nome=url==='./'?'index.html':url.replace(/^\.\//,'').split('?')[0];
 if(!nome||nome==='sw.js')throw Error('Recurso inválido: '+url);
 if(nome.includes('..')||nome.startsWith('/')||nome.includes(':'))throw Error(url);
 hashes[url]='sha256-'+createHash('sha256').update(readFileSync(join(dir,nome))).digest('base64');
}
if(!sw.includes(marca)||!Object.keys(hashes).length)throw Error('Instalador incompatível');
writeFileSync(join(dir,'sw.js'),sw.replace(marca,'const INTEGRIDADE = '+JSON.stringify(hashes)+';'));
console.log('JS e CSS de entrada em gzip (bytes)',antes,'→',depois,'| recursos verificados',Object.keys(hashes).length);
