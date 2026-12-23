import { cloudScope, isCloudRequest, localOnly } from "../../../../lib/cloud-runtime.ts";
import { getPrincipalFromRequest, validSameOrigin } from "../../../../lib/auth.ts";
import { getDeviceId, LicenseError } from "../../../../lib/license.ts";
export const runtime="nodejs";
const noStore={"cache-control":"no-store"};
async function deviceResponse(){
  try{return Response.json({deviceId:await getDeviceId()},{headers:noStore})}
  catch(error){return Response.json({error:error instanceof Error?error.message:"تعذر استخراج رقم الجهاز. تواصل مع الدعم."},{status:error instanceof LicenseError?error.status:500,headers:noStore})}
}
export async function GET(request:Request){
  if(isCloudRequest(request))return localOnly();
  if(!await getPrincipalFromRequest(request))return Response.json({error:"غير مصرح"},{status:401});
  return deviceResponse();
}
// The offline activation screen is available before a local account signs in.
// Only the desktop's exact loopback origin may read this same hashed device ID.
// License installation and the authenticated settings GET remain unchanged.
export async function POST(request:Request){
  if(cloudScope()||isCloudRequest(request))return localOnly();
  const port=process.env.PORT??"",host=request.headers.get("host"),forwarded=request.headers.get("x-forwarded-host");
  if(process.env.ALKARNA_DESKTOP!=="1"||!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535||
    host!==`127.0.0.1:${port}`||request.headers.get("origin")!==`http://${host}`||
    (forwarded!==null&&forwarded!==host)||request.headers.get("x-alkarna-activation-ui")!=="1"||!validSameOrigin(request)){
    return Response.json({error:"طلب غير صالح"},{status:403,headers:noStore});
  }
  return deviceResponse();
}
