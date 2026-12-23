// Run with Playwright and esbuild installed, optionally with CHROME_PATH set.
// Only bundled components are exercised. All requests are mocked.
async function main(){
  const {default:assert}=await import("node:assert/strict");
  const path=await import("node:path");
  const {createRequire}=await import("node:module");
  const dependencies=createRequire(__filename);
  const {chromium}=dependencies("playwright");
  const {build}=dependencies("esbuild");
  const bundle=await build({
    stdin:{resolveDir:path.resolve(__dirname,".."),loader:"jsx",contents:`
      import {createRoot} from "react-dom/client";
      import {LoginForm} from "./app/login/login-form";
      import {LocaleProvider} from "./app/i18n/provider";
      createRoot(document.querySelector("main")).render(
        <LocaleProvider initialLocale={location.search==="?fr"?"fr":"ar"}>
          <LoginForm deviceEntry exitButton={null}/>
        </LocaleProvider>);`},
    bundle:true,write:false,platform:"browser",format:"iife",jsx:"automatic",outfile:"login.js",
    define:{"process.env.NODE_ENV":'"production"'},nodePaths:(process.env.NODE_PATH||"").split(path.delimiter),
    alias:{react:path.dirname(dependencies.resolve("react/package.json"))},
    plugins:[{name:"mock-router",setup(b){
      b.onResolve({filter:/^next\/navigation$/},()=>({path:"mock",namespace:"mock"}));
      b.onLoad({filter:/.*/,namespace:"mock"},()=>({contents:"export const useRouter=()=>({replace(url){window.route=url},refresh(){}})"}));
    }}]
  });
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    const url="http://127.0.0.1:3575/",local=[],remote=[],recovery=[],errors=[],deviceCalls=[],activationInstalls=[];
    const deviceId="AKD-1234-ABCD-5678-9ABC-DEFA";
    const js=bundle.outputFiles.find(f=>f.path.endsWith(".js")).text;
    let info={online:true,setup:false,manager:false},answer="wrong",active=false,deviceUnavailable=false;
    page.on("pageerror",e=>{console.error(e.message);errors.push(e.message)});
    await page.route("**/*",async route=>{
      const req=route.request(),target=new URL(req.url());
      if(target.origin!==new URL(url).origin){errors.push("Unexpected external request");return route.abort()}
      const reply=(json,status=200)=>route.fulfill({json,status});
      if(target.pathname==="/")return route.fulfill({contentType:"text/html",body:'<!doctype html><meta charset=utf-8><main></main><script src="/app.js"></script>'});
      if(target.pathname==="/app.js")return route.fulfill({contentType:"text/javascript",body:js});
      if(target.pathname==="/api/auth/login"){
        local.push(req.headers()["x-alkarna-store-candidate"]);
        if(answer==="fail")return route.abort();
        if(answer==="success")return reply({ok:true});
        return reply({ok:false,field:answer==="wrong"?"password":"username",storeCandidate:answer==="missing"},401);
      }
      if(target.pathname==="/api/unified"){
        const body=req.postDataJSON();
        if(body.action==="info")return reply(info);
        if(body.action==="login"){remote.push(body);return reply({status:"pending",deviceId:"synthetic"},202)}
      }
      if(target.pathname==="/api/license/device"){
        deviceCalls.push({method:req.method(),header:req.headers()["x-alkarna-activation-ui"]});
        return deviceUnavailable?reply({error:"synthetic failure"},500):reply({deviceId});
      }
      if(target.pathname==="/api/license/install"){
        activationInstalls.push(req.postData());
        return reply({error:"synthetic unauthorized"},401);
      }
      if(target.pathname==="/api/recovery"){
        const body=req.postDataJSON();recovery.push(body);
        if(body.action==="info")return reply({offline:true,online:false,active:active?{requestText:"sample",expires:Date.now()+60000}:undefined});
        if(body.action==="offline-verify")return reply({status:"approved",grant:"synthetic"});
      }
      errors.push(target.pathname);return route.abort();
    });
    const user=page.locator("input[name=username]"),pass=page.locator("input[name=password]");
    const button=name=>page.getByRole("button",{name,exact:true});
    const load=async(lang="")=>{await page.goto(url+lang);await page.locator("input[name=username]:enabled").waitFor()};
    const enter=async(name,password)=>{
      await user.fill(name);await pass.fill(password);
      await page.locator("form").evaluate(form=>{form.requestSubmit();form.requestSubmit()});
    };
    await load();
    assert.equal(await button("حساب محلي").getAttribute("aria-pressed"),"true");
    await enter("cashier","incorrect");
    await page.getByRole("alert").waitFor();
    assert.equal(await user.inputValue(),"cashier");assert.equal(await pass.inputValue(),"");
    answer="inactive";await enter("disabled","example");
    await page.waitForFunction(()=>document.querySelector("input[name=username]")?.value==="");
    answer="fail";await enter("typo","example");
    await page.locator("button.login-submit:enabled").waitFor();
    assert.equal(local.length,3);assert.equal(remote.length,0);
    answer="missing";await enter("typo","example");
    await button("تصحيح الاسم").click();
    assert.equal(remote.length,0);
    await enter("store","example");
    await button("دخول عبر الإنترنت").waitFor();
    assert.equal(remote.length,0);
    await button("دخول عبر الإنترنت").click();
    await page.getByRole("status").waitFor();
    assert.deepEqual(remote,[{action:"login",username:"store",password:"example"}]);
    await button("إيقاف الانتظار").click();
    assert.equal(await pass.inputValue(),"");
    await button("حساب محلي").click();
    await enter("another","example");
    await button("تصحيح الاسم").click();
    assert.equal(remote.length,1);
    answer="success";await enter("cashier","example");await page.waitForFunction(()=>window.route==="/");
    assert.deepEqual(local,Array(7).fill("1"));
    await load();await user.fill("cashier");await pass.fill("secret");
    await button("نسيت كلمة المرور؟").click();
    await page.locator("section input[name=username]").waitFor();
    assert.equal(await user.inputValue(),"cashier");
    await button("العودة لتسجيل الدخول").click();
    assert.equal(await user.inputValue(),"");assert.equal(await pass.inputValue(),"");
    await enter("0000","");
    await page.getByText("التفعيل بدون إنترنت",{exact:true}).waitFor();
    await page.waitForFunction(value=>document.querySelector('input[readonly]')?.value===value,deviceId);
    assert.equal(await page.getByLabel("رقم الجهاز",{exact:true}).inputValue(),deviceId);
    assert.equal(await button("نسخ الرقم").isEnabled(),true);
    assert.deepEqual(deviceCalls,[{method:"POST",header:"1"}]);
    assert.equal(await page.getByText("رفع ملف الترخيص",{exact:true}).isVisible(),true);
    assert.equal(await page.getByLabel("نص التفعيل",{exact:true}).isVisible(),true);
    assert.equal(await button("تفعيل بالنص").isVisible(),true);
    await page.getByLabel("نص التفعيل",{exact:true}).fill('{"synthetic":"paste"}');
    await button("تفعيل بالنص").click();
    await page.getByRole("alert").waitFor();
    assert.deepEqual(activationInstalls,['{"synthetic":"paste"}']);
    await Promise.all([
      page.waitForResponse(response=>new URL(response.url()).pathname==="/api/license/install"),
      page.locator('input[type=file]').setInputFiles({name:"synthetic.alkarna-license",mimeType:"application/json",buffer:Buffer.from('{"synthetic":"file"}')})
    ]);
    await page.waitForFunction(()=>document.querySelector('input[type=file]')?.disabled===false);
    assert.deepEqual(activationInstalls,['{"synthetic":"paste"}','{"synthetic":"file"}']);
    await button("العودة لتسجيل الدخول").click();
    deviceUnavailable=true;
    await enter("0000","");
    await button("إعادة المحاولة").waitFor();
    assert.equal(await page.getByLabel("رقم الجهاز",{exact:true}).inputValue(),"");
    assert.equal(await button("نسخ الرقم").isEnabled(),false);
    deviceUnavailable=false;
    await button("إعادة المحاولة").click();
    await page.waitForFunction(value=>document.querySelector('input[readonly]')?.value===value,deviceId);
    assert.equal(await button("نسخ الرقم").isEnabled(),true);
    assert.deepEqual(deviceCalls,Array(3).fill({method:"POST",header:"1"}));
    await button("العودة لتسجيل الدخول").click();
    active=true;await enter("0000","synthetic-code");
    await page.locator("input[name=newPassword]").waitFor();
    assert.deepEqual(recovery,[{action:"info"},{action:"info"},{action:"offline-verify",responseText:"synthetic-code"}]);
    await button("العودة لتسجيل الدخول").click();
    assert.equal(await user.inputValue(),"");assert.equal(await pass.inputValue(),"");
    assert.equal(local.length,7);assert.equal(remote.length,1);
    info={online:false,setup:false,manager:false};answer="missing";
    await load("?fr");await button("Mot de passe oublié ?").waitFor();
    await enter("unknown","example");await page.getByRole("alert").waitFor();
    assert.equal(local.at(-1),undefined);assert.equal(remote.length,1);
    for(const mode of [{setup:true},{setup:false,transfer:"cloud"}]){
      info={online:true,manager:true,...mode};await load();await enter("store","example");
      await page.getByText(/طلب اعتماد الجهاز/).waitFor();
    }
    assert.equal(local.length,8);assert.equal(remote.length,3);assert.deepEqual(errors,[]);
    console.log("Single login, explicit network consent, activation, recovery and session cleanup passed");
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
