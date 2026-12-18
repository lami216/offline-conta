// Synthetic file:// browser test. Run with Playwright available and a current Chrome.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {randomBytes}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
(async()=>{
  const protocol=await import('../lib/recovery-protocol.mjs');
  const url=pathToFileURL(resolve(process.argv[2]||'build/AlKarna-Recovery.html')).href;
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
  const p=await browser.newPage({viewport:{width:1280,height:825}});
  const errors=[],network=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,160))});
  p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,160))});
  p.on('request',r=>{if(/^https?:/.test(r.url()))network.push('unexpected external request')});
  async function save(button){
    const [file]=await Promise.all([p.waitForEvent('download'),p.click('#'+button)]);
    const stream=await file.createReadStream(),chunks=[];
    for await(const c of stream)chunks.push(c);
    return {name:file.suggestedFilename(),mimeType:'application/octet-stream',buffer:Buffer.concat(chunks)};
  }
  async function shot(name){
    if(process.env.RECOVERY_TEST_SCREEN)await p.screenshot({path:resolve(process.env.RECOVERY_TEST_SCREEN,name+'.png'),fullPage:true});
  }
  try{
    await p.goto(url);
    await p.waitForSelector('#entry:visible');
    assert.equal(await p.getAttribute('#originalTool','href'),'./AlKarna-License-Tool%20(4).html');
    assert.equal(await p.getAttribute('#originalTool','rel'),'noopener noreferrer');
    assert.equal(await p.getAttribute('#originalTool','target'),'_blank');
    await shot('recovery-locked');
    const password=randomBytes(20).toString('hex');
    await p.click('#newTab');await p.fill('#newPass',password);await p.fill('#repeat',password);
    const vault=await save('generate');
    assert.match(vault.name,/PRIVATE-.+\.akvault$/);
    assert.equal(JSON.parse(vault.buffer.toString()).schema,'alkarna-recovery-vault');
    await p.setInputFiles('#vault',vault);
    await p.fill('#pass','invalid-phrase');await p.click('#open');
    await p.waitForSelector('#notice[data-error=yes]:visible');
    assert(!await p.isVisible('#workspace'));
    await p.fill('#pass',password);await p.click('#open');
    await p.waitForSelector('#workspace:visible');
    const pub=await save('public');assert.match(pub.name,/PUBLIC-.+\.json$/);
    const keys=await protocol.normalizePublicConfig(pub.buffer.toString());
    assert(!JSON.stringify(keys).includes('"d":'));
    const request=await protocol.createRequest({deviceId:'AKD-1122-3344-5566-7788-99AA',licenseId:'mock-license',storeId:'test-shop',username:'Owner',userId:'test-user',storeName:'متجر الوفاء',expires:Date.now()+900000},keys);
    await p.fill('#request',request.slice(0,20));await p.click('#inspect');
    await p.waitForSelector('#notice[data-error=yes]:visible');
    assert(!await p.isVisible('#review'));
    await p.fill('#request',request.slice(0,25)+'\n'+request.slice(25));await p.click('#inspect');await p.waitForSelector('#review:visible');
    assert.equal(await p.textContent('#storeName'),'متجر الوفاء');
    assert(await p.isDisabled('#issue'));
    await p.check('#verified');
    await shot('recovery-approval');
    await p.fill('#request','new-request');
    assert(!await p.isVisible('#review'));
    await p.setInputFiles('#textFile',{name:'AlKarna-Request.txt',mimeType:'text/plain',buffer:Buffer.from(request)});
    await p.waitForSelector('#review:visible');
    await p.check('#verified');await p.click('#issue');await p.waitForSelector('#result:visible');
    const reply=await p.inputValue('#response');assert(await protocol.verifyResponse(request,reply,keys));
    const txt=await save('download');assert.equal(txt.buffer.toString(),reply);
    await p.click('#showQr');const png=await save('saveImage');assert(png.buffer.length>100);
    await shot('recovery-result');
    await p.setViewportSize({width:375,height:812});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.click('#reset');
    const picture=await p.evaluate(value=>window.AlkarnaQR.render(value).toDataURL('image/png'),request);
    await p.setInputFiles('#image',{name:'photo.png',mimeType:'image/png',buffer:Buffer.from(picture.split(',')[1],'base64')});
    await p.waitForSelector('#review:visible');
    assert.equal(await p.inputValue('#request'),request);
    await shot('recovery-phone');
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.click('#lock');
    assert(!await p.isVisible('#workspace'));assert.equal(await p.inputValue('#response'),'');
    assert.equal(await p.inputValue('#request'),'');
    assert.equal(await p.inputValue('#pass'),'');
    assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
    console.log('PASS browser offline recovery: vault, wrong passphrase, public config, text, QR image, signature, files, mobile fit and lock.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
