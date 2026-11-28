// Prüfdienst im Netz von Gluetun (TrueNAS-Betriebsart). Auf TrueNAS gibt es kein `docker exec`;
// statt des bisherigen vpn-probe-Aufrufs läuft deshalb ein kleiner Dienst im selben Netz wie
// qBittorrent und beantwortet – nur mit Schlüssel und nur über 127.0.0.1 des NAS erreichbar – die
// beiden Prüfungen, die StackPilot vor dem Freigeben von Downloads verlangt:
//   identity  – Ausgang ist Mullvad (am.i.mullvad.net)
//   isolation – Tunnel kontrolliert anhalten, dann darf nichts mehr hinaus (TCP, DNS/UDP, HTTPS)
// Die Logik entspricht probeProgram in vpn.js.
// Zusätzlich (YouTube-Ausweg für Couchdeck, ersetzt `docker exec … vpn-probe`): CONNECT nur zu YouTube-/Google-Namen auf
// Port 443, nur mit Schlüssel – die Verbindung entsteht im Netz von Gluetun, also durch den Tunnel samt Ausfallsperre.
export const VPN_PROBE_SERVER = `import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import { readFileSync } from 'node:fs';
const port = Number(process.env.PROBE_PORT || 0);
const key = () => readFileSync('/run/stackpilot/control_key', 'utf8').trim();
async function control(status){const r=await fetch('http://127.0.0.1:8000/v1/vpn/status',{method:status?'PUT':'GET',headers:{'X-API-Key':key(),'Content-Type':'application/json'},body:status?JSON.stringify({status}):undefined,signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('control');return r.json();}
async function identity(){const r=await fetch('https://am.i.mullvad.net/json',{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('identity');const j=await r.json();if(j.mullvad_exit_ip!==true)throw Error('not-mullvad');return true;}
function udp(){return new Promise(resolve=>{const s=dgram.createSocket('udp4');const finish=v=>{clearTimeout(t);s.close();resolve(v)};const t=setTimeout(()=>finish(false),3000);s.on('message',()=>finish(true));s.on('error',()=>finish(false));s.send(Buffer.from('123401000001000000000000076578616d706c6503636f6d0000010001','hex'),53,'8.8.8.8');});}
function tcp(host,p){return new Promise(resolve=>{const s=net.createConnection({host,port:p});const done=v=>{s.destroy();resolve(v)};s.setTimeout(3000,()=>done(false));s.on('connect',()=>done(true));s.on('error',()=>done(false));});}
async function isolation(){let stopped=false;try{await control('stopped');stopped=true;for(let n=0;n<15;n++){if((await control()).status==='stopped')break;await new Promise(r=>setTimeout(r,500));}if((await control()).status!=='stopped')throw Error('not-stopped');const reach=await Promise.all([tcp('1.1.1.1',443),tcp('8.8.8.8',53),udp()]);if(reach.some(Boolean))throw Error('egress-leak');let escaped=false;try{await identity();escaped=true;}catch{}if(escaped)throw Error('https-leak');if((await control()).status!=='stopped')throw Error('reconnected-during-check');return true;}finally{if(stopped)await control('running');}}
let busy=false;
const ALLOWED=/(^|\\.)(youtube\\.com|googlevideo\\.com|ytimg\\.com|ggpht\\.com|google\\.com|googleapis\\.com|gstatic\\.com|youtube-nocookie\\.com|youtu\\.be)$/i;
let tunnels=0;
const server=http.createServer(async (req,res)=>{
  const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
  if(req.method!=='POST'||!['/identity','/isolation'].includes(req.url))return send(404,{});
  if(req.headers['x-stackpilot-key']!==key())return send(403,{});
  if(busy)return send(409,{passed:false,error:'busy'});
  busy=true;
  try{await (req.url==='/identity'?identity():isolation());send(200,{passed:true});}
  catch(e){send(200,{passed:false,error:String(e.message).slice(0,40)});}
  finally{busy=false;}
});
server.on('connect',(req,sock)=>{
  sock.on('error',()=>{});
  const m=/^([a-z0-9.-]{1,253}):443$/i.exec(String(req.url||''));
  if(req.headers['x-stackpilot-key']!==key()||!m||!ALLOWED.test(m[1]))return sock.end('HTTP/1.1 403 Forbidden\\r\\n\\r\\n');
  if(tunnels>=32)return sock.end('HTTP/1.1 503 Service Unavailable\\r\\n\\r\\n');
  tunnels++;let done=false;
  const up=net.connect({host:m[1].toLowerCase(),port:443});up.setNoDelay(true);
  const bye=()=>{if(done)return;done=true;tunnels--;up.destroy();sock.destroy();};
  let open=false;
  up.on('connect',()=>{open=true;sock.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');sock.pipe(up);up.pipe(sock);});
  up.on('error',()=>{if(open||done)return bye();done=true;tunnels--;sock.end('HTTP/1.1 502 Bad Gateway\\r\\n\\r\\n');});
  up.on('close',bye);sock.on('close',bye);
});
server.on('clientError',(_e,s)=>s.destroy());
server.listen(port,'0.0.0.0');
`;
