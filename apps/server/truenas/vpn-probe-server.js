// Prüfdienst im Netz von Gluetun (TrueNAS-Betriebsart). Auf TrueNAS gibt es kein `docker exec`;
// statt des bisherigen vpn-probe-Aufrufs läuft deshalb ein kleiner Dienst im selben Netz wie
// qBittorrent und beantwortet – nur mit Schlüssel und nur über 127.0.0.1 des NAS erreichbar – die
// beiden Prüfungen, die StackPilot vor dem Freigeben von Downloads verlangt:
//   identity  – Ausgang ist Mullvad (am.i.mullvad.net)
//   isolation – Tunnel kontrolliert anhalten, dann darf nichts mehr hinaus (TCP, DNS/UDP, HTTPS)
// Die Logik entspricht probeProgram in vpn.js.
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
http.createServer(async (req,res)=>{
  const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
  if(req.method!=='POST'||!['/identity','/isolation'].includes(req.url))return send(404,{});
  if(req.headers['x-stackpilot-key']!==key())return send(403,{});
  if(busy)return send(409,{passed:false,error:'busy'});
  busy=true;
  try{await (req.url==='/identity'?identity():isolation());send(200,{passed:true});}
  catch(e){send(200,{passed:false,error:String(e.message).slice(0,40)});}
  finally{busy=false;}
}).listen(port,'0.0.0.0');
`;
