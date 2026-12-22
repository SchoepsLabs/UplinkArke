import {createHarness,tick} from "./harness.mjs";
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
async function save() {
  const h=createHarness();
  h.on('file.pickSave',()=>({token:'w1',name:'test.txt'}))
   .on('file.write',()=>({})).on('file.endSave',()=>({})).on('file.abortSave',()=>({}));
  const file=await h.sandbox.showSaveFilePicker({suggestedName:'test.txt'});
  return [h,await file.createWritable()];
}
test('abort should not finalize the partial export',async()=>{
  const [h,w]=await save();
  await w.write('partial'); await w.abort();
  assert.equal(h.callsFor('file.endSave').length,0);
});
test('a positional overwrite should replace the first byte or explicitly reject',async()=>{
  const [h,w]=await save();
  await w.write('ABC');
  try {await w.write({type:'write',position:0,data:'Z'});}
  catch(e){assert.equal(e.name,'NotSupportedError');return;}
  await w.close();
  const bytes=h.callsFor('file.write').map(c=>Buffer.from(c.args.data,'base64').toString()).join('');
  assert.equal(bytes,'ZBC');
});
test('closing immediately after starting a write should wait for that write',async()=>{
  const [h,w]=await save();
  await Promise.all([w.write('ABC'),w.close()]);
  assert.ok(h.lastCall('file.write').id<h.lastCall('file.endSave').id,'endSave preceded write');
});
const path = new URL('../app/src/main/assets/bridge/worker-serial.js', import.meta.url);
test('terminating an old worker should leave a reopened page port alone',{timeout:4000},async t=>{
  const h=createHarness(),g=h.sandbox;
  class Worker extends EventTarget {postMessage({port}){this.channel=port;} terminate(){}}
  Object.assign(g,{Worker,MessageChannel,URL,document:{baseURI:'https://example.org/'},location:new URL('https://example.org/'),addEventListener(){},removeEventListener(){}});
  vm.runInNewContext('globalThis.top=globalThis',g);
  vm.runInNewContext(fs.readFileSync(path,'utf8'),g);
  h.on('serial.getPorts',()=>({ports:[{handle:'serial_1',usbVendorId:1659,usbProductId:8963}]}))
   .on('serial.open',()=>({})).on('serial.close',()=>({}));
  const worker=new g.Worker('/test.js');
  t.after(()=>{worker.terminate();worker.channel.close()});
  let seq=0;
  const call=(op,args={})=>new Promise(resolve=>{
    worker.channel.onmessage=e=>resolve(e.data);
    worker.channel.postMessage({id:++seq,op,args});
  });
  const id=(await call('getPorts')).result[0].id;
  const opened=await call('open',{id,options:{baudRate:9600}});
  assert.ok(opened.ok);
  const {handle,session}=h.lastCall('serial.open').args;
  h.emit({event:'serial.error',handle,session});
  await opened.result.readable.cancel().catch(()=>{});
  await opened.result.writable.abort().catch(()=>{});
  const [p]=await g.navigator.serial.getPorts();
  await p.open({baudRate:9600});
  assert.ok(p.readable);
  worker.terminate(); await tick();
  assert.equal(h.callsFor('serial.close').length,0);
});

test('failed and unsupported writes discard staged bytes',async()=>{
    for (const operation of [w=>w.seek(1), w=>w.truncate(2), w=>w.write('late')]) {
        const [h,w]=await save();
        await w.write('first');
        h.on('file.write',()=>{throw new Error('no space')});
        await assert.rejects(operation(w));
        await assert.rejects(w.close());
        assert.equal(h.callsFor('file.abortSave').length,1);
        assert.equal(h.callsFor('file.endSave').length,0);
    }
});

test('serial input has a byte budget, reports overflow and permits reopening',async()=>{
    const h=createHarness();
    h.on('serial.getPorts',()=>({ports:[{handle:'serial_1'}]}))
     .on('serial.open',()=>({})).on('serial.close',()=>({})).on('serial.ack',()=>({}));
    const [p]=await h.navigator.serial.getPorts();
    await assert.rejects(p.open({bufferSize:0}),TypeError);
    await assert.rejects(p.open({flowControl:'hardware'}),{name:'NotSupportedError'});
    await p.open({bufferSize:4});
    const {handle,session}=h.lastCall('serial.open').args;
    const reader=p.readable.getReader();
    const send=(data,sequence)=>h.emit({event:'serial.data',handle,session,data:btoa(data),sequence});
    send('abcd',32);
    assert.equal((await reader.read()).value.length,4);
    send('abc',33);
    send('de',34);
    await assert.rejects(reader.read(),{name:'BufferOverrunError'});
    await tick();
    assert.equal(h.lastCall('serial.ack').args.sequence,32);
    assert.equal(h.lastCall('serial.close').args.session,session);
    await p.open({bufferSize:4});
    send('stale',35);
    assert.ok(p.readable);
    await p.close();
});
