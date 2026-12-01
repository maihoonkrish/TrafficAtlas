import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const bundle=JSON.parse(read('data/trained.json'));
const context=vm.createContext({DATA:bundle,Response,URL});
vm.runInContext(read('worker/api.js'),context);
const {road,time}=bundle.parity;
const ask=params=>context.api(new URL('http://local/api/forecast?'+new URLSearchParams({road,time,h:'4',...params})));
test('auto chart matches each horizon’s selected model even when winners differ',async()=>{
  const previous=bundle.winners;
  try{
    bundle.winners=['neural','ridge','neural','ridge'];
    const row=await ask({}).json();
    assert.deepEqual(row.future.map(f=>f.value),row.leads.map(l=>l.prediction));
  }finally{bundle.winners=previous}
});
test('impossible dates are invalid, real absent days are missing',()=>{
  for(const day of ['2012-02-30','2012-13-01','2012-00-01'])
    assert.equal(context.api(new URL('http://local/api/day?road='+road+'&date='+day)).status,400);
  assert.equal(context.api(new URL('http://local/api/day?road='+road+'&date=2012-02-29')).status,404);
});
test('threshold boundaries and midnight shifts',()=>{
  const ref=bundle.thresholds[road][1];
  assert.equal(context.status(road,ref*.5),'Slowing');
  assert.equal(context.status(road,ref*.75),'Flowing');
  assert.equal(context.shift('2012-03-01T00:00',-1),'2012-02-29T23:55');
});
test('unknown model and missing origin return client errors',()=>{
  assert.equal(ask({model:'missing'}).status,400);
  assert.equal(ask({time:''}).status,400);
});
