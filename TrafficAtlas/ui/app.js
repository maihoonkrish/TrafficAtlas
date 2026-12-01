"use strict";
const $ = id => document.getElementById(id);
let net, geometry, times=[], result, horizon=3, zoom=1, selectionVersion=0, forecastVersion=0;
const colors={Flowing:"#357757",Slowing:"#a46709",Heavy:"#ad4433",Missing:"#aeb6b4"};
const esc = s => String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const option = (v,t) => '<option value="'+esc(v)+'">'+esc(t)+'</option>';
const num = n => Number(n).toFixed(1);
const currentRoad=()=>net.roads.find(r=>r.id===$("road").value);
async function get(url){const r=await fetch(url);if(!r.ok)throw Error("Traffic data could not be loaded.");return r.json()}
let committedTimes=[];
function report(error){
  $("notice").hidden=false;
  $("notice").textContent=error.message+(result?" The last available forecast is displayed.":" Reload to retry.");
}
function restoreReading(){
  if(!result)return;
  times=committedTimes;
  $("road").value=result.id;
  const dates=[...new Set(times.map(t=>t.slice(0,10)))];
  $("date").innerHTML=dates.map(d=>option(d,d)).join("");
  $("date").value=result.time.slice(0,10);
  fillClocks(result.time.slice(11));
  $("model").value=result.requestedModel;
  horizon=result.future.length;
  renderReading(result);
}
function show(page){
  stopReplay();
  for(const id of ["explorer","models","data"])$(id).hidden=id!==page;
  document.querySelectorAll("nav button").forEach(b=>{b.classList.toggle("active",b.dataset.page===page);b.setAttribute("aria-current",b.dataset.page===page?"page":"false")});
}
function fillClocks(preferred){
  const day=$("date").value;
  const clocks=times.filter(t=>t.startsWith(day)).map(t=>t.slice(11));
  $("clock").innerHTML=clocks.map(t=>option(t,t)).join("");
  if(clocks.includes(preferred))$("clock").value=preferred;
}
async function selectRoad(id,preferred){
  const version=++selectionVersion;
  ++forecastVersion;
  $("road").value=id;
  $("explorer").inert=true;
  try {
    const available=await get("/api/times?road="+encodeURIComponent(id));
    if(version!==selectionVersion)return;
    times=available;
    const dates=[...new Set(times.map(t=>t.slice(0,10)))];
    $("date").innerHTML=dates.map(d=>option(d,d)).join("");
    $("date").value=dates.includes(preferred?.slice(0,10))?preferred.slice(0,10):dates.at(-1);
    fillClocks(preferred?.slice(11)||"08:00");
    await refresh();
  } catch(error){
    if(version===selectionVersion){restoreReading();throw error}
  } finally {
    if(version===selectionVersion)$("explorer").inert=false;
  }
}
function origin(){return $("date").value+"T"+$("clock").value}
async function refresh(){
  const version=++forecastVersion;
  try {
    const data=await forecastAt(origin());
    if(version===forecastVersion)renderReading(data);
  } catch(error){
    if(version===forecastVersion){restoreReading();throw error}
  }
}
function forecastAt(time){
  return get("/api/forecast?"+new URLSearchParams({road:$("road").value,time,model:$("model").value,h:horizon}));
}
function renderReading(data){
  result=data;committedTimes=times;
  $("notice").hidden=true;
  const mph=v=>num(converted(v))+' <em>'+unit+'</em>';
  $("selection").textContent=net.roads.find(r=>r.id===data.id).name;
  $("pred").innerHTML=mph(data.prediction);$("actual").innerHTML=mph(data.observed);
  $("error").innerHTML=mph(Math.abs(data.observed-data.prediction));$("status").textContent=data.status;
  $("status").style.color=colors[data.status];$("predsub").textContent=net.names[data.model]+" · "+data.target.slice(11);
  $("actualsub").textContent="Archive at "+data.target.slice(11);$("statussub").textContent="Reference speed "+speedText(data.reference);
  document.querySelectorAll("#horizons button").forEach(b=>{const active=Number(b.value)===horizon;b.classList.toggle("active",active);b.setAttribute("aria-pressed",active)});
  syncTimeline();drawMap();drawChart();refreshTools();
}
const camera = {x:380,y:210};

let drag=null, preventClick=false, playbackToken=0, playing=false, cameraFrame=0;
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));

