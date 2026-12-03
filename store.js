// Almacenamiento de envíos de proveedores - Grupo Slots.
// Modo "gas":   Google Apps Script + Drive (compartido entre todos los equipos y navegadores). ES EL PRINCIPAL.
// Modo "server": server.js (carpetas reales) - solo si GAS_URL está vacío.
// Modo "local":  respaldo en este navegador (IndexedDB), solo para pruebas.
(function(){
  // URL de la implementación de Apps Script (termina en /exec). Si la cambiás, solo editás esta línea.
  const GAS_URL='https://script.google.com/macros/s/AKfycbx8w62IM4DJwdKKJDiCELfCvKuiew_SXH7nSHTgJ90usqw8tBt0iP6bBB5xtacFT8e2Lw/exec';

  // Despierta el servidor de Google apenas carga la página, así el primer envío no espera el arranque.
  try{if(GAS_URL)fetch(GAS_URL,{mode:'no-cors',cache:'no-store'}).catch(()=>{})}catch(e){}

  let mode=null,dbp=null;
  const b64ToBlob=(b64,type='application/pdf')=>{const bin=atob(b64),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type})};
  const key=()=>{try{return sessionStorage.getItem('gs_key')||''}catch(e){return ''}};
  const auth=()=>{const t=key();return t?{Authorization:'Basic '+t}:{}};

  // Llamada al Apps Script. Se usa text/plain para evitar el preflight CORS (Apps Script no lo soporta).
  async function gasUna(action,data){
    let r;
    try{r=await fetch(GAS_URL,{method:'POST',redirect:'follow',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action,key:key(),...data})})}
    catch(e){const x=new Error('No se pudo conectar con el servidor de Google. Revisá tu conexión e intentá de nuevo.');x.reintentable=true;throw x}
    let j;
    try{j=await r.json()}
    catch(e){const x=new Error('El servidor de Google no respondió como se esperaba. Verificá que la implementación del Apps Script tenga acceso "Cualquier persona".');x.reintentable=true;throw x}
    if(j&&j.error)throw new Error(j.error);
    return j;
  }
  // Reintenta solo errores de red (no el alta 'create', para no duplicar carpetas).
  async function gas(action,data={}){
    const intentos=action==='create'?1:3;let ultimo;
    for(let i=0;i<intentos;i++){
      try{return await gasUna(action,data)}
      catch(e){ultimo=e;if(!e.reintentable)throw e;await new Promise(ok=>setTimeout(ok,1200*(i+1)))}
    }
    throw ultimo;
  }

  // Sube documentos de a 3 a la vez (el primero solo, porque prepara la carpeta). Mucho más rápido que de a uno.
  async function subirLista(accion,id,lista,onProgress,primeroSolo){
    const total=lista.length;let iniciados=0,sig=0;
    const subir=async i=>{if(onProgress)onProgress(++iniciados,total,lista[i].name);
      await gas(accion,{id,index:i,file:{name:lista[i].name,mimeType:lista[i].mimeType||'',base64:lista[i].base64}})};
    if(primeroSolo&&total){await subir(0);sig=1}
    const n=Math.min(3,total-sig);
    await Promise.all(Array.from({length:Math.max(0,n)},async()=>{while(sig<total){const i=sig++;await subir(i)}}));
  }
  const sinDatos=lista=>lista.map(a=>({name:a.name,mimeType:a.mimeType||'',kb:Math.round(a.base64.length*0.75/1024)}));

  async function detect(){
    if(mode)return mode;
    if(GAS_URL){mode='gas';return mode}
    if(location.protocol==='http:'||location.protocol==='https:'){
      try{const r=await fetch('api/ping',{cache:'no-store'});if(r.ok&&(await r.json()).ok){mode='server';return mode}}catch(e){}
    }
    mode='local';return mode;
  }
  // Las páginas preguntan por 'local' para mostrar el aviso de "modo prueba": con Apps Script no corresponde.
  const publicMode=async()=>{const m=await detect();return m==='gas'?'server':m};

  function db(){
    if(dbp)return dbp;
    dbp=new Promise((ok,ko)=>{const r=indexedDB.open('gruposlots-compras',1);r.onupgradeneeded=()=>r.result.createObjectStore('envios',{keyPath:'id'});r.onsuccess=()=>ok(r.result);r.onerror=()=>ko(r.error)});
    return dbp;
  }
  const tx=async(fn,write)=>{const d=await db();return new Promise((ok,ko)=>{const t=d.transaction('envios',write?'readwrite':'readonly');const r=fn(t.objectStore('envios'));t.oncomplete=()=>ok(r&&r.result);t.onerror=()=>ko(t.error)})};
  const pad=n=>String(n).padStart(2,'0');
  const api=async(url,opt={})=>{const r=await fetch(url,{cache:'no-store',...opt,headers:{'Content-Type':'application/json',...auth(),...(opt.headers||{})}});if(!r.ok){let m='Error '+r.status;try{m=(await r.json()).error||m}catch(e){}throw new Error(m)}return r};

  window.SlotsStore={
    detect:publicMode,
    async create(meta,pdfBase64,extra={}){
      const archivos=extra.archivos||[];
      const m=await detect();
      if(m==='gas'){return (await gas('create',{meta,pdfBase64,formPdfBase64:extra.formPdfBase64,archivos})).id}
      if(m==='server'){const r=await api('api/envios',{method:'POST',body:JSON.stringify({meta,pdfBase64,formPdfBase64:extra.formPdfBase64,archivos})});return (await r.json()).id}
      const d=new Date();const id=`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${String(meta.razon||'envio').replace(/[^A-Za-z0-9]+/g,'_').slice(0,30)}_${Math.random().toString(36).slice(2,6)}`;
      await tx(s=>s.put({...meta,id,creado:d.toISOString(),estado:'pendiente',comprasEnviado:false,pdf:b64ToBlob(pdfBase64),pdfForm:extra.formPdfBase64?b64ToBlob(extra.formPdfBase64):null,tieneFormulario:!!extra.formPdfBase64,
        archivos:archivos.map(a=>({name:a.name,mimeType:a.mimeType||'',kb:Math.round(a.base64.length*0.75/1024)})),archivosData:archivos.map(a=>b64ToBlob(a.base64,a.mimeType||'application/octet-stream'))}),true);return id;
    },
    async list(){
      const m=await detect();
      if(m==='gas')return gas('list');
      if(m==='server')return (await api('api/envios')).json();
      const all=await tx(s=>s.getAll());return all.map(({pdf,pdfCompras,pdfForm,pdfSistemas,archivosData,adjuntosData,...m})=>m).sort((a,b)=>b.creado.localeCompare(a.creado));
    },
    // Lista de envíos ya cargados por Sistemas (para el panel Base de datos)
    async baseDatos(){
      const m=await detect();
      if(m==='gas')return gas('baseDatos');
      if(m==='server')return (await api('api/base-datos')).json();
      return (await this.list()).filter(x=>x.baseDatosEnviado);
    },
    async pdf(id,tipo='proveedor'){
      const m=await detect();
      if(m==='gas'){const j=await gas('pdf',{id,tipo});return b64ToBlob(j.base64,j.mimeType||'application/pdf')}
      if(m==='server'){const r=await api(`api/envios/${encodeURIComponent(id)}/pdf?tipo=${tipo}`);return r.blob()}
      const rec=await tx(s=>s.get(id));return tipo==='compras'?rec.pdfCompras:tipo==='formulario'?rec.pdfForm:tipo==='sistemas'?rec.pdfSistemas:rec.pdf;
    },
    async archivo(id,i,src='proveedor'){
      const m=await detect();
      if(m==='gas'){const j=await gas('archivo',{id,i,src});return b64ToBlob(j.base64,j.mimeType||'application/octet-stream')}
      if(m==='server'){const r=await api(`api/envios/${encodeURIComponent(id)}/archivo?i=${i}&src=${src}`);return r.blob()}
      const rec=await tx(s=>s.get(id));return (src==='compras'?rec.adjuntosData:rec.archivosData)[i];
    },
    // quien='compras' mueve solo el estado de Compras; sin 'quien' mueve el de Sistemas
    async setEstado(id,estado,quien){
      const m=await detect();
      if(m==='gas')return gas('estado',{id,estado,quien});
      if(m==='server'){return (await api(`api/envios/${encodeURIComponent(id)}/estado`,{method:'POST',body:JSON.stringify({estado})})).json()}
      const rec=await tx(s=>s.get(id));if(quien==='compras'){rec.estadoCompras=estado}else{rec.estado=estado}rec.estadoFecha=new Date().toISOString();await tx(s=>s.put(rec),true);return rec;
    },
    // onProgress(n,total,nombre) es opcional: sirve para mostrar el avance al subir cada documento.
    async saveCompras(id,pdfBase64,datos,adjuntos=[],onProgress){
      const m=await detect();
      if(m==='gas'){
        const lista=(adjuntos||[]).filter(a=>a&&a.base64);
        await gas('comprasInicio',{id,pdfBase64,datos});
        await subirLista('comprasAdjunto',id,lista,onProgress,false);
        return gas('comprasFin',{id,total:lista.length,adjuntos:sinDatos(lista)});
      }
      if(m==='server'){return (await api(`api/envios/${encodeURIComponent(id)}/compras`,{method:'POST',body:JSON.stringify({pdfBase64,datos,adjuntos})})).json()}
      const rec=await tx(s=>s.get(id));Object.assign(rec,datos||{},{estadoCompras:'lista',comprasEnviado:true,comprasFecha:new Date().toISOString(),pdfCompras:b64ToBlob(pdfBase64),
        adjuntosCompras:adjuntos.map(a=>({name:a.name,mimeType:a.mimeType||'',kb:Math.round(a.base64.length*0.75/1024)})),adjuntosData:adjuntos.map(a=>b64ToBlob(a.base64,a.mimeType||'application/octet-stream'))});await tx(s=>s.put(rec),true);return rec;
    },
    // adjuntos = documentos propios de Sistemas; opts.sinCompras = carpeta nueva creada por Sistemas
    async saveSistemas(id,pdfBase64,datos,adjuntos=[],onProgress,opts={}){
      const m=await detect();
      if(m==='gas'){
        const lista=(adjuntos||[]).filter(a=>a&&a.base64);
        await subirLista('sistemasAdjunto',id,lista,onProgress,true);
        return gas('sistemas',{id,pdfBase64,datos,totalAdjuntos:lista.length,adjuntos:sinDatos(lista),sinCompras:!!opts.sinCompras});
      }
      if(m==='server'){return (await api(`api/envios/${encodeURIComponent(id)}/sistemas`,{method:'POST',body:JSON.stringify({pdfBase64,datos})})).json()}
      const rec=await tx(s=>s.get(id));Object.assign(rec,datos||{},{estado:'lista',baseDatosEnviado:true,baseDatosFecha:new Date().toISOString(),pdfSistemas:b64ToBlob(pdfBase64)});await tx(s=>s.put(rec),true);return rec;
    },
    // --- Base de datos de Sistemas (solo con Apps Script): estados compartidos entre equipos ---
    hasGas:!!GAS_URL,
    estadosBD(){return gas('estadosBD')},
    setSoftland(ids,val){return gas('setSoftland',{ids,val:!!val})},
    programarBorrado(id,ts){return gas('programarBorrado',{id,ts})},
    cancelarBorrado(id){return gas('cancelarBorrado',{id})},
    purgarEnvio(id){return gas('purgarEnvio',{id})},
    b64ToBlob
  };
})();
