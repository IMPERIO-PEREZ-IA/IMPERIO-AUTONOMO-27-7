const http = require('node:http');
const PORT = Number(process.env.PORT || 3000);
const allowedOrigin = process.env.FRONTEND_ORIGIN || 'https://imperio-autonomo-27-7.onrender.com';
const send = (res, status, data) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
};
const server = http.createServer((req,res) => {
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
    return send(res,200,{ok:true,service:'IMPERIO AUTÓNOMO 27-7 API',version:'1.0.0',features:{scriptDrafts:true,videoUpload:false,socialPublishing:false,backgroundAutomation:false},message:'API activa. Generación audiovisual e integraciones sociales aún no habilitadas.'});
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