function project(lon,lat){
  return [380+(lon+118.339)*1900,210-(lat-34.145)*2295];
}
function coordinates(points){
  return points.map(pt=>project(...pt).map(n=>n.toFixed(2)).join(",")).join(" ");
}
function mapBase(){
  const places=[["San Fernando Valley",-118.46,34.207],["Burbank",-118.32,34.187],["Glendale",-118.245,34.161],["Pasadena",-118.151,34.136],["Hollywood Hills",-118.378,34.123],["Los Angeles",-118.271,34.055],["Beverly Hills",-118.414,34.072]];
  for(const name of ["Van Nuys","Reseda","Northridge","Encino","Downtown","Boyle Heights","Westchester","Venice","Westwood","Sun Valley"]){
    if(!geometry.areas.some(a=>a.name===name))continue;
    const [x,y]=areaCenter(name);
    places.push([name,(x-380)/1900-118.339,34.145-(y-210)/2295]);
  }
  const areas=geometry.areas.map((a,i)=>{
    const fill=/Park|Forest|Canyon/.test(a.name)?"#d4dfc6":["#f1efe4","#eceadd","#f3f0e7","#eeeadd"][i%4];
    return '<polygon class="district" points="'+coordinates(a.points)+'" fill="'+fill+'" stroke="#d8d8c9" stroke-width=".7"/>';
  });
  const streets=geometry.minor.map(pts=>"M"+coordinates(pts)).join(" ");
  const rivers=geometry.rivers.map(pts=>'<polygon points="'+coordinates(pts)+'" fill="#99c0c5" stroke="#a3c2c6" stroke-width="1.4"/>');
  const highways=geometry.lines.map(l=>{
    const points=coordinates(l.points),road=net.roads.find(r=>r.route===l.route);
    return '<polyline points="'+points+'" fill="none" stroke="#fffdf6" stroke-width="6"/><polyline class="highway" data-route="'+esc(l.route)+'" points="'+points+'" fill="none" stroke="#b5aa90" stroke-width="2.7"/>'+(road?'<polyline class="route-hit" data-id="'+road.id+'" points="'+points+'" fill="none" stroke="transparent" stroke-width="12"><title>'+esc(road.name)+'</title></polyline>':'');
  });
  const labels=places.map(([name,lon,lat])=>{const [x,y]=project(lon,lat);return '<text class="place-label" pointer-events="none" x="'+x+'" y="'+y+'" text-anchor="middle" fill="#65716a" stroke="#f2f0e5" stroke-width="2.8" paint-order="stroke" style="font:italic 13px Georgia">'+name+'</text>'});
  $("map").innerHTML=areas.join("")+'<path class="minor-street" d="'+streets+'" fill="none" stroke="#d3d2c2" stroke-width="1"/>'+rivers.join("")+highways.join("")+labels.join("")+'<g id="pins"></g>';
}
function drawMap(){
  if(!$("pins"))mapBase();
  const sel=net.roads.find(r=>r.id===result.id);
  document.querySelectorAll(".highway").forEach(line=>line.classList.toggle("selected",line.dataset.route===sel.route));
  if(!$("pins").childElementCount){
    $("pins").innerHTML=net.roads.map(road=>{
      const [x,y]=project(road.lon,road.lat);
      return `<g transform="translate(${x} ${y}) scale(${1/zoom})"><g class="marker" role="button" tabindex="0" aria-label="${esc(road.name)}" data-id="${road.id}"><title></title><circle r="16" fill="transparent"/><circle class="halo" r="12"/><circle class="dot" r="6" stroke="#fffef8" stroke-width="2.5"/></g><g class="pin-label" pointer-events="none"><rect x="10" y="-31" height="23" rx="4" fill="#293c3b"/><text x="17" y="-15" fill="#fff" style="font:12px Arial"></text></g></g>`;
    }).join("");
  }
  for(const reading of result.map){
    const marker=$("pins").querySelector('[data-id="'+reading.id+'"]');
    const speed=reading.value==null?"No reading":speedText(reading.value);
    marker.parentElement.style.display=$("condition").value==="All"||$("condition").value===reading.status?"":"none";
    for(const target of $("map").querySelectorAll('.route-hit[data-id="'+reading.id+'"]'))
      target.style.pointerEvents=marker.parentElement.style.display==="none"?"none":"stroke";
    const label=marker.nextElementSibling;
    const road=net.roads.find(r=>r.id===reading.id);
    const caption=road.name.split(" · ")[0]+" · "+speed;
    marker.setAttribute("aria-pressed",String(sel.id===road.id));
    marker.querySelector(".dot").setAttribute("fill",colors[reading.status]);
    marker.querySelector("title").textContent=road.name+" · "+speed;
    label.querySelector("text").textContent=caption;
    label.querySelector("rect").setAttribute("width",caption.length*6.9+16);
  }
  view();
}
function view(){
  const rect=$("map").getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const bounds=region(), aspect=rect.width/rect.height;
  const height=Math.max(bounds.bottom-bounds.top,(bounds.right-bounds.left)/aspect)*1.04/zoom;
  const width=height*aspect;
  camera.x=clamp(camera.x,bounds.left-90,bounds.right+90);
  camera.y=clamp(camera.y,bounds.top-90,bounds.bottom+90);
  $("map").setAttribute("viewBox",[camera.x-width/2,camera.y-height/2,width,height].join(" "));
  const toPixels=rect.width/width;
  for(const group of $("pins").children)group.transform.baseVal.getItem(1).setScale(1/toPixels,1/toPixels);
  const miles=80/toPixels/1900*69.172*Math.cos(34.145*Math.PI/180);
  $("scale").textContent=(unit==="mph"?miles:miles*1.609344).toFixed(1)+(unit==="mph"?" mi":" km");
  $("zin").disabled=zoom>=6;$("zout").disabled=zoom<=1;
}
function mapPoint(event){
  const matrix=$("map").getScreenCTM();
  return new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
}
function moveCamera(nextZoom,x,y,animate){
  cancelAnimationFrame(cameraFrame);
  const initial={zoom,x:camera.x,y:camera.y};
  const duration=animate&&!matchMedia("(prefers-reduced-motion: reduce)").matches?220:0;
  const start=performance.now();
  function step(now){
    const progress=duration?clamp((now-start)/duration,0,1):1;
    const eased=1-Math.pow(1-progress,3);
    zoom=initial.zoom+(nextZoom-initial.zoom)*eased;
    camera.x=initial.x+(x-initial.x)*eased;
    camera.y=initial.y+(y-initial.y)*eased;
    view();

    if(progress<1)cameraFrame=requestAnimationFrame(step);
  }
  step(start);
}
function magnify(factor,anchor=camera,animate=true){
  const next=clamp(zoom*factor,1,6);
  moveCamera(next,anchor.x+(camera.x-anchor.x)*zoom/next,anchor.y+(camera.y-anchor.y)*zoom/next,animate);
}
function fit(){
  const points=net.roads.map(r=>project(r.lon,r.lat)),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const map=$("map"),aspect=map.clientWidth/map.clientHeight,b=region();
  const base=Math.max(b.bottom-b.top,(b.right-b.left)/aspect)*1.04;
  moveCamera(clamp(base/Math.max(maxY-minY,(maxX-minX)/aspect)/1.3,1,6),(minX+maxX)/2,(minY+maxY)/2,true);
}
function installMap(){
  const map=$("map");
  const highlight=target=>{
    const id=target?.closest?.("[data-id]")?.dataset.id;
    const road=net.roads.find(r=>r.id===id);
    for(const line of map.querySelectorAll(".highway"))
      line.classList.toggle("hovered",line.dataset.route===road?.route);
    for(const marker of map.querySelectorAll(".marker"))
      marker.classList.toggle("preview",marker.dataset.id===id);
  };
  map.onpointerover=e=>highlight(e.target);
  map.onpointerout=e=>highlight(e.relatedTarget);
  map.onfocusin=e=>highlight(e.target);
  map.onfocusout=e=>highlight(e.relatedTarget);
  map.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    cancelAnimationFrame(cameraFrame);
    preventClick=false;
    drag={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:camera.x,y:camera.y,scale:map.getScreenCTM().a};
  };
  map.onpointermove=e=>{
    const point=mapPoint(e);
    $("coords").textContent=(34.145-(point.y-210)/2295).toFixed(4)+"° N · "+(118.339-(point.x-380)/1900).toFixed(4)+"° W";
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
    if(!preventClick&&Math.hypot(dx,dy)<4)return;
    preventClick=true;map.setPointerCapture(e.pointerId);map.classList.add("dragging");
    camera.x=drag.x-dx/drag.scale;camera.y=drag.y-dy/drag.scale;view();
  };
  const finish=()=>{drag=null;map.classList.remove("dragging")};
  map.onpointerup=map.onpointercancel=map.onlostpointercapture=finish;
  map.onpointerleave=()=>{if(!preventClick)finish()};
  map.addEventListener("wheel",e=>{
    e.preventDefault();
    magnify(Math.exp(-clamp(e.deltaY,-120,120)*.003),mapPoint(e),false);
  },{passive:false});
  map.onclick=e=>{
    const id=e.target.closest("[data-id]")?.dataset.id;
    if(!preventClick&&id){stopReplay();selectRoad(id,origin()).catch(report)}
    preventClick=false;
  };
  map.onkeydown=e=>{
    const id=e.target.closest("[data-id]")?.dataset.id;
    if(id&&[" ","Enter"].includes(e.key)){e.preventDefault();stopReplay();selectRoad(id,origin()).catch(report);return}
    const movement={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(movement){e.preventDefault();camera.x+=movement[0]*40/zoom;camera.y+=movement[1]*40/zoom;view()}
    if(["+","=","-","Home"].includes(e.key)){e.preventDefault();if(e.key==="Home")fit();else magnify(e.key==="-"?1/1.4:1.4)}
  };
  $("zin").onclick=()=>magnify(1.4);$("zout").onclick=()=>magnify(1/1.4);$("fit").onclick=fit;
}
// Keep the archive and model outputs on their recorded timestamps. Only the
// graphics travel between samples; the reader shows the ten-minute bucket.
function readerTime(clock){
  const [hours,minutes]=clock.split(":");
  return hours+":"+String(Math.floor(Number(minutes)/10)*10).padStart(2,"0");
}
function syncTimeline(){
  const clock=$("clock"),range=$("scrub");
  range.max=Math.max(0,clock.options.length-1);
  range.value=clock.selectedIndex;
  range.setAttribute("aria-valuetext",clock.value);
  $("stamp").textContent=readerTime(clock.value);
}
let finishTransition=null, pausedFraction=0;
function stopReplay(hold=false){
  if(!hold)pausedFraction=0;
  playbackToken++;playing=false;
  if(finishTransition)finishTransition(false,hold);
  $("play").textContent="▶ Play";$("play").setAttribute("aria-label","Play traffic replay");
}
const mix=(a,b,t)=>a+(b-a)*t;
function chartSeries(data){
  return {
    recorded:[...data.history.map(p=>p.value),...data.future.map(p=>p.actual)],
    forecast:[data.current,...data.future.map(p=>p.value)]
  };
}
function trace(values,offset,count,max){
  let pen=false;
  return values.map((v,i)=>{
    if(v==null){pen=false;return ""}
    const command=pen?"L":"M";pen=true;
    return command+(49+(i+offset)*816/(count-1)).toFixed(2)+" "+(143-v*120/max).toFixed(2);
  }).join(" ");
}
function transitionTo(data,index,token){
  const range=$("scrub"),first=$("clock").selectedIndex;
  const start=chartSeries(result),end=chartSeries(data);
  const recorded=$("recorded-line"),forecast=$("forecast-line");
  const max=Number($("chart").dataset.max);
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration=1150/Number($("rate").value);
  $("map").style.setProperty("--sample-duration",duration+"ms");
  return new Promise(resolve=>{
    let frame=0;
    const startTime=performance.now()-pausedFraction*duration;
    let progress=pausedFraction;
    pausedFraction=0;
    finishTransition=(complete,hold=false)=>{
      cancelAnimationFrame(frame);finishTransition=null;
      if(hold)pausedFraction=progress;
      else if(!complete){syncTimeline();drawChart();drawMap()}
      resolve(complete);
    };
    function advance(now){
      if(token!==playbackToken){finishTransition(false);return}
      progress=clamp((now-startTime)/duration,0,1);
      if(!reduced){
        range.value=mix(first,index,progress);
        const tween=key=>start[key].map((v,i)=>{
          const next=end[key][i];
          return v==null||next==null?(progress<1?v:next):mix(v,next,progress);
        });
        recorded.setAttribute("d",trace(tween("recorded"),0,end.recorded.length,max));
        forecast.setAttribute("d",trace(tween("forecast"),result.history.length-1,end.recorded.length,max));
      }
      if(progress>=1){finishTransition(true);return}
      frame=requestAnimationFrame(advance);
    }
    // Blend map colors across this interval using each station's real endpoints.
    if(!reduced)for(const reading of data.map){
      $("pins").querySelector('[data-id="'+reading.id+'"] .dot').setAttribute("fill",colors[reading.status]);
    }
    frame=requestAnimationFrame(advance);
  });
}
async function startReplay(){
  if(playing){stopReplay(true);return}
  const clock=$("clock"),token=++playbackToken;
  playing=true;$("play").textContent="Ⅱ Pause";$("play").setAttribute("aria-label","Pause traffic replay");
  try{
    if(clock.selectedIndex===clock.options.length-1)clock.selectedIndex=0;
    if(token!==playbackToken)return;
    // Settle any pending manual selection before starting its animation.
    if(!pausedFraction)await refresh();
    if(token!==playbackToken)return;
    let index=clock.selectedIndex+1;
    const read=i=>forecastAt($("date").value+"T"+clock.options[i].value).then(data=>({data}),error=>({error}));
    let pending=index<clock.length?read(index):null;
    while(token===playbackToken&&pending){
      const {data,error}=await pending;
      if(token!==playbackToken)break;
      if(error)throw error;
      pending=index+1<clock.length?read(index+1):null;
      if(!await transitionTo(data,index,token)||token!==playbackToken)break;
      clock.selectedIndex=index++;
      renderReading(data);
      if(!pending&&$("loop").checked&&clock.length>1){
        clock.selectedIndex=0;await refresh();
        if(token!==playbackToken)break;
        index=1;pending=read(index);
      }
    }
  }finally{if(token===playbackToken)stopReplay()}
}
function drawChart(){
  const points=[...result.history,...result.future.map(f=>({time:f.time,value:f.actual}))],start=result.history.length-1;
  const max=Math.max(80,Math.ceil(Math.max(result.reference,...points.map(p=>p.value||0),...result.future.map(f=>f.value))/10)*10);
  const x=i=>49+i*816/(points.length-1),y=v=>143-120*v/max;
  let s='<text x="8" y="14" fill="#54645d" font-size="12">'+unit+'</text>';
  for(let i=0;i<=4;i++){const v=max*i/4;s+='<path d="M49 '+y(v)+'H865" stroke="#d8ddd4"/><text x="40" y="'+(y(v)+4)+'" text-anchor="end" fill="#54645d" font-size="12">'+Math.round(converted(v))+'</text>'}
  s+='<rect x="'+x(start)+'" y="18" width="'+(865-x(start))+'" height="125" fill="#ae432f" opacity=".055"/><path d="M'+x(start)+' 17V145" stroke="#788479" stroke-dasharray="3 4"/>';
  const series=chartSeries(result);
  $("chart").dataset.max=max;
  s+='<path id="recorded-line" d="'+trace(series.recorded,0,points.length,max)+'" fill="none" stroke="#30677a" stroke-width="3"/><path id="forecast-line" d="'+trace(series.forecast,start,points.length,max)+'" fill="none" stroke="#aa402d" stroke-width="3" stroke-dasharray="6 4"/>';
  for(const i of [...new Set([0,Math.floor(start/2),start,points.length-1])])s+='<text x="'+x(i)+'" y="167" text-anchor="middle" fill="#54645d" font-size="12">'+points[i].time.slice(11)+'</text>';
  if($("show-reference").checked){
    const refY=y(result.reference);
    s+='<path d="M49 '+refY+'H865" stroke="#567454" stroke-width="1.5" stroke-dasharray="2 5"><title>Station reference · '+speedText(result.reference)+'</title></path>';
  }
  $("chart").innerHTML=s;
}
function details(){
  const tbl=(heads,rows)=>'<table><thead><tr>'+heads.map(h=>'<th>'+esc(h)+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join("")+'</tr>').join("")+'</tbody></table>';
  const horizonHeads=[5,10,15,20].map(h=>h+" min");
  $("models").innerHTML='<div class="eyebrow">MODEL EVALUATION</div><h1>Model lab</h1><p>Each forecast uses six consecutive speed readings, the station identity, time of day and day of week. The two-hidden-layer neural network and ridge regression each predict four horizons directly.</p>'+["mae","rmse"].map(metric=>'<section class="card"><h2>Held-out '+metric.toUpperCase()+' · '+unit+'</h2><p>Lower values indicate smaller errors.</p>'+tbl(["Model",...horizonHeads],Object.entries(net.names).map(([k,v])=>[v,...net.metrics[k].test[metric].map(v=>num(converted(v)))]))+'</section>').join("")+'<section class="card"><h2>Congestion detection · F1 score</h2><p>A positive case means archived speed was below 75% of the station reference. F1 balances missed slowdowns and false alarms. A score of 1 means every slowdown was detected correctly under this rule.</p>'+tbl(["Model",...horizonHeads],Object.entries(net.names).map(([k,v])=>[v,...net.metrics[k].test.slow_f1.map(n=>n.toFixed(2))]))+'</section><section class="card"><h2>Model selection</h2><p>Auto selects the trained model with the lowest validation mean absolute error at each horizon. Last observed speed is a separate persistence benchmark.</p>'+tbl(["Lead time","Auto selection"],horizonHeads.map((h,i)=>[h,net.names[net.winners[i]]]))+'</section>';
  $("data").innerHTML='<div class="eyebrow">DATA ARCHIVE</div><h1>Dataset</h1><p>'+esc(net.source)+' · '+esc(net.dates[0])+' to '+esc(net.dates[3])+'</p><section class="card"><h2>Speed observations</h2><p>'+net.count.toLocaleString()+' records from '+net.roads.length+' stations at five-minute intervals. '+esc(net.quality)+' <a href="'+esc(net.sourceUrl)+'" target="_blank" rel="noreferrer">Original dataset</a></p></section><section class="card"><h2>Chronological evaluation</h2><p>The earliest 70% of timestamps define training, the next 15% validation, and the final 15% testing. Windows whose target crosses a boundary are excluded. Replay uses test origins with complete input and target windows.</p>'+tbl(["Split","Forecast windows"],Object.entries(net.samples).map(([k,v])=>[k,v.toLocaleString()]))+'</section><section class="card"><h2>Reading the traffic labels</h2><p>Each station’s reference speed is its training-period 75th percentile. Speeds below 50% of that reference are heavy, 50% to below 75% are slowing, and 75% or above are flowing. These are speed-based estimates. The archive contains no independently verified jam labels.</p></section><section class="card"><h2>Mapped stations</h2>'+tbl(["Section","Detector","Latitude","Longitude"],net.roads.map(r=>[r.name,r.id,r.lat,r.lon]))+'</section>';
}
async function init(){
  [net,geometry]=await Promise.all([get("/api/network"),get("/api/geography")]);
  $("road").innerHTML=net.roads.map(r=>option(r.id,r.name)).join("");
  $("stations").textContent=net.roads.length+" stations";$("zone").textContent="Los Angeles local time (PST)";$("mapcredit").textContent=geometry.credit||"Travel Mapping · LA Times · City of LA";
  $("horizons").innerHTML=[1,2,3,4].map(h=>'<button value="'+h+'">'+h*net.minutes+' min</button>').join("");
  const link=new URLSearchParams(location.hash.slice(1));
  const linkedRoad=net.roads.find(r=>r.id===link.get("road"));
  if(["mph","km/h"].includes(link.get("unit")))unit=link.get("unit");
  if(["1","2","3","4"].includes(link.get("h")))horizon=Number(link.get("h"));
  if(["auto",...Object.keys(net.names)].includes(link.get("model")))$("model").value=link.get("model");
  installTools();Object.assign(camera,{x:region().x,y:region().y});
  await selectRoad(linkedRoad?.id||net.roads[0].id,link.get("time"));details();$("notice").hidden=true;show("explorer");
  document.querySelector("nav").onclick=e=>{if(e.target.dataset.page)show(e.target.dataset.page)};
  $("road").onchange=()=>{stopReplay();selectRoad($("road").value,origin()).catch(report)};
  $("date").onchange=()=>{stopReplay();fillClocks($("clock").value);refresh().catch(report)};
  $("clock").onchange=$("model").onchange=()=>{stopReplay();refresh().catch(report)};
  $("horizons").onclick=e=>{if(e.target.value){stopReplay();horizon=Number(e.target.value);refresh().catch(report)}};
  installMap();
  $("play").onclick=()=>startReplay().catch(report);
  $("scrub").onkeydown=e=>{
    if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      e.preventDefault();stopReplay();
      const clock=$("clock");
      clock.selectedIndex=clamp(clock.selectedIndex+(["ArrowLeft","ArrowDown"].includes(e.key)?-1:1),0,clock.length-1);
      syncTimeline();refresh().catch(report);
    }
  };
  $("scrub").oninput=()=>{const index=Math.round(Number($("scrub").value));stopReplay();$("clock").selectedIndex=index;syncTimeline();refresh().catch(report)};
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopReplay()});
}
init().catch(report);
