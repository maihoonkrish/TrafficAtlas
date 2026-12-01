const {config, series, eligible} = DATA;
const names = {ridge:"Ridge regression", neural:"Neural network", persistence:"Last observed speed"};
function shift(t, steps) {
  return new Date(Date.parse(t + ":00Z") + steps * config.minutes * 60000).toISOString().slice(0,16);
}
function predict(id, t, model) {
  const rows = series[id];
  const lags = Array.from({length:6}, (_,i) => rows[shift(t,-i)]);
  if (lags.some(v => v == null)) throw new Error("Incomplete input window");
  if (model === "persistence") return Array(4).fill(lags[0]);
  const d = new Date(t + ":00Z");
  const phase = 2*Math.PI*(d.getUTCHours()*60+d.getUTCMinutes())/1440;
  const week = 2*Math.PI*((d.getUTCDay()+6)%7)/7;
  let a = [...lags, Math.sin(phase), Math.cos(phase), Math.sin(week), Math.cos(week), ...config.roads.map(r => Number(r.id===id))];
  a = a.map((v,i)=>(v-DATA.xMean[i])/DATA.xScale[i]);
  const {W,b} = DATA.weights[model];
  W.forEach((layer,j)=>{
    a = b[j].map((bias,k)=>{
      const v = a.reduce((sum,x,i)=>sum+x*layer[i][k],bias);
      return j===W.length-1?v:Math.max(0,v);
    });
  });
  return a.map((v,i)=>Math.max(0,v*DATA.yScale[i]+DATA.yMean[i]));
}
function status(id,v) {
  const reference=DATA.thresholds[id][1];
  return v < .5*reference ? "Heavy" : v < .75*reference ? "Slowing" : "Flowing";
}
function reply(data,status=200) {return Response.json(data,{status});}
function api(url) {
  if(url.pathname==="/api/network") return reply({...config,count:DATA.count,metrics:DATA.metrics,dates:DATA.dates,samples:DATA.samples,names,winners:DATA.winners});
  if(!["/api/times","/api/forecast","/api/day"].includes(url.pathname))
    return reply({error:"Unknown endpoint."},404);
  const id=url.searchParams.get("road");
  if(!config.roads.some(r=>r.id===id))return reply({error:"Choose a mapped station."},400);
  if(url.pathname==="/api/times")return reply(eligible[id]);
  if(url.pathname==="/api/day"){
    const date=url.searchParams.get("date");
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return reply({error:"Choose an archive date."},400);
    const instant=new Date(date+"T00:00:00Z");
    if(!Number.isFinite(instant.getTime())||instant.toISOString().slice(0,10)!==date)
      return reply({error:"Choose a valid calendar date."},400);
    const readings=Object.entries(series[id]).filter(([t])=>t.startsWith(date+"T")).sort(([a],[b])=>a.localeCompare(b));
    if(!readings.length)return reply({error:"No readings for this date."},404);
    const hourly=Array.from({length:24},(_,hour)=>{
      const values=readings.filter(([t])=>Number(t.slice(11,13))===hour).map(([,v])=>v);
      return values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
    });
    const [time,value]=readings.reduce((best,row)=>row[1]<best[1]?row:best);
    return reply({id,date,unit:"mph",hourly,minimum:{time,value},count:readings.length});
  }
  const time=url.searchParams.get("time"), h=Number(url.searchParams.get("h")), m=url.searchParams.get("model")||"auto";
  if(!eligible[id].includes(time)||![1,2,3,4].includes(h)||!["auto",...Object.keys(names)].includes(m))return reply({error:"Choose an available time, horizon and model."},400);
  const model=m==="auto"?DATA.winners[h-1]:m, values=series[id];
  const models=Object.fromEntries(Object.keys(names).map(key=>[key,predict(id,time,key)]));
  const leads=[1,2,3,4].map((lead,i)=>{
    const name=m==="auto"?DATA.winners[i]:m,t=shift(time,lead);
    const prediction=models[name][i];
    return {minutes:lead*config.minutes,time:t,model:name,prediction,observed:values[t],status:status(id,prediction)};
  });
  const selected=leads[h-1];
  return reply({id,time,target:selected.time,model,requestedModel:m,unit:"mph",models,leads,
    observed:selected.observed,current:values[time],prediction:selected.prediction,status:selected.status,
    mae:DATA.metrics[model].test.mae[h-1], reference:DATA.thresholds[id][1],
    history:Array.from({length:12},(_,i)=>{const t=shift(time,i-11);return {time:t,value:values[t]??null}}),
    future:leads.slice(0,h).map(r=>({time:r.time,value:r.prediction,actual:r.observed})),
    map:config.roads.map(r=>({id:r.id,value:series[r.id][time]??null,status:series[r.id][time]==null?"Missing":status(r.id,series[r.id][time])}))});
}

