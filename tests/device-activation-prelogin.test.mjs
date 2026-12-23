import assert from 'node:assert/strict';
import test from 'node:test';
import {sqliteHarness} from './sqlite-harness.mjs';

test('offline activation device ID is readable before login only at the desktop loopback origin',async()=>{
  const origin='http://127.0.0.1:3219',host='127.0.0.1:3219',id='AKD-1234-ABCD-5678-9ABC-DEFA';
  process.env.NODE_ENV='test';
  process.env.ALKARNA_DESKTOP='1';
  process.env.PORT='3219';
  process.env.ALKARNA_TEST_DEVICE_ID=id;
  const harness=await sqliteHarness();
  process.env.ALKARNA_USER_DATA=harness.directory;
  process.env.ALKARNA_LICENSE_STATE_PATH=harness.directory+'/license-state.json';
  try{
    const device=await import('../app/api/license/device/route.ts');
    const install=await import('../app/api/license/install/route.ts');
    const {withCloudScope}=await import('../lib/cloud-runtime.ts');
    const {createSession}=await import('../lib/auth.ts');
    const headers={Host:host,Origin:origin,'x-alkarna-activation-ui':'1'};
    const make=(method='POST',changes={},path='/api/license/device',body)=>new Request(origin+path,{method,headers:Object.fromEntries(Object.entries({...headers,...changes}).filter(([,v])=>v!==null)),body});
    const expectId=async response=>{
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{deviceId:id});
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal(response.headers.has('set-cookie'),false);
    };
    const deny=async response=>{
      assert.equal(response.status,403);
      assert.equal('deviceId' in await response.json(),false);
      assert.equal(response.headers.has('set-cookie'),false);
    };
    // Initial offline activation (no configured local users) stays functional.
    assert.equal(await harness.db.collection('users').countDocuments(),0);
    await expectId(await device.GET(make('GET')));
    await expectId(await device.POST(make()));
    const malformed=await install.POST(make('POST',{'content-type':'application/json'},'/api/license/install','{}'));
    assert.equal(malformed.status,400);

    // Reproduce the branch that failed for customers who have already configured a user.
    const owner={id:'owner',username:'SyntheticOwner',usernameNormalized:'syntheticowner',name:'Synthetic owner',isActive:true,owner:true,recoveryEpoch:'synthetic-epoch',permissions:[],createdAt:new Date(),updatedAt:new Date()};
    await harness.db.collection('users').insertOne(owner);
    assert.equal(await harness.db.collection('users').countDocuments(),1);
    const before=await harness.db.collection('users').findOne({id:'owner'});
    assert.equal((await device.GET(make('GET'))).status,401);
    assert.equal((await install.POST(make('POST',{'content-type':'application/json'},'/api/license/install','{}'))).status,401);
    await expectId(await device.POST(make()));
    // Next may add the same forwarded host during normal request handling.
    await expectId(await device.POST(make('POST',{'x-forwarded-host':host})));
    await expectId(await device.GET(make('GET',{Cookie:'conta_session='+createSession({principalType:'owner',recoveryEpoch:owner.recoveryEpoch})})));
    for(const changes of [
      {Origin:null}, {Origin:'https://'+host}, {Origin:'http://evil.test'},
      {Origin:'http://127.0.0.1:3220'}, {Origin:origin+'/'}, {Host:null},
      {Host:'evil.test','x-forwarded-host':host},
      {Host:'localhost:3219','x-forwarded-host':host},
      {Host:'127.0.0.1:3220','x-forwarded-host':host},
      {'x-forwarded-host':'evil.test'}, {'x-forwarded-host':host+', evil.test'},
      {'x-alkarna-activation-ui':null}, {'x-alkarna-activation-ui':'0'},
      {'X-Cloud-Shop':'synthetic'}, {'X-Cloud-Revision':'1'},
      {Cookie:'conta_session=cloud.synthetic'}
    ])await deny(await device.POST(make('POST',changes)));
    await deny(await withCloudScope({db:harness.db,principal:{principalType:'local',name:'Synthetic cloud',permissions:[]}},()=>device.POST(make())));
    process.env.ALKARNA_DESKTOP='0';
    await deny(await device.POST(make()));
    process.env.ALKARNA_DESKTOP='1';
    delete process.env.PORT;
    await deny(await device.POST(make()));
    for(const invalidPort of ['0','65536','junk','0003219']){
      process.env.PORT=invalidPort;
      await deny(await device.POST(make('POST',{Host:'127.0.0.1:'+invalidPort,Origin:'http://127.0.0.1:'+invalidPort})));
    }
    process.env.PORT='3219';
    await expectId(await device.POST(make()));
    // The pre-login read must not add, update, or delete a customer identity.
    assert.equal(await harness.db.collection('users').countDocuments(),1);
    assert.deepEqual(await harness.db.collection('users').findOne({id:'owner'}),before);
  }finally{await harness.close()}
});
