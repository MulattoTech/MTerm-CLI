// SPDX-License-Identifier: MIT
// Explicit opt-in, local-only, read-only dashboard. No secrets or tool payloads.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFleetSnapshot, checkFleetDirectory } from './fleet-telemetry.js';

const CSS = `
:root{color-scheme:dark;font:14px/1.5 system-ui,sans-serif;background:#090f1d;color:#e9f1ff}
*{box-sizing:border-box}body{margin:0;min-height:100vh}header{border-bottom:1px solid #273450;padding:23px max(24px,calc((100vw - 1180px)/2))}
h1{font-size:clamp(24px,4vw,34px);margin:0}h2{font-size:17px;margin:0 0 12px}h3{font-size:14px;margin:0 0 8px}
p{color:#aebcd0}small,.muted{color:#a0b0c9}main{max-width:1180px;margin:auto;padding:28px 24px 70px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,245px),1fr));gap:16px}
.box{padding:19px;background:#121c30;border:1px solid #293952;border-radius:13px;min-width:0}
.metric{font-size:35px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.15;color:#dcecff}
section{margin-top:25px}.bar{height:9px;background:#263751;border-radius:5px;overflow:hidden}
.fill{height:100%;width:0;background:#639cff;transition:width .25s}.row{display:flex;justify-content:space-between;gap:12px}
.stack{display:grid;gap:15px}.status{font-size:11px;border-radius:99px;background:#24334a;padding:3px 8px;text-transform:uppercase}
.active{background:#133c32;color:#a4ebcd}.stale{background:#473a26;color:#ffe2ac}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid #2d3d56;text-align:left;padding:10px 8px;word-break:break-word}
th{color:#a9bbd5}button{padding:9px 14px;color:#edf4ff;background:#23436f;border:1px solid #376197;border-radius:8px;cursor:pointer}
code{color:#a9c9ff}a{color:#9bc0ff}strong{color:#e6f4ff}
@media(max-width:620px){header{padding:20px}main{padding:18px}.box{padding:15px}table{font-size:12px}}
`;
const CLIENT = `
'use strict';
const names=['read','write','process','git','configuration','extensions','other'];
const $=id=>document.getElementById(id);
function element(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;}
function replace(id,children){$(id).replaceChildren(...children);}
function counts(d){
 $('instances').textContent=d.activeInstances+' / '+d.totalInstances;
 $('requests').textContent=d.activeRequests;
 $('jobs').textContent=d.activeOwnedJobs;
 $('calls').textContent=d.totalCalls;
 $('failures').textContent=d.failedCalls;
 $('stamp').textContent='Updated '+new Date(d.observedAt).toLocaleTimeString();
 const root=$('categories');root.replaceChildren();
 for(const key of names){
   const panel=element('div',undefined,'box');
   const header=element('div',undefined,'row');
   header.append(element('strong',key),element('span',d.percentages[key]+'% ('+d.categories[key]+')','muted'));
   const bar=element('div',undefined,'bar'),fill=element('div',undefined,'fill');
   fill.style.width=Math.max(0,Math.min(100,d.percentages[key]))+'%';
   bar.append(fill);panel.append(header,bar);root.append(panel);
 }
 const cards=[];
 for(const x of d.instances){
   const card=element('article',undefined,'box');
   const row=element('div',undefined,'row');
   row.append(element('strong',x.label),element('span',x.status,'status '+x.status));
   card.append(row,element('p','PID '+x.pid+' - In-flight '+(x.status==='active'?x.activeRequests:'not current')+' - Owned jobs '+(x.status==='active'?x.ownedRunningJobs:'not current')+' - Calls '+x.totalCalls),
       element('small','MCP client-reported: '+(x.clientReportedName||'unknown')+' (not authenticated)'),
       element('small','Last heartbeat '+new Date(x.heartbeatAt).toLocaleString()+' - Label is operator-supplied'));
   const details=element('p','Read '+x.categories.read+' - Write '+x.categories.write+' - Process '+x.categories.process+' - Git '+x.categories.git+' - Errors '+x.failedCalls,'muted');
   card.append(details,element('small','This instance: read '+x.percentages.read+'%, write '+x.percentages.write+'%, process '+x.percentages.process+'%, git '+x.percentages.git+'%, extensions '+x.percentages.extensions+'%'));cards.push(card);
 }
 replace('instance-list',cards.length?cards:[element('p','No opt-in MTerm MCP instances have published local telemetry yet.','muted')]);
 const events=d.instances.flatMap(x=>x.recent.map(e=>({...e,instance:x.label})))
   .sort((a,b)=>b.at.localeCompare(a.at)).slice(0,30);
 const lines=[];
 for(const x of events){
   const tr=element('tr');for(const v of [new Date(x.at).toLocaleTimeString(),x.instance,x.tool,x.category,x.outcome,x.durationMs+' ms'])tr.append(element('td',v));lines.push(tr);
 }
 replace('recent',lines.length?lines:[element('tr','No measured tool calls yet.')]);
 $('note').textContent=d.note+' Tokens/quota: Not measured. Models/clients: operator labels, not verified provider identity.';
}
let busy=false;
async function refresh(){
 if(busy)return;busy=true;
 try{const r=await fetch('/api/fleet',{cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('HTTP '+r.status);
 counts(await r.json());$('error').textContent='';}
 catch(e){$('error').textContent='Telemetry unavailable: '+e.message;}
 finally{busy=false;}
}
$('refresh').addEventListener('click',refresh);refresh();setInterval(()=>{if(!document.hidden)refresh();},2500);
`;
const PAGE =
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MTerm Fleet Activity</title><style>` +
  CSS +
  `</style></head>
