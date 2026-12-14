/* ---------- Config & state ---------- */
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const CFG={nominalRpm:2400,ambient:28,baseTemp:42,warnT:55,critT:70,warnRpm:1800,critRpm:300};
fetch("./config.json").then(response=>{if(!response.ok)throw new Error("config.json unavailable");return response.json();}).then(config=>{Object.assign(CFG,config); const thr=document.querySelector("#thr"); if(thr)thr.querySelectorAll("[data-k]").forEach(input=>{if(CFG[input.dataset.k]!==undefined)input.value=CFG[input.dataset.k];});}).catch(error=>console.warn("Using default settings:",error.message));
const S={buf:[],alerts:[],active:{},run:true,sc:"Normal operation",fan:"ok",air:1,target:2400,rpm:2400,temp:42,nid:1,filter:"all",view:"dash",an:null,status:"Normal",liveConnected:false,liveHasTemp:false,liveHasRpm:false,liveHasDetection:false,detected:null,lastReceivedAt:null};
const cls={Normal:"ok",Warning:"warn",Critical:"crit"};
const fmt=d=>d.toLocaleTimeString([],{hour12:false});
const MACHINE=[["Machine","Wei Huan Knitting Machine"],["Controller","ESP32"],["Sensors","MH optical fork (binary)"],["Connectivity","Wi-Fi"],["Data source","Simulator (demo)"]];
$("#mi1").innerHTML=$("#mi2").innerHTML=MACHINE.map(([k,v])=>`<span>${k}</span><b${k==="Data source"?` data-source-label`:""}>${v}</b>`).join("");
function updateConnectionUI(){
  const status=$("#connectionStatus");
  status.textContent=S.liveConnected?"ESP32 connected · AES-GCM":"Demo data: ESP32 not connected";
  status.className="pill "+(S.liveConnected?"live":"demo");
  $("#runpill").textContent=S.liveConnected?(S.liveHasDetection?"Encrypted sensor live":"Encrypted telemetry live"):(S.run?"Simulation running":"Simulation paused");
  $("#runpill").classList.toggle("live",S.liveConnected||S.run);
  $("#tempSource").textContent=S.liveConnected&&S.liveHasTemp?"ESP32 · AES-GCM":"Sensor (demo)";
  $("#rpmSource").textContent=S.liveConnected&&S.liveHasRpm?"ESP32 · AES-GCM":"Sensor (demo)";
  $("#srcsel").value=S.liveConnected?"aes":"simulator";
  document.querySelectorAll("[data-source-label]").forEach(el=>el.textContent=S.liveConnected?(S.liveHasDetection?"ESP32 binary sensor (AES-GCM)":S.liveHasTemp?"ESP32 (AES-GCM)":"ESP32 telemetry (AES-GCM)"):"Simulator (demo)");
  const forkState=$("#forkState");
  forkState.textContent=S.liveConnected&&S.liveHasDetection?(S.detected?"Detected":"Not detected"):"Waiting for ESP32";
  forkState.className=S.liveConnected&&S.liveHasDetection?(S.detected?"c-ok":"c-warn"):"";
  $("#forkSource").textContent=S.liveConnected&&S.liveHasDetection?"ESP32 · AES-GCM":"Binary state";
}

