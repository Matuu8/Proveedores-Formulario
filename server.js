// Servidor de Grupo Slots - sin dependencias. Uso:  node server.js
// Sirve las páginas y guarda cada formulario recibido en su propia carpeta dentro de /carpetas
const http=require('http'),fs=require('fs'),path=require('path');
const PORT=process.env.PORT||3000;
const USER=(process.env.COMPRAS_USER||'compras').toLowerCase(), PASS=process.env.COMPRAS_PASS||'Slots2026!';
const ROOT=__dirname, DATA=path.join(ROOT,'carpetas');
fs.mkdirSync(DATA,{recursive:true});
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.mp4':'video/mp4','.ico':'image/x-icon','.json':'application/json'};
const send=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
const authed=req=>{const h=req.headers.authorization||'';if(!h.startsWith('Basic '))return false;const [u,...p]=Buffer.from(h.slice(6),'base64').toString().split(':');return u.toLowerCase()===USER&&p.join(':')===PASS};
const readBody=(req,max=80*1024*1024)=>new Promise((ok,ko)=>{let n=0;const c=[];req.on('data',d=>{n+=d.length;if(n>max){ko(new Error('Archivo demasiado grande'));req.destroy();return}c.push(d)});req.on('end',()=>ok(Buffer.concat(c).toString()));req.on('error',ko)});
const slug=s=>String(s||'sin-nombre').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40)||'sin-nombre';
const pad=n=>String(n).padStart(2,'0');
const safeName=n=>path.basename(String(n||'archivo')).replace(/[^A-Za-z0-9._\-]+/g,'_').slice(-80)||'archivo';
// Guarda una lista [{name,mimeType,base64}] como archivos sueltos en dir/sub y devuelve su detalle
const saveFiles=(dir,sub,list)=>{const d=path.join(dir,sub);fs.rmSync(d,{recursive:true,force:true});const out=[];
  (Array.isArray(list)?list:[]).forEach((f,i)=>{if(!f||!f.base64)return;fs.mkdirSync(d,{recursive:true});
    const stored=pad(i+1)+'_'+safeName(f.name);const buf=Buffer.from(f.base64,'base64');fs.writeFileSync(path.join(d,stored),buf);
    out.push({name:f.name||stored,file:stored,mimeType:f.mimeType||'',kb:Math.round(buf.length/1024)})});return out};
const validId=id=>/^[A-Za-z0-9_\-]+$/.test(id)&&fs.existsSync(path.join(DATA,id,'datos.json'));
const readMeta=id=>JSON.parse(fs.readFileSync(path.join(DATA,id,'datos.json'),'utf8'));
const writeMeta=(id,m)=>fs.writeFileSync(path.join(DATA,id,'datos.json'),JSON.stringify(m,null,2));

