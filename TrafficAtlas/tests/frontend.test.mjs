import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../ui/'+p,import.meta.url),'utf8');
function page(){
  const fields=new Map();
  const field=id=>{if(!fields.has(id))fields.set(id,{});return fields.get(id)};
  const ctx=vm.createContext({document:{getElementById:field},URLSearchParams});
  vm.runInContext(read('explore.js')+read('app.js').replace('init().catch(report);',''),ctx);
  return {ctx,field,run:s=>vm.runInContext(s,ctx)};
}
test('reader buckets across an hour and chart preserves missing archive entries',()=>{
  const {ctx}=page();
  assert.equal(ctx.readerTime('23:55'),'23:50');assert.equal(ctx.readerTime('00:00'),'00:00');
  assert.equal(ctx.trace([10,null,20],0,3,80).match(/M/g).length,2);
});
test('chart table converts signed errors, including underestimates and missing history',()=>{
  const {ctx,run}=page();
  const data={history:[{time:'2012-03-01T08:00',value:null}],future:[{time:'2012-03-01T08:05',value:30,actual:40}]};
  assert.equal(ctx.chartRows(data)[0][2],'Unavailable');
  assert.equal(ctx.chartRows(data)[1][4],'-10.0 mph');
  run('unit="km/h"');
  assert.equal(ctx.chartRows(data)[1][4],'-16.1 km/h');
});
test('failed station request restores the last committed selectors and unlocks the explorer',async()=>{
  const {ctx,field,run}=page();
  run(`result={id:"A",time:"2012-03-07T08:05",future:[{},{}],requestedModel:"auto"};
      committedTimes=[result.time];times=[result.time];
      renderReading=()=>{};get=async()=>{throw Error("offline")}`);
  await assert.rejects(ctx.selectRoad('B','2012-03-07T08:05'),/offline/);
  for(const [name,value] of Object.entries({road:'A',clock:'08:05',date:'2012-03-07',model:'auto'}))assert.equal(field(name).value,value);
  assert.equal(run('horizon'),2);assert.equal(field('explorer').inert,false);
});
test('a superseded forecast error cannot roll back the new result',async()=>{
  const {ctx,run}=page();const waiting=[];const shown=[];
  ctx.forecastAt=()=>new Promise((resolve,reject)=>waiting.push({resolve,reject}));
  ctx.renderReading=d=>shown.push(d);ctx.restoreReading=()=>assert.fail('stale rollback');
  run('origin=()=>"08:00"');
  const first=ctx.refresh(),second=ctx.refresh();
  waiting[1].resolve('new');await second;waiting[0].reject(Error('old'));await first;
  assert.deepEqual(shown,['new']);
});