/* ---------- Analysis (simulated, rule-based) ---------- */
function analyze(){
  const b=S.buf,n=b.length,r=b[n-1],k=Math.min(8,n-1);
  const rate=k>0?(r.tempC-b[n-1-k].tempC)/k:0;
  const loss=clamp((CFG.nominalRpm-r.rpm)/CFG.nominalRpm);
  let score=Math.round(100*(.5*loss+.3*clamp((r.tempC-CFG.baseTemp)/(CFG.critT-CFG.baseTemp))+.2*clamp(rate/1.5)));
  if(r.rpm<CFG.critRpm)score=Math.max(score,90);
  const risk=score<30?"Low":score<60?"Medium":"High";
  const rp=b.slice(-10).map(x=>x.rpm),mean=rp.reduce((a,c)=>a+c,0)/rp.length;
  const sd=Math.sqrt(rp.reduce((a,c)=>a+(c-mean)**2,0)/rp.length);
  const ttc=rate>0.05&&r.tempC<CFG.critT?Math.round((CFG.critT-r.tempC)/rate):null;
  const f=[];
  f.push(r.rpm<CFG.critRpm?["crit","Fan failure detected",`Speed ${r.rpm} RPM, fan is not turning.`]:r.rpm<CFG.warnRpm?["warn","Abnormal fan speed",`${Math.round(loss*100)}% below nominal speed.`]:["ok","Fan speed normal",`${r.rpm} RPM, within range.`]);
  f.push(sd>150&&r.rpm>=CFG.critRpm?["warn","Unstable fan speed",`Speed varies by ±${Math.round(sd)} RPM; possible bearing or power fault.`]:["ok","Fan speed stable","No unusual fluctuation."]);
  f.push(rate>0.7?["warn","Unusual temperature rise",`Rising ${rate.toFixed(2)} °C/s.`]:["ok","Temperature trend normal",`${rate.toFixed(2)} °C/s.`]);
  f.push(r.tempC>=CFG.critT?["crit","Overheating risk: critical",`${r.tempC.toFixed(1)} °C is above the ${CFG.critT} °C limit.`]:r.tempC>=CFG.warnT?["warn","Overheating risk: elevated",`${r.tempC.toFixed(1)} °C is above the ${CFG.warnT} °C warning level.`]:["ok","Overheating risk: low",`${r.tempC.toFixed(1)} °C.`]);
  const rec=[];
  if(r.rpm<CFG.critRpm)rec.push("Pause the machine and reduce load to protect the electronic boards.","Check fan power supply, connector and blade obstruction.","Replace the fan if it does not restart after the check.");
  else if(r.rpm<CFG.warnRpm)rec.push("Inspect the fan for dust, wear or a failing bearing.","Schedule fan replacement before the next production run.");
  if(r.tempC>=CFG.warnT&&r.rpm>=CFG.critRpm)rec.push("Check air inlets and filters for lint blockage.","Verify the cabinet is not exposed to extra heat.");
  if(rate>0.7&&!rec.length)rec.push("Watch the temperature closely and check airflow.");
  if(!rec.length)rec.push("No action required. Keep monitoring.");
  return{score,risk,rate,ttc,loss,f,rec,tempC:r.tempC};
}

/* ---------- Alert rules ---------- */
const RULES=[
 {k:"fanStop",sev:"Critical",t:"Fan stopped",on:(r)=>r.rpm<CFG.critRpm,d:r=>`Fan speed is ${r.rpm} RPM.`,a:"Pause the machine, check fan power, connector and blockage."},
 {k:"lowRpm",sev:"Warning",t:"Fan speed below nominal",on:(r,a,w)=>r.rpm>=CFG.critRpm&&r.rpm<CFG.warnRpm+(w?60:0),d:r=>`Fan speed is ${r.rpm} RPM.`,a:"Inspect fan for dust or wear; plan replacement."},
 {k:"hot",sev:"Warning",t:"Temperature above warning level",on:(r,a,w)=>r.tempC>=CFG.warnT-(w?1.5:0)&&r.tempC<CFG.critT,d:r=>`Temperature is ${r.tempC.toFixed(1)} °C.`,a:"Check air inlets, filters and fan speed."},
 {k:"rise",sev:"Warning",t:"Abnormal temperature rise",on:(r,a,w)=>a.rate>(w?0.5:0.7)&&r.tempC>45,d:(r,a)=>`Rising ${a.rate.toFixed(2)} °C/s.`,a:"Look for a fan fault or blocked airflow."},
 {k:"overheat",sev:"Critical",t:"Overheating: critical temperature",on:(r,a,w)=>r.tempC>=CFG.critT-(w?1.5:0),d:r=>`Temperature is ${r.tempC.toFixed(1)} °C.`,a:"Stop the machine now and let the cabinet cool."}
];
function addAlert(sev,t,d,a,ts){S.alerts.unshift({id:S.nid++,sev,t,d,a,ts,ack:false});S.alerts.length=Math.min(S.alerts.length,200);
  if(sev==="Critical"){const el=$("#toast");el.innerHTML=`<b>${t}</b><br>${d}`;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),4500)}}

