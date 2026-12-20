
/* GEAP 1.9.8 — optimisation locale et commune des photos (éditeur + PWA). */
const GEAPImageImport=(()=>{
 'use strict';
 const LIMIT=1024*1024,GIF_LIMIT=2*1024*1024,MAX_DIMENSION=1600,MAX_INPUT=40*1024*1024;
 const allowed=['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif'];
 const mimeOf=file=>{const ext=String(file.name||'').split('.').pop().toLowerCase();return file.type==='image/jpg'?'image/jpeg':file.type||({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',heic:'image/heic',heif:'image/heif'})[ext]||'';};
 const dataURL=blob=>new Promise((resolve,reject)=>{const rd=new FileReader();rd.onload=()=>resolve(String(rd.result));rd.onerror=()=>reject(new Error('Impossible de lire l’image.'));rd.readAsDataURL(blob);});
 async function decode(file){const url=URL.createObjectURL(file);try{const img=new Image();img.decoding='async';img.src=url;await new Promise((resolve,reject)=>{if(img.complete&&img.naturalWidth)return resolve();img.onload=resolve;img.onerror=()=>reject(new Error('Le navigateur ne sait pas lire cette photo'+(/hei[cf]$/i.test(file.name)?' HEIC/HEIF. Convertissez-la en JPEG sur le téléphone.':'.')));});if(!img.naturalWidth||!img.naturalHeight)throw new Error('Image vide ou illisible.');return img;}finally{URL.revokeObjectURL(url);}}
 async function optimise(file,{maxBytes=LIMIT,maxDimension=MAX_DIMENSION}={}){
  if(!(file instanceof Blob))throw new Error('Aucune image fournie.');
  const mime=mimeOf(file);
  if(!allowed.includes(mime))throw new Error('Format non pris en charge : JPG, PNG, WebP, GIF ou HEIC si le navigateur le permet.');
  if(file.size>MAX_INPUT)throw new Error('Photo source trop volumineuse (40 Mo maximum).');
  // GIF animé : ne pas perdre les images d’animation en passant par un canvas.
  if(mime==='image/gif'){
   if(file.size>GIF_LIMIT)throw new Error('GIF animé supérieur à 2 Mo : réduisez-le avant importation pour conserver son animation.');
   return {dataUrl:await dataURL(file),bytes:file.size,changed:false,mime};
  }
  const img=await decode(file),width=img.naturalWidth,height=img.naturalHeight;
  if(width*height>85000000)throw new Error('Photo trop grande pour être traitée sur cet appareil.');
  if(file.size<=maxBytes&&Math.max(width,height)<=maxDimension&&mime!=='image/heic'&&mime!=='image/heif')
   return {dataUrl:await dataURL(file),bytes:file.size,changed:false,mime,width,height};
  const canvas=document.createElement('canvas');const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw new Error('Compression des photos indisponible dans ce navigateur.');
  let scale=Math.min(1,maxDimension/Math.max(width,height));
  for(let attempt=0;attempt<14;attempt++){
   canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
   ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
   let alpha=false;
   if(['image/png','image/webp'].includes(mime)){
    const a=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    for(let i=3;i<a.length;i+=4)if(a[i]!==255){alpha=true;break;}
   }
   const output=alpha?'image/png':'image/jpeg';
   // On commence à 85 % pour le JPEG, puis on baisse la qualité et les dimensions si nécessaire.
   const qualities=output==='image/jpeg'?[.85,.77,.65,.52]:[undefined];
   for(const q of qualities){
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Impossible de compresser cette photo.')),output,q));
    if(blob.size<=maxBytes&&blob.type===output){
     return {dataUrl:await dataURL(blob),bytes:blob.size,changed:true,mime:output,width:canvas.width,height:canvas.height};
    }
   }
   scale*=.79;
   if(Math.min(width*scale,height*scale)<100)break;
  }
  throw new Error('Impossible de réduire la photo sous 1 Mo en conservant un format utilisable.');
 }
 return {optimise,LIMIT,MAX_DIMENSION};
})();
/* GEAP — sous-ensemble DAX pour colonnes calculées. Parseur et interpréteur sans eval. */
(function(g,f){g.GEAPFormulaCore=f;})(typeof window!=='undefined'?window:globalThis,function(C){
'use strict';
const MAX_SOURCE=20000,MAX_NODES=3000,MAX_DEPTH=64,MAX_STEPS=300000;
const specs={IF:[3,3],AND:[2,2],OR:[2,2],NOT:[1,1],TRUE:[0,0],FALSE:[0,0],BLANK:[0,0],ISBLANK:[1,1],COALESCE:[2,30],DIVIDE:[2,3],ABS:[1,1],ROUND:[2,2],CONTAINSSTRING:[2,2],RELATED:[1,1],RELATEDTABLE:[1,1],SUM:[1,1],AVERAGE:[1,1],MIN:[1,2],MAX:[1,2],DISTINCTCOUNT:[1,1],COUNTROWS:[1,1],SUMX:[2,2],AVERAGEX:[2,2],MINX:[2,2],MAXX:[2,2],FILTER:[2,2],CONCATENATEX:[2,3],GEAP_FIRST:[2,2],GEAP_VALUES:[2,2],GEAP_DISTINCTCOUNT:[2,2],GEAP_DISTANCE:[2,2],GEAP_TEXTJOIN:[4,100]};
const numeric=t=>['decimal','integer','duration','blank'].includes(t),norm=s=>String(s).toLocaleLowerCase('fr'),blank=v=>v===null||v===undefined;
function fail(message,node){const e=new Error(message);if(node?.pos!==undefined)e.position=node.pos;throw e;}
function tokenize(source){if(typeof source!=='string'||source.length>MAX_SOURCE)fail('Formule vide ou trop longue (20 000 caractères maximum).');let i=0,out=[];
 const push=(k,v,pos)=>{out.push({k,v,pos});if(out.length>MAX_NODES)fail('Formule trop longue.');};
 while(i<source.length){const start=i,c=source[i];if(/\s/.test(c)){i++;continue;}if(source.slice(i,i+2)==='//'||source.slice(i,i+2)==='--'){while(i<source.length&&source[i]!=='\n')i++;continue;}if(source.slice(i,i+2)==='/*'){const end=source.indexOf('*/',i+2);if(end<0)fail('Commentaire non terminé.',{pos:i});i=end+2;continue;}
 if(c==='"'||c==="'"||c==='['){const end=c==='['?']':c;let value='',closed=false;i++;while(i<source.length){if(source[i]===end){if(source[i+1]===end){value+=end;i+=2;continue;}i++;closed=true;break;}value+=source[i++];}if(!closed)fail('Texte ou référence non terminé.',{pos:start});push(c==='"'?'literal':c==='['?'column':'identifier',value,start);if(c==="'")out.at(-1).quoted=true;continue;}
 const number=source.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);if(number){const v=Number(number[0]);if(!Number.isFinite(v))fail('Nombre non fini.',{pos:start});push('literal',v,start);i+=number[0].length;continue;}
 const id=source.slice(i).match(/^[\p{L}_][\p{L}\p{N}_]*/u);if(id){push('identifier',id[0],start);i+=id[0].length;continue;}
 const op=['&&','||','<>','<=','>=','=='].find(x=>source.startsWith(x,i))||c;if('+-*/^&=<>(),;'.includes(c)){push('operator',op,start);i+=op.length;continue;}fail('Caractère inattendu : '+c,{pos:start});
 }out.push({k:'end',v:'',pos:i});return out;
}
function parse(source){const tokens=tokenize(source);let i=0,depth=0,count=0;const peek=()=>tokens[i],take=()=>tokens[i++],expect=v=>{if(peek().v!==v)fail('« '+v+' » attendu.',peek());take();};
 const precedence={'||':1,'&&':2,'=':3,'==':3,'<>':3,'<':3,'>':3,'<=':3,'>=':3,'&':4,'+':5,'-':5,'*':6,'/':6,'^':7};
 function expr(min=0){if(++depth>MAX_DEPTH)fail('Formule trop imbriquée.',peek());if(++count>MAX_NODES)fail('Formule trop complexe.',peek());const t=take();let n;
 if(t.k==='literal')n={k:'lit',v:t.v,pos:t.pos};else if(t.k==='column')n={k:'col',fieldName:t.v,pos:t.pos};else if(t.v==='('){n=expr();expect(')');}else if(['+','-'].includes(t.v))n={k:'un',op:t.v,a:expr(7),pos:t.pos};else if(t.k==='identifier'){
  const name=t.v.toUpperCase();if(peek().v==='('){take();const args=[];if(peek().v!==')')do{args.push(expr());if(![',',';'].includes(peek().v))break;take();}while(true);expect(')');n={k:'call',name,args,pos:t.pos};}
  else if(peek().k==='column')n={k:'col',tableName:t.v,fieldName:take().v,pos:t.pos};else if(!t.quoted&&['TRUE','FALSE'].includes(name))n={k:'lit',v:name==='TRUE',pos:t.pos};else n={k:'table',tableName:t.v,pos:t.pos};
 }else fail('Une valeur, une colonne ou une fonction est attendue.',t);
 while(peek().k==='operator'&&precedence[peek().v]!==undefined&&precedence[peek().v]>=min){const op=take(),p=precedence[op.v];n={k:'bin',op:op.v,a:n,b:expr(p+(op.v==='^'?0:1)),pos:op.pos};}depth--;return n;}
 if(peek().v==='=')take();const ast=expr();if(peek().k!=='end')fail('Élément inattendu : '+peek().v,peek());return ast;
}
function named(items,name,label,node){const matches=items.filter(x=>norm(x.name)===norm(name));if(matches.length!==1)fail(matches.length?'Nom ambigu : '+name+'.':' '+label+' introuvable : '+name+'.',node);return matches[0];}
function quoteTable(name){return "'"+String(name).replace(/'/g,"''")+"'";}
function quoteColumn(name){return '['+String(name).replace(/]/g,']]')+']';}
function tableFor(p,n){const t=n.tableId?C.table(p,n.tableId):named(p.tables,n.tableName,'Table',n);if(!t)fail('Table supprimée ou introuvable.',n);return t;}
function relationFor(p,from,to,kind,n){let rels=p.relations.filter(r=>C.relationTarget(r,from)===to);if(kind==='one')rels=rels.filter(r=>r.kind!=='match'&&r.childTableId===from);if(kind==='many')rels=rels.filter(r=>r.kind==='match'?r.sourceTableId===from:r.parentTableId===from);if(rels.length!==1)fail(rels.length?'Plusieurs relations possibles vers cette table : vérifiez le modèle à l’étape Relations.':'Relation compatible absente : définissez-la à l’étape Relations.',n);if(n.relationId&&rels[0].id!==n.relationId)fail('Relation supprimée ou devenue incompatible.',n);return rels[0];}
const caches=new WeakMap();
function inspect(p,t,f,chain=new Set()){
 let cache=caches.get(p);if(!cache)caches.set(p,cache=new WeakMap());const found=cache.get(f);if(found&&found.compute===f.compute)return found;
 if(chain.has(f.id))fail('Calcul circulaire : '+t.name+'.'+f.name+'.');chain=new Set(chain);chain.add(f.id);
 const ast=f.compute.ast?C.clone(f.compute.ast):parse(f.compute.source||''),deps=new Map(),relations=new Set();let nodes=0;
 const add=(ti,fi)=>deps.set(ti+'\0'+fi,[ti,fi]);
 const relDeps=r=>{relations.add(r.id);if(r.kind==='match'){add(r.sourceTableId,r.sourceFieldId);add(r.targetTableId,r.targetFieldId);}else{add(r.childTableId,r.childFieldId);add(r.parentTableId,C.pk(C.table(p,r.parentTableId)).id);}};
 function fieldType(tt,ff){if(ff.type==='computed'&&ff.format?.kind==='time')return 'time';if(ff.type==='computed'&&ff.format?.kind==='duration')return 'duration';if(ff.type==='computed'&&ff.compute?.kind==='formula')return inspect(p,tt,ff,chain).type;return C.resultType?C.resultType(p,tt,ff):ff.type;}
 function ref(n,env,allowOutside=false){const tt=n.tableId?tableFor(p,n):n.tableName?named(p.tables,n.tableName,'Table',n):C.table(p,env.current);const ff=n.fieldId?C.field(tt,n.fieldId):named(C.dataFields(tt),n.fieldName,'Colonne',n);if(!ff)fail('Colonne supprimée ou introuvable.',n);n.tableId=tt.id;n.fieldId=ff.id;delete n.tableName;delete n.fieldName;add(tt.id,ff.id);if(!allowOutside&&!env.rows.has(tt.id))fail('La colonne '+tt.name+'.'+ff.name+' nécessite RELATED ou un agrégat.',n);return fieldType(tt,ff);}
 const requireScalar=(type,n)=>{if(typeof type!=='string')fail('Une valeur scalaire est attendue.',n);return type;};
 const num=(type,n)=>{if(!numeric(type))fail('Une valeur numérique est attendue.',n);};
 function walk(n,env,depth=0){if(!n||typeof n!=='object'||++nodes>MAX_NODES||depth>MAX_DEPTH)fail('Structure de formule invalide ou trop complexe.');const w=a=>walk(a,env,depth+1);
 if(n.k==='lit'){if(n.v===null)return 'blank';if(typeof n.v==='number'&&Number.isFinite(n.v))return 'decimal';if(typeof n.v==='string')return 'text';if(typeof n.v==='boolean')return 'boolean';fail('Constante invalide.',n);}
 if(n.k==='col')return ref(n,env);if(n.k==='table'){const tt=tableFor(p,n);n.tableId=tt.id;delete n.tableName;return {tableId:tt.id};}
 if(n.k==='un'){if(!['+','-'].includes(n.op))fail('Opérateur inconnu.',n);num(w(n.a),n);return 'decimal';}
 if(n.k==='bin'){const a=requireScalar(w(n.a),n),b=requireScalar(w(n.b),n);if(['+','-','*','/','^'].includes(n.op)){num(a,n.a);num(b,n.b);return 'decimal';}if(n.op==='&')return 'text';if(['=','==','<>','<','>','<=','>=','&&','||'].includes(n.op))return 'boolean';fail('Opérateur inconnu.',n);}
 if(n.k!=='call'||!Object.hasOwn(specs,n.name)||!Array.isArray(n.args))fail('Fonction inconnue : '+(n.name||'?')+'.',n);
 const name=n.name,args=n.args,[min,max]=specs[name];if(args.length<min||args.length>max)fail(name+' : '+(min===max?min:min+' à '+max)+' argument(s) attendu(s).',n);
 const col=(a,out=false)=>{if(a?.k!=='col')fail(name+' attend une référence de colonne.',a||n);return ref(a,env,out);};
 const literal=(a)=>{if(a?.k!=='lit'||typeof a.v!=='string')fail(name+' attend un nom entre guillemets.',a||n);return a.v;};
 if(name==='RELATED'){const type=col(args[0],true),r=relationFor(p,env.current,args[0].tableId,'one',n);n.relationId=r.id;relDeps(r);return type;}
 if(name==='RELATEDTABLE'){if(args[0].k!=='table')fail('RELATEDTABLE attend une table.',n);const tt=w(args[0]),r=relationFor(p,env.current,tt.tableId,'many',n);n.relationId=r.id;relDeps(r);return tt;}
 if(name.startsWith('GEAP_')&&['GEAP_FIRST','GEAP_VALUES','GEAP_DISTINCTCOUNT'].includes(name)){
  let r=n.relationId?p.relations.find(r=>r.id===n.relationId):named(p.relations,literal(args[0]),'Relation',n);if(!r)fail('Relation supprimée.',n);const dest=C.relationTarget(r,env.current);if(!dest)fail('Relation inaccessible depuis cette ligne.',n);n.relationId=r.id;args[0]={k:'lit',v:r.name};relDeps(r);const ft=col(args[1],true);if(args[1].tableId!==dest)fail('La colonne ne correspond pas à la table liée.',n);return name==='GEAP_FIRST'?ft:name==='GEAP_VALUES'?'array':'integer';
 }
 if(['SUM','AVERAGE','DISTINCTCOUNT'].includes(name)||(['MIN','MAX'].includes(name)&&args.length===1)){const type=col(args[0],true);if(name!=='DISTINCTCOUNT')num(type,n);return name==='DISTINCTCOUNT'?'integer':'decimal';}
 if(['SUMX','AVERAGEX','MINX','MAXX','FILTER','CONCATENATEX'].includes(name)){const table=w(args[0]);if(!table?.tableId)fail(name+' attend une table en premier argument.',n);const inner={current:table.tableId,rows:new Set([...env.rows,table.tableId])},type=walk(args[1],inner,depth+1);requireScalar(type,n);if(name==='FILTER'){if(type!=='boolean')fail('FILTER attend une condition booléenne.',n);return table;}if(name==='CONCATENATEX'){if(args[2])requireScalar(w(args[2]),n);return 'text';}num(type,n);return 'decimal';}
 if(name==='COUNTROWS'){if(!w(args[0])?.tableId)fail('COUNTROWS attend une table.',n);return 'integer';}
 if(name==='IF'){if(w(args[0])!=='boolean')fail('IF attend une condition booléenne.',n);const a=requireScalar(w(args[1]),n),b=requireScalar(w(args[2]),n);if(a==='blank')return b;if(b==='blank')return a;if(a===b)return a;if(numeric(a)&&numeric(b))return 'decimal';fail('Les deux résultats de IF doivent avoir des types compatibles.',n);}
 if(name==='GEAP_DISTANCE'){for(const a of args)if(w(a)!=='location')fail('Deux positions GPS sont requises.',n);return 'decimal';}
 if(name==='GEAP_TEXTJOIN'){for(const a of args)requireScalar(w(a),a);return 'text';}
 const types=args.map(a=>requireScalar(w(a),a));if(['TRUE','FALSE','ISBLANK','AND','OR','NOT','CONTAINSSTRING'].includes(name))return 'boolean';if(name==='BLANK')return 'blank';if(name==='COALESCE'){const non=types.filter(x=>x!=='blank');if(non.every(x=>numeric(x)))return 'decimal';if(non.some(x=>x!==non[0]))fail('COALESCE : types incompatibles.',n);return non[0]||'blank';}
 for(let i=0;i<types.length;i++)num(types[i],args[i]);return 'decimal';
 }
 const type=walk(ast,{current:t.id,rows:new Set([t.id])});if(typeof type!=='string'||type==='blank') {if(type!=='blank')fail('Une colonne calculée doit retourner une valeur, pas une table.');}
 const result={ast,type:type==='blank'?'text':type,deps:[...deps.values()],relations:[...relations],compute:f.compute};cache.set(f,result);return result;
}
function compile(p,t,source,fieldId){const compute={kind:'formula',source,ast:parse(source)},f={id:fieldId||'__draft_formula__',type:'computed',name:'Formule',compute};const result=inspect(p,t,f);return {...compute,ast:result.ast};}
function print(ast,p,pretty=false,level=0){const indent=n=>'    '.repeat(n),q=v=>typeof v==='string'?'\"'+v.replace(/\"/g,'\"\"')+'\"':JSON.stringify(v);
 const pr=(n,l=level)=>print(n,p,pretty,l);
 if(ast.k==='lit')return ast.v===null?'BLANK()':typeof ast.v==='boolean'?(ast.v?'TRUE()':'FALSE()'):q(ast.v);
 if(ast.k==='col'){const t=ast.tableId?C.table(p,ast.tableId):null,f=t&&C.field(t,ast.fieldId);return (t?quoteTable(t.name):ast.tableName?quoteTable(ast.tableName):'')+quoteColumn(f?.name||ast.fieldName||'?');}
 if(ast.k==='table')return quoteTable((ast.tableId?C.table(p,ast.tableId)?.name:ast.tableName)||'?');
 if(ast.k==='un')return ast.op+pr(ast.a);if(ast.k==='bin')return '('+pr(ast.a)+' '+ast.op+' '+pr(ast.b)+')';
 const args=ast.args.map((a,i)=>{if(i===0&&ast.relationId&&ast.name.startsWith('GEAP_'))return q(p.relations.find(r=>r.id===ast.relationId)?.name||a.v);return pr(a,level+1);});if(!args.length)return ast.name+'()';if(pretty&&args.length===1&&!args[0].includes('\n'))return ast.name+'('+args[0]+')';return pretty?ast.name+'(\n'+args.map(a=>indent(level+1)+a).join(',\n')+'\n'+indent(level)+')':ast.name+'('+args.join(', ')+')';
}
function evaluate(p,t,f,row){const ast=inspect(p,t,f).ast;let steps=0;const num=v=>blank(v)?0:Number(v),text=v=>blank(v)?'':typeof v==='boolean'?(v?'TRUE':'FALSE'):String(v),truth=v=>!!v;
 function run(n,env){if(++steps>MAX_STEPS)fail('Limite de calcul dépassée : réduisez les itérations.');const ev=a=>run(a,env),colValue=a=>env.rows.get(a.tableId)?.[a.fieldId]??null;
 const rows=arg=>{const v=ev(arg);if(!v?.tableId||!Array.isArray(v.rows))fail('Table attendue.');return v;};
 const numbers=values=>values.filter(v=>!blank(v)).map(Number).filter(Number.isFinite);
 const aggregate=(name,values)=>{const a=numbers(values);if(!a.length)return null;if(name==='SUM'||name==='SUMX')return a.reduce((x,y)=>x+y,0);if(name==='AVERAGE'||name==='AVERAGEX')return a.reduce((x,y)=>x+y,0)/a.length;if(name==='MIN'||name==='MINX')return Math.min(...a);return Math.max(...a);};
 const relationRows=()=>{const r=p.relations.find(r=>r.id===n.relationId);return C.relationRows(p,r,env.current,env.rows.get(env.current));};
 if(n.k==='lit')return n.v;if(n.k==='col')return colValue(n);if(n.k==='table')return {tableId:n.tableId,rows:C.table(p,n.tableId).rows};if(n.k==='un')return n.op==='-'?-num(ev(n.a)):num(ev(n.a));
 if(n.k==='bin'){const a=ev(n.a);if(n.op==='&&')return truth(a)&&truth(ev(n.b));if(n.op==='||')return truth(a)||truth(ev(n.b));const b=ev(n.b);switch(n.op){case '+':return blank(a)&&blank(b)?null:num(a)+num(b);case '-':return blank(a)&&blank(b)?null:num(a)-num(b);case '*':return blank(a)||blank(b)?null:num(a)*num(b);case '/':if(blank(a))return null;if(num(b)===0)fail('Division par zéro : utilisez DIVIDE.');return num(a)/num(b);case '^':return num(a)**num(b);case '&':return text(a)+text(b);case '=':return equal(a,b,false);case '==':return equal(a,b,true);case '<>':return !equal(a,b,false);case '>':return compare(a,b)>0;case '<':return compare(a,b)<0;case '>=':return compare(a,b)>=0;case '<=':return compare(a,b)<=0;}}
 const name=n.name,a=n.args;
 if(name==='IF')return ev(a[0])?ev(a[1]):ev(a[2]);if(name==='COALESCE'){for(const x of a){const v=ev(x);if(!blank(v))return v;}return null;}if(name==='AND')return truth(ev(a[0]))&&truth(ev(a[1]));if(name==='OR')return truth(ev(a[0]))||truth(ev(a[1]));if(name==='NOT')return !truth(ev(a[0]));if(name==='TRUE')return true;if(name==='FALSE')return false;if(name==='BLANK')return null;if(name==='ISBLANK')return blank(ev(a[0]));
 if(name==='DIVIDE'){const b=num(ev(a[1]));return b===0?(a[2]?ev(a[2]):null):num(ev(a[0]))/b;}if(name==='ABS')return Math.abs(num(ev(a[0])));if(name==='ROUND'){const places=num(ev(a[1]));if(!Number.isInteger(places)||Math.abs(places)>12)fail('ROUND : décimales entières entre -12 et 12.');const scale=10**places,v=num(ev(a[0]));return Math.sign(v)*Math.round((Math.abs(v)+Number.EPSILON)*scale)/scale;}
 if(name==='CONTAINSSTRING'){const pattern=text(ev(a[1]));let rx='';for(let i=0;i<pattern.length;i++){let c=pattern[i];if(c==='~'&&i+1<pattern.length)c=pattern[++i];else if(c==='*'){rx+='[\\s\\S]*';continue;}else if(c==='?'){rx+='[\\s\\S]';continue;}rx+=c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}return new RegExp(rx,'iu').test(text(ev(a[0])));}
 if(name==='RELATED'){const matches=relationRows();if(matches.length>1)fail('RELATED requiert une valeur unique.');return matches[0]?.[a[0].fieldId]??null;}
 if(name==='RELATEDTABLE')return {tableId:C.relationTarget(p.relations.find(r=>r.id===n.relationId),env.current),rows:relationRows()};
 if(['GEAP_FIRST','GEAP_VALUES','GEAP_DISTINCTCOUNT'].includes(name)){const values=relationRows().map(row=>row[a[1].fieldId]).filter(v=>!C.empty(v));if(name==='GEAP_FIRST')return values.length?C.clone(values[0]):null;if(name==='GEAP_VALUES')return C.clone(values);return new Set(values.map(v=>JSON.stringify(v))).size;}
 if(['SUM','AVERAGE','DISTINCTCOUNT'].includes(name)||(['MIN','MAX'].includes(name)&&a.length===1)){const values=C.table(p,a[0].tableId).rows.map(row=>row[a[0].fieldId]);return name==='DISTINCTCOUNT'?(values.length?new Set(values.map(v=>blank(v)?'__blank':JSON.stringify(v))).size:null):aggregate(name,values);}
 if(name==='COUNTROWS'){const table=rows(a[0]);return table.rows.length||null;}
 if(['SUMX','AVERAGEX','MINX','MAXX','FILTER','CONCATENATEX'].includes(name)){const table=rows(a[0]),values=[],selected=[];for(const row of table.rows){const inner={current:table.tableId,rows:new Map(env.rows).set(table.tableId,row)},v=run(a[1],inner);if(name==='FILTER'){if(v)selected.push(row);}else values.push(v);}if(name==='FILTER')return {...table,rows:selected};if(name==='CONCATENATEX')return values.map(text).join(a[2]?text(ev(a[2])):'');return aggregate(name,values);}
 if(name==='MIN'||name==='MAX'){const x=num(ev(a[0])),y=num(ev(a[1]));return name==='MIN'?Math.min(x,y):Math.max(x,y);}
 if(name==='GEAP_DISTANCE')return C.distance(ev(a[0]),ev(a[1]));
 if(name==='GEAP_TEXTJOIN'){const values=a.slice(3).map(x=>{const v=ev(x);if(C.empty(v))return '';return x.k==='col'?C.display(p,C.table(p,x.tableId),C.field(C.table(p,x.tableId),x.fieldId),v):text(v);}).filter(Boolean);return text(ev(a[1]))+values.join(text(ev(a[0])))+text(ev(a[2]));}
 fail('Fonction non implémentée : '+name);
 }
 const value=run(ast,{current:t.id,rows:new Map([[t.id,row]])});if(typeof value==='number'&&!Number.isFinite(value))fail('Le calcul produit un nombre non fini.');return value;
}
function equal(a,b,strict){if(strict&&(blank(a)||blank(b)))return blank(a)&&blank(b);if(!strict){if(blank(a))a=typeof b==='string'?'':typeof b==='boolean'?false:0;if(blank(b))b=typeof a==='string'?'':typeof a==='boolean'?false:0;}return typeof a==='string'&&typeof b==='string'?norm(a)===norm(b):a===b;}
function compare(a,b){if(blank(a))a=typeof b==='string'?'':0;if(blank(b))b=typeof a==='string'?'':0;if(typeof a==='string'&&typeof b==='string'){a=norm(a);b=norm(b);}return a>b?1:a<b?-1:0;}
function format(source,p){return print(parse(source),p||{tables:[],relations:[]},true);}
return {compile,inspect,evaluate,print,format,tokenize,specs,quoteTable,quoteColumn};
});

/* GEAP — types métier, calculs déclaratifs et sources de collections. */
(function(root,factory){root.GEAPAdvancedCore=factory;})(typeof window!=='undefined'?window:globalThis,function(C){
'use strict';
const NUMERIC=['integer','decimal','duration'];
const COLLECTIONS=['list','cards','table','grid','tiles','checklist','calendar','kanban','map'];
const ARRAY_TYPES=['array','multiselect','images','files'];
const FILE_TYPES=['application/pdf','text/plain','text/csv','application/json','application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','image/png','image/jpeg','image/webp','image/gif'];
const MAX_FILE=2*1024*1024,MAX_MEDIA=10;
const fail=m=>{throw new Error(m);},scalarType=f=>!!f&&!['array','image','images','files','location','multiselect'].includes(effectiveType(f));
const arrayValue=v=>Array.isArray(v)?v:typeof v==='string'&&v.trim().startsWith('[')?JSON.parse(v):typeof v==='string'?v.split(';'):[];
function location(v){if(C.empty(v))return null;let a=v;if(typeof a==='string'){const s=a.trim();if(!s)return null;if(s[0]==='{')a=JSON.parse(s);else{const parts=s.includes(';')?s.split(';'):s.split(',');if(parts.length!==2)fail('Localisation attendue : latitude, longitude.');a={lat:parts[0],lng:parts[1]};}}if(!a||Array.isArray(a)||typeof a!=='object')fail('Localisation invalide.');const num=x=>typeof x==='number'?x:Number(String(x).trim().replace(',','.'));if(C.empty(a.lat)||C.empty(a.lng))fail('Renseignez latitude et longitude.');const lat=num(a.lat),lng=num(a.lng);if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat< -90||lat>90||lng< -180||lng>180)fail('Latitude entre −90 et 90 ; longitude entre −180 et 180.');return {lat,lng};}
function safeFile(item){if(!item||typeof item!=='object'||typeof item.data!=='string')return null;const m=item.data.match(/^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/);if(!m||!FILE_TYPES.includes(m[1]))return null;const size=Math.floor(m[2].length*3/4)-(m[2].endsWith('==')?2:m[2].endsWith('=')?1:0);if(size>MAX_FILE||size<0)return null;return {name:String(item.name||'Document').replace(/[\u0000-\u001f]/g,'').slice(0,180),type:m[1],size,data:item.data};}
function imageItems(value){if(C.empty(value))return [];const items=Array.isArray(value)?value:[value];return items.map((item,i)=>typeof item==='string'?{src:item,name:'Photo '+(i+1)}:{src:item?.src,name:String(item?.name||'Photo '+(i+1)).slice(0,180)}).filter(item=>!!C.imageSource(item.src));}
function castAdvanced(f,v){const label='« '+f.name+' »';switch(f.type){
 case 'email':{const s=String(v).trim();if(!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s))fail(label+' attend une adresse de courriel.');return s;}
 case 'phone':{const s=String(v).trim();if(!/^\+?[\d\s().-]+$/.test(s)||s.replace(/\D/g,'').length<6||s.replace(/\D/g,'').length>20)fail(label+' attend un numéro de téléphone.');return s;}
 case 'richtext':return String(v);
 case 'datetime':{const s=String(v);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(s))fail(label+' attend une date et une heure.');C.cast({type:'date',name:f.name},s.slice(0,10));if(Number(s.slice(11,13))>23||Number(s.slice(14,16))>59||Number(s.slice(17,19)||0)>59)fail('Heure invalide.');const n=Date.parse(s);if(!Number.isFinite(n))fail('Date et heure invalides.');return new Date(n).toISOString();}
 case 'time':{const s=String(v);if(!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(s))fail(label+' attend une heure HH:MM.');return s;}
 case 'duration':{let n;if(/^\d+:[0-5]\d$/.test(String(v)))n=Number(String(v).split(':')[0])*60+Number(String(v).split(':')[1]);else n=Number(String(v).trim().replace(',','.'));if(!Number.isFinite(n)||n<0)fail(label+' attend une durée positive en minutes, ou HH:MM.');if(Number.isFinite(f.min)&&n<f.min||Number.isFinite(f.max)&&n>f.max)fail('Durée hors de la plage autorisée.');return n;}
 case 'location':return location(v);
 case 'multiselect':{const a=arrayValue(v);if(f.required&&!a.length)fail(label+' est obligatoire.');if(a.some(x=>x&&typeof x==='object'))fail('Choix multiples : valeurs simples attendues.');return [...new Set(a.filter(x=>!C.empty(x)).map(x=>String(x).trim()).filter(Boolean))];}
 case 'images':{const a=arrayValue(v);if(f.required&&!a.length)fail(label+' est obligatoire.');if(a.length>MAX_MEDIA)fail('Dix photos maximum par attribut.');const photos=imageItems(a);if(photos.length!==a.length)fail('Une photo est invalide : image intégrée ou URL HTTPS attendue.');for(const x of photos)if(C.safeImage(x.src)&&x.src.length>MAX_FILE*4/3+200)fail('Photo trop volumineuse : 2 Mo maximum.');return photos;}
 case 'files':{const a=arrayValue(v);if(f.required&&!a.length)fail(label+' est obligatoire.');if(a.length>MAX_MEDIA)fail('Dix pièces jointes maximum par attribut.');const files=a.map(safeFile);if(files.some(x=>!x))fail('Pièce jointe invalide : format documentaire autorisé et 2 Mo maximum.');return files;}
 default:fail('Type non pris en charge : '+f.type);
}}
function effectiveType(f){return !f?'':f.type==='computed'?(f.resultType||'text'):f.type;}
function resultType(p,t,f){return f.type==='computed'?C.Formula.inspect(p,t,f).type:f.type;}
function resolvedField(p,t,f){return f.type==='computed'?{...f,type:resultType(p,t,f),required:false,primary:false}:f;}
function formattedNumber(f,v){const format=f.format;if(!format)return undefined;if(format.kind==='time'&&NUMERIC.includes(effectiveType(f))){const total=Number(v);if(!Number.isFinite(total))return undefined;const minute=((Math.round(total)%1440)+1440)%1440;return String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');}if(format.kind==='duration'&&NUMERIC.includes(effectiveType(f))){const total=Number(v);if(!Number.isFinite(total))return undefined;const sign=total<0?'-':'',n=Math.abs(total),h=Math.floor(n/60),m=n%60;return sign+(h?h+' h'+(m?' ':''):'')+((m||!h)?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(m)+' min':'');}if(effectiveType(f)==='duration'||!NUMERIC.includes(effectiveType(f)))return undefined;const opts={minimumFractionDigits:format.decimals??(format.kind==='currency'?2:0),maximumFractionDigits:format.decimals??(format.kind==='currency'?2:4)};if(format.kind==='currency'){opts.style='currency';opts.currency=format.currency||'EUR';}if(format.kind==='percent')opts.style='percent';return new Intl.NumberFormat('fr-FR',opts).format(Number(v));}
function displayAdvanced(p,t,f,v){if(f.type==='computed'){const kind=effectiveType(f);if(kind==='array')return (Array.isArray(v)?v:[]).map(x=>typeof x==='object'?x.name||JSON.stringify(x):String(x)).join(' · ');return C.display(p,t,resolvedField(p,t,f),v);}const formatted=formattedNumber(f,v);if(formatted!==undefined)return formatted;
 switch(f.type){case 'email':case 'phone':case 'richtext':case 'time':return String(v);case 'datetime':return new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short'}).format(new Date(v));case 'duration':{const h=Math.floor(Number(v)/60),m=Number(v)%60;return (h?h+' h ':'')+(m||!h?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(m)+' min':'');}case 'location':{try{const q=location(v);return q?q.lat.toFixed(5)+', '+q.lng.toFixed(5):'—';}catch{return 'Coordonnées invalides';}}case 'multiselect':return (Array.isArray(v)?v:[]).join(' · ');case 'images':return imageItems(v).length+' photo(s)';case 'files':return (Array.isArray(v)?v:[]).map(x=>x.name).join(' · ');default:return undefined;}}
function dependencies(p,t,f){return f.compute?.kind==='formula'?C.Formula.inspect(p,t,f).deps:f.type==='array'?(f.compute?.sources||[]).map(id=>[t.id,id]):[];}
function calculationOrder(p){const all=new Map();for(const t of p.tables)for(const f of t.fields)if(C.computed(f))all.set(f.id,{t,f});const ordered=[],state=new Map();function visit(item){const mark=state.get(item.f.id);if(mark===2)return;if(mark===1)fail('Calcul circulaire : '+item.t.name+'.'+item.f.name+'.');state.set(item.f.id,1);for(const [tid,fid]of dependencies(p,item.t,item.f)){const sf=C.field(C.table(p,tid),fid);if(!sf)fail('Attribut de calcul introuvable dans '+item.f.name+'.');if(all.has(fid))visit(all.get(fid));}state.set(item.f.id,2);ordered.push(item);}for(const item of all.values())visit(item);return ordered;}
function distance(a,b){a=location(a);b=location(b);if(!a||!b)return null;const rad=n=>n*Math.PI/180,dlat=rad(b.lat-a.lat),dlon=rad(b.lng-a.lng),v=Math.sin(dlat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dlon/2)**2;return 6371.0088*2*Math.atan2(Math.sqrt(Math.min(1,v)),Math.sqrt(Math.max(0,1-v)));}
function calculate(p,t,f,row){const x=f.compute||{};if(x.kind==='formula')return C.Formula.evaluate(p,t,f,row);if(f.type==='array'&&x.kind==='makeArray')return (x.sources||[]).map(id=>row[id]).filter(v=>!C.empty(v)&&String(v).trim()!=='');fail('Formule absente pour '+f.name);}
function refreshAdvanced(p){for(const {t,f}of calculationOrder(p)){if(f.compute?.kind==='formula'){const v=C.Formula.inspect(p,t,f);if(f.type==='array'&&v.type!=='array')fail('Un tableau calculé doit retourner un tableau GEAP_VALUES.');}if(f.type==='computed')f.resultType=resultType(p,t,f);for(const row of t.rows)row[f.id]=calculate(p,t,f,row);}return p;}
function choiceValues(p,f,cfg={}){const source=cfg.tableId?cfg:f.choiceSource,table=source?C.table(p,source.tableId):null;const from=[...(f.choices||[]),...(table?table.rows.map(r=>r[source.fieldId]):[])];return [...new Set(from.filter(v=>!C.empty(v)).flatMap(v=>Array.isArray(v)?v:[v]).map(String))];}
function formValue(fd,f){if(f.type==='location'&&fd.has(f.id+'__lat')){const lat=fd.get(f.id+'__lat'),lng=fd.get(f.id+'__lng');return !lat&&!lng?'':{lat,lng};}if(f.type==='multiselect'&&fd.has(f.id+'__present'))return fd.getAll(f.id);const all=fd.getAll(f.id);return all.length?all.at(-1):undefined;}
function initialValue(f){return ['array','multiselect','images','files'].includes(f.type)?[]:f.type==='boolean'?false:f.type==='computed'?null:'';}
function localDateTime(v){if(C.empty(v))return '';const d=new Date(v);if(Number.isNaN(d.getTime()))return '';const pad=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes())+(d.getSeconds()||d.getMilliseconds()?':'+pad(d.getSeconds())+(d.getMilliseconds()?'.'+String(d.getMilliseconds()).padStart(3,'0'):''):'');}
function contactURL(type,v){if(C.empty(v))return '';try{v=castAdvanced({type,name:'Contact'},v);}catch{return '';}return type==='email'?'mailto:'+encodeURIComponent(v):type==='phone'?'tel:'+v.replace(/[^+\d]/g,''):'';}
function inlineMarkdown(text){const rx=/(\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^\s)]+)\))/g;let out='',last=0,m;while((m=rx.exec(text))){out+=C.esc(text.slice(last,m.index));out+=m[2]?'<strong>'+C.esc(m[2])+'</strong>':m[3]?'<em>'+C.esc(m[3])+'</em>':C.safeURL(m[5])?'<a href="'+C.esc(C.safeURL(m[5]))+'" target="_blank" rel="noopener noreferrer">'+C.esc(m[4])+'</a>':C.esc(m[0]);last=rx.lastIndex;}return out+C.esc(text.slice(last));}
function richHTML(value){let out='',list=false;for(const line of String(value||'').split(/\r?\n/)){const li=line.match(/^[-*] (.*)$/);if(li){if(!list){out+='<ul>';list=true;}out+='<li>'+inlineMarkdown(li[1])+'</li>';continue;}if(list){out+='</ul>';list=false;}const h=line.match(/^(#{1,3}) (.*)$/);out+=h?'<h'+(h[1].length+1)+'>'+inlineMarkdown(h[2])+'</h'+(h[1].length+1)+'>':line?'<p>'+inlineMarkdown(line)+'</p>':'';}return out+(list?'</ul>':'');}
const viewImageMode=c=>c.imageMode||'auto';
const viewSubtitleMode=c=>c.subtitleMode||'auto';
function collectionImages(t,row,c){const mode=viewImageMode(c);if(mode==='none')return [];if(mode==='fixed')return imageItems(c.imageSrc);const id=mode==='field'?c.imageFieldId:t.fields.find(f=>['image','images'].includes(effectiveType(f)))?.id;return imageItems(row?.[id]);}
function collectionSource(c={}){
 return ['table','relation','field'].includes(c.source)?c.source:'table';
}
function collectionRelations(p,s){
 if(!s?.tableId||!['detail','form'].includes(s.type))return [];
 return (p.relations||[]).filter(r=>!!C.table(p,C.relationTarget(r,s.tableId)));
}
function collectionRelationChoices(p,s){
 const from=C.table(p,s?.tableId);
 return collectionRelations(p,s).map(r=>{
  const to=C.table(p,C.relationTarget(r,s.tableId));
  const cardinality=r.kind==='match'?(r.multiple===false?'0 ou 1':'0 à N'):r.parentTableId===s.tableId?'1 à N':'N à 1';
  return [r.id,(from?.name||'Contexte')+' → '+to.name+' · '+r.name+' ('+cardinality+')'];
 });
}
function preferredCollectionRelation(p,s,c={}){
 const rels=collectionRelations(p,s),previous=collectionSource(c),target=collectionTable(p,s,c);
 if(previous==='relation'&&rels.some(r=>r.id===c.relationId))return c.relationId;
 const matching=rels.filter(r=>C.relationTarget(r,s.tableId)===target?.id);
 return (matching.find(r=>r.id===c.relationId)||matching[0]||rels[0])?.id||'';
}
// Les réglages de présentation référencent les champs de la table affichée.
function changeCollectionSource(p,s,c,key,value){
 const before=collectionTable(p,s,c)?.id,mode=collectionSource(c);
 if(key==='source'){
  if(!['table','relation','field'].includes(value))throw new Error('Source de collection inconnue.');
  if(value==='field'&&c.type==='collection')throw new Error('Une collection utilise une table ou une relation.');
  if(value==='relation'){
   const id=preferredCollectionRelation(p,s,c);
   if(!id)throw new Error('Aucune relation disponible depuis cet écran.');
   c.relationId=id;
  }else if(value==='table'){
   c.tableId=before||s.tableId||p.tables[0]?.id||'';
  }else{
   const t=C.table(p,s.tableId),types=c.type==='map'?['location']:['image','images'];
   c.fieldId=(t?.fields||[]).find(f=>types.includes(effectiveType(f)))?.id||'';
   if(!c.fieldId)throw new Error('Aucun attribut compatible sur la fiche.');
  }
  c.source=value;
 }else if(key==='relationId'){
  if(!collectionRelations(p,s).some(r=>r.id===value))throw new Error('Relation incompatible avec la fiche.');
  c.source='relation';c.relationId=value;
 }else if(key==='tableId'){
  if(!C.table(p,value))throw new Error('Table source introuvable.');
  c.source='table';c.tableId=value;
 }else throw new Error('Réglage de source inconnu.');
 if(c.source!=='relation')delete c.relationId;
 if(c.source!=='table')delete c.tableId;
 if(c.source!=='field')delete c.fieldId;
 const after=collectionTable(p,s,c)?.id;
 if(before!==after){
  for(const k of ['fields','titleFieldId','subtitleFieldId','imageFieldId','imageSrc','locationFieldId','dateFieldId','checkedFieldId','groupFieldId','filters','sort'])delete c[k];
  c.imageMode='auto';c.subtitleMode='auto';
 }
 if(c.targetScreenId&&!collectionTargets(p,s,c).some(x=>x.id===c.targetScreenId))delete c.targetScreenId;
 if(before!==after&&c.clickActionId){delete c.clickActionId;delete c.clickActionRelationId;}
 if(!c.targetScreenId&&!c.clickActionId)c.navigationDisabled=true;
 return c;
}
function collectionTable(p,s,c={}){
 const mode=collectionSource(c);
 if(mode==='field')return C.table(p,s.tableId);
 if(mode==='relation'){
  const rel=p.relations.find(r=>r.id===c.relationId);
  return rel?C.table(p,C.relationTarget(rel,s.tableId)):null;
 }
 return C.table(p,c.tableId||s.tableId);
}
function collectionTargets(p,s,c={}){
 const t=collectionTable(p,s,c);
 return !t||collectionSource(c)==='field'?[]:(p.screens||[]).filter(x=>x.tableId===t.id);
}
const COLLECTION_ACTION_PREFIX='__action__::',ROW_KEEP_ACTION='__keep_pending_action__',ROW_NEW_ACTION='__new_row_action__';
const ROW_SCREEN_LABELS={detail:'Fiche',form:'Formulaire',list:'Liste',cards:'Cartes',table:'Tableau',grid:'Grille',tiles:'Vignettes',checklist:'Liste de contrôle',calendar:'Calendrier',kanban:'Kanban',gallery:'Galerie',carousel:'Carrousel',map:'Carte géographique'};
function rowClickTargets(p,tableId){
 return !tableId?[]:(p.screens||[]).filter(s=>s.tableId===tableId&&Object.prototype.hasOwnProperty.call(ROW_SCREEN_LABELS,s.type));
}
function rowActionValue(id,relationId=''){return COLLECTION_ACTION_PREFIX+id+(relationId?'::'+relationId:'');}
function parseRowAction(value){
 if(typeof value!=='string'||!value.startsWith(COLLECTION_ACTION_PREFIX))return null;
 const [id,relationId='',...rest]=value.slice(COLLECTION_ACTION_PREFIX.length).split('::');
 return id&&!rest.length?{id,relationId}:null;
}
function rowActionRelations(p,tableId,action){
 if(!tableId||!action?.tableId||action.tableId===tableId)return [];
 return (p.relations||[]).filter(r=>C.relationTarget(r,tableId)===action.tableId);
}
// Une action reçoit la ligne cliquée. Une relation explicite permet de retrouver
// la ligne attendue par une action définie sur une autre table.
function rowActionContext(p,tableId,action,relationId=''){
 if(!tableId||!action||action.type!=='workflow')return {mode:'invalid'};
 if(relationId){
  const r=rowActionRelations(p,tableId,action).find(r=>r.id===relationId);
  return r?{mode:'relation',relation:r}:{mode:'invalid'};
 }
 if(!action.tableId||action.tableId===tableId)return {mode:'row'};
 if(action.draft)return {mode:'pending'};
 const probe={...action,tableId};
 const errors=C.Actions.validate(p,{onlyAction:probe});
 return errors.length?{mode:'pending'}:{mode:'row'};
}
function rowActionSelectionValid(p,tableId,action,relationId=''){
 return !!tableId&&!!action&&action.type==='workflow'&&(!relationId||rowActionContext(p,tableId,action,relationId).mode==='relation');
}
function rowActionAvailability(p,tableId){
 return (p.actions||[]).map(a=>({action:a,available:!!tableId&&C.Actions.canBind(a,tableId),canComplete:!!tableId&&a.type==='workflow'&&!!a.draft&&(!a.tableId||a.tableId===tableId),reason:a.draft?'À compléter':''}));
}
function rowClickState(p,tableId,current='',{actions=true,existingActionId='',extra=[]}={}){
 const screens=rowClickTargets(p,tableId);
 const actionChoices=actions&&tableId?(p.actions||[]).filter(a=>a.type==='workflow').flatMap(a=>{
  const rels=rowActionRelations(p,tableId,a),label='Exécuter une action · '+a.name+(a.draft?' · à compléter':'');
  if(rels.length)return rels.map(r=>[rowActionValue(a.id,r.id),label+' · via '+r.name]);
  const context=rowActionContext(p,tableId,a);
  return [[rowActionValue(a.id),label+(context.mode==='pending'&&!a.draft?' · contexte à adapter':'')]];
 }):[];
 const choices=[['','Aucune action'],...screens.map(s=>[s.id,'Ouvrir un écran · '+s.name+' · '+ROW_SCREEN_LABELS[s.type]]),...actionChoices,...extra,
  ...(actions&&tableId?[[ROW_NEW_ACTION,'Créer une action…']]:[])];
 // Une ancienne sélection sans relation peut être résolue si elle est unique.
 const parsed=parseRowAction(current);
 if(parsed&&!parsed.relationId&&!choices.some(([id])=>id===current)){
  const a=(p.actions||[]).find(x=>x.id===parsed.id),rels=rowActionRelations(p,tableId,a);
  if(rels.length===1)current=rowActionValue(a.id,rels[0].id);
 }
 if(choices.some(([id])=>id===current)){
  const a=parsed&&(p.actions||[]).find(x=>x.id===parsed.id),context=a?rowActionContext(p,tableId,a,parseRowAction(current)?.relationId||''):null;
  const warning=a?.draft?'Cette action doit être complétée dans Actions, étape 05.':context?.mode==='pending'?'Cette action attend une autre table. Ajoutez une relation ou adaptez sa table de départ dans Actions, étape 05.':'';
  return {choices,value:current,warning};
 }
 return {choices,value:'',warning:current?'La destination précédente n’est plus disponible. Choisissez un comportement.':''};
}
function collectionChoiceState(p,s,c={},current=collectionDestination(p,s,c)){
 const t=collectionTable(p,s,c);
 return rowClickState(p,t?.id,current,{actions:c.type==='collection',existingActionId:c.clickActionId||''});
}
function collectionChoices(p,s,c={}){return collectionChoiceState(p,s,c).choices;}
function collectionChoiceHelp(p,s,c={}){
 const t=collectionTable(p,s,c);
 if(!t)return 'Choisissez une table ou une relation source.';
 return 'Table des lignes : '+t.name+'.'+(c.type==='collection'?' Le clic transmet la ligne sélectionnée à l’action.':' Choisissez un écran de cette table.');
}
function collectionDestination(p,s,c={}){
 if(c.clickActionId)return rowActionValue(c.clickActionId,c.clickActionRelationId||'');
 if(c.navigationDisabled)return '';
 if(c.targetScreenId)return c.targetScreenId;
 return '';
}
function collectionNavigationTarget(p,s,c={}){
 const selected=collectionDestination(p,s,c);
 return selected?collectionTargets(p,s,c).find(x=>x.id===selected)||null:null;
}
function sourceRecords(p,c,s,row){if(collectionSource(c)==='field'){const t=C.table(p,s.tableId);return {table:t,rows:row?[row]:[],fieldId:c.fieldId};}if(collectionSource(c)==='relation'){const rel=p.relations.find(r=>r.id===c.relationId),t=rel?C.table(p,C.relationTarget(rel,s.tableId)):null;let rows=t?C.relationRows(p,rel,s.tableId,row):[];return {table:t,rows:filterRows(p,t,rows,c),relation:rel};}const t=C.table(p,c.tableId||s.tableId);return {table:t,rows:t?filterRows(p,t,t.rows,c):[]};}
function filterRows(p,t,rows,c){if(!t)return [];let out=rows.filter(row=>(c.filters||[]).every(f=>C.match(p,t,row,f)));if(c.sort?.fieldId){const dir=c.sort.direction==='desc'?-1:1;out=[...out].sort((a,b)=>{const aa=a[c.sort.fieldId],bb=b[c.sort.fieldId];return dir*(typeof aa==='number'&&typeof bb==='number'?aa-bb:String(aa??'').localeCompare(String(bb??''),'fr',{numeric:true}));});}if(c.limit)out=out.slice(0,c.limit);return out;}
function validTileURL(value){if(!value)return true;if(typeof value!=='string'||!value.includes('{z}')||!value.includes('{x}')||!value.includes('{y}'))return false;return C.safeURL(value.replace(/\{[zxy]\}/g,'0')).startsWith('https:');}
function viewErrors(p,t,c,label){const es=[],check=(ok,m)=>{if(!ok)es.push(label+' : '+m);},has=(id,types)=>!id||!!C.field(t,id)&&(!types||types.includes(effectiveType(C.field(t,id))));
 check(c.imageMode===undefined||['auto','field','fixed','none'].includes(c.imageMode),'mode photo invalide.');check(c.subtitleMode===undefined||['auto','field','none'].includes(c.subtitleMode),'mode de sous-titre invalide.');if(c.imageMode==='field')check(!!c.imageFieldId,'choisissez un attribut Image ou Photos multiples.');if(c.imageMode==='fixed'&&c.imageSrc)check(!!C.imageSource(c.imageSrc),'choisissez une image fixe valide.');if(c.subtitleMode==='field')check(!!c.subtitleFieldId,'choisissez un attribut de sous-titre.');
 for(const key of ['titleFieldId','subtitleFieldId','groupFieldId'])check(has(c[key]),'attribut de présentation absent.');check(has(c.imageFieldId,['image','images']),'attribut photo incompatible.');check(has(c.locationFieldId,['location']),'attribut GPS incompatible.');check(has(c.dateFieldId,['date','datetime']),'attribut de date incompatible.');check(has(c.checkedFieldId,['boolean']),'attribut de checklist incompatible.');check(validTileURL(c.tileUrl),'URL de fond cartographique invalide.');if(c.limit!==undefined)check(Number.isInteger(c.limit)&&c.limit>=1&&c.limit<=10000,'limite de collection invalide.');if(c.fields)check(Array.isArray(c.fields)&&c.fields.every(id=>has(id)),'colonnes de collection invalides.');for(const fl of c.filters||[])check(has(fl.fieldId)&&C.OPS.includes(fl.op),'filtre de collection invalide.');if(c.sort?.fieldId)check(has(c.sort.fieldId)&&['asc','desc'].includes(c.sort.direction),'tri de collection invalide.');return es;}
function validateAdvanced(p){const es=[],check=(ok,m)=>{if(!ok)es.push(m);};for(const t of p.tables||[])for(const f of t.fields||[]){if(f.choiceSource)check(!!C.field(C.table(p,f.choiceSource.tableId),f.choiceSource.fieldId),'Source de choix absente : '+f.name);if(f.choices)check(Array.isArray(f.choices)&&f.choices.every(x=>typeof x==='string'),'Liste de choix invalide.');if(f.format){const outputType=f.type==='computed'&&f.compute?.kind==='formula'?C.Formula.inspect(p,t,f).type:effectiveType(f),formatKinds=f.type==='computed'?['number','currency','percent','duration','time']:['number','currency','percent'];check((NUMERIC.includes(outputType)||(f.type==='computed'&&outputType==='time'))&&formatKinds.includes(f.format.kind),'Format numérique incompatible : '+f.name);check(f.format.decimals===undefined||Number.isInteger(f.format.decimals)&&f.format.decimals>=0&&f.format.decimals<=6,'Nombre de décimales invalide.');if(f.format.kind==='currency')check(/^[A-Z]{3}$/.test(f.format.currency||'EUR'),'Devise invalide.');}
 if(['computed','array'].includes(f.type)&&f.compute?.kind==='formula'){try{const v=C.Formula.inspect(p,t,f);check(f.type!=='array'||v.type==='array','Type de résultat incompatible : '+f.name);}catch(e){es.push(f.name+' : '+e.message);}continue;}
 if(f.type==='computed')check(false,'Une colonne calculée doit utiliser une formule : '+f.name);
 }

 try{calculationOrder(p);}catch(e){es.push(e.message);}
 for(const s of p.screens||[]){const t=C.table(p,s.tableId);if(COLLECTIONS.includes(s.type))es.push(...viewErrors(p,t,s.view||{},s.name));for(const c of s.components||[]){if(c.visibleWhen)check(!!C.field(t,c.visibleWhen.fieldId)&&C.OPS.includes(c.visibleWhen.op),'Condition d’affichage invalide dans '+s.name);
 if(['collection','map','gallery','carousel'].includes(c.type)){const mode=collectionSource(c),cfg={...c,source:mode};let dt=t;if(mode==='field'){const f=C.field(t,c.fieldId);check(!!f&&(c.type==='map'?effectiveType(f)==='location':['image','images'].includes(effectiveType(f))),'Source de composant incompatible dans '+s.name);}else{if(mode==='relation')check(['detail','home','form'].includes(s.type)&&!!t&&!!p.relations.find(r=>r.id===c.relationId&&C.relationTarget(r,s.tableId)&&(s.type!=='home'||(r.kind==='match'?r.sourceTableId===s.tableId:r.parentTableId===s.tableId))),'Une collection liée requiert une fiche, un formulaire ou un écran libre contextualisé et une relation compatible.');const src=sourceRecords(p,cfg,s,null);dt=src.table;check(!!dt,'Table de collection absente dans '+s.name);if(c.type==='collection')check(COLLECTIONS.includes(c.layout||'cards'),'Présentation de collection invalide.');if(c.targetScreenId){const target=C.screen(p,c.targetScreenId);check(!!target&&target.tableId===dt?.id,'Destination liée incompatible dans '+s.name);}}es.push(...viewErrors(p,dt,c,s.name));}
 if(c.type==='richtext'&&c.fieldId)check(!!C.field(t,c.fieldId),'Source de texte enrichi absente.');if(c.type==='contact')check(['email','phone'].includes(effectiveType(C.field(t,c.fieldId))),'Source de contact invalide.');
 }}return [...new Set(es)];}
async function readMediaFiles(files,kind){
 const list=Array.from(files||[]);
 if(list.length>MAX_MEDIA)fail('Dix fichiers maximum par attribut.');
 const extensions={pdf:'application/pdf',txt:'text/plain',csv:'text/csv',json:'application/json',zip:'application/zip',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
 const out=[];
 for(const f of list){
  if(kind==='images'){
   const photo=await GEAPImageImport.optimise(f);
   out.push({name:f.name,src:photo.dataUrl});
   continue;
  }
  if(f.size>MAX_FILE)fail('« '+f.name+' » dépasse 2 Mo.');
  const mime=f.type||extensions[f.name.split('.').at(-1).toLowerCase()];
  if(!FILE_TYPES.includes(mime))fail('Format de fichier non pris en charge : '+f.name);
  const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Lecture impossible : '+f.name));reader.readAsDataURL(f);});
  out.push({name:f.name,type:mime,size:f.size,data:String(data).replace(/^data:[^;,]*;base64,/,'data:'+mime+';base64,')});
 }
 return out;
}
return {viewImageMode,viewSubtitleMode,collectionImages,collectionSource,collectionRelations,collectionRelationChoices,preferredCollectionRelation,changeCollectionSource,collectionTable,collectionTargets,rowClickTargets,rowActionAvailability,rowActionValue,parseRowAction,rowActionRelations,rowActionContext,rowActionSelectionValid,rowClickState,collectionChoiceState,ROW_KEEP_ACTION,ROW_NEW_ACTION,collectionChoices,collectionChoiceHelp,collectionDestination,collectionNavigationTarget,COLLECTION_ACTION_PREFIX,NUMERIC,COLLECTION_TYPES:COLLECTIONS,ARRAY_TYPES,MAX_FILE,MAX_MEDIA,FILE_TYPES,castAdvanced,displayAdvanced,effectiveType,resultType,location,safeFile,imageItems,calculationOrder,dependencies,calculate,refreshAdvanced,validateAdvanced,choiceValues,formValue,initialValue,localDateTime,contactURL,richHTML,sourceRecords,filterRows,validTileURL,readMediaFiles,scalarType,distance,resolvedField};
});

/* GEAP — dispositions adaptatives déterministes. */
(function(g,f){g.GEAPResponsiveCore=f;})(typeof window!=='undefined'?window:globalThis,function(C){
'use strict';
const FORMATS=['phone','tablet','desktop'],LABELS={phone:'Smartphone',tablet:'Tablette',desktop:'Ordinateur'},BREAKPOINTS={tablet:640,desktop:1024};
const KEYS=['columns','fieldColumns','sectionColumns','maxWidth','align','gap','imageSize','navigation','visible'];
function breakpoints(p){return {...BREAKPOINTS,...p.responsive?.breakpoints};}
function format(width,p={}){const b=breakpoints(p);return width<b.tablet?'phone':width<b.desktop?'tablet':'desktop';}
function defaults(kind,device){const i=FORMATS.indexOf(device),gallery=kind==='gallery',tiles=kind==='tiles';return {columns:(gallery?[2,3,5]:tiles?[2,3,4]:kind==='cards'?[1,2,4]:[1,1,1])[i],fieldColumns:[1,2,2][i],sectionColumns:[1,2,2][i],maxWidth:1200,align:'center',gap:[12,16,20][i],imageSize:'medium',navigation:['bottom','top','side'][i],visible:true};}
function overrides(config,device){return config?.mode==='custom'?config.overrides?.[device]||{}:{};}
function resolve(p,screen,component,device,kind){const base=defaults(kind||screen?.type||'home',device),v={...base,...overrides(screen?.responsive,device),...overrides(component?.responsive,device)},nav=C.navigationModel(p).formats[device];v.navigation=nav==='auto'?base.navigation:nav;return v;}
function validateConfig(config,label){const errors=[];if(config===undefined)return errors;if(!config||typeof config!=='object'||Array.isArray(config)||!['auto','custom'].includes(config.mode))return [label+' : disposition responsive invalide.'];if(config.overrides!==undefined&&(!config.overrides||typeof config.overrides!=='object'||Array.isArray(config.overrides)))return [label+' : formats responsive invalides.'];for(const [device,props]of Object.entries(config.overrides||{})){if(!FORMATS.includes(device)||!props||typeof props!=='object'||Array.isArray(props)){errors.push(label+' : format responsive inconnu.');continue;}for(const [key,value]of Object.entries(props)){let ok=KEYS.includes(key);if(['columns','fieldColumns','sectionColumns'].includes(key))ok=Number.isInteger(value)&&value>=1&&value<=(key==='columns'?6:3);if(key==='maxWidth')ok=Number.isInteger(value)&&value>=240&&value<=2400;if(key==='gap')ok=Number.isInteger(value)&&value>=0&&value<=48;if(key==='align')ok=['start','center','end','stretch'].includes(value);if(key==='imageSize')ok=['small','medium','large'].includes(value);if(key==='navigation')ok=['auto','bottom','top','side'].includes(value);if(key==='visible')ok=typeof value==='boolean';if(!ok)errors.push(label+' : propriété responsive invalide ('+key+').');}}return errors;}
function validate(p){const errors=[];if(p.responsive!==undefined&&(!p.responsive||typeof p.responsive!=='object'||Array.isArray(p.responsive)))errors.push('Configuration responsive du projet invalide.');if(p.responsive?.breakpoints!==undefined&&(!p.responsive.breakpoints||typeof p.responsive.breakpoints!=='object'||Array.isArray(p.responsive.breakpoints)))errors.push('Points de rupture responsive invalides.');if(p.responsive!==undefined){const b=breakpoints(p);if(!Number.isInteger(b.tablet)||!Number.isInteger(b.desktop)||b.tablet<480||b.desktop<=b.tablet||b.desktop>2400)errors.push('Points de rupture responsive invalides.');}for(const s of p.screens||[]){errors.push(...validateConfig(s.responsive,s.name));for(const c of s.components||[])errors.push(...validateConfig(c.responsive,s.name+' / composant'));}return errors;}
return {FORMATS,LABELS,BREAKPOINTS,KEYS,breakpoints,format,defaults,overrides,resolve,validateConfig,validate};
});

/* GEAP — modèle logique visible, navigation commune et ordre des composants. */
(function(g,f){g.GEAPWorkflowCore=f;})(typeof window!=='undefined'?window:globalThis,function(C){
'use strict';
const NAV_FORMATS=['phone','tablet','desktop'],NAV_POSITIONS=['main','secondary','hidden'];
const dataFields=t=>t?.fields||[];
function navigationModel(p){
 const items=(p.navigation?.items||[]).map(x=>({...x})),formats={};
 for(const format of NAV_FORMATS)formats[format]=p.navigation?.formats?.[format]||'auto';
 for(const s of p.screens)if(!items.some(x=>x.screenId===s.id))items.push({screenId:s.id,position:'hidden',label:s.name,icon:''});
 return {items:items.map(x=>({...x,label:x.label??C.screen(p,x.screenId)?.name??'',icon:x.icon||''})),formats};
}
function setNavigation(p,model){p.navigation=C.clone(model);return p;}
function navigationScreens(p,position){return navigationModel(p).items.filter(x=>x.position===position).map(x=>{const s=C.screen(p,x.screenId);return s?{...s,navLabel:x.label,navIcon:x.icon}:null;}).filter(Boolean);}
function validateNavigation(p){
 if(p.navigation===undefined)return ['Configuration de navigation absente.'];
 const n=p.navigation,errors=[],check=(ok,m)=>{if(!ok)errors.push(m);};
 if(!n||typeof n!=='object'||Array.isArray(n)||!Array.isArray(n.items))return ['Configuration de navigation invalide.'];
 const ids=new Set();for(const x of n.items){if(!x||typeof x!=='object'){errors.push('Destination de navigation invalide.');continue;}check(!!C.screen(p,x.screenId)&&!ids.has(x.screenId),'Destination de navigation absente ou dupliquée.');ids.add(x.screenId);check(NAV_POSITIONS.includes(x.position),'Position de navigation invalide.');check(x.label===undefined||typeof x.label==='string'&&x.label.trim().length>0&&x.label.length<=160,'Libellé de navigation invalide.');check(x.icon===undefined||typeof x.icon==='string'&&x.icon.length<=160,'Icône de navigation invalide.');}
 if(n.formats!==undefined){if(!n.formats||typeof n.formats!=='object'||Array.isArray(n.formats))errors.push('Formats de navigation invalides.');else for(const [format,value]of Object.entries(n.formats))check(NAV_FORMATS.includes(format)&&['auto','bottom','top','side'].includes(value),'Présentation de navigation invalide.');}
 return errors;
}
function moveComponent(p,screenId,fromId,toId,after=false){return C.transact(p,q=>{const s=C.screen(q,screenId),list=s?.components,from=list?.findIndex(c=>c.id===fromId),to=list?.findIndex(c=>c.id===toId);if(from===undefined||from<0||to<0)throw new Error('Composant à déplacer introuvable.');if(from===to)return;const [item]=list.splice(from,1),index=list.findIndex(c=>c.id===toId);list.splice(index+(after?1:0),0,item);});}
function previewSelection(p,state,screenId){
 const s=C.screen(p,screenId);if(!s)throw new Error('Écran introuvable.');
 if(state?.screenId===screenId&&!state.mode)return C.clone(state);
 const t=C.table(p,s.tableId),old=C.screen(p,state?.screenId),rows=t?.rows||[],k=C.pk(t)?.id,current=old?.tableId===s.tableId?rows.find(r=>C.key(r[k])===C.key(state?.key)):null;
 if(s.scopeRelationId){const rel=p.relations.find(r=>r.id===s.scopeRelationId),source=C.table(p,rel?.kind==='match'?rel.sourceTableId:rel?.parentTableId),parent=source?.rows[0],pk=C.pk(source);return {screenId,key:null,relationId:rel?.id,parentKey:parent&&pk?parent[pk.id]:null};}
 return {screenId,key:(s.type==='detail'||s.type==='form'&&s.editOnly)?(current||rows[0])?.[k]??null:null};
}
return {dataFields,navigationModel,setNavigation,navigationScreens,validateNavigation,moveComponent,previewSelection};
});

/* Préférences locales, filtres de consultation et chaînes d’actions structurées. */
(function(g){'use strict';const factory=function(C){
 const TYPES=['condition','set-values','create-record','delete-record','preference','notify','open','form','back','geolocate','external','filter'];
 function compatibleSource(p,sourceTableId,sourceId,targetTableId,targetId){
  const st=C.table(p,sourceTableId),sf=C.field(st,sourceId),tf=C.field(C.table(p,targetTableId),targetId);
  if(!st||!sf||!tf||tf.primary||C.computed(tf))return false;
  if(tf.type==='reference')return (sf.primary&&st.id===tf.refTableId)||(sf.type==='reference'&&sf.refTableId===tf.refTableId);
  const a=C.effectiveType(sf),b=C.effectiveType(tf);
  return a===b&&a!=='reference'&&a!=='relation'||a==='integer'&&b==='decimal';
 }
 function bindingTable(p,tid,b,available){
   if(!b||typeof b!=='object')return null;
   if(b.kind==='result')return available.get(b.resultId)||null;
   if(b.kind==='relation'){const r=p.relations.find(r=>r.id===b.relationId);if(!r)return null;
    if(r.kind==='match'?r.multiple!==false:r.childTableId!==tid)return null;
    return C.relationTarget(r,tid);}
   return null;
  }
 function canReference(a,tid){return !!a&&a.type==='workflow'&&(!!a.draft||!a.tableId||a.tableId===tid);}
 function canBind(a,tid){return !!a&&!a.draft&&canReference(a,tid);}
 const hasGeolocation=list=>(list||[]).some(s=>s.type==='geolocate'||s.type==='condition'&&(hasGeolocation(s.then)||hasGeolocation(s.else)));
 const gpsField=(p,tid,fid)=>{const f=C.field(C.table(p,tid),fid);return !!f&&f.type==='location'&&!C.computed(f)&&!f.primary;};
 const fail=m=>{throw new Error(m);},own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const defaults=p=>Object.fromEntries((p.preferences||[]).map(x=>[x.id,x.defaultValue]));
 function preferences(p,values={}){if(!values||typeof values!=='object'||Array.isArray(values))fail('Préférences locales invalides.');const out=defaults(p);for(const d of p.preferences||[])if(own(values,d.id)){if(typeof values[d.id]!=='boolean')fail('Préférence booléenne invalide : '+d.name);out[d.id]=values[d.id];}return out;}
 function filtered(p,values,tableId,rows){const filters=(p.globalFilters||[]).filter(f=>f.tableId===tableId&&values[f.preferenceId]===true).flatMap(f=>f.filters);return filters.length?C.filterRows(p,C.table(p,tableId),rows,{filters}):rows;}
 function validate(p,execution=null){const errors=[],check=(v,m)=>{if(!v)errors.push(m);},ids=new Set();
  if(p.preferences!==undefined&&!Array.isArray(p.preferences))return ['Liste de préférences invalide.'];if(p.globalFilters!==undefined&&!Array.isArray(p.globalFilters))return ['Liste de filtres globaux invalide.'];
  for(const d of p.preferences||[]){check(d&&/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(d.id)&&!ids.has(d.id),'Identifiant de préférence invalide ou dupliqué.');ids.add(d?.id);check(typeof d?.name==='string'&&d.name.trim().length>0&&d.name.length<=160&&typeof d.defaultValue==='boolean'&&(d.description===undefined||(typeof d.description==='string'&&d.description.length<=240)),'Préférence locale invalide.');}
  const pref=id=>(p.preferences||[]).some(d=>d.id===id);
  function test(t,c){check(!!c&&C.OPS.includes(c.op)&&!!C.field(t,c.fieldId),'Condition de colonne invalide.');if(C.field(t,c?.fieldId)&&c.op!=='empty')try{C.valueFor(p,t,C.field(t,c.fieldId),c.value);}catch(e){errors.push(e.message);}}
  const fids=new Set();for(const f of p.globalFilters||[]){check(f&&typeof f.id==='string'&&!fids.has(f.id),'Identifiant de filtre global invalide ou dupliqué.');fids.add(f?.id);check(pref(f?.preferenceId)&&!!C.table(p,f?.tableId)&&Array.isArray(f.filters)&&f.filters.length>0,'Filtre global incomplet.');if(Array.isArray(f?.filters))for(const c of f.filters)test(C.table(p,f.tableId),c);}
  function assignments(t,values,sources,tid,allowEmpty=false,bindings={},available=new Map()){
   const object=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
   check(values===undefined||object(values),'Valeurs fixes invalides.');
   check(sources===undefined||object(sources),'Sources de valeurs invalides.');
   const fixed=object(values)?values:{},dynamic=object(sources)?sources:{},bound=object(bindings)?bindings:{};
    check(bindings===undefined||object(bindings),'Liaisons de valeurs invalides.');
   check(allowEmpty||Object.keys(fixed).length+Object.keys(dynamic).length+Object.keys(bound).length>0,'Ajoutez au moins une colonne à renseigner.');
   for(const [id,v]of Object.entries(fixed)){const f=C.field(t,id);check(f&&!f.primary&&!C.computed(f),'Colonne modifiable absente (les clés et calculs sont exclus).');if(f)try{C.valueFor(p,t,f,v);}catch(e){errors.push(e.message);}}
   for(const [id,sourceId]of Object.entries(dynamic)){check(!own(fixed,id)&&!own(bound,id),'Une colonne ne peut pas avoir deux sources.');check(compatibleSource(p,tid,sourceId,t?.id,id),'La colonne source est incompatible avec la colonne de destination.');}
    for(const [id,b]of Object.entries(bound)){const st=bindingTable(p,tid,b,available);check(!own(fixed,id)&&!own(dynamic,id),'Une colonne ne peut pas avoir deux sources.');check(!!st&&compatibleSource(p,st,b.fieldId,t?.id,id),'La source liée est absente ou incompatible.');}
  }
  let total=0;let resultIds=new Set();function steps(list,tid,depth=0,inSubmit=false,available=new Map()){available=new Map(available);check(Array.isArray(list)&&list.length>0,'La chaîne doit contenir au moins une étape.');if(!Array.isArray(list))return;if(depth>5){errors.push('Au plus cinq niveaux de conditions.');return;}for(let i=0;i<list.length;i++){const s=list[i];if(++total>100){errors.push('Au plus 100 étapes par chaîne.');return;}check(s&&TYPES.includes(s.type),'Étape d’action inconnue.');if(!s)continue;const usesResult=['condition','set-values','create-record','delete-record','geolocate','external','open'].includes(s.type);
    if(usesResult&&s.recordResultId)check(available.has(s.recordResultId),'La ligne sélectionnée doit être créée avant cette étape, dans la même branche.');
    const stid=usesResult&&s.recordResultId?available.get(s.recordResultId):tid,t=C.table(p,stid);if(s.type==='condition'){if(s.source==='preference')check(pref(s.preferenceId)&&typeof s.value==='boolean','Condition de préférence invalide.');else test(t,s);steps(s.then,tid,depth+1,inSubmit,available);if(s.else?.length)steps(s.else,tid,depth+1,inSubmit,available);}
    if(s.type==='geolocate')check(gpsField(p,stid,s.fieldId),'La capture GPS exige un attribut Localisation GPS modifiable dans la table de contexte.');
    if(s.type==='set-values')assignments(t,s.values,s.sources,stid,false,s.bindings,available);
    if(s.type==='create-record'){const target=C.table(p,s.tableId);check(!!target,'Table de création absente.');assignments(target,s.values,s.sources,stid,true,s.bindings,available);
      if(s.resultId){check(typeof s.resultId==='string'&&!resultIds.has(s.resultId),'Identifiant de ligne créée invalide ou dupliqué.');resultIds.add(s.resultId);available.set(s.resultId,s.tableId);}}
    if(s.type==='delete-record')check(!!t&&!inSubmit,'La suppression requiert une ligne et ne peut pas suivre une validation de formulaire.');
    if(s.type==='preference')check(pref(s.preferenceId)&&typeof s.value==='boolean','Valeur de préférence invalide.');
    if(s.type==='external'){const f=C.field(t,s.fieldId);check(s.fieldId?!!f&&C.effectiveType(f)==='url':!!C.safeURL(s.url),'Adresse externe invalide.');}
    if(s.type==='filter'){const dest=C.screen(p,s.targetScreenId),dt=C.table(p,dest?.tableId);check(!!dest&&C.COLLECTION_TYPES.includes(dest.type),'Collection de destination absente.');test(dt,s);}
    if(s.type==='notify')check(typeof s.message==='string'&&s.message.trim().length>0&&s.message.length<=500,'Message vide ou trop long.');
    if(s.type==='open'||s.type==='form'){const target=C.screen(p,s.targetScreenId);check(!!target,'Destination de chaîne absente.');if(s.type==='form'){
      const formTid=s.recordResultId?available.get(s.recordResultId):tid;
      check(!s.recordResultId||available.has(s.recordResultId),'La ligne choisie doit être créée avant ce formulaire, dans la même branche.');
      check(target?.type==='form'&&!!formTid&&target.tableId===formTid,'Le formulaire doit modifier la table de la ligne choisie.');
      if(s.onSubmit?.length)steps(s.onSubmit,target?.tableId,depth+1,true,available);
      if(s.onCancel?.length)steps(s.onCancel,target?.tableId,depth+1,false,available);
     }else{if(['detail','form'].includes(target?.type))check(!!stid&&target.tableId===stid,'La destination exige une ligne de la même table.');
       if(s.onSubmit?.length||s.onCancel?.length){
        check(target?.type==='form','La suite après validation ou abandon exige un formulaire.');
        if(target?.type==='form'){
         if(s.onSubmit?.length)steps(s.onSubmit,target.tableId,depth+1,true,available);
         if(s.onCancel?.length)steps(s.onCancel,target.tableId,depth+1,false,available);
        }
       }}}
    if(['open','form','back','delete-record','filter'].includes(s.type))check(i===list.length-1,'La navigation ou suppression termine sa branche : placez-la à la fin.');
  }}
  for(const a of (execution?.onlyAction?[execution.onlyAction]:(p.actions||[])))if(a.type==='workflow'&&!a.draft){
   const seed=a===execution?.action?new Map(Object.entries(execution.results||{}).map(([id,r])=>[id,r.tableId])):new Map();
   total=0;resultIds=new Set(seed.keys());check(!a.tableId||!!C.table(p,a.tableId),'Table de contexte de la chaîne absente.');steps(a.steps,a.tableId,0,false,seed);
  }
  if(!execution?.onlyAction)for(const s of p.screens||[]){
   if(s.itemActionId)check(C.COLLECTION_TYPES.includes(s.type)&&C.rowActionSelectionValid(p,s.tableId,p.actions.find(a=>a.id===s.itemActionId),s.itemActionRelationId||''),'Action au clic incompatible dans '+s.name+'.');
   if(s.submitActionId)check(s.type==='form'&&canReference(p.actions.find(a=>a.id===s.submitActionId),s.tableId),'Action de validation incompatible dans '+s.name+'.');
   for(const c of s.components||[])if(c.clickActionId){const rel=p.relations.find(r=>r.id===c.relationId),tid=c.source==='table'?c.tableId:rel?C.relationTarget(rel,s.tableId):c.tableId;
    check(c.type==='collection'&&C.rowActionSelectionValid(p,tid,p.actions.find(a=>a.id===c.clickActionId),c.clickActionRelationId||''),'Action de collection incompatible dans '+s.name+'.');}
   if(s.resetActionId){const a=p.actions.find(a=>a.id===s.resetActionId);check(s.type==='form'&&canReference(a,s.tableId)&&(a.draft||a.tableId===s.tableId),'La réinitialisation doit utiliser une chaîne de la même table sur un formulaire.');}for(const prop of ['resetLabel','resetHelp'])if(s[prop]!==undefined)check(typeof s[prop]==='string'&&s[prop].length<=(prop==='resetLabel'?160:500),'Texte de réinitialisation invalide.');if(s.editOnly!==undefined)check(s.type==='form'&&typeof s.editOnly==='boolean','Seul un formulaire peut être réservé à la modification.');for(const c of s.components||[])if(c.type==='button'){const a=p.actions.find(a=>a.id===c.actionId);if(a?.draft)continue;if(a?.type==='workflow'&&a.tableId)check(a.tableId===s.tableId&&['detail','form'].includes(s.type),'Cette chaîne exige une fiche de la table '+(C.table(p,a.tableId)?.name||a.tableId)+'.');
   if(a?.type==='add'&&a.mode&&Object.keys(a.sources||{}).length)check(!!a.sourceTableId&&a.sourceTableId===s.tableId,'Les valeurs de cet ajout exigent un enregistrement de la table '+(C.table(p,a.sourceTableId)?.name||a.sourceTableId)+'.');
   if(a?.type==='geolocate')check(a.tableId===s.tableId&&['detail','form'].includes(s.type)&&(s.type!=='form'||s.fields.includes(a.fieldId)),'Le bouton GPS exige une fiche de la table concernée ou un formulaire contenant l’attribut GPS.');
   if(a?.type==='workflow'&&s.type==='form'&&hasGeolocation(a.steps))check(a.steps.length===1&&a.steps[0].type==='geolocate'&&s.fields.includes(a.steps[0].fieldId),'Sur un formulaire, utilisez une capture GPS seule sur un attribut présent dans le formulaire.');
  }}
  return errors;
 }
 function plan(project,values,list,context={}){const execution={id:'_execution',name:'Exécution',type:'workflow',tableId:context.tableId,steps:list};
  const validation=list?.length?validate({...project,actions:[...project.actions,execution]},{action:execution,results:context.results}):[];
  if(validation.length)fail(validation.join('\n'));let p=C.clone(project),prefs=preferences(p,values),key=context.key;
  const effects=[],created=new Map(Object.entries(context.results||{}));let deletes=false;
  const row=(selected={tableId:context.tableId,key})=>{const t=C.table(p,selected.tableId),r=t?.rows.find(r=>C.key(r[C.pk(t).id])===C.key(selected.key));if(!r)fail('Cette chaîne exige un enregistrement sélectionné.');return r;};
   const selected=s=>{if(!s.recordResultId)return {tableId:context.tableId,key};const rec=created.get(s.recordResultId);if(!rec)fail('La ligne créée est introuvable.');return rec;};
  const continuations=s=>({...(s.onSubmit?.length?{onSubmit:C.clone(s.onSubmit)}:{}),...(s.onCancel?.length?{onCancel:C.clone(s.onCancel)}:{}),
   ...(created.size?{results:Object.fromEntries(created)}:{})});
  if(context.formValues){const t=C.table(p,context.tableId);if(!t)fail('Table de formulaire absente.');
    if(context.isNewRecord){p=C.writeRow(p,t.id,null,context.formValues);key=C.table(p,t.id).rows.at(-1)[C.pk(t).id];}
    else{const r=row();p=C.writeRow(p,t.id,key,{...r,...context.formValues});key=C.valueFor(p,C.table(p,t.id),C.pk(t),context.formValues[C.pk(t).id]??key);}}
  function resolveValues(s,targetId){
   const result={...s.values},sources=s.sources||{};
   const t=C.table(p,targetId);
    if(Object.keys(sources).length){const r=row(selected(s));for(const [dest,src]of Object.entries(sources))result[dest]=C.valueFor(p,t,C.field(t,dest),r[src]);}
    for(const [dest,b]of Object.entries(s.bindings||{})){let r;
     if(b.kind==='result'){const rec=created.get(b.resultId),st=C.table(p,rec?.tableId);r=st?.rows.find(x=>C.key(x[C.pk(st).id])===C.key(rec.key));}
     else if(b.kind==='relation'){const rel=p.relations.find(x=>x.id===b.relationId),rows=C.relationRows(p,rel,selected(s).tableId,row(selected(s)));if(rows.length>1)fail('La relation doit désigner une seule ligne.');r=rows[0];}
     if(!r)fail('La ligne source liée est introuvable.');result[dest]=C.valueFor(p,t,C.field(t,dest),r[b.fieldId]);}
    return result;
  }
  let count=0,checkpoint=null;function run(steps,depth=0){if(depth>6)fail('Chaîne trop profonde.');for(const s of steps||[]){if(++count>100)fail('Chaîne trop longue.');switch(s.type){
   case 'condition':{const yes=s.source==='preference'?prefs[s.preferenceId]===s.value:C.match(p,C.table(p,selected(s).tableId),row(selected(s)),s);if(run(yes?s.then:s.else,depth+1))return true;break;}
   case 'geolocate':{const sel=selected(s),r=row(sel);if(!context.gpsValue){const e=new Error('Capture GPS requise.');e.code='GEAP_GPS_REQUIRED';throw e;}p=C.writeRow(p,sel.tableId,sel.key,{...r,[s.fieldId]:C.location(context.gpsValue)});break;}
   case 'set-values':{const sel=selected(s);p=C.writeRow(p,sel.tableId,sel.key,{...row(sel),...resolveValues(s,sel.tableId)});break;}
   case 'create-record':{if(context.formValues&&!checkpoint)checkpoint={project:C.clone(p),preferences:C.clone(prefs)};const t=C.table(p,s.tableId),data=Object.fromEntries(t.fields.filter(f=>!C.computed(f)).map(f=>[f.id,f.primary?C.nextKey(t):C.initialValue(f)]));
     p=C.writeRow(p,t.id,null,{...data,...resolveValues(s,t.id)});
     if(s.resultId){const saved=C.table(p,t.id).rows.at(-1);created.set(s.resultId,{tableId:t.id,key:saved[C.pk(t).id]});}break;}
   case 'delete-record':{const sel=selected(s);row(sel);p=C.removeRow(p,sel.tableId,sel.key);deletes=true;effects.push({type:'back'});return true;}
   case 'preference':prefs[s.preferenceId]=s.value;break;
   case 'notify':effects.push({type:'notify',message:s.message});break;
   case 'form':{const selected=s.recordResultId?created.get(s.recordResultId):{tableId:context.tableId,key};
     if(!selected)fail('La ligne créée est introuvable.');
     const t=C.table(p,selected.tableId);if(!t||!t.rows.some(r=>C.key(r[C.pk(t).id])===C.key(selected.key)))fail('Cette chaîne exige un enregistrement sélectionné.');
     effects.push({...C.clone(s),...continuations(s),tableId:selected.tableId,key:selected.key});return true;}
   case 'open':{const target=C.screen(p,s.targetScreenId),sel=selected(s);
     if(target?.type==='form')row(sel);
     effects.push({...C.clone(s),...continuations(s),key:target?.tableId===sel.tableId?sel.key:null});return true;}
   case 'external':{const url=C.safeURL(s.fieldId?row(selected(s))[s.fieldId]:s.url);if(!url)fail('Adresse externe invalide.');effects.push({type:'external',url});break;}
   case 'filter':effects.push({...C.clone(s)});return true;

   case 'back':effects.push({type:'back'});return true;
   default:fail('Étape inconnue.');
  }}return false;}
  run(list);C.assert(p);return {project:p,preferences:prefs,effects,deletes,checkpoint};
 }
 return {Actions:{TYPES,defaults,preferences,filtered,validate,plan,hasGeolocation,compatibleSource,bindingTable,canBind,canReference}};
};g.GEAPActionsCore=factory;})(typeof window!=='undefined'?window:globalThis);

/* GEAP — modèle déclaratif et intégrité, sans dépendance. */
(function(global){
'use strict';
const TYPES=['text','url','integer','decimal','date','boolean','image','reference','array','email','phone','datetime','time','duration','location','multiselect','images','files','richtext','computed'];
const SCREEN_TYPES=['home','list','cards','table','detail','form','grid','tiles','checklist','calendar','kanban','map'];
const ACTION_TYPES=['workflow'];
const COMPONENT_TYPES=['text','image','button','related','collection','link','rating','switch','checkbox','progress','gauge','bar-chart','separator','gallery','carousel','map','richtext','contact'];
const OPS=['eq','ne','contains','gt','gte','lt','lte','empty'];
// Réglages communs au dictionnaire, à l'éditeur et au moteur hors ligne.
const BAR_CHART_OPTIONS={
 orientation:[['horizontal','Barres horizontales'],['vertical','Colonnes verticales']],
 aggregation:[['none','Une barre par ligne'],['sum','Somme par catégorie'],['average','Moyenne par catégorie']],
 sort:[['source','Ordre de la table'],['label','Libellé croissant'],['value-desc','Valeur décroissante'],['value-asc','Valeur croissante']]
};
function barChartFields(t){
 const type=f=>api.effectiveType?.(f)||f?.type;
 return {axis:(t?.fields||[]).filter(f=>!['array','image','images','files','location','multiselect'].includes(type(f))),values:(t?.fields||[]).filter(f=>['integer','decimal','duration'].includes(type(f)))};
}
function barChartDefaults(p,tableId,draft={}){
 const tables=p.tables.filter(t=>barChartFields(t).values.length),t=tables.find(t=>t.id===tableId)||tables[0],fields=barChartFields(t);
 const axis=fields.axis.find(f=>f.id===draft.axisFieldId)||fields.axis.find(f=>f.id===t?.labelFieldId)||fields.axis.find(f=>(api.effectiveType?.(f)||f.type)==='text'&&!f.primary)||fields.axis[0];
 const value=fields.values.find(f=>f.id===draft.valueFieldId)||fields.values.find(f=>!f.primary)||fields.values[0];
 const choice=(name,v,fallback)=>BAR_CHART_OPTIONS[name].some(([id])=>id===v)?v:fallback;
 return {tableId:t?.id||'',axisFieldId:axis?.id||'',valueFieldId:value?.id||'',orientation:choice('orientation',draft.orientation,'horizontal'),aggregation:choice('aggregation',draft.aggregation,'none'),chartSort:choice('sort',draft.chartSort,'source'),maxBars:draft.maxBars===undefined?12:Number(draft.maxBars),showValues:draft.showValues===undefined?true:[true,'true','on'].includes(draft.showValues)};
}

const clone=o=>JSON.parse(JSON.stringify(o));
const uid=(prefix='id')=>prefix+'_'+(global.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)+Date.now().toString(36)).replace(/-/g,'').slice(0,20);
const slug=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'projet';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const table=(p,id)=>p.tables.find(t=>t.id===id);
const field=(t,id)=>t?.fields.find(f=>f.id===id);
const pk=t=>t?.fields.find(f=>f.primary);
const screen=(p,id)=>p.screens.find(s=>s.id===id);
const empty=v=>v===null||v===undefined||v==='';
const key=v=>String(v??'');
const safeImage=v=>typeof v==='string'&&/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/.test(v);
const fail=m=>{throw new Error(m);};
const name=s=>typeof s==='string'&&s.trim().length>0&&s.length<=160;
const ident=s=>typeof s==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(s)&&!['__proto__','prototype','constructor'].includes(s);
function bounded(f,n){if(Number.isFinite(f.min)&&n<f.min)fail('« '+f.name+' » doit être au moins égal à '+f.min+'.');if(Number.isFinite(f.max)&&n>f.max)fail('« '+f.name+' » doit être au plus égal à '+f.max+'.');return n;}
const computed=f=>!!f&&['array','computed'].includes(f.type);
function safeURL(v){try{const u=new URL(String(v).trim());return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}}
const imageSource=v=>safeImage(v)||safeURL(v).startsWith('https:')?String(v):'';

const FONTS={system:{name:'Système · sans empattements',css:"system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif"},humanist:{name:'Verdana · lisible',css:'Verdana,Geneva,sans-serif'},serif:{name:'Georgia · avec empattements',css:'Georgia,Times,serif'},mono:{name:'Monospace · technique',css:'ui-monospace,Consolas,monospace'}};
const THEMES={
 classic:{name:'Nature',primary:'#177b69',background:'#f6f8f7',surface:'#ffffff',text:'#172d32',muted:'#6f8186',border:'#e5eceb',font:'system'},
 ocean:{name:'Océan',primary:'#235db0',background:'#eef4fb',surface:'#ffffff',text:'#17304f',muted:'#62758d',border:'#d9e4f0',font:'humanist'},
 sand:{name:'Sable',primary:'#9c5935',background:'#fcf4eb',surface:'#fffaf4',text:'#493527',muted:'#807062',border:'#eadccc',font:'serif'},
 plum:{name:'Prune',primary:'#71549b',background:'#f6f2fa',surface:'#ffffff',text:'#332645',muted:'#796987',border:'#e5dcec',font:'system'}
};
const color=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
function appearance(theme={}){const base=Object.hasOwn(THEMES,theme.preset)?THEMES[theme.preset]:THEMES.classic,t={...base};for(const k of ['primary','background','surface','text','muted','border'])if(color(theme[k]))t[k]=theme[k];t.font=Object.hasOwn(FONTS,theme.font)?theme.font:base.font;return t;}
function luminance(hex){const c=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;}
function contrast(a,b){const x=luminance(a),y=luminance(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
const onColor=hex=>contrast(hex,'#ffffff')>=contrast(hex,'#172d32')?'#ffffff':'#172d32';
function cast(f,v){
 if(f.type==='computed')return v??null;if(computed(f))return Array.isArray(v)?v:[];if(['multiselect','images','files'].includes(f.type)&&empty(v)){if(f.required)fail('« '+f.name+' » est obligatoire.');return [];}
 if(empty(v)){if(f.required||f.primary)fail('« '+f.name+' » est obligatoire.');return f.type==='text'||f.type==='image'?'':null;}
 switch(f.type){
 case 'text':return String(v);
 case 'url':{const url=safeURL(v);if(!url)fail('« '+f.name+' » attend une URL HTTP ou HTTPS complète, sans identifiant.');return url;}
 case 'reference':return v;
 case 'integer':{if(typeof v==='boolean'||!/^[-+]?\d+$/.test(String(v).trim()))fail('« '+f.name+' » attend un entier.');const n=Number(v);if(!Number.isSafeInteger(n))fail('Entier hors limites pour « '+f.name+' ».');return bounded(f,n);}
 case 'decimal':{const s=String(v).trim().replace(',','.');if(typeof v==='boolean'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(s)||!Number.isFinite(Number(s)))fail('« '+f.name+' » attend un nombre décimal.');return bounded(f,Number(s));}
 case 'boolean':{if(v===true||v===1||['true','vrai','oui','1'].includes(String(v).toLowerCase()))return true;if(v===false||v===0||['false','faux','non','0'].includes(String(v).toLowerCase()))return false;fail('« '+f.name+' » attend Oui ou Non.');break;}
 case 'date':{const s=String(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(Date.parse(s+'T00:00:00Z'))||new Date(s+'T00:00:00Z').toISOString().slice(0,10)!==s)fail('Date invalide pour « '+f.name+' ».');return s;}
 case 'image':if(!imageSource(v))fail('« '+f.name+' » attend une image intégrée ou une URL HTTPS.');return v;
 default:if(api.castAdvanced)return api.castAdvanced(f,v);fail('Type inconnu.');
 }
}
function valueFor(p,t,f,v){
 if(f.type!=='reference')return cast(f,v);
 if(empty(v)){if(f.required)fail('« '+f.name+' » est obligatoire.');return null;}
 const parent=table(p,f.refTableId), k=pk(parent);if(!parent||!k)fail('Table référencée introuvable.');
 return cast({...k,required:true},v);
}
function label(p,t,r){
 if(!r)return 'Enregistrement absent';
 const f=field(t,t.labelFieldId)||pk(t);
 return String(t.labelPrefix||'')+String(r[f?.id]??'Sans libellé');
}
function display(p,t,f,v){
 if(empty(v))return '—';if(api.displayAdvanced){const advanced=api.displayAdvanced(p,t,f,v);if(advanced!==undefined)return advanced;}
 if(f.type==='array')return (Array.isArray(v)?v:[]).join(' · ');
 if(f.type==='reference'){const pt=table(p,f.refTableId), r=pt?.rows.find(r=>key(r[pk(pt)?.id])===key(v));if(!r)return 'Référence absente (clé : '+v+')';const text=label(p,pt,r);return String(text).trim()===String(v).trim()?text:text+' (clé : '+v+')';}
 if(f.type==='boolean')return v?'Oui':'Non';
 if(f.type==='date')return String(v).split('-').reverse().join('/');
 if(f.type==='decimal')return new Intl.NumberFormat('fr-FR',{maximumFractionDigits:4}).format(v);
 if(f.type==='image')return v?(safeImage(v)?'Image intégrée':'Image distante'):'—';return String(v);
}
function relationSource(r){return r.kind==='match'?r.sourceTableId:r.parentTableId;}
function relationTarget(r,fromTable){if(r.kind==='match')return fromTable===r.sourceTableId?r.targetTableId:null;return fromTable===r.parentTableId?r.childTableId:fromTable===r.childTableId?r.parentTableId:null;}
function relationRows(p,r,fromTable,row){if(!r||!row)return [];const t=table(p,fromTable);if(!t)return [];
 if(r.kind==='match'){if(r.sourceTableId!==fromTable)return [];const dest=table(p,r.targetTableId),v=row[r.sourceFieldId];if(!dest||empty(v)||String(v).trim()==='')return [];const eq=x=>!empty(x)&&String(x).trim()!==''&&String(x).trim()===String(v).trim();const matches=dest.rows.filter(x=>r.operator==='includes'?(Array.isArray(x[r.targetFieldId])&&x[r.targetFieldId].some(eq)):eq(x[r.targetFieldId]));return r.multiple===false?matches.slice(0,1):matches;}
 if(r.parentTableId===fromTable){const dest=table(p,r.childTableId);return dest?.rows.filter(x=>key(x[r.childFieldId])===key(row[pk(t)?.id]))||[];}
 if(r.childTableId===fromTable){const dest=table(p,r.parentTableId);return empty(row[r.childFieldId])?[]:dest?.rows.filter(x=>key(x[pk(dest)?.id])===key(row[r.childFieldId]))||[];}return [];
}
function refreshComputed(p){return api.refreshAdvanced(p);}
function addMatchRelation(p,config){return transact(p,q=>{const r={id:config.id||uid('rel'),kind:'match',name:config.name.trim(),sourceTableId:config.sourceTableId,sourceFieldId:config.sourceFieldId,targetTableId:config.targetTableId,targetFieldId:config.targetFieldId,operator:config.operator,multiple:config.multiple!==false};const old=q.relations.find(x=>x.id===r.id);if(old&&old.kind!=='match')fail('Type de relation incompatible.');if(old&&old.sourceTableId!==r.sourceTableId)fail('La table source d’une relation existante ne peut pas changer.');if(old)q.relations=q.relations.map(x=>x.id===r.id?r:x);else q.relations.push(r);});}
function removeMatchRelation(p,id){return transact(p,q=>{
 const r=q.relations.find(r=>r.id===id);if(!r||r.kind!=='match')fail('Correspondance absente.');
 if(q.tables.some(t=>t.fields.some(f=>f.compute?.kind==='formula'&&C.Formula.inspect(q,t,f).relations.includes(id)))||
 q.screens.some(s=>s.scopeRelationId===id||s.itemRelationId===id||s.itemActionRelationId===id||s.components.some(c=>c.relationId===id||c.clickActionRelationId===id)))fail('Cette relation est utilisée dans une formule ou un écran. Retirez cet usage avant suppression.');
 q.relations=q.relations.filter(r=>r.id!==id);
 });}
function validate(p){
 const errors=[];const check=(v,m)=>{if(!v)errors.push(m);};
 if(!p||typeof p!=='object'||p.format!=='GEAP'||p.version!==1) return ['Format attendu : projet GEAP version 1.'];
 if(!ident(p.id)||!name(p.name))errors.push('Identifiant ou nom du projet invalide.');
 if(!Array.isArray(p.tables)||!Array.isArray(p.screens)||!Array.isArray(p.actions)||!Array.isArray(p.relations))return [...errors,'Structure du projet incomplète.'];
 const ids=new Set();const checkId=(id,what)=>{check(ident(id)&&!ids.has(id),'Identifiant invalide ou dupliqué : '+what);ids.add(id);};
 const tableNames=new Set();
 for(const t of p.tables){
  if(!t||typeof t!=='object'){errors.push('Table invalide.');continue;}
  checkId(t.id,'table');check(name(t.name)&&!tableNames.has(t.name.toLocaleLowerCase('fr')),'Nom de table vide ou dupliqué.');tableNames.add(String(t.name).toLocaleLowerCase('fr'));
  if(!Array.isArray(t.fields)||!Array.isArray(t.rows)){errors.push('Attributs ou données absents de '+t.name);continue;}
  check(t.fields.filter(f=>f.primary).length===1,'La table « '+t.name+' » doit avoir une clé primaire unique.');
  const fn=new Set();for(const f of t.fields){
   checkId(f.id,'attribut');check(name(f.name)&&!fn.has(f.name.toLocaleLowerCase('fr')),'Nom d’attribut vide ou dupliqué dans '+t.name);fn.add(String(f.name).toLocaleLowerCase('fr'));
   check(TYPES.includes(f.type),'Type invalide pour '+f.name);
   if(computed(f))check(!f.primary&&!f.required,'Une colonne calculée est en lecture seule et ne peut être une clé.');
   if(f.type==='array'&&f.compute?.kind!=='formula')check(f.compute?.kind==='makeArray'&&Array.isArray(f.compute.sources)&&f.compute.sources.length>0&&new Set(f.compute.sources).size===f.compute.sources.length&&f.compute.sources.every(id=>{const sf=field(t,id);return sf&&(api.scalarType?api.scalarType(sf):!['array','image'].includes(sf.type))&&sf.id!==f.id;}),'Tableau calculé invalide pour '+t.name+'.'+f.name);
   if(f.min!==undefined||f.max!==undefined)check((api.NUMERIC||['integer','decimal']).includes(api.effectiveType?api.effectiveType(f):f.type)&&(f.min===undefined||Number.isFinite(f.min))&&(f.max===undefined||Number.isFinite(f.max))&&(!(Number.isFinite(f.min)&&Number.isFinite(f.max))||f.min<=f.max),'Plage numérique invalide pour '+f.name);
   if(f.primary)check(['text','integer'].includes(f.type),'La clé primaire doit être de type texte ou entier.');
   if(f.type==='reference'){check(!!table(p,f.refTableId),'Table référencée absente pour '+f.name);check(!f.primary,'Une référence ne peut pas être la clé primaire en V1.');}
  }
  if(t.labelFieldId)check(!!field(t,t.labelFieldId),'Attribut de libellé absent dans '+t.name);
  if(t.labelPrefix!==undefined)check(typeof t.labelPrefix==='string'&&t.labelPrefix.length<=160,'Préfixe de libellé invalide.');
  const k=pk(t), keys=new Set();
  for(const r of t.rows){
   if(!r||typeof r!=='object'||Array.isArray(r)){errors.push('Enregistrement invalide dans '+t.name);continue;}
   if(k){const kv=key(r[k.id]);check(!empty(r[k.id])&&!keys.has(kv),'Clé primaire vide ou dupliquée dans '+t.name+' : '+kv);keys.add(kv);}
   for(const f of t.fields){try{const v=valueFor(p,t,f,r[f.id]);if(!empty(v)&&f.type==='reference'){const pt=table(p,f.refTableId), kf=pk(pt);check(!!pt?.rows.some(x=>key(x[kf?.id])===key(v)),'Référence invalide : '+t.name+'.'+f.name+' = '+v);}}catch(e){errors.push(t.name+' : '+e.message);}}
  }
 }
 const relFields=new Set();for(const r of p.relations){
  checkId(r.id,'relation');if(r.kind==='match'){const st=table(p,r.sourceTableId),tt=table(p,r.targetTableId),sf=field(st,r.sourceFieldId),tf=field(tt,r.targetFieldId);check(!!st&&!!tt&&!!sf&&!!tf&&(api.scalarType?api.scalarType(sf):!['array','relation','image'].includes(sf?.type)),'Source ou cible de correspondance invalide : '+r.name);check(['equals','includes'].includes(r.operator)&&(r.operator==='includes'?['array','multiselect'].includes(tf?.type):!!tf&&(api.scalarType?api.scalarType(tf):!['array','relation','image'].includes(tf.type))),'Opérateur de correspondance incompatible : '+r.name);continue;}const ct=table(p,r.childTableId),pt=table(p,r.parentTableId),f=field(ct,r.childFieldId);
  check(!!ct&&!!pt&&f?.type==='reference'&&f.refTableId===pt.id,'Relation incohérente : '+r.name);
  check(!relFields.has(r.childFieldId),'Relation dupliquée.');relFields.add(r.childFieldId);
 }
 for(const t of p.tables)for(const f of t.fields||[])if(f.type==='reference')check(relFields.has(f.id),'Relation absente pour '+t.name+'.'+f.name);
 for(const s of p.screens){
  checkId(s.id,'écran');check(name(s.name)&&SCREEN_TYPES.includes(s.type),'Écran invalide.');if(s.headerTitle!==undefined)check(typeof s.headerTitle==='string'&&s.headerTitle.length<=160,'Titre de bandeau invalide dans '+s.name);const t=table(p,s.tableId);
  check(s.type==='home'?!s.tableId:!!t,'Source de données incompatible pour '+s.name+'. Un écran libre ne possède pas de table.');
  if(!Array.isArray(s.fields)||!Array.isArray(s.components)||!Array.isArray(s.filters)){errors.push('Configuration incomplète de '+s.name);continue;}
  if(t&&s.type==='form'&&!s.editOnly)for(const f of t.fields.filter(f=>f.required&&!f.primary))check(s.fields.includes(f.id),'Champ obligatoire absent du formulaire '+s.name+' : '+f.name);
  if(t){for(const fid of s.fields)check(!!field(t,fid),'Attribut affiché absent dans '+s.name);check(new Set(s.fields).size===s.fields.length,'Attribut affiché en double.');}
  
  for(const [fid,config]of Object.entries(s.inputConfig||{})){const f=field(t,fid);check(!!f&&!computed(f)&&['text','textarea','number','url','image','select','switch','rating','email','phone','datetime','time','duration','location','multiselect','images','files','richtext'].includes(config.mode),'Mode de saisie invalide.');if(['select','multiselect'].includes(config.mode)&&config.tableId)check(!!field(table(p,config.tableId),config.fieldId),'Source du choix de valeurs absente.');}
  if(s.editFormScreenId!==undefined&&s.editFormScreenId!==''){const ef=screen(p,s.editFormScreenId);check((s.type==='detail'||(api.COLLECTION_TYPES||['list','cards','table']).includes(s.type))&&!!ef&&ef.type==='form'&&ef.tableId===s.tableId,'Formulaire de modification incompatible dans '+s.name);}
  if(s.scopeRelationId){const rel=p.relations.find(r=>r.id===s.scopeRelationId);check((api.COLLECTION_TYPES||[]).includes(s.type)&&!!rel&&[rel.childTableId,rel.targetTableId].includes(s.tableId),'Relation de filtrage incompatible dans '+s.name);}
  if(s.itemTarget){const target=screen(p,s.itemTarget),rel=s.itemRelationId?p.relations.find(r=>r.id===s.itemRelationId):null;if(rel){const many=rel.kind==='match'||rel.parentTableId===s.tableId;check(!!target&&(relationTarget(rel,s.tableId)===target?.tableId&&(many?(api.COLLECTION_TYPES||['list','cards','table']).includes(target.type):target.type==='detail')),'Navigation relationnelle incompatible dans '+s.name);}else check(!!target&&(target.tableId===s.tableId&&['detail','form',...(api.COLLECTION_TYPES||[])].includes(target.type)),'Écran de destination incompatible dans '+s.name);}else check(!s.itemRelationId,'Relation de navigation sans écran de destination dans '+s.name);
  if(s.itemExternalFieldId!==undefined&&s.itemExternalFieldId!==''){const f=field(t,s.itemExternalFieldId);check((api.COLLECTION_TYPES||['list','cards','table']).includes(s.type)&&!!f&&(api.effectiveType?.(f)||f.type)==='url'&&!s.itemTarget&&!s.itemRelationId,'Navigation externe incompatible dans '+s.name);}
  if(s.sort?.fieldId)check(!!field(t,s.sort.fieldId)&&['asc','desc'].includes(s.sort.direction),'Tri invalide dans '+s.name);
  for(const fl of s.filters){check(!!field(t,fl.fieldId)&&OPS.includes(fl.op),'Filtre invalide dans '+s.name);if(fl.op!=='empty'&&field(t,fl.fieldId))try{valueFor(p,t,field(t,fl.fieldId),fl.value);}catch(e){errors.push('Filtre de '+s.name+' : '+e.message);}}
  for(const b of s.design?.composition||[]){
   for(const k of ['kickerFieldId','titleFieldId','textFieldId'])if(b[k])check((api.effectiveType?.(field(t,b[k]))||field(t,b[k])?.type)==='text','Source de texte incompatible dans '+s.name);
   if(b.imageField)check((api.effectiveType?.(field(t,b.imageField))||field(t,b.imageField)?.type)==='image','Source d’image incompatible dans '+s.name);
  }
  for(const c of s.components){
   checkId(c.id,'composant');check(COMPONENT_TYPES.includes(c.type),'Composant inconnu.');
   if(c.type==='related'){const rel=p.relations.find(r=>r.id===c.relationId),target=screen(p,c.targetScreenId);check(!!rel&&!!target,'Relation ou destination absente dans '+s.name);if(rel&&target){const dest=relationTarget(rel,s.tableId);check(dest===target.tableId,'Destination liée incompatible dans '+s.name);check(s.type==='detail','Une collection liée requiert une fiche.');check(rel.kind==='match'||rel.parentTableId===s.tableId?(api.COLLECTION_TYPES||['list','cards','table']).includes(target.type):target.type==='detail','Type de destination liée invalide.');}}
   if(c.type==='button')check(p.actions.some(a=>a.id===c.actionId),'Action absente du bouton dans '+s.name);
   if(c.type==='bar-chart'){
    const ct=table(p,c.tableId),fields=barChartFields(ct);
    check(!!ct&&fields.axis.some(f=>f.id===c.axisFieldId),'Table ou attribut de catégories absent dans le diagramme de '+s.name);
    check(fields.values.some(f=>f.id===c.valueFieldId),'La valeur du diagramme doit être un attribut numérique dans '+s.name);
    for(const [key,option]of [['orientation','orientation'],['aggregation','aggregation'],['chartSort','sort']])check(c[key]===undefined||BAR_CHART_OPTIONS[option].some(([id])=>id===c[key]),'Réglage de diagramme invalide : '+key);
    check(c.maxBars===undefined||Number.isInteger(c.maxBars)&&c.maxBars>=1&&c.maxBars<=100,'Le nombre de barres doit être un entier de 1 à 100.');
    check(c.showValues===undefined||typeof c.showValues==='boolean','Option d’affichage des valeurs invalide.');
   }
   if(c.type==='image'&&c.fieldId)check((api.effectiveType?.(field(t,c.fieldId))||field(t,c.fieldId)?.type)==='image','Attribut image absent.');
   if(c.type==='image'&&c.src)check(!!imageSource(c.src),'Source image invalide.');
   if(c.type==='text'&&c.fieldId)check(!!field(t,c.fieldId),'Attribut texte absent.');
   if(c.textFieldId)check((api.effectiveType?.(field(t,c.textFieldId))||field(t,c.textFieldId)?.type)==='text','Le libellé doit utiliser un attribut Texte dans '+s.name);
   if(['rating','switch','checkbox','progress','gauge'].includes(c.type)){
    const f=field(t,c.fieldId),ft=api.effectiveType?.(f)||f?.type,context=!!t&&['detail','home','form'].includes(s.type);
    if(c.fieldId){
     const compatible=c.type==='rating'?['integer','decimal'].includes(ft):['switch','checkbox'].includes(c.type)?ft==='boolean':['integer','decimal'].includes(ft);
     check(!!f&&compatible&&context,'Attribut source incompatible pour '+c.type+' dans '+s.name);
    }else if(c.value!==undefined)check(['switch','checkbox'].includes(c.type)?typeof c.value==='boolean':typeof c.value==='number'&&Number.isFinite(c.value),'Valeur libre invalide dans '+s.name);
    if(c.type==='rating'){
     const valid=v=>empty(v)||Number.isInteger(Number(v))&&Number(v)>=0&&Number(v)<=5;
     check(c.fieldId?!!t&&t.rows.every(row=>valid(row[c.fieldId])):valid(c.value),'La notation attend un entier de 0 à 5.');
    }
    if(['progress','gauge'].includes(c.type)){
     check(c.max===undefined||typeof c.max==='number'&&Number.isFinite(c.max)&&c.max>0,'Le maximum doit être un nombre strictement positif.');
     check(c.showPercent===undefined||typeof c.showPercent==='boolean','Option de pourcentage invalide.');
    }
    if(c.editable)check(!!f&&!computed(f)&&!f.primary,'La modification nécessite un attribut enregistré et modifiable.');
   }
   if(c.type==='link')check((c.fieldId?field(t,c.fieldId)?.type==='url':!!safeURL(c.url)),'Source de lien invalide.');
  }
 }
 for(const a of p.actions){
  checkId(a.id,'action');check(name(a.name)&&ACTION_TYPES.includes(a.type),'Action invalide.');
  if(a.draft&&a.type!=='workflow')continue;

 }
 if(p.screens.length)check(!!screen(p,p.homeScreenId),'Écran d’accueil absent.');
 check(/^#[0-9a-f]{6}$/i.test(p.theme?.primary||''),'Couleur principale invalide.');
 for(const k of ['background','surface','text','muted','border'])if(p.theme?.[k]!==undefined)check(color(p.theme[k]),'Couleur de présentation invalide : '+k);
 if(p.theme?.font!==undefined)check(Object.hasOwn(FONTS,p.theme.font),'Police de caractères non prise en charge.');
 if(p.theme?.preset!==undefined)check(Object.hasOwn(THEMES,p.theme.preset),'Thème de présentation absent.');
 if(p.theme?.iconData)check(safeImage(p.theme.iconData),'Icône invalide.');
 if(api.Actions)errors.push(...api.Actions.validate(p));if(api.validateNavigation)errors.push(...api.validateNavigation(p));if(api.validateAdvanced)errors.push(...api.validateAdvanced(p));if(api.Responsive)errors.push(...api.Responsive.validate(p));return [...new Set(errors)];
}
function assert(p){const es=validate(p);if(es.length)fail(es.slice(0,8).join('\n'));return p;}
function normalise(p){
 p=clone(p);
 assert(p);
 // Les enregistrements suivent les types déclarés, y compris après import JSON.
 for(const t of p.tables)t.rows=t.rows.map(r=>Object.fromEntries(t.fields.map(f=>[f.id,valueFor(p,t,f,r[f.id])])));
 return refreshComputed(p);
}
function transact(p,fn){const q=clone(p);fn(q);refreshComputed(q);assert(q);return q;}
function nextKey(t){const k=pk(t);if(!k)return null;if(k.type==='integer'){const n=Math.max(0,...t.rows.map(r=>Number(r[k.id])||0))+1;if(!Number.isSafeInteger(n))fail('Plus de clé entière disponible.');return n;}let n=1;while(t.rows.some(r=>key(r[k.id])===String(n)))n++;return String(n);}
function writeRow(p,tid,oldKey,values){return transact(p,q=>{
 const t=table(q,tid),k=pk(t);if(!t)fail('Table introuvable.');
 const row=Object.fromEntries(t.fields.map(f=>[f.id,valueFor(q,t,f,values[f.id])]));
 const idx=oldKey===null||oldKey===undefined?-1:t.rows.findIndex(r=>key(r[k.id])===key(oldKey));
 if(oldKey!==null&&oldKey!==undefined&&idx<0)fail('Enregistrement introuvable.');
 if(idx>=0)t.rows[idx]=row;else t.rows.push(row);
 });}
function removeRow(p,tid,id){return transact(p,q=>{const t=table(q,tid);if(!t)fail('Table introuvable.');t.rows=t.rows.filter(r=>key(r[pk(t).id])!==key(id));});}
function addTable(p,n,keyName,keyType){return transact(p,q=>{const kn=String(keyName||'').trim();if(!kn)fail('Définissez le nom de la clé primaire.');if(!['integer','text'].includes(keyType))fail('La clé primaire doit être de type entier ou texte.');q.tables.push({id:uid('t'),name:n.trim(),fields:[{id:uid('f'),name:kn,type:keyType,primary:true,required:true}],rows:[]});});}
function addField(p,tid,n,type,refTableId,required=false,options={}){return transact(p,q=>{const t=table(q,tid);if(!t)fail('Table introuvable.');const f={id:uid('f'),name:n.trim(),type,required:!!required,primary:false};if(type==='reference')f.refTableId=refTableId;if(type==='array')f.compute=options.compute||{kind:'makeArray',sources:options.sources||[]};if(type==='computed'){f.compute=options.compute;f.required=false;}for(const k of ['format','choices','choiceSource'])if(options[k]!==undefined)f[k]=options[k];if(Number.isFinite(options.min))f.min=options.min;if(Number.isFinite(options.max))f.max=options.max;t.fields.push(f);if(required)for(const s of q.screens.filter(s=>s.type==='form'&&s.tableId===tid))s.fields.push(f.id);for(const r of t.rows)r[f.id]=api.initialValue?api.initialValue(f):type==='boolean'?false:type==='text'||type==='image'?'':null;if(type==='reference')q.relations.push({id:uid('rel'),name:t.name+' → '+table(q,refTableId)?.name,childTableId:tid,childFieldId:f.id,parentTableId:refTableId});});}
function deleteField(p,tid,fid){return transact(p,q=>{const t=table(q,tid),f=field(t,fid);if(!f||f.primary)fail('La clé primaire ne peut pas être supprimée.');if(api.dependencies&&q.tables.some(qt=>qt.fields.some(qf=>computed(qf)&&qf.id!==fid&&api.dependencies(q,qt,qf).some(([ti,fi])=>ti===tid&&fi===fid))))fail('Cet attribut est utilisé par un calcul. Retirez ce calcul avant suppression.');if(q.screens.some(s=>s.fields.includes(fid)||s.itemExternalFieldId===fid||s.sort?.fieldId===fid||s.filters.some(x=>x.fieldId===fid)||s.components.some(c=>c.fieldId===fid||c.textFieldId===fid||c.type==='bar-chart'&&c.tableId===tid&&[c.axisFieldId,c.valueFieldId].includes(fid))||(s.design?.composition||[]).some(b=>['kickerFieldId','titleFieldId','textFieldId','imageField'].some(k=>b[k]===fid)))||q.actions.some(a=>a.fieldId===fid))fail('Cet attribut est utilisé dans un écran ou une action. Retirez ces usages avant de le supprimer.');const rel=q.relations.find(r=>r.childFieldId===fid);if(rel&&q.screens.some(s=>s.itemRelationId===rel.id||s.components.some(c=>c.relationId===rel.id)))fail('Cette relation est utilisée par une navigation ou un composant lié.');t.fields=t.fields.filter(x=>x.id!==fid);t.rows.forEach(r=>delete r[fid]);q.relations=q.relations.filter(r=>r.childFieldId!==fid);});}
// Dépendances d'une table conservées hors de celle-ci. Les relations de
// clés étrangères appartenant à la table sont supprimées avec elle, sauf si
// une autre configuration les utilise.
function tableDeletionDependencies(p,tid){
 const t=table(p,tid);if(!t)fail('Table introuvable.');
 const fieldIds=new Set(t.fields.map(f=>f.id));
 const ownedRelations=new Set(p.relations.filter(r=>r.kind!=='match'&&r.childTableId===tid).map(r=>r.id));
 const literalKeys=new Set(['name','description','text','message','url','src','value']);
 // Les valeurs fixes d'une action sont des données. Seules les clés du
 // dictionnaire désignent les attributs à modifier.
 function uses(node){
  if(!node||typeof node!=='object')return false;
  if(Array.isArray(node))return node.some(uses);
  for(const [k,v] of Object.entries(node)){
   if((/tableid$/i.test(k)&&v===tid)||(/relationid$/i.test(k)&&ownedRelations.has(v))||(/fieldid$/i.test(k)&&fieldIds.has(v)))return true;
   if(k==='fields'&&Array.isArray(v)&&v.some(id=>fieldIds.has(id)))return true;
   if(['values','sources','bindings'].includes(k)&&v&&typeof v==='object'){
    if(Object.keys(v).some(id=>fieldIds.has(id)))return true;
    if(k==='sources'&&Object.values(v).some(id=>fieldIds.has(id)))return true;
    if(k==='values')continue;
   }
   if(!literalKeys.has(k)&&uses(v))return true;
  }
  return false;
 }
 const reasons=[];
 for(const other of p.tables){
  if(other.id===tid)continue;
  for(const f of other.fields){
   if(f.type==='reference'&&f.refTableId===tid){reasons.push('Clé étrangère · '+other.name+' / '+f.name);continue;}
   if(f.choiceSource?.tableId===tid){reasons.push('Source de choix · '+other.name+' / '+f.name);continue;}
   let used=uses(f);
   if(f.compute?.kind==='formula'&&api.Formula){
    const info=api.Formula.inspect(p,other,f);
    used=used||info.deps.some(([id])=>id===tid)||info.relations.some(id=>ownedRelations.has(id))||uses(info.ast);
   }
   if(used)reasons.push('Attribut ou calcul · '+other.name+' / '+f.name);
  }
 }
 for(const r of p.relations)if(r.kind==='match'&&(r.sourceTableId===tid||r.targetTableId===tid))reasons.push('Correspondance · '+r.name);
 for(const sc of p.screens)if(uses(sc))reasons.push('Écran · '+sc.name);
 for(const a of p.actions)if(uses(a))reasons.push('Action · '+a.name);
 for(const f of p.globalFilters||[])if(uses(f))reasons.push('Filtre commun · '+(f.name||(p.preferences||[]).find(d=>d.id===f.preferenceId)?.name||f.id));
 return [...new Set(reasons)];
}
function removeTable(p,tid){return transact(p,q=>{
 const reasons=tableDeletionDependencies(q,tid);
 if(reasons.length)fail('Cette table est encore utilisée. Retirez les usages suivants avant de la supprimer :\n'+reasons.join('\n'));
 q.tables=q.tables.filter(t=>t.id!==tid);
 q.relations=q.relations.filter(r=>!(r.kind!=='match'&&r.childTableId===tid));
 });}
function match(p,t,r,f){const v=r[f.fieldId];let attr=field(t,f.fieldId),w=f.value;if(attr?.type==='computed')attr=api.resolvedField(p,t,attr);try{if(f.op!=='contains'&&f.op!=='empty')w=valueFor(p,t,attr,w);}catch{return false;}switch(f.op){case 'eq':return key(v)===key(w);case 'ne':return key(v)!==key(w);case 'contains':return String(v??'').toLocaleLowerCase('fr').includes(String(w??'').toLocaleLowerCase('fr'));case 'gt':return v>w;case 'gte':return v>=w;case 'lt':return v<w;case 'lte':return v<=w;case 'empty':return empty(v);default:return true;}}
function records(p,s,context,extraFilters=[]){const t=table(p,s.tableId);if(!t)return [];let rs=t.rows.slice();
 if(context?.relationId){const rel=p.relations.find(r=>r.id===context.relationId);if(!rel)return [];if(rel.kind==='match'){const st=table(p,rel.sourceTableId),source=st?.rows.find(r=>key(r[pk(st)?.id])===key(context.parentKey));rs=relationRows(p,rel,rel.sourceTableId,source);}else if(rel.childTableId===t.id)rs=rs.filter(r=>key(r[rel.childFieldId])===key(context.parentKey));}
 for(const f of [...s.filters,...extraFilters])rs=rs.filter(r=>match(p,t,r,f));
 if(s.sort?.fieldId){const {fieldId,direction}=s.sort;rs.sort((a,b)=>{let x=a[fieldId],y=b[fieldId];return (typeof x==='number'&&typeof y==='number'?x-y:String(x??'').localeCompare(String(y??''),'fr',{numeric:true}))*(direction==='desc'?-1:1);});}return rs;
}
function parseCSV(text){
 text=String(text).replace(/^\uFEFF/,'');let first=text.split(/\r?\n/)[0];const delim=(first.match(/;/g)||[]).length>(first.match(/,/g)||[]).length?';':',';let rows=[],r=[],s='',quoted=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){s+='"';i++;}else{quoted=false;closed=true;}}else s+=c;}
 else if(c==='"'&&s===''&&!closed)quoted=true;else if(c===delim){r.push(s);s='';closed=false;}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;r.push(s);if(r.some(x=>x!==''))rows.push(r);r=[];s='';closed=false;}else{if(closed&&c.trim())fail('CSV mal formé après un guillemet.');s+=c;}}
 if(quoted)fail('CSV : guillemet non fermé.');r.push(s);if(r.some(x=>x!==''))rows.push(r);if(rows.length<1)fail('Le CSV est vide.');if(rows.some(r=>r.length!==rows[0].length))fail('CSV : nombre de colonnes incohérent.');return rows;
}
function importCSV(p,tid,text){const data=parseCSV(text),t=table(p,tid),header=data.shift().map(s=>s.trim());if(new Set(header).size!==header.length)fail('CSV : en-têtes dupliqués.');const fs=header.map(h=>t.fields.find(f=>f.name===h||f.id===h));if(fs.some(f=>!f))fail('CSV : utilisez les noms exacts des attributs. Téléchargez un CSV comme modèle.');if(!fs.some(f=>f.primary))fail('Le CSV doit contenir la clé primaire.');return transact(p,q=>{const qt=table(q,tid);for(const cells of data){const vals=Object.fromEntries(fs.map((f,i)=>[f.id,cells[i]]));const row=Object.fromEntries(qt.fields.map(f=>[f.id,valueFor(q,qt,f,vals[f.id])]));qt.rows.push(row);}});}
function exportCSV(p,tid){const t=table(p,tid),cell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const fields=api.dataFields(t);return '\uFEFF'+[fields.map(f=>cell(f.name)).join(';'),...t.rows.map(r=>fields.map(f=>cell(typeof r[f.id]==='boolean'?r[f.id]?'Oui':'Non':r[f.id]&&typeof r[f.id]==='object'?JSON.stringify(r[f.id]):r[f.id])).join(';'))].join('\r\n');}
// Tables échangeables par nom, sans identifiants internes ni colonnes calculées.
const tableJSONName=s=>String(s??'').trim().toLocaleLowerCase('fr');
function exportTableJSON(p,tid){
 const t=table(p,tid);if(!t)fail('Table introuvable.');
 const fs=t.fields.filter(f=>!computed(f)),keyField=pk(t);
 const fields=fs.map(f=>{
  // Une clé étrangère est exportée avec le type de la clé primaire
  // correspondante, sans lien vers une autre table.
  const type=f.type==='reference'?pk(table(p,f.refTableId)).type:f.type;
  const out={name:f.name,type};
  if(f.required&&!f.primary)out.required=true;
  for(const k of ['min','max','format','choices'])if(f[k]!==undefined)out[k]=clone(f[k]);
  return out;
 });
 const doc={name:t.name,primaryKey:keyField.name,fields,rows:t.rows.map(r=>Object.fromEntries(fs.map(f=>[f.name,clone(r[f.id]??null)])))};
 const labelField=fs.find(f=>f.id===t.labelFieldId);
 if(labelField)doc.labelField=labelField.name;
 if(t.labelPrefix)doc.labelPrefix=t.labelPrefix;
 return doc;
}
function importTableJSON(p,doc){
 const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
 if(!obj(doc)||typeof doc.name!=='string'||!doc.name.trim())fail('Indiquez le nom de la table dans « name ».');
 const name=doc.name.trim(),same=(a,b)=>tableJSONName(a)===tableJSONName(b);
 if(p.tables.some(t=>same(t.name,name)))fail('Une table nommée « '+name+' » existe déjà. Choisissez un autre nom.');
 if(typeof doc.primaryKey!=='string'||!doc.primaryKey.trim())fail('Indiquez le nom de la clé primaire dans « primaryKey ».');
 const rows=doc.rows??[];if(!Array.isArray(rows)||rows.some(r=>!obj(r)))fail('« rows » doit être une liste d’objets.');
 // Sans description des champs, les types JSON simples sont déduits des lignes.
 function infer(n){
  const vs=rows.flatMap(r=>Object.entries(r).filter(([k,v])=>same(k,n)&&v!==null&&v!==undefined).map(([,v])=>v));
  if(!vs.length)return 'text';
  if(vs.every(v=>typeof v==='string'))return 'text';
  if(vs.every(v=>typeof v==='boolean'))return 'boolean';
  if(vs.every(v=>typeof v==='number'&&Number.isFinite(v)))return vs.every(Number.isSafeInteger)?'integer':'decimal';
  if(vs.every(v=>Array.isArray(v)&&v.every(x=>typeof x==='string')))return 'multiselect';
  fail('Type ambigu pour « '+n+' ». Décrivez son type dans « fields ».');
 }
 let specs=doc.fields;
 if(specs===undefined){
  const names=[];for(const r of rows)for(const k of Object.keys(r))if(!names.some(n=>same(n,k)))names.push(k);
  specs=names;
 }
 if(!Array.isArray(specs)||!specs.length)fail('Ajoutez « fields » ou des lignes permettant de déduire les attributs.');
 specs=specs.map(s=>typeof s==='string'?{name:s}:s);
 const allNames=new Set();
 for(const spec of specs)if(obj(spec)&&typeof spec.name==='string'){
  const n=tableJSONName(spec.name);if(allNames.has(n))fail('Attribut en double : '+spec.name);allNames.add(n);
 }
 // Les anciennes exportations peuvent décrire des colonnes calculées.
 // Leurs valeurs et leurs définitions ne font pas partie de la table importée.
 const ignored=new Set();
 specs=specs.filter(s=>{
  if(obj(s)&&(['array','computed'].includes(s.type)||s.compute!==undefined||s.resultType!==undefined)){
   if(typeof s.name==='string')ignored.add(tableJSONName(s.name));
   return false;
  }
  return true;
 });
 const seen=new Set(),allowed=TYPES.filter(x=>!['array','computed','reference'].includes(x));
 const defs=specs.map(s=>{
  if(!obj(s)||typeof s.name!=='string'||!s.name.trim())fail('Chaque attribut doit avoir un nom.');
  const n=s.name.trim(),k=tableJSONName(n);if(seen.has(k))fail('Attribut en double : '+n);seen.add(k);
  if(s.required!==undefined&&typeof s.required!=='boolean')fail('« required » doit être un booléen pour « '+n+' ».');
  // Une ancienne référence devient un attribut simple, même si sa table
  // cible n'existe pas encore. Le type est déduit de ses valeurs.
  let type=s.type;
  if(type==='reference'||(!type&&s.references!==undefined)){
   type=infer(n);
   if(!['text','integer'].includes(type))fail('Les valeurs de « '+n+' » doivent être du texte ou des entiers.');
  }else if(!type)type=infer(n);
  if(!allowed.includes(type))fail('Type non importable pour « '+n+' » : '+String(type)+'.');
  return {...s,name:n,type};
 });
 const primary=defs.find(f=>same(f.name,doc.primaryKey));if(!primary||!['text','integer'].includes(primary.type))fail('La clé primaire doit désigner un attribut de type text ou integer.');
 return transact(p,q=>{
  const t={id:uid('t'),name,fields:[],rows:[]};q.tables.push(t);
  for(const d of defs){
   const primaryKey=d===primary,f={id:uid('f'),name:d.name,type:d.type,primary:primaryKey,required:primaryKey||d.required===true};
   for(const k of ['min','max','format','choices'])if(d[k]!==undefined)f[k]=clone(d[k]);
   t.fields.push(f);
  }
  const findField=(t,n)=>typeof n==='string'?t?.fields.find(f=>same(f.name,n)):null;
  // Aucune relation ni source de choix liée n'est créée à l'import.
  if(doc.labelField!==undefined&&!ignored.has(tableJSONName(doc.labelField))){const f=findField(t,doc.labelField);if(!f)fail('Attribut de libellé introuvable.');t.labelFieldId=f.id;}
  if(doc.labelPrefix!==undefined)t.labelPrefix=doc.labelPrefix;
  for(let i=0;i<rows.length;i++){
   const values=new Map();
   for(const [k,v] of Object.entries(rows[i])){
    if(ignored.has(tableJSONName(k)))continue;
    const f=findField(t,k);if(!f)fail('Ligne '+(i+1)+' : attribut inconnu « '+k+' ».');
    if(values.has(f.id))fail('Ligne '+(i+1)+' : attribut répété « '+k+' ».');values.set(f.id,v);
   }
   const row={};
   for(const f of t.fields){
    const v=values.has(f.id)?values.get(f.id):api.initialValue(f);
    if(v!==null&&typeof v==='object'&&!['location','multiselect','images','files'].includes(f.type))fail('Ligne '+(i+1)+' : valeur complexe inattendue pour « '+f.name+' ».');
    try{row[f.id]=valueFor(q,t,f,v);}catch(e){fail('Ligne '+(i+1)+' : '+e.message);}
   }
   t.rows.push(row);
  }
 });
}

function blank(n='Mon application'){return {format:'GEAP',version:1,id:uid('project'),name:n,description:'Une application créée avec GEAP.',theme:{primary:'#177b69'},tables:[],relations:[],screens:[],actions:[],navigation:{items:[],formats:{phone:'auto',tablet:'auto',desktop:'auto'}},homeScreenId:''};}
const api={BAR_CHART_OPTIONS,barChartFields,barChartDefaults,THEMES,FONTS,appearance,contrast,onColor,computed,safeURL,imageSource,relationSource,relationTarget,relationRows,refreshComputed,addMatchRelation,removeMatchRelation,TYPES,SCREEN_TYPES,ACTION_TYPES,COMPONENT_TYPES,OPS,clone,uid,slug,esc,key,empty,safeImage,table,field,pk,screen,cast,valueFor,label,display,validate,assert,normalise,transact,nextKey,writeRow,removeRow,addTable,addField,deleteField,tableDeletionDependencies,removeTable,exportTableJSON,importTableJSON,match,records,parseCSV,importCSV,exportCSV,blank};
const advancedFactory=global.GEAPAdvancedCore;if(advancedFactory)Object.assign(api,advancedFactory(api));
const formulaFactory=global.GEAPFormulaCore;if(formulaFactory)api.Formula=formulaFactory(api);
const workflowFactory=global.GEAPWorkflowCore;if(workflowFactory)Object.assign(api,workflowFactory(api));
const responsiveFactory=global.GEAPResponsiveCore;if(responsiveFactory)api.Responsive=responsiveFactory(api);
const actionsFactory=global.GEAPActionsCore;if(actionsFactory)Object.assign(api,actionsFactory(api));
global.GEAPCore=api;
})(typeof window!=='undefined'?window:globalThis);

/* GEAP — adaptateurs physiques locaux. Aucun écran ne dépend d’IndexedDB. */
(function(g,factory){const api=factory(g.GEAPCore,g);g.GEAPStorage=api;})(typeof window!=='undefined'?window:globalThis,function(C,env){
'use strict';
class DataError extends Error{
 constructor(kind,code,message,cause){super(message);this.name='GEAPDataError';this.kind=kind;this.code=code;if(cause)this.cause=cause;}
}
const clone=v=>v===undefined?undefined:C.clone(v);
const asError=(e,kind='storage',code='STORAGE_FAILURE')=>e instanceof DataError?e:new DataError(kind,code,e?.name==='QuotaExceededError'?'Espace de stockage insuffisant. Exportez une sauvegarde de vos données.':e?.message||'Stockage local indisponible.',e);
class MemoryAdapter{
 constructor(state){this.kind='memory';this.capabilities={local:true,atomicSnapshot:true,persistent:false};this._state=clone(state);}
 async load(){return clone(this._state);}
 async save(state,{expectedRevision}={}){const revision=Number(this._state?.revision)||0;if(expectedRevision!==undefined&&expectedRevision!==revision)throw new DataError('conflict','STALE_REVISION','Les données ont changé. Rechargez avant de poursuivre.');this._state={...clone(state),revision:revision+1};return clone(this._state);}
 replacePreview(state){this._state=clone(state);}
 subscribeExternal(){return ()=>{};}
 async close(){}
}
class IndexedDBAdapter{
 constructor({projectId,path,databaseName,indexedDB,broadcast=true}={}){this.kind='indexeddb';this.capabilities={local:true,atomicSnapshot:true,persistent:true};this.name=databaseName||'geap-'+projectId+'-'+(path??new URL('.',env.location.href).pathname);this._idb=indexedDB||env.indexedDB;this._listeners=new Set();this._broadcast=broadcast;}
 async open(){
  if(this._db)return this._db;if(this._opening)return this._opening;
  this._opening=new Promise((resolve,reject)=>{if(!this._idb){reject(new DataError('storage','STORAGE_UNAVAILABLE','IndexedDB est indisponible dans ce navigateur.'));return;}let settled=false,req;
   try{req=this._idb.open(this.name,1);}catch(e){reject(asError(e));return;}
   // Stockage de l’état local de la PWA.
   req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('state'))req.result.createObjectStore('state');};
   req.onsuccess=()=>{if(settled){req.result.close();return;}settled=true;this._db=req.result;this._db.onversionchange=()=>{this._db?.close();this._db=null;this._opening=null;this._notify({type:'external'});};
    if(this._broadcast&&env.document&&env.BroadcastChannel){this._channel=new env.BroadcastChannel(this.name);this._channel.onmessage=()=>this._notify({type:'external'});}resolve(this._db);};
   req.onerror=()=>{if(!settled){settled=true;reject(asError(req.error));}};
   req.onblocked=()=>{if(!settled){settled=true;reject(new DataError('storage','STORAGE_BLOCKED','La base est bloquée par un autre onglet. Fermez cet onglet puis réessayez.'));}};
  });return this._opening;
 }
 async load(){const db=await this.open();return new Promise((resolve,reject)=>{let value,tx;try{tx=db.transaction('state','readonly');const req=tx.objectStore('state').get('data');req.onsuccess=()=>value=req.result;tx.oncomplete=()=>resolve(clone(value));tx.onabort=tx.onerror=()=>reject(asError(tx.error));}catch(e){reject(asError(e));}});}
 async save(state,{expectedRevision}={}){const db=await this.open(),input=clone(state);return new Promise((resolve,reject)=>{let tx,next,error;try{tx=db.transaction('state','readwrite');const store=tx.objectStore('state'),req=store.get('data');req.onsuccess=()=>{const current=req.result,revision=Number(current?.revision)||0;if(expectedRevision!==undefined&&revision!==expectedRevision||current&&current.projectId!==input.projectId){error=new DataError('conflict','STALE_REVISION','Les données ont changé dans un autre onglet. Rechargez avant de modifier.');tx.abort();return;}next={...input,revision:revision+1};store.put(next,'data');};
    tx.oncomplete=()=>{this._channel?.postMessage('changed');resolve(clone(next));};tx.onerror=()=>{error??=asError(tx.error);};tx.onabort=()=>reject(error||asError(tx.error));
   }catch(e){reject(asError(e));}});}
 _notify(event){for(const fn of this._listeners)try{fn(event);}catch{}}
 subscribeExternal(fn){this._listeners.add(fn);return ()=>this._listeners.delete(fn);}
 async close(){this._channel?.close();this._channel=null;this._db?.close();this._db=null;this._opening=null;this._listeners.clear();}
}
return {DataError,asError,MemoryAdapter,IndexedDBAdapter};
});

