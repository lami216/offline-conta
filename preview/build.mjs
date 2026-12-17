// From the repository root after installing development dependencies: node preview/build.mjs [output.html]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { compose } from "./compose.mjs";
const require=createRequire(import.meta.url);
const esbuild=require("esbuild");
const read=p=>fs.readFileSync(p,"utf8");
const output=process.argv[2]||"Conta-Offline-2-Version-5.html";
const root=process.cwd(), source=path.resolve(root,"app/conta-app.tsx");
const assets=Object.fromEntries(["alkarna-logo.png","images/support-contact.png"].map(asset=>["/"+asset,"data:image/png;base64,"+fs.readFileSync("public/"+asset).toString("base64")]));
const baseline=process.env.PREVIEW_BASELINE==="1";
const assembled=await esbuild.build({
  stdin:{contents:`
    import { createRoot } from "react-dom/client";
    import App from "./app/conta-app";
    import { LocaleProvider } from "./app/i18n/provider";
    import { installDemo } from "./preview/store.mjs";
    installDemo();
    createRoot(document.getElementById("root")).render(<LocaleProvider initialLocale="ar"><App/></LocaleProvider>);`,
    resolveDir:root,loader:"jsx"},
  platform:"browser",target:"chrome110",format:"iife",bundle:true,write:false,minify:true,jsx:"automatic",
  define:{"process.env.NODE_ENV":'"production"',"process.env.NEXT_PUBLIC_GITHUB_ACTIONS":'""',"process.env":"{}"},
  nodePaths:(process.env.NODE_PATH||"").split(path.delimiter).filter(Boolean),
  plugins:[{name:"standalone-preview",setup(builder){
    builder.onLoad({filter:/\.[tj]sx?$/},args=>{
      const rel=path.relative(root,args.path);
      if(!/^(app|lib)[/\\]/.test(rel))return;
      let code=read(args.path);
      if(args.path===source&&!baseline){
        // Start this stand-alone demonstration at the redesigned report only.
        code=compose(code)
          .replace('useState<View>("pos")','useState<View>("reports")')
          .replace('useState<ReportType | "activity" | "performance">("sales")','useState<ReportType | "activity" | "performance">("performance")');
      }
      for(const [from,to] of Object.entries(assets))code=code.replaceAll(from,to);
      if(/\bsessionStorage\b/.test(code))code='import { storage as previewSession } from "' + path.relative(path.dirname(args.path),path.resolve("preview/store.mjs")).replaceAll("\\","/") + '";\n'+code.replace(/\b(?:window\.)?sessionStorage\b/g,"previewSession");
      return {contents:code,loader:args.path.endsWith(".tsx")?"tsx":"ts"};
    });
  }}]
});
const tw=path.dirname(require.resolve("tailwindcss/package.json"));
let css=[...read("app/layout.tsx").matchAll(/import "\.\/(.*?\.css)";/g)].map(m=>read("app/"+m[1])).join("\n");
const tailwind=require("tailwindcss");
const { Scanner }=require("@tailwindcss/oxide");
const scanner=new Scanner({sources:[{base:path.resolve("app"),pattern:"**/*.{ts,tsx}",negated:false}]});
const baseStyles=await tailwind.compile('@layer theme, base, components, utilities;\n@layer theme {'+read(path.join(tw,"theme.css"))+'}\n@layer base {'+read(path.join(tw,"preflight.css"))+'}\n@layer utilities {@tailwind utilities;}');
css=css.replace('@import "tailwindcss";',()=>baseStyles.build(scanner.scan()));
if(!baseline)css+="\n"+read("preview/preview.css");
const html='<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data: blob:; font-src data:; connect-src \'none\'; form-action \'none\'"><title>الكرنه · معاينة كونتا أوفلاين 2 · Version 5</title><style>'+css+'\n#root{display:contents}</style></head><body><div id="root"></div><script>'+assembled.outputFiles[0].text.replace(/<\/script/gi,"<\\/script")+'</script></body></html>';
fs.writeFileSync(output,html);
console.log("HTML",output,fs.statSync(output).size);