/* ---------- Telemetry entry point (swap simulator for ESP32 here) ---------- */
const Telemetry={ingest(r){
  S.buf.push(r);if(S.buf.length>300)S.buf.shift();
  const a=S.an=analyze();
  RULES.forEach(u=>{const was=!!S.active[u.k],now=u.on(r,a,was);
    if(now&&!was){S.active[u.k]=true;addAlert(u.sev,u.t,u.d(r,a),u.a,r.ts)}
    else if(!now&&was){S.active[u.k]=false;addAlert("Info",u.t+" cleared","Reading returned to range.","No action required.",r.ts)}});
  S.status=S.active.fanStop||S.active.overheat?"Critical":(S.active.lowRpm||S.active.hot||S.active.rise)?"Warning":"Normal";
  S.buf[S.buf.length-1].score=a.score;
  paint();
}};

/* ---------- Simulator ---------- */
function tick(){
  if(!S.run||(S.liveConnected&&(S.liveHasRpm||S.liveHasTemp)))return;
  if(S.fan==="ok")S.target=CFG.nominalRpm;else if(S.fan==="degrade")S.target=Math.max(500,S.target-40);else S.target=0;
  S.rpm+=(S.target-S.rpm)*(S.fan==="stop"?.18:.3);
  const rr=clamp(S.rpm/CFG.nominalRpm);
  const teq=Math.min(115,CFG.ambient+14/(.12+.88*rr*S.air));
  S.temp+=.016*(teq-S.temp);
  const rpm=S.rpm<8?0:Math.round(S.rpm+(Math.random()-.5)*(S.fan==="degrade"?160:30));
  Telemetry.ingest({ts:new Date(),tempC:+(S.temp+(Math.random()-.5)*.2).toFixed(1),rpm:Math.max(0,rpm),source:"demo"});
}
setInterval(tick,1000);
async function pollEncryptedTelemetry(){
  try{
    const response=await fetch("./api/latest",{cache:"no-store"});
    if(!response.ok)throw new Error("API unavailable");
    const status=await response.json();
    S.liveConnected=Boolean(status.connected);
    if(S.liveConnected&&status.telemetry&&status.receivedAt!==S.lastReceivedAt){
      const packet=status.telemetry, previous=S.buf[S.buf.length-1];
      const hasTemp=packet.tempC!==null&&packet.tempC!==undefined&&Number.isFinite(Number(packet.tempC));
      const hasRpm=packet.rpm!==null&&packet.rpm!==undefined&&Number.isFinite(Number(packet.rpm));
      const hasDetection=typeof packet.detected==="boolean";
      S.liveHasTemp=hasTemp;
      S.liveHasRpm=hasRpm;
      S.liveHasDetection=hasDetection;
      S.detected=hasDetection?packet.detected:null;
      if(hasTemp||hasRpm){
        S.lastReceivedAt=status.receivedAt;
        Telemetry.ingest({ts:new Date(status.receivedAt),tempC:hasTemp?Number(packet.tempC):previous.tempC,rpm:hasRpm?Math.round(Number(packet.rpm)):previous.rpm,source:"esp32"});
      }else if(hasDetection){
        S.lastReceivedAt=status.receivedAt;
        paint();
      }
    }
    updateConnectionUI();
  }catch(_){
    if(S.liveConnected){S.liveConnected=false;S.liveHasDetection=false;S.detected=null;updateConnectionUI()}
  }
}
setInterval(pollEncryptedTelemetry,1000);
const SCN={ok:["Normal operation","ok",1],degrade:["Fan degrades","degrade",1],stop:["Fan stops","stop",1],block:["Blocked airflow","ok",.4],restore:["Fan restored","ok",1]};
$$("[data-sc]").forEach(b=>b.onclick=()=>{const[n,f,air]=SCN[b.dataset.sc];S.sc=n;S.fan=f;S.air=air;if(f==="degrade")S.target=Math.max(S.rpm,500);$$("[data-sc]").forEach(x=>x.classList.toggle("on",x===b));$("#scname").textContent=n;});
$("#runbtn").onclick=()=>{S.run=!S.run;$("#runbtn").textContent=S.run?"Pause simulation":"Resume simulation";$("#runpill").textContent=S.run?"Simulation running":"Simulation paused";$("#runpill").classList.toggle("live",S.run)};

