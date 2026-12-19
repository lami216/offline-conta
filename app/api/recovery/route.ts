import { isCloudRequest, localOnly } from "../../../lib/cloud-runtime.ts";
import { getPrincipalFromRequest, SESSION_COOKIE, sessionCookieOptions, validSameOrigin } from "../../../lib/auth.ts";
import { recover } from "../../../lib/password-recovery.ts";
import { getDatabase } from "../../../lib/sqlite.ts";

export const runtime="nodejs";
const fail=(status:number,error="invalid")=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
export async function POST(request:Request){
  if(isCloudRequest(request))return localOnly();

  if(!validSameOrigin(request)||request.headers.get("x-alkarna-recovery")!=="1"||
    request.headers.get("content-type")?.split(";")[0]!=="application/json")return fail(403);
  if(Number(request.headers.get("content-length"))>8192)return fail(413);
  try{
    const raw=await request.text();
    if(Buffer.byteLength(raw)>8192)return fail(413);
    const body=JSON.parse(raw);
    if(!body||typeof body!=="object"||Array.isArray(body)||typeof body.action!=="string")return fail(400);
    const auth=body.action==="enroll"||body.action==="authority-info"?await getPrincipalFromRequest(request):null;
    const response=await recover(getDatabase(),body,auth);
    if(response.ok&&body.action==="offline-reset")
      response.headers.set("Set-Cookie",SESSION_COOKIE+"=; "+sessionCookieOptions+"; Max-Age=0");
    return response;
  }catch{return fail(400)}
}