http.createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://x');const p=decodeURIComponent(u.pathname);
    if(p.startsWith('/api/')){
      if(p==='/api/ping')return send(res,200,{ok:true});
      // Alta de un envío (la hace el proveedor desde el formulario: pública)
      if(p==='/api/envios'&&req.method==='POST'){
        const b=JSON.parse(await readBody(req));
        if(!b.pdfBase64)return send(res,400,{error:'Falta el PDF'});
        const d=new Date();
        const id=`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${slug(b.meta&&b.meta.razon)}${b.meta&&b.meta.cuit?'_'+String(b.meta.cuit).replace(/\D/g,''):''}`;
        const dir=path.join(DATA,id);fs.mkdirSync(dir,{recursive:true});
        fs.writeFileSync(path.join(dir,'1_Proveedor_Formulario_y_documentacion.pdf'),Buffer.from(b.pdfBase64,'base64'));
        const extra={};
        if(b.formPdfBase64){fs.writeFileSync(path.join(dir,'1b_Proveedor_Formulario.pdf'),Buffer.from(b.formPdfBase64,'base64'));extra.tieneFormulario=true}
        const archivos=saveFiles(dir,'archivos_proveedor',b.archivos);
        writeMeta(id,{...(b.meta||{}),...extra,archivos,id,creado:d.toISOString(),estado:'pendiente',comprasEnviado:false});
        return send(res,200,{ok:true,id});
      }
      if(!authed(req))return send(res,401,{error:'No autorizado'});
      if(p==='/api/envios'&&req.method==='GET'){
        const list=fs.readdirSync(DATA).filter(validId).map(readMeta).sort((a,b)=>b.creado.localeCompare(a.creado));
        return send(res,200,list);
      }
      if(p==='/api/base-datos'&&req.method==='GET'){
        const list=fs.readdirSync(DATA).filter(validId).map(readMeta).filter(x=>x.baseDatosEnviado).sort((a,b)=>String(b.baseDatosFecha||'').localeCompare(String(a.baseDatosFecha||'')));
        return send(res,200,list);
      }
      const m=p.match(/^\/api\/envios\/([^/]+)\/(pdf|estado|compras|sistemas|archivo)$/);
      if(m&&validId(m[1])){
        const id=m[1],dir=path.join(DATA,id);
        if(m[2]==='pdf'&&req.method==='GET'){
          const tipo=u.searchParams.get('tipo');
          const f=tipo==='compras'?'2_Compras_Formulario_completado.pdf':tipo==='sistemas'?'3_Sistemas_Formulario_final.pdf':tipo==='formulario'?'1b_Proveedor_Formulario.pdf':'1_Proveedor_Formulario_y_documentacion.pdf';
          const fp=path.join(dir,f);if(!fs.existsSync(fp))return send(res,404,{error:'No existe'});
          res.writeHead(200,{'Content-Type':'application/pdf','Content-Length':fs.statSync(fp).size,'Cache-Control':'no-store'});return fs.createReadStream(fp).pipe(res);
        }
        if(m[2]==='archivo'&&req.method==='GET'){
          const meta=readMeta(id),src=u.searchParams.get('src')==='compras'?'compras':'proveedor';
          const it=(src==='compras'?meta.adjuntosCompras:meta.archivos)||[];const a=it[parseInt(u.searchParams.get('i'),10)];
          if(!a||!a.file)return send(res,404,{error:'No existe'});
          const fp=path.join(dir,src==='compras'?'adjuntos_compras':'archivos_proveedor',path.basename(a.file));
          if(!fs.existsSync(fp))return send(res,404,{error:'No existe'});
          res.writeHead(200,{'Content-Type':a.mimeType||'application/octet-stream','Content-Length':fs.statSync(fp).size,'Cache-Control':'no-store'});return fs.createReadStream(fp).pipe(res);
        }
        if(m[2]==='estado'&&req.method==='POST'){
          const b=JSON.parse(await readBody(req,1e5));if(!['pendiente','lista'].includes(b.estado))return send(res,400,{error:'Estado inválido'});
          const meta=readMeta(id);meta.estado=b.estado;meta.estadoFecha=new Date().toISOString();writeMeta(id,meta);return send(res,200,meta);
        }
        if(m[2]==='compras'&&req.method==='POST'){
          const b=JSON.parse(await readBody(req));if(!b.pdfBase64)return send(res,400,{error:'Falta el PDF'});
          fs.writeFileSync(path.join(dir,'2_Compras_Formulario_completado.pdf'),Buffer.from(b.pdfBase64,'base64'));
          // Se guarda SOLO el PDF de Compras + su documentación adicional. El PDF del proveedor (usado para autocompletar) no se vuelve a enviar.
          const datos={...(b.datos||{})};['archivos','extraAttachments','pdfBase64','website','id','creado','estado','adjuntosCompras','baseDatosEnviado'].forEach(k=>delete datos[k]);
          const adjuntosCompras=saveFiles(dir,'adjuntos_compras',b.adjuntos);
          const meta=readMeta(id);Object.assign(meta,datos,{adjuntosCompras,comprasEnviado:true,comprasFecha:new Date().toISOString()});writeMeta(id,meta);return send(res,200,meta);
        }
        if(m[2]==='sistemas'&&req.method==='POST'){
          const b=JSON.parse(await readBody(req));if(!b.pdfBase64)return send(res,400,{error:'Falta el PDF final de Sistemas'});
          const meta=readMeta(id);if(!meta.comprasEnviado)return send(res,409,{error:'Compras todavía no envió el PDF de esta carpeta'});
          fs.writeFileSync(path.join(dir,'3_Sistemas_Formulario_final.pdf'),Buffer.from(b.pdfBase64,'base64'));
          const datos=b.datos||{};
          Object.assign(meta,datos,{baseDatosEnviado:true,baseDatosFecha:new Date().toISOString(),baseDatosPdf:'3_Sistemas_Formulario_final.pdf'});
          writeMeta(id,meta);return send(res,200,{ok:true,id,meta});
        }
      }
      return send(res,404,{error:'No encontrado'});
    }
    // Archivos estáticos (nunca server.js ni las carpetas)
    let rel=p==='/'?'/index.html':p;const fp=path.normalize(path.join(ROOT,rel));
    const base=path.basename(fp);
    if(!fp.startsWith(ROOT+path.sep)||fp.startsWith(DATA)||base==='server.js'||base.startsWith('.')||!MIME[path.extname(fp)]||!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){res.writeHead(404);return res.end('No encontrado')}
    res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]});fs.createReadStream(fp).pipe(res);
  }catch(e){send(res,500,{error:e.message})}
}).listen(PORT,'0.0.0.0',()=>console.log(`\nGrupo Slots funcionando en  http://localhost:${PORT}\nLos formularios recibidos se guardan en: ${DATA}\n`));
