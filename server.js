const http = require('node:http');
const { S3Client, HeadBucketCommand } = require('@aws-sdk/client-s3');
const PORT = Number(process.env.PORT || 3000);
const allowedOrigin = process.env.FRONTEND_ORIGIN || 'https://imperio-autonomo-27-7.onrender.com';
const r2Configured = Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET_NAME);
const r2 = r2Configured ? new S3Client({
  region: 'auto',
  endpoint: 'https://' + process.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
  }
}) : null;
const send = (res, status, data) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
};
const server = http.createServer(async (req,res) => {
  const origin = req.headers.origin;
  if (origin && origin === allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary','Origin');
  }
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/status')) {
    return send(res,200,{ok:true,service:'IMPERIO AUTÓNOMO 27-7 API',version:'1.1.0',features:{scriptDrafts:true,cloudflareR2Configured:r2Configured,videoUpload:false,socialPublishing:false,backgroundAutomation:false},message:'API activa. El almacenamiento R2 requiere configurar las credenciales privadas y completar el flujo seguro de carga.'});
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
  if (req.method === 'POST' && url.pathname === '/api/script') {
    let body=''; req.on('data',chunk=>{body+=chunk;if(body.length>20000){send(res,413,{error:'Solicitud demasiado grande'});req.destroy();}});
    req.on('end',()=>{
      try {
        const data=JSON.parse(body || '{}');
        const topic=String(data.topic || '').trim().slice(0,300);
        const tone=String(data.tone || 'Informativo').trim().slice(0,40);
        if(!topic) return send(res,400,{error:'Escribe el tema del video.'});
        const script={
          title:topic,
          tone,
          opening:'Hoy vamos a hablar sobre '+topic+'.',
          points:['Presenta el contexto de forma sencilla.','Explica tres ideas importantes con ejemplos.','Cierra con una recomendación o reflexión útil.'],
          closing:'¿Qué opinas? Comparte tu comentario.',
          disclaimer:'Borrador generado por reglas básicas; revisa los datos antes de publicarlo.'
        };
        return send(res,200,{ok:true,script});
      } catch { return send(res,400,{error:'JSON no válido.'}); }
    });
    return;
  }
  return send(res,404,{error:'Ruta no encontrada'});
});
server.listen(PORT,'0.0.0.0',()=>console.log('IMPERIO AUTÓNOMO API listening on '+PORT));
