// Usage: node recovery-tool/build.mjs path/to/AlKarna-Recovery.html
// No keys, network, package manager, eval, external URLs, or runtime dependencies.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = (path, encoding="utf8") => readFile(new URL(path,import.meta.url),encoding);
const [shell,logo,protocol,qrWriter,qrReader,qrBridge,...licenses] = await Promise.all([
  source("template.html"),source("../public/alkarna-logo.png","base64"),
  source("../lib/recovery-protocol.mjs"),
  ...["qrcode.js","jsQR.js","recovery-qr.js","qrcode-LICENSE.txt","jsQR-LICENSE.txt"]
    .map(name=>source("../public/recovery/"+name)),
]);
const toInline = text => text.replace(/\r\n?/g,"\n").replace(/<\/script/gi,"<\\/script");
const legal = licenses.join("\n\n").replaceAll("&","&amp;").replaceAll("<","&lt;");
const shared = protocol.replace(/^export\s+(?=(?:async\s+)?function\b|const\b)/gm,"");
if (/^(?:export|import)\b/m.test(shared)) throw Error("Protocol must be self-contained");
const browserAPI = "generateKeys, lockKeys, unlockKeys, publicFromPrivate, openRequest, signResponse";
const scripts = [qrWriter,qrReader,qrBridge].map(x=>"<script>"+toInline(x)+"</script>").join("\n");
let html=shell.replace(/\r\n?/g,"\n")
  .replace("%%LOGO%%",()=>logo)
  .replace("%%LICENSES%%",()=>legal)
  .replace("%%QR%%",()=>scripts)
  .replace("%%PROTOCOL%%",()=>"(function(){\n"+toInline(shared)+"\nreturn {"+browserAPI+"};\n})()");
const hashes = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), m=>
  "'sha256-"+createHash("sha256").update(m[1]).digest("base64")+"'");
if(hashes.length!==4)throw Error("Unexpected inline script count");
html=html.replace("%%HASHES%%",()=>hashes.join(" "));
if(/%%[A-Z]+%%/.test(html))throw Error("Unresolved build marker");
const out=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL("../build/AlKarna-Recovery.html",import.meta.url));
if(!out.toLowerCase().endsWith(".html")||out===fileURLToPath(new URL("template.html",import.meta.url)))throw Error("Specify a different .html output");
await mkdir(dirname(out),{recursive:true});
await writeFile(out,html,"utf8");
console.log(out);
