import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import worker from "../dist/server/index.js";
const data=JSON.parse(await readFile("data/trained.json","utf8"));
const call=async path=>worker.fetch(new Request("http://localhost"+path));
const network=await (await call("/api/network")).json();
for(const road of network.roads){
  const times=await (await call("/api/times?road="+road.id)).json();
  for(const time of [times[0],times.at(-1)]){
    for(const model of ["auto","ridge","neural","persistence"]){
      for(const h of [1,2,3,4]){
        const res=await call("/api/forecast?"+new URLSearchParams({road:road.id,time,model,h}));
        assert.equal(res.status,200);
        const f=await res.json();
        assert.equal(f.future.length,h);
        assert.equal(f.observed,data.series[road.id][f.target]);
        assert.ok(Number.isFinite(f.prediction));
        if(time===data.parity.time&&road.id===data.parity.road)
          assert.ok(Math.abs(f.prediction-data.parity.expected[f.model][h-1])<1e-8,"Python vs server prediction mismatch");
      }
    }
  }
}
assert.equal((await call("/api/forecast?road=unknown")).status,400);
assert.equal((await call("/api/forecast?road="+network.roads[0].id+"&time=2030-01-01T00:00&h=1")).status,400);
console.log("Verified every station, model and horizon, archive targets, invalid selections and Python-to-server prediction parity.");


let checked=0;
const totals=Object.fromEntries(Object.keys(network.names).map(k=>[k,Array.from({length:4},()=>({abs:0,sq:0,tp:0,fp:0,fn:0}))]));
for(const road of network.roads){
  for(const date of new Set(Object.keys(data.series[road.id]).map(t=>t.slice(0,10)))){
    const day=await (await call("/api/day?"+new URLSearchParams({road:road.id,date}))).json();
    const entries=Object.entries(data.series[road.id]).filter(([t])=>t.startsWith(date));
    assert.equal(day.count,entries.length);
    assert.equal(day.minimum.value,Math.min(...entries.map(([,v])=>v)));
    for(let h=0;h<24;h++){
      const values=entries.filter(([t])=>Number(t.slice(11,13))===h).map(([,v])=>v);
      assert.equal(day.hourly[h],values.length?values.reduce((a,b)=>a+b,0)/values.length:null);
    }
  }
  for(const time of data.eligible[road.id]){
    const res=await call("/api/forecast?"+new URLSearchParams({road:road.id,time,h:"4",model:"auto"}));
    const f=await res.json();
    assert.equal(f.unit,"mph");assert.equal(f.leads.length,4);
    for(const [i,lead] of f.leads.entries()){
      assert.equal(lead.observed,data.series[road.id][lead.time]);
      assert.equal(lead.model,data.winners[i]);assert.equal(lead.prediction,f.models[lead.model][i]);
      assert.equal(lead.status,lead.prediction<.5*f.reference?"Heavy":lead.prediction<.75*f.reference?"Slowing":"Flowing");
      for(const model of Object.keys(totals)){
        const error=f.models[model][i]-lead.observed;
        const slow=lead.observed<.75*f.reference,flag=f.models[model][i]<.75*f.reference;
        const tally=totals[model][i];
        tally.abs+=Math.abs(error);tally.sq+=error*error;
        tally.tp+=Number(slow&&flag);tally.fp+=Number(!slow&&flag);tally.fn+=Number(slow&&!flag);
      }
    }
    checked++;
  }
}
for(const [model,horizons] of Object.entries(totals))horizons.forEach((sum,i)=>{
  const actual={mae:sum.abs/checked,rmse:Math.sqrt(sum.sq/checked),slow_f1:2*sum.tp/Math.max(1,2*sum.tp+sum.fp+sum.fn)};
  for(const [metric,value] of Object.entries(actual))
    assert.ok(Math.abs(value-network.metrics[model].test[metric][i])<1e-8,model+" "+metric+" at step "+(i+1));
});
assert.equal((await call("/api/missing")).status,404);
assert.equal((await call("/api/day?road="+network.roads[0].id+"&date=bad")).status,400);
assert.equal((await call("/api/day?road="+network.roads[0].id+"&date=2026-01-01")).status,404);
assert.equal((await worker.fetch(new Request("http://local/api/network",{method:"POST"}))).headers.get("allow"),"GET");
console.log("Recomputed all 36 benchmark scores over "+checked+" origins; verified every daily profile and archive minimum.");