/* GEAP — services de données, invariants et notifications, indépendants du stockage. */
(function(g,factory){const api=factory(g.GEAPCore,g.GEAPStorage);g.GEAPData=api;})(typeof window!=='undefined'?window:globalThis,function(C,S){
'use strict';const {DataError,asError}=S;
const byId=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
function structure(p){return {
 tables:p.tables.map(t=>({id:t.id,fields:t.fields.map(f=>({id:f.id,type:f.type,primary:!!f.primary,refTableId:f.type==='reference'?(f.refTableId||''):'',resultType:f.type==='computed'?(f.resultType||'text'):''})).sort(byId)})).sort(byId),
 relations:p.relations.map(r=>({id:r.id,kind:r.kind||'fk',source:C.relationSource(r)||'',target:r.kind==='match'?r.targetTableId:r.childTableId,sourceField:r.sourceFieldId||'',targetField:r.targetFieldId||r.childFieldId||'',operator:r.operator||'',multiple:r.kind==='match'?r.multiple!==false:false})).sort(byId)
};}
const signature=p=>JSON.stringify(structure(p));
const schema=p=>({format:'GEAP_SCHEMA',version:1,projectId:p.id,tables:p.tables.map(t=>({id:t.id,name:t.name,fields:C.clone(C.dataFields(t))})),relations:C.clone(p.relations)});
const snapshot=(p,revision=0,localPreferences={})=>({format:'GEAP_DATA',version:1,projectId:p.id,modelSignature:signature(p),structure:structure(p),tables:p.tables.map(t=>({id:t.id,rows:C.clone(t.rows)})),revision,localPreferences:C.Actions.preferences(p,localPreferences)});
function fromSnapshot(seed,state){
 const mismatch=()=>{throw new DataError('validation','SCHEMA_MISMATCH','Le modèle de cette sauvegarde a changé. Exportez les données avant toute réinitialisation.');};
 if(!state||state.format!=='GEAP_DATA'||state.version!==1||state.projectId!==seed.id||!state.structure||JSON.stringify(state.structure)!==state.modelSignature)mismatch();
 const before=state.structure,after=structure(seed),same=state.modelSignature===signature(seed),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(!Array.isArray(before.tables)||!Array.isArray(before.relations))mismatch();
 if(!same){
  for(const old of before.tables){const next=after.tables.find(t=>t.id===old.id);if(!next||!Array.isArray(old.fields)||old.fields.some(f=>!equal(f,next.fields.find(n=>n.id===f.id))))mismatch();}
  if(before.relations.some(r=>!equal(r,after.relations.find(n=>n.id===r.id))))mismatch();
 }
 if(!Array.isArray(state.tables)||state.tables.length!==before.tables.length||new Set(state.tables.map(t=>t?.id)).size!==before.tables.length||state.tables.some(t=>!before.tables.some(x=>x.id===t?.id)||!Array.isArray(t.rows)))throw new DataError('validation','INVALID_BACKUP','Les tables de la sauvegarde sont incomplètes ou dupliquées.');
 try{
  const tables=seed.tables.map(t=>{
   const saved=state.tables.find(x=>x.id===t.id);if(!saved)return C.clone(t);
   const old=before.tables.find(x=>x.id===t.id),oldFields=new Set(old.fields.map(f=>f.id)),pk=C.pk(t);
   const rows=saved.rows.map(r=>{const initial=t.rows.find(x=>C.key(x[pk.id])===C.key(r[pk.id]));return Object.fromEntries(t.fields.map(f=>[f.id,oldFields.has(f.id)?r[f.id]:initial?.[f.id]??C.initialValue(f)]));});
   return {...t,rows};
  });
  return C.normalise({...seed,tables});
 }catch(e){if(!same)mismatch();throw asError(e,'validation','INVALID_DATA');}
}
class DataEngine{
 constructor(project,{adapter,preview=false}={}){
  try{this._project=C.normalise(project);}catch(e){throw asError(e,'validation','INVALID_MODEL');}this._seed=C.clone(this._project);this._values=C.Actions.defaults(this._project);this._stage=null;this._committingStage=false;this.adapter=adapter||new S.MemoryAdapter();this.isPreview=preview;this._revision=0;this._listeners=new Set();this._queue=Promise.resolve();this._external=false;this._state='opening';
  this._unwatch=this.adapter.subscribeExternal?.(()=>{this._external=true;this._emit({type:'external'});});
  if(preview){this.adapter.replacePreview(snapshot(this._project,0,this._values));this._state='ready';this.ready=Promise.resolve(this);}else{this.ready=this._open();this.ready.catch(()=>{});}
 }
 async _open(){try{
  const stored=await this.adapter.load();
  if(stored!==undefined&&stored!==null){
   try{
    this._project=fromSnapshot(this._seed,stored);this._values=C.Actions.preferences(this._project,stored.localPreferences||{});
    this._revision=Number(stored.revision)||0;
    if(stored.modelSignature!==signature(this._seed)||(Array.isArray(stored.pendingForms)&&stored.pendingForms.length)){
     const migrated=await this.adapter.save(snapshot(this._project,this._revision,this._values),{expectedRevision:this._revision});
     this._revision=Number(migrated.revision)||this._revision+1;
    }
   }catch(e){e.storedState=C.clone(stored);throw e;}
  }
  this._state='ready';this._emit({type:'load'});return this;
 }catch(e){this._state='blocked';this.error=asError(e);throw this.error;}}
 get status(){return this._state;}
 _visible(){return this._stage?.project||this._project;}
 _visibleValues(){return this._stage?.values||this._values;}
 get hasStage(){return !!this._stage;}
 get revision(){return this._revision;}
 committedProject(){return C.clone(this._project);}
 project(){return C.clone(this._visible());}
 get modelSignature(){return signature(this._project);}
 subscribe(fn){this._listeners.add(fn);return ()=>this._listeners.delete(fn);}
 _emit(event){for(const fn of this._listeners)try{fn({...event,revision:this._revision});}catch{}}
 _table(id){const t=C.table(this._visible(),id);if(!t)throw new DataError('validation','TABLE_NOT_FOUND','Table introuvable.');return t;}
 // Projection de lecture déjà chargée. Les rendus ne contactent jamais l’adaptateur.
 records(tableId,options={}){const t=this._table(tableId);let rows=C.filterRows(this._visible(),t,t.rows,{filters:options.filters||[],sort:options.sort});if(options.offset)rows=rows.slice(options.offset);if(options.limit!==undefined)rows=rows.slice(0,options.limit);return rows;}
 record(tableId,id){if(!tableId)return null;const t=this._table(tableId);return t.rows.find(r=>C.key(r[C.pk(t).id])===C.key(id))||null;}
 preferenceValues(){return C.clone(this._visibleValues());}
 preference(id){return this._visibleValues()[id];}
 setPreference(id,value){if(!(this._project.preferences||[]).some(x=>x.id===id)||typeof value!=='boolean')return Promise.reject(new DataError('validation','INVALID_PREFERENCE','Préférence locale invalide.'));return this._enqueue((p,values)=>{values[id]=value;return C.clone(p);},{type:'preference'});}
 viewRecords(tableId,options={}){let rows=C.Actions.filtered(this._visible(),this._visibleValues(),tableId,this.records(tableId,{...options,offset:undefined,limit:undefined}));if(options.offset)rows=rows.slice(options.offset);return options.limit===undefined?rows:rows.slice(0,options.limit);}
 screenRecords(screen,context={},extra=[]){if(screen.scopeRelationId&&(context.relationId!==screen.scopeRelationId||context.parentKey===null||context.parentKey===undefined))return [];return C.Actions.filtered(this._visible(),this._visibleValues(),screen.tableId,C.records(this._visible(),screen,context,extra));}
 sourceRecords(config,screen,row){const src=C.sourceRecords(this._visible(),{...config,limit:undefined},screen,row);if(src.table&&config.source!=='field')src.rows=C.Actions.filtered(this._visible(),this._visibleValues(),src.table.id,src.rows);if(config.limit)src.rows=src.rows.slice(0,config.limit);return src;}
 relatedRecords(relationId,tableId,row){const rel=this._visible().relations.find(r=>r.id===relationId);if(!rel)throw new DataError('validation','RELATION_NOT_FOUND','Relation introuvable.');return C.Actions.filtered(this._visible(),this._visibleValues(),C.relationTarget(rel,tableId),C.relationRows(this._visible(),rel,tableId,row));}
 choices(field,config={}){return C.choiceValues(this._project,field,config);}
 async getSchema(){await this.ready;return schema(this._project);}
 async getRecords(tableId,options={}){await this.ready;return C.clone(this.records(tableId,options));}
 async getRecord(tableId,id){await this.ready;return C.clone(this.record(tableId,id));}
 async queryRecords(tableId,filters=[],sort,options={}){return this.getRecords(tableId,{...options,filters,sort});}
 async getRelatedRecords(relationId,tableId,id){await this.ready;const row=this.record(tableId,id);if(!row)throw new DataError('validation','RECORD_NOT_FOUND','Enregistrement introuvable.');return C.clone(this.relatedRecords(relationId,tableId,row));}
 _enqueue(change,{type='commit',stageWhen=()=>null,checkpointWhen=()=>null}={}){
  const task=this._queue.then(async()=>{
   await this.ready;if(this._state==='closed')throw new DataError('connection','ENGINE_CLOSED','Le service de données est fermé.');
   if(this._external)throw new DataError('conflict','EXTERNAL_CHANGE','Les données ont changé dans un autre onglet. Rechargez la page avant de modifier.');
   const current=this._visible(),previousValues=this._visibleValues(),values=C.clone(previousValues);
   let q;try{q=change(current,values);C.assert(q);}catch(e){throw asError(e,'validation','INVALID_DATA');}
   const stageId=this._stage?.id||stageWhen();
   if(type==='workflow'&&JSON.stringify(q)===JSON.stringify(current)&&JSON.stringify(values)===JSON.stringify(previousValues)&&!stageId)return this.project();
   if(stageId){
    const checkpoint=checkpointWhen();
    if(checkpoint){
     C.assert(checkpoint.project);
     const state=await this.adapter.save(snapshot(checkpoint.project,this._revision,checkpoint.preferences),{expectedRevision:this._revision}).catch(e=>{throw asError(e);});
     this._project=checkpoint.project;this._values=checkpoint.preferences;this._revision=Number(state?.revision)||this._revision+1;
    }
    this._stage={id:stageId,project:q,values};
    this._emit({type:'stage'});return this.project();
   }
   const state=await this.adapter.save(snapshot(q,this._revision,values),{expectedRevision:this._revision}).catch(e=>{throw asError(e);});
   this._project=q;this._values=values;this._revision=Number(state?.revision)||this._revision+1;this._emit({type});return this.project();
  });this._queue=task.catch(()=>{});return task;
 }
 commitStage(id){
  const task=this._queue.then(async()=>{
   await this.ready;
   if(!this._stage||this._stage.id!==id)throw new Error('Ce formulaire n’est plus actif.');
   if(this._external)throw new DataError('conflict','EXTERNAL_CHANGE','Les données ont changé dans un autre onglet. Rechargez la page avant de modifier.');
   this._committingStage=true;
   try{
    const {project,values}=this._stage;
    const state=await this.adapter.save(snapshot(project,this._revision,values),{expectedRevision:this._revision}).catch(e=>{throw asError(e);});
    this._project=project;this._values=values;this._stage=null;this._revision=Number(state?.revision)||this._revision+1;
    this._emit({type:'commit'});return this.project();
   }finally{this._committingStage=false;}
  });this._queue=task.catch(()=>{});return task;
 }
 discardStage(id){
  if(!this._stage||this._stage.id!==id||this._committingStage)return false;
  this._stage=null;this._emit({type:'stage-discarded'});return true;
 }
 async runWorkflow(steps,context={},options={}){
  let effects,stageId=null,checkpoint=null;
  await this._enqueue((p,values)=>{
   const result=C.Actions.plan(p,values,steps,context);
   if(result.deletes&&!options.confirmed)throw new DataError('validation','CONFIRM_DELETE','Confirmez la suppression de cet enregistrement.');
   Object.assign(values,result.preferences);effects=result.effects;
   const created=new Set();const scan=list=>{for(const st of list||[]){if(st.type==='create-record'&&st.resultId)created.add(st.resultId);if(st.type==='condition'){scan(st.then);scan(st.else);}}};scan(steps);
   for(const e of effects){
    const target=C.screen(result.project,e.targetScreenId),ref=e.results?.[e.recordResultId];
    if(!['form','open'].includes(e.type)||target?.type!=='form'||!ref||!created.has(e.recordResultId))continue;
    stageId=this._stage?.id||C.uid('formstage');e.stageId=stageId;
   }
   if(stageId&&context.formValues)checkpoint=result.checkpoint;
   return result.project;
  },{type:'workflow',stageWhen:()=>stageId,checkpointWhen:()=>checkpoint});return effects;
 }
 async createRecord(tableId,data){const q=await this._enqueue(p=>C.writeRow(p,tableId,null,data));const t=C.table(q,tableId);return C.clone(t.rows.at(-1));}
 async updateRecord(tableId,id,patch){let newKey;const q=await this._enqueue(p=>{const t=C.table(p,tableId),old=t?.rows.find(r=>C.key(r[C.pk(t).id])===C.key(id));if(!old)throw new DataError('validation','RECORD_NOT_FOUND','Enregistrement introuvable.');const values={...old,...patch};newKey=values[C.pk(t).id];return C.writeRow(p,tableId,id,values);});return C.clone(C.table(q,tableId).rows.find(r=>C.key(r[C.pk(C.table(q,tableId)).id])===C.key(newKey)));}
 async deleteRecord(tableId,id){return this._enqueue(p=>{if(!this.record(tableId,id))throw new DataError('validation','RECORD_NOT_FOUND','Enregistrement introuvable.');return C.removeRow(p,tableId,id);});}
 async replaceData(project){return this._enqueue(current=>{if(project.id!==current.id||signature(project)!==signature(current))throw new DataError('validation','SCHEMA_MISMATCH','Le remplacement des données exige un modèle identique.');return C.normalise({...current,tables:current.tables.map(t=>({...t,rows:C.table(project,t.id)?.rows||[]}))});});}
 async exportData(){await this._queue;await this.ready;return snapshot(this._project,this._revision,this._values);}
 async importData(state){await this.ready;const project=fromSnapshot(this._seed,state);const values=C.Actions.preferences(project,state.localPreferences||{});return this._enqueue((p,current)=>{for(const id of Object.keys(current))delete current[id];Object.assign(current,values);return C.normalise({...p,tables:project.tables});});}
 updatePreview(project){if(!this.isPreview||this.adapter.kind!=='memory')throw new DataError('validation','PREVIEW_ONLY','Le modèle ne peut être changé que dans l’éditeur.');let q;try{q=C.normalise(project);}catch(e){throw asError(e,'validation','INVALID_MODEL');}const sameProject=q.id===this._project.id;this._project=q;this._seed=C.clone(q);this._revision=0;this._values=C.Actions.preferences(q,sameProject?this._values:{});this._stage=null;this.adapter.replacePreview(snapshot(q,0,this._values));this._external=false;this._emit({type:'presentation'});}
 async resetAfterBackup({confirmed=false}={}){if(!confirmed||this.error?.code!=='SCHEMA_MISMATCH')throw new DataError('validation','EXPLICIT_RESET_REQUIRED','Exportez d’abord les anciennes données et confirmez la réinitialisation.');const old=this.error.storedState,revision=Number(old?.revision)||0;await this.adapter.save(snapshot(this._seed),{expectedRevision:revision});return true;}
 async close(){await this._queue;if(this._stage)this.discardStage(this._stage.id);this._unwatch?.();this._listeners.clear();await this.adapter.close();this._state='closed';}
}
const createPreview=project=>new DataEngine(project,{preview:true});
const createLocal=(project,options={})=>new DataEngine(project,{adapter:new S.IndexedDBAdapter({projectId:project.id,...options})});
return {DataEngine,DataError,MemoryAdapter:S.MemoryAdapter,IndexedDBAdapter:S.IndexedDBAdapter,createPreview,createLocal,signature,schema,snapshot,fromSnapshot};
});