/* ---------- Charts ---------- */
Chart.defaults.color="#8a9bbd";Chart.defaults.borderColor="#1f3360";Chart.defaults.font.family="Barlow";
const dual=(el,type)=>new Chart(el,{type,data:{labels:[],datasets:[]},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:"index",intersect:false},elements:{point:{radius:0},line:{tension:.3,borderWidth:2}},plugins:{legend:{labels:{boxWidth:12}}},scales:{y:{title:{display:true,text:"°C"}},y1:{position:"right",grid:{drawOnChartArea:false},title:{display:true,text:"RPM"},min:0}}}});
const live=dual($("#live"),"line");
live.data.datasets=[{label:"Temperature (°C)",borderColor:"#ff9f2e",backgroundColor:"#ff9f2e22",fill:true,yAxisID:"y",data:[]},{label:"Fan speed (RPM)",borderColor:"#4aa8ff",yAxisID:"y1",data:[]},{label:"Critical limit",borderColor:"#ff4d5e",borderDash:[6,5],borderWidth:1,yAxisID:"y",data:[]}];
const scc=new Chart($("#sc"),{type:"line",data:{labels:[],datasets:[{label:"Anomaly score (simulated)",data:[],borderColor:"#b69cff",backgroundColor:"#b69cff22",fill:true}]},options:{responsive:true,maintainAspectRatio:false,animation:false,elements:{point:{radius:0},line:{tension:.3,borderWidth:2}},scales:{y:{min:0,max:100},x:{display:false}}}});
let hc=null;