<body><header><div class="row"><div><h1>MTerm Fleet Activity</h1><p>Observed local MCP instances - No inferred job or model usage</p></div>
<div><button id="refresh">Refresh</button><small id="stamp"></small></div></div></header>
<main><div class="grid" aria-label="Measured activity">
<div class="box"><h2>Active MCP instances</h2><div class="metric" id="instances">-</div></div>
<div class="box"><h2>In-flight tool calls</h2><div class="metric" id="requests">-</div></div>
<div class="box"><h2>Running owned jobs</h2><div class="metric" id="jobs">-</div></div>
<div class="box"><h2>Observed tool calls</h2><div class="metric" id="calls">-</div></div>
<div class="box"><h2>Failed tool calls</h2><div class="metric" id="failures">-</div></div></div>
<p id="error" role="alert"></p><section><h2>Tool category distribution</h2><div id="categories" class="grid"></div></section>
<section><h2>Tracked instances</h2><p>Opt-in sessions only; stale sessions are not counted as running.</p><div id="instance-list" class="grid"></div></section>
<section class="box"><h2>Recent tool activity</h2><div style="overflow-x:auto"><table><thead>
<tr><th>Time</th><th>Instance</th><th>Tool</th><th>Category</th><th>Outcome</th><th>Duration</th></tr>
</thead><tbody id="recent"></tbody></table></div></section>
<p id="note" class="muted">Tokens/quota: Not measured.</p>
</main><script>` +
  CLIENT +
  `</script></body></html>`;
export async function startFleetDashboard(directory: string, port = 18735) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Fleet dashboard port invalid.');
  const root = await checkFleetDirectory(directory);
  const hash = createHash('sha256').update(CLIENT).digest('base64');
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'sha256-" +
        hash +
        "'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    // Reject DNS rebinding / hostile browser origins even though the listener
    // is bound exclusively to IPv4 loopback. No auth or write APIs exist here.
    const expectedHost = '127.0.0.1:' + req.socket.localPort;
    if (
      req.headers.host !== expectedHost ||
      (req.headers.origin && req.headers.origin !== 'http://' + expectedHost)
    ) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('Method not allowed');
      return;
    }
    if (req.url === '/api/fleet') {
      try {
        const body = JSON.stringify(await readFleetSnapshot(root));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? '' : body);
      } catch {
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"error":"telemetry_unavailable"}');
      }
      return;
    }
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? '' : PAGE);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return { server, url: 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/' };
}
