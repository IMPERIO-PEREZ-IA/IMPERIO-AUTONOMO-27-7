const http = require('node:http');
const crypto = require('node:crypto');
const { S3Client, HeadBucketCommand } = require('@aws-sdk/client-s3');
const PORT = Number(process.env.PORT || 3000);
const allowedOrigin = process.env.FRONTEND_ORIGIN || 'https://imperio-autonomo-27-7.onrender.com';
const r2Configured = Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET_NAME);
const r2 = r2Configured ? new S3Client({
  region: 'auto',
  endpoint: 'https://' + process.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY }
}) : null;
const aiToken = process.env.HF_TOKEN || '';
const aiModel = process.env.HF_MODEL || 'Qwen/Qwen3.8-27B:cheapest';

const ownerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
const ownerPassword = process.env.OWNER_PASSWORD || '';
const ownerSessionSecret = process.env.OWNER_SESSION_SECRET || '';
const ownerAuthConfigured = Boolean(ownerEmail && ownerPassword.length >= 14 && ownerSessionSecret.length >= 32);
const ownerLoginAttempts = new Map();
const constantTimeEqual = (a,b) => {
  const aa=Buffer.from(String(a)),bb=Buffer.from(String(b));
  return aa.length===bb.length && crypto.timingSafeEqual(aa,bb);
};
const signOwnerSession = payload => {
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig=crypto.createHmac('sha256',ownerSessionSecret).update(body).digest('base64url');
  return body+'.'+sig;
};
const verifyOwnerSession = req => {
  if(!ownerAuthConfigured)return false;
  const cookies=Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),decodeURIComponent(x.slice(i+1))]}));
  const token=cookies.imperio_owner_session||'';
  const [body,sig]=token.split('.');
  if(!body||!sig)return false;
  const expected=crypto.createHmac('sha256',ownerSessionSecret).update(body).digest('base64url');
  if(!constantTimeEqual(sig,expected))return false;
  try{const payload=JSON.parse(Buffer.from(body,'base64url').toString());return payload.email===ownerEmail&&Number(payload.exp)>Date.now();}catch{return false;}
};
const ownerCookie=(value,maxAge)=>'imperio_owner_session='+encodeURIComponent(value)+'; HttpOnly; Secure; SameSite=None; Path=/; Max-Age='+maxAge;
const requestIsSameSite=(req)=>req.headers.origin===allowedOrigin;
const send = (res, status, data) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
};
const readBody = (req, res, callback) => {
  let body = '';
  req.on('data', chunk => {
    body += chunk;
    if (body.length > 30000) { send(res,413,{error:'Solicitud demasiado grande'}); req.destroy(); }
  });
  req.on('end', () => {
    try { callback(JSON.parse(body || '{}')); }
    catch { send(res,400,{error:'JSON no válido.'}); }
  });
};
async function askCreativeModel({system,user,maxTokens=2400}) {
  if (!aiToken) return {configured:false};
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch('https://router.huggingface.co/v1/chat/completions', {
      method:'POST',
      headers:{'Authorization':'Bearer '+aiToken,'Content-Type':'application/json'},
      body:JSON.stringify({model:aiModel,messages:[{role:'system',content:system},{role:'user',content:user}],temperature:0.85,top_p:0.9,max_tokens:maxTokens}),
      signal:controller.signal
    });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) {
      const err = new Error(response.status===402 || response.status===429 ? 'El proveedor alcanzó un límite o requiere saldo. No se realizó ningún cargo desde este programa.' : 'El proveedor de IA no pudo completar la solicitud.');
      err.status = response.status;
      throw err;
    }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('El modelo no devolvió texto.');
    return {configured:true,text:text.trim()};
  } finally { clearTimeout(timeout); }
}
const server = http.createServer(async (req,res) => {
  const origin = req.headers.origin;
  if (origin && origin === allowedOrigin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Credentials','true'); res.setHeader('Vary','Origin'); }
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, 'http://localhost');
  if(req.method==='GET' && url.pathname==='/api/owner/session'){
    return send(res,200,{ok:true,authenticated:verifyOwnerSession(req),configured:ownerAuthConfigured});
  }
  if(req.method==='POST' && url.pathname==='/api/owner/login'){
    if(!requestIsSameSite(req))return send(res,403,{error:'Origen no autorizado.'});
    if(!ownerAuthConfigured)return send(res,503,{error:'El acceso privado aún no está configurado por el administrador del servidor.'});
    const ip=req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown';
    const now=Date.now(),record=ownerLoginAttempts.get(ip)||{count:0,reset:now+15*60*1000};
    if(now>record.reset){record.count=0;record.reset=now+15*60*1000;}
    if(record.count>=5)return send(res,429,{error:'Demasiados intentos. Espera 15 minutos.'});
    return readBody(req,res,data=>{
      const email=String(data.email||'').trim().toLowerCase(),password=String(data.password||'');
      if(!constantTimeEqual(email,ownerEmail)||!constantTimeEqual(password,ownerPassword)){
        record.count++;ownerLoginAttempts.set(ip,record);return send(res,401,{error:'Correo o contraseña incorrectos.'});
      }
      ownerLoginAttempts.delete(ip);
      const token=signOwnerSession({email:ownerEmail,exp:Date.now()+8*60*60*1000});
      res.setHeader('Set-Cookie',ownerCookie(token,8*60*60));
      return send(res,200,{ok:true,authenticated:true});
    });
  }
  if(req.method==='POST' && url.pathname==='/api/owner/logout'){
    if(!requestIsSameSite(req))return send(res,403,{error:'Origen no autorizado.'});
    res.setHeader('Set-Cookie',ownerCookie('',0));
    return send(res,200,{ok:true});
  }
  if(req.method==='GET' && url.pathname==='/api/owner/social/status'){
    if(!verifyOwnerSession(req))return send(res,401,{error:'Inicia sesión como propietario.'});
    const configured={
      meta:Boolean(process.env.META_APP_ID&&process.env.META_APP_SECRET),
      tiktok:Boolean(process.env.TIKTOK_CLIENT_KEY&&process.env.TIKTOK_CLIENT_SECRET),
      youtube:Boolean(process.env.GOOGLE_CLIENT_ID&&process.env.GOOGLE_CLIENT_SECRET)
    };
    return send(res,200,{ok:true,platforms:[
      {id:'meta',name:'Facebook + Instagram',appConfigured:configured.meta,note:'Una app de Meta; permisos por producto.'},
      {id:'tiktok',name:'TikTok',appConfigured:configured.tiktok,note:'App oficial y Content Posting API.'},
      {id:'youtube',name:'YouTube',appConfigured:configured.youtube,note:'Proyecto Google Cloud y OAuth 2.0.'}
    ],message:'Solo se verifica la presencia de variables privadas. OAuth, tokens y publicación no están implementados.'});
  }

  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/status')) {
    return send(res,200,{ok:true,service:'IMPERIO AUTÓNOMO 27-7 API',version:'1.3.0',features:{scriptDrafts:true,episodicSeriesPlanning:true,creativeModelConfigured:Boolean(aiToken),cloudflareR2Configured:r2Configured,videoUpload:false,videoRendering:false,socialPublishing:false,backgroundAutomation:false},message:'Planificación disponible. El motor creativo requiere configuración privada del proveedor.'});
  }
  if (req.method === 'GET' && url.pathname === '/api/social/status') {
    const configured = {
      meta: Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET),
      tiktok: Boolean(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET),
      youtube: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHANNEL_ID)
    };
    return send(res,200,{ok:true,platforms:[
      {id:'instagram',name:'Instagram',provider:'Meta',appConfigured:configured.meta,accountConnected:false,readyToPublish:false,requirement:'Cuenta profesional (Creador o Empresa) y permisos de publicación aprobados.'},
      {id:'facebook',name:'Facebook',provider:'Meta',appConfigured:configured.meta,accountConnected:false,readyToPublish:false,requirement:'Publicación mediante Páginas administradas; no perfiles personales.'},
      {id:'tiktok',name:'TikTok',provider:'TikTok',appConfigured:configured.tiktok,accountConnected:false,readyToPublish:false,requirement:'Login Kit, Content Posting API, autorización video.publish y auditoría para publicación pública.'},
      {id:'youtube',name:'YouTube',provider:'Google',appConfigured:configured.youtube,accountConnected:false,readyToPublish:false,requirement:'YouTube Data API y autorización OAuth 2.0.'},
      {id:'telegram',name:'Telegram',provider:'Telegram Bot API',appConfigured:configured.telegram,accountConnected:false,readyToPublish:false,requirement:'Bot autorizado como administrador del canal de destino.'}
    ],security:{credentialsStoredOnServerOnly:true,oauthTokenStorageImplemented:false,publishingImplemented:false},message:'Panel de estado inicial. Aún no se ha conectado ninguna cuenta ni está habilitada la publicación.'});
  }
  if (req.method === 'GET' && url.pathname === '/api/ai/status') {
    return send(res,200,{ok:true,provider:'Hugging Face Inference Providers',configured:Boolean(aiToken),model:aiToken?aiModel:null,ready:Boolean(aiToken),message:aiToken?'Motor de texto configurado. El uso depende de la cuota y precio del proveedor.':'Motor de IA aún no conectado. No se necesita ni se acepta ninguna clave en el navegador.'});
  }
  if (req.method === 'POST' && url.pathname === '/api/creative') {
    return readBody(req,res,async data => {
      const premise=String(data.premise||'').trim().slice(0,1600);
      const genre=String(data.genre||'Comedia').slice(0,60);
      const format=String(data.format||'Caricatura 2D').slice(0,60);
      const minutes=Number(data.minutes||3);
      const episode=Number(data.episode||1);
      const totalEpisodes=Number(data.totalEpisodes||1);
      if(!premise) return send(res,400,{error:'Escribe una idea para la historia.'});
      if(!Number.isFinite(minutes)||minutes<1||minutes>30||!Number.isInteger(episode)||!Number.isInteger(totalEpisodes)||episode<1||totalEpisodes<episode||totalEpisodes>10) return send(res,400,{error:'Revisa la duración y el número de episodio.'});
      if(!aiToken) return send(res,503,{error:'El motor creativo todavía no está conectado. El plan por plantillas sigue disponible.'});
      try {
        const result=await askCreativeModel({
          system:'Eres IMPERIO CREATIVO, guionista y editor de historias originales en español. Crea contenido novedoso, coherente, apto para público general y útil para producción audiovisual. No imites personajes protegidos ni reproduzcas obras existentes. Los conflictos y batallas deben ser claramente ficticios, no gráficos y sin instrucciones de daño real. Entrega estructura clara con título, logline, personajes, escenas numeradas, descripción visual, diálogos originales, narración, sonido y cierre/gancho. Ajusta la extensión a la duración solicitada; si no cabe, indica que es un primer borrador ampliable. No inventes hechos reales ni fuentes.',
          user:'Desarrolla el episodio '+episode+' de '+totalEpisodes+'. Idea: '+premise+'. Género: '+genre+'. Formato visual: '+format+'. Duración objetivo de este episodio: '+minutes+' minutos. Mantén continuidad con una temporada y crea personajes originales. Incluye guion de producción detallado.',
          maxTokens:3000
        });
        return send(res,200,{ok:true,provider:'Hugging Face Inference Providers',model:aiModel,script:result.text,disclaimer:'Guion generado por IA: requiere revisión editorial, comprobación de derechos y adaptación a la duración final.'});
      } catch(error) {
        console.error('Creative model error:',error.status||error.name||'Error');
        return send(res,error.status===429||error.status===402?429:502,{error:error.message||'No se pudo generar el guion. Inténtalo más tarde.'});
      }
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/storage/status') {
    if (!r2Configured) return send(res,200,{ok:true,provider:'Cloudflare R2',configured:false,ready:false,message:'Faltan las variables privadas de configuración de R2 en el servidor.'});
    try {
      await r2.send(new HeadBucketCommand({Bucket:process.env.R2_BUCKET_NAME}));
      return send(res,200,{ok:true,provider:'Cloudflare R2',configured:true,ready:true,message:'El bucket de almacenamiento está conectado.'});
    } catch (error) {
      console.error('R2 bucket check failed:', error.name || 'StorageError');
      return send(res,503,{ok:false,provider:'Cloudflare R2',configured:true,ready:false,message:'No se pudo verificar el bucket. Revisa la configuración privada del servidor.'});
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/series-plan') {
    return readBody(req,res,data => {
      const premise = String(data.premise || '').trim().slice(0,1000);
      const genre = String(data.genre || 'Aventura').trim().slice(0,40);
      const format = String(data.format || 'Video con actores').trim().slice(0,50);
      const totalMinutes = Number(data.totalMinutes);
      const episodeCount = Number(data.episodeCount);
      if (!premise) return send(res,400,{error:'Escribe la idea principal de la serie.'});
      if (![20,25,30].includes(totalMinutes)) return send(res,400,{error:'La duración total debe ser 20, 25 o 30 minutos.'});
      if (!Number.isInteger(episodeCount) || episodeCount < 1 || episodeCount > 10) return send(res,400,{error:'Elige entre 1 y 10 episodios.'});
      const base = Math.floor(totalMinutes / episodeCount);
      const remainder = totalMinutes % episodeCount;
      const beats = [['Presentación','Presenta el mundo, los personajes y el problema central.','Cierra con una pregunta que invite a continuar.'],['Primer intento','Los personajes prueban una solución y descubren una dificultad.','Introduce una sorpresa o un malentendido.'],['Complicación','Una nueva información cambia lo que creían saber.','Deja una pista para el siguiente episodio.'],['Alianza','Los personajes colaboran y muestran sus diferencias.','Termina con una decisión importante.'],['Giro central','La historia revela una verdad inesperada.','Abre un nuevo objetivo para el grupo.'],['Reto mayor','El plan se pone a prueba con obstáculos ficticios.','Cierra en suspenso, sin violencia gráfica.'],['Consecuencias','Los personajes afrontan los resultados de sus decisiones.','Prepara el desenlace.'],['Plan final','El equipo organiza una solución y cada personaje aporta algo.','Un último imprevisto eleva la tensión.'],['Clímax','Se resuelve el conflicto principal mediante ingenio y cooperación.','Deja una emoción o pregunta final.'],['Cierre','Concluye los arcos de los personajes y deja opción a otra temporada.','Cierra la temporada.']];
      const episodes = Array.from({length:episodeCount},(_,i)=>{
        const beat=beats[i] || ['Nueva aventura','Desarrolla una consecuencia de la historia.','Deja un gancho para continuar.'];
        return {episode:i+1,title:'Episodio '+(i+1)+': '+beat[0],minutes:base+(i<remainder?1:0),purpose:beat[1],scenes:['Escena 1 · Apertura y objetivo: '+premise,'Escena 2 · Desarrollo: '+beat[1],'Escena 3 · Cierre: '+beat[2]],scriptSections:['Descripción visual y ambiente','Narración y diálogos originales','Indicaciones de sonido y música con licencia','Transición y continuidad'],ending:beat[2]};
      });
      return send(res,200,{ok:true,plan:{title:'Plan de serie · '+premise.slice(0,90),premise,genre,format,totalMinutes,episodeCount,averageEpisodeMinutes:Number((totalMinutes/episodeCount).toFixed(1)),episodes,productionChecklist:['Biblia de serie: premisa, tono, público y personajes','Guion completo de cada episodio con diálogos originales','Storyboard y lista de escenas','Voces, música y efectos con derechos o licencias','Subtítulos, portada y formatos vertical/horizontal','Revisión de datos, derechos de imagen y música','Revisión humana antes de publicar'],disclaimer:'Este es un esquema inicial generado por plantillas, no un guion completo ni un video renderizado. Requiere desarrollo creativo, revisión y herramientas de producción.'}});
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/script') {
    return readBody(req,res,data => {
      const topic=String(data.topic || '').trim().slice(0,300);
      const tone=String(data.tone || 'Informativo').trim().slice(0,40);
      if(!topic) return send(res,400,{error:'Escribe el tema del video.'});
      const script={title:topic,tone,opening:'Hoy vamos a hablar sobre '+topic+'.',points:['Presenta el contexto de forma sencilla.','Explica tres ideas importantes con ejemplos.','Cierra con una recomendación o reflexión útil.'],closing:'¿Qué opinas? Comparte tu comentario.',disclaimer:'Borrador generado por reglas básicas; revisa los datos antes de publicarlo.'};
      return send(res,200,{ok:true,script});
    });
  }
  return send(res,404,{error:'Ruta no encontrada'});
});
server.listen(PORT,'0.0.0.0',()=>console.log('IMPERIO AUTÓNOMO API listening on '+PORT));