/* ---------- Painting ---------- */
const setT=(id,v)=>{const e=$("#"+id);if(e&&e.textContent!==String(v))e.textContent=v};
function paint(){
  const r=S.buf[S.buf.length-1],a=S.an,c=cls[S.status];
  const nc=S.alerts.filter(x=>x.sev!=="Info"&&!x.ack).length;$("#badge").textContent=nc;$("#badge").style.display=nc?"inline":"none";
  if(S.view==="dash"){
    $("#hero").className="card hero "+c;setT("st",S.status);
    setT("stmsg",S.status==="Critical"?(S.active.fanStop?"Fan stopped. Boards at risk of overheating.":"Critical temperature reached."):S.status==="Warning"?"Abnormal condition detected. Check cooling.":"Cooling system within limits.");
    const bl=$("#blades");bl.style.animationDuration=(.9*CFG.nominalRpm/Math.max(r.rpm,1))+"s";bl.style.animationPlayState=r.rpm<40?"paused":"running";
    setT("kt",r.tempC.toFixed(1));setT("kr",r.rpm);setT("klim",CFG.critT);
    setT("krate",(a.rate>=0?"+":"")+a.rate.toFixed(2)+" °C/s");setT("kpct",Math.round(r.rpm/CFG.nominalRpm*100)+"% of nominal");
    const bt=$("#kbt");bt.style.width=clamp((r.tempC-20)/70)*100+"%";bt.style.background=r.tempC>=CFG.critT?"var(--crit)":r.tempC>=CFG.warnT?"var(--warn)":"var(--ok)";
    const br=$("#kbr");br.style.width=clamp(r.rpm/CFG.nominalRpm)*100+"%";br.style.background=r.rpm<CFG.critRpm?"var(--crit)":r.rpm<CFG.warnRpm?"var(--warn)":"var(--ok)";
    const cs=S.active.fanStop?["Failed","crit","Fan not rotating"]:(S.active.lowRpm||S.active.hot||S.active.rise||S.active.overheat)?["Degraded","warn","Reduced cooling capacity"]:["Operating","ok","Fan and airflow normal"];
    setT("kc",cs[0]);$("#kc").className="num c-"+cs[1];setT("kcd",cs[2]);
    setT("ka",a.score);setT("kar",a.risk+" risk");
    const L=S.buf.slice(-60);live.data.labels=L.map(x=>fmt(x.ts).slice(3));live.data.datasets[0].data=L.map(x=>x.tempC);live.data.datasets[1].data=L.map(x=>x.rpm);live.data.datasets[2].data=L.map(()=>CFG.critT);live.update("none");
    $("#recent").innerHTML=S.alerts.slice(0,3).map(alertHTML).join("")||`<p style="color:var(--mute)">No alerts yet. Try “Fan stops” in Simulation mode.</p>`;
  }
  if(S.view==="ai"){
    const col=a.risk==="High"?"var(--crit)":a.risk==="Medium"?"var(--warn)":"var(--ok)";
    const g=$("#gauge");g.style.setProperty("--p",a.score);g.style.setProperty("--c",col);setT("gs",a.score);setT("gr",a.risk+" risk");
    setT("g1",a.rate.toFixed(2)+" °C/s");setT("g2",a.ttc!==null?a.ttc+" s":"None predicted");setT("g3",Math.round(a.loss*100)+"%");
    $("#finds").innerHTML=a.f.map(([s,t,d])=>`<div class="find"><span class="dot ${s}"></span><div><b>${t}</b><div style="color:var(--mute)">${d}</div></div></div>`).join("");
    $("#recs").innerHTML=a.rec.map(x=>`<div class="find"><span class="dot ${a.risk==="High"?"crit":a.risk==="Medium"?"warn":""}"></span><div>${x}</div></div>`).join("");
    const L=S.buf.slice(-60);scc.data.labels=L.map(x=>fmt(x.ts));scc.data.datasets[0].data=L.map(x=>x.score);scc.update("none");
  }
  if(S.view==="alerts")paintAlerts();
}
function alertHTML(a){return `<div class="al ${a.sev.toLowerCase()}${a.ack?" ackd":""}"><b class="sev">${a.sev}</b><div><h4>${a.t}</h4><p>${a.d} Raised at ${fmt(a.ts)}.</p><p class="act">Recommended: ${a.a}</p></div>${a.sev!=="Info"&&!a.ack?`<button class="btn" data-ack="${a.id}">Acknowledge</button>`:""}</div>`}
function paintAlerts(){
  const l=S.alerts.filter(a=>S.filter==="all"||a.sev===S.filter);
  $("#alist").innerHTML=l.map(alertHTML).join("")||`<p style="color:var(--mute)">No alerts in this view.</p>`;
}
document.addEventListener("click",e=>{const id=e.target.dataset?.ack;if(id){S.alerts.find(a=>a.id==id).ack=true;paint();if(S.view==="alerts")paintAlerts()}});
$("#afilt").onclick=e=>{const f=e.target.dataset.f;if(!f)return;S.filter=f;$$("#afilt .btn").forEach(b=>b.classList.toggle("on",b===e.target));paintAlerts()};
$("#aclear").onclick=()=>{S.alerts=[];paintAlerts();paint()};

/* ---------- History (demo data) ---------- */
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const HIST=(()=>{const out=[],now=new Date();now.setMinutes(0,0,0);let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
  for(let i=167;i>=0;i--){const d=new Date(now-i*36e5),h=d.getHours(),day=Math.floor(i/24);
    let rpm=2400+(rnd()-.5)*80,t=41+3*Math.sin((h-9)/24*6.283)+(rnd()-.5)*1.2;
    if(day===3&&(h===14||h===15)){rpm=1450+rnd()*80;t+=11}if(day===3&&h===16){rpm=60;t+=29}if(day===3&&h===17){rpm=2380;t+=5}
    out.push({ts:d,tempC:+t.toFixed(1),rpm:Math.round(rpm)})}return out})();
