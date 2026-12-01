// All archive and model values remain in mph. Conversion happens at presentation and export.
function readPreference(key, fallback){
  try { return JSON.parse(localStorage.getItem("atlas."+key)) ?? fallback; }
  catch { return fallback; }
}
function savePreference(key,value){
  try { localStorage.setItem("atlas."+key,JSON.stringify(value)); } catch {}
}
const savedIds=readPreference("favorites",[]);
const favorites=new Set(Array.isArray(savedIds)?savedIds:[]);
let unit=readPreference("unit","mph")==="km/h"?"km/h":"mph";
const converted=v=>unit==="km/h"?v*1.609344:v;
const speedText=v=>v==null?"Unavailable":num(converted(v))+" "+unit;
function table(headings,rows){
  return '<table><thead><tr>'+headings.map(v=>'<th>'+esc(v)+'</th>').join("")+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join("")+'</tr>').join("")+'</tbody></table>';
}
function areaCenter(name){
  const points=geometry.areas.filter(a=>a.name===name).flatMap(a=>a.points);
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  return project((Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2);
}
function region(){
  const [w,s,e,n]=geometry.bounds;
  const [left,top]=project(w,n),[right,bottom]=project(e,s);
  return {left,right,top,bottom,x:(left+right)/2,y:(top+bottom)/2};
}
function regional(){const bounds=region();moveCamera(1,bounds.x,bounds.y,true)}
function locate(){
  const r=currentRoad(),condition=$("condition");
  if(condition.value!=="All"&&result.map.find(v=>v.id===r.id)?.status!==condition.value){
    condition.value="All";drawMap();
  }
  moveCamera(3,...project(r.lon,r.lat),true);
}
function networkInfo(){
  const readings=result.map.filter(r=>r.value!=null);
  const mean=readings.length?readings.reduce((a,r)=>a+r.value,0)/readings.length:null;
  const counts=["Flowing","Slowing","Heavy"].map(status=>readings.filter(r=>r.status===status).length+" "+status.toLowerCase());
  $("network-summary").textContent=result.time.slice(11)+" · Station average "+speedText(mean)+" · "+counts.join(" / ");
  const query=$("search").value.trim().toLowerCase();
  const rows=result.map.map(r=>({...r,name:net.roads.find(road=>road.id===r.id).name})).filter(r=>
    (r.name+" "+r.id).toLowerCase().includes(query)&&(!$("saved").checked||favorites.has(r.id)));
  rows.sort((a,b)=>$("sort").value==="name"?a.name.localeCompare(b.name):a.value==null?1:b.value==null?-1:($("sort").value==="slow"?a.value-b.value:b.value-a.value));
  $("directory").innerHTML=rows.map(r=>'<button data-station="'+r.id+'"><b>'+esc(r.name)+'</b><span>'+esc(speedText(r.value))+' · '+r.status+'</span></button>').join("")||'<p>No matching stations.</p>';
}
function chartRows(data){
  return [
    ...data.history.map(r=>[r.time.slice(11),"History",speedText(r.value),"—","—"]),
    ...data.future.map(r=>[r.time.slice(11),"Forecast",speedText(r.actual),speedText(r.value),speedText(r.value-r.actual)])
  ];
}
function compareRoad(){
  const other=result.map.find(r=>r.id===$("compare").value);
  const road=net.roads.find(r=>r.id===other?.id);
  $("comparison").textContent=road?net.roads.find(r=>r.id===result.id).name+" · "+speedText(result.current)+"   /   "+road.name+" · "+speedText(other.value)+" at "+result.time.slice(11):"Select a second station to compare archived speeds.";
}
let dayKey="",dayData=null,dayRequest=0;
async function dailyProfile(){
  if(!$("daily").open||!result)return;
  const key=result.id+"|"+result.time.slice(0,10);
  if(key!==dayKey){
    dayKey=key;dayData=null;
    const version=++dayRequest;
    $("dailybody").textContent="Loading hourly observations…";
    try {
      const data=await get("/api/day?"+new URLSearchParams({road:result.id,date:result.time.slice(0,10)}));
      if(version!==dayRequest)return;
      dayData=data;
    } catch {
      if(version===dayRequest){dayKey="";$("dailybody").textContent="Could not load this day. Close and reopen to retry."}
      return;
    }
  }
  if(!dayData)return;
  $("dailybody").innerHTML='<p>Lowest archived speed · '+speedText(dayData.minimum.value)+' at '+dayData.minimum.time.slice(11)+' · '+dayData.count+' readings in the full day</p><div class="hourgrid">'+dayData.hourly.map((v,i)=>'<div><small>'+String(i).padStart(2,"0")+':00</small><b>'+esc(speedText(v))+'</b></div>').join("")+'</div>';
}
function refreshTools(){
  const starred=favorites.has(result.id);
  $("star").textContent=starred?"Unsave station":"Save station";$("star").setAttribute("aria-pressed",starred);
  for(const opt of $("compare").options)opt.disabled=opt.value===result.id;
  if($("compare").value===result.id)$("compare").value="";
  compareRoad();networkInfo();
  $("outlook").innerHTML=result.leads.map(r=>'<li><span>'+r.minutes+' min · '+r.time.slice(11)+'</span><strong class="state-'+r.status.toLowerCase()+'">'+esc(r.status)+'</strong><small>'+esc(speedText(r.prediction))+'</small></li>').join("");
  if($("chart-details").open)renderChartTable();
  $("analysis").innerHTML='<h3>All forecast horizons</h3>'+table(["Lead time","Model","Forecast","Archived"],result.leads.map(r=>[r.minutes+" min",net.names[r.model],speedText(r.prediction),speedText(r.observed)]))+
    '<h3>Models at '+result.target.slice(11)+'</h3>'+table(["Model","Forecast","Absolute error"],Object.entries(result.models).map(([key,values])=>[net.names[key],speedText(values[result.future.length-1]),speedText(Math.abs(values[result.future.length-1]-result.observed))]));
  $("prev").disabled=$("clock").selectedIndex<=0;
  $("next").disabled=$("clock").selectedIndex>=$("clock").length-1;
  const presets=["07:00","08:00","12:00","17:00","18:00"].filter(t=>times.includes(result.time.slice(0,11)+t));
  $("jump").innerHTML=option("","Choose time")+presets.map(t=>option(t,t)).join("");
  dailyProfile();
}
function renderChartTable(){
  if(result)$("chart-table").innerHTML=table(["Local time","Period","Archived","Predicted","Predicted minus archived"],chartRows(result));
}
function chooseReading(index){
  stopReplay();
  $("clock").selectedIndex=clamp(index,0,$("clock").length-1);
  syncTimeline();refresh().catch(report);
}
function exportForecast(){
  const header=["road","origin","target","lead_minutes","model","unit","forecast","archived","absolute_error"];
  const rows=result.leads.map(r=>[result.id,result.time,r.time,r.minutes,r.model,unit,converted(r.prediction).toFixed(3),converted(r.observed).toFixed(3),converted(Math.abs(r.prediction-r.observed)).toFixed(3)]);
  const url=URL.createObjectURL(new Blob([[header,...rows].map(row=>row.join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="atlas-"+result.id+"-"+result.time.replace(":","")+".csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function installTools(){
  $("unit").value=unit;
  $("unit").onchange=()=>{stopReplay();unit=$("unit").value;savePreference("unit",unit);if(result){renderReading(result);details()}};
  $("area").innerHTML=option("","Choose a neighborhood")+[...new Set(geometry.areas.map(a=>a.name))].sort().map(a=>option(a,a)).join("");
  $("area").onchange=()=>{if($("area").value)moveCamera(3,...areaCenter($("area").value),true)};
  $("compare").innerHTML=option("","Choose a station")+net.roads.map(r=>option(r.id,r.name)).join("");
  $("compare").onchange=compareRoad;
  $("regional").onclick=regional;$("locate").onclick=locate;
  $("expand").onclick=()=>{
    const active=$("mapbox").classList.toggle("expanded");
    document.body.classList.toggle("map-expanded",active);
    $("expand").setAttribute("aria-pressed",active);$("expand").textContent=active?"Close expanded map":"Expand map";
    let node=$("mapbox");
    while(node.parentElement&&node!==document.body){
      for(const sibling of node.parentElement.children){
        if(sibling!==node&&sibling instanceof HTMLElement)sibling.inert=active;
      }
      node=node.parentElement;
    }
    if(active)$("closemap").focus();else $("expand").focus();
  };
  $("closemap").onclick=()=>$("expand").click();
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("mapbox").classList.contains("expanded"))$("expand").click()});
  for(const key of ["streets","labels","boundaries"])$(key).onchange=()=>$("map").classList.toggle("hide-"+key,!$(key).checked);
  $("condition").onchange=drawMap;
  $("search").oninput=$("sort").onchange=$("saved").onchange=networkInfo;
  $("directory").onclick=e=>{const button=e.target.closest("[data-station]");if(button){stopReplay();selectRoad(button.dataset.station,origin()).then(locate).catch(report)}};
  $("star").onclick=()=>{if(favorites.has(result.id))favorites.delete(result.id);else favorites.add(result.id);savePreference("favorites",[...favorites]);refreshTools()};
  $("share").onclick=async()=>{
    const url=new URL(location.href);
    url.hash=new URLSearchParams({road:result.id,time:result.time,h:result.future.length,model:result.requestedModel,unit}).toString();
    try{await navigator.clipboard.writeText(url.href);$("actionmsg").textContent="Replay link copied."}
    catch{$("actionmsg").textContent=url.href}
  };
  $("show-reference").onchange=()=>{stopReplay();drawChart()};
  $("chart-details").ontoggle=()=>{if($("chart-details").open)renderChartTable()};
  $("csv").onclick=exportForecast;
  $("daily").ontoggle=dailyProfile;
  $("prev").onclick=()=>chooseReading($("clock").selectedIndex-1);
  $("next").onclick=()=>chooseReading($("clock").selectedIndex+1);
  $("jump").onchange=()=>{const index=[...$("clock").options].findIndex(o=>o.value===$("jump").value);if(index>=0)chooseReading(index)};
  $("rate").onchange=()=>{if(playing){stopReplay(true);startReplay().catch(report)}};
  new ResizeObserver(()=>{if($("map").clientWidth&&$("pins"))view()}).observe($("mapbox"));
}