$("#hf").value=ymd(HIST[0].ts);$("#ht").value=ymd(HIST[HIST.length-1].ts);
const hfilter=()=>HIST.filter(p=>{const k=ymd(p.ts);return k>=$("#hf").value&&k<=$("#ht").value});
function paintHist(){
  const rows=hfilter(),days={};rows.forEach(p=>(days[ymd(p.ts)]??=[]).push(p));
  const sum=Object.entries(days).map(([d,a])=>{const T=a.map(x=>x.tempC),R=a.map(x=>x.rpm),av=x=>x.reduce((s,v)=>s+v,0)/x.length;
    return{d,at:av(T),mt:Math.max(...T),ar:av(R),mr:Math.min(...R),bad:a.filter(x=>x.tempC>=CFG.warnT||x.rpm<CFG.warnRpm).length}});
  $("#hsum").innerHTML=sum.map(s=>`<tr><td>${s.d}</td><td>${s.at.toFixed(1)}</td><td>${s.mt.toFixed(1)}</td><td>${Math.round(s.ar)}</td><td>${s.mr}</td><td class="${s.bad?"c-warn":""}">${s.bad}</td></tr>`).join("")||`<tr><td colspan="6">No data in this date range.</td></tr>`;
  const w=$("#hm").value==="w";if(hc)hc.destroy();hc=dual($("#hc"),w?"bar":"line");
  hc.data.labels=w?sum.map(s=>s.d):rows.map(p=>ymd(p.ts).slice(5)+" "+String(p.ts.getHours()).padStart(2,"0")+"h");
  hc.data.datasets=w?[{label:"Avg temp (°C)",backgroundColor:"#ff9f2e99",yAxisID:"y",data:sum.map(s=>+s.at.toFixed(1))},{label:"Max temp (°C)",backgroundColor:"#ff4d5e99",yAxisID:"y",data:sum.map(s=>s.mt)},{type:"line",label:"Avg RPM",borderColor:"#4aa8ff",yAxisID:"y1",data:sum.map(s=>Math.round(s.ar))}]
    :[{label:"Temperature (°C)",borderColor:"#ff9f2e",yAxisID:"y",data:rows.map(p=>p.tempC)},{label:"Fan speed (RPM)",borderColor:"#4aa8ff",yAxisID:"y1",data:rows.map(p=>p.rpm)}];
  hc.options.animation={duration:400};hc.update();
}
["hf","ht","hm"].forEach(i=>$("#"+i).onchange=paintHist);
$("#hx").onclick=()=>{const csv="timestamp,temperature_c,fan_rpm,source\n"+hfilter().map(p=>`${p.ts.toISOString()},${p.tempC},${p.rpm},demo`).join("\n");
  try{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="weihuan-report.csv";a.click()}catch(_){}
  const done=m=>{const el=$("#toast");el.style.borderLeftColor="var(--ok)";el.textContent=m;el.classList.add("show");setTimeout(()=>{el.classList.remove("show");el.style.borderLeftColor=""},3500)};
  navigator.clipboard?.writeText(csv).then(()=>done("CSV copied to clipboard (also saved if your browser allows downloads)."),()=>done("CSV export started."))};

/* ---------- Settings ---------- */
const THR=[["warnT","Temperature warning (°C)"],["critT","Temperature critical (°C)"],["warnRpm","Fan speed warning (RPM)"],["critRpm","Fan stopped below (RPM)"]];
$("#thr").innerHTML=THR.map(([k,t])=>`<label>${t}<input type="number" data-k="${k}" value="${CFG[k]}"></label>`).join("");
$("#thr").onchange=e=>{const k=e.target.dataset.k;if(k&&e.target.value!=="")CFG[k]=+e.target.value};

/* ---------- Navigation ---------- */
const TITLES={dash:"Dashboard",ai:"AI Analysis",alerts:"Alerts",hist:"Machine History",set:"Settings"};
$$("nav button").forEach(b=>b.onclick=()=>{S.view=b.dataset.v;$$("nav button").forEach(x=>x.classList.toggle("on",x===b));$$(".view").forEach(v=>v.classList.toggle("on",v.id===S.view));$("#title").textContent=TITLES[S.view];if(S.view==="hist")paintHist();if(S.view==="alerts")paintAlerts();if(S.buf.length)paint()});

/* ---------- Start ---------- */
$("#blades").innerHTML=[0,1,2,3].map(i=>`<path transform="rotate(${i*90})" d="M0 0C-6-20-4-38 6-42C14-36 12-14 0 0Z"/>`).join("");
for(let i=0;i<30;i++)S.buf.push({ts:new Date(Date.now()-(30-i)*1000),tempC:+(42+(Math.random()-.5)*.3).toFixed(1),rpm:Math.round(2400+(Math.random()-.5)*30),score:0});
S.an=analyze();paint();updateConnectionUI();pollEncryptedTelemetry();
