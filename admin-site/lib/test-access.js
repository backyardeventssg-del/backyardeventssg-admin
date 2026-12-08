import {readBytes} from "./booking-policy.js";
import {marker} from "./test-seed.js";

const encoder = new TextEncoder();
const cookieName = "__Host-backyard-test";
export const escape = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function protect(response) {
  const headers = new Headers(response.headers);
  for (const [key,value] of Object.entries({"cache-control":"private, no-store", "x-robots-tag":"noindex, nofollow, noarchive",
    "x-content-type-options":"nosniff","x-frame-options":"DENY","referrer-policy":"same-origin",
    "content-security-policy":"frame-ancestors 'none'; base-uri 'self'; object-src 'none'"})) { if((key==="content-security-policy"||key==="referrer-policy")&&headers.has(key)) continue; headers.set(key,value); }
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}
export async function sign(secret, text) {
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
}
async function equalSecret(a,b) {
  const [one,two] = await Promise.all([a,b].map(x=>crypto.subtle.digest("SHA-256",encoder.encode(x))));
  const aa=new Uint8Array(one),bb=new Uint8Array(two);let diff=0;
  for(let i=0;i<aa.length;i++)diff|=aa[i]^bb[i];
  return diff===0;
}
function loginPage(next, message="", status=200) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Backyard Events test access</title>
    <body style="font:17px/1.6 system-ui;max-width:460px;margin:9vh auto;padding:24px;background:#f7f6f2;color:#222">
    <h1>Backyard Events test</h1><p>Enter the test access password shared with you.</p><p>Sample data only. No real payments or messages.</p>
    <form method="post" action="/_test/login"><input type="hidden" name="next" value="${escape(next)}"><label>Test access password<br><input type="password" name="password" required autocomplete="current-password" style="font:inherit;padding:10px;width:90%"></label><p role="alert">${escape(message)}</p><button style="font:inherit;padding:10px 20px">Open test website</button></form></body></html>`,
    {status,headers:{"content-type":"text/html; charset=utf-8"}});
}
function safePath(value) {return typeof value==="string" && value.startsWith("/") && !value.startsWith("//") && !/[\\\r\n]/.test(value) ? value : "/_test/guide";}
export async function testEnvironment(env, request) {
  if (env.TEST_MODE!==marker || !env.TEST_DB || !env.TEST_BUCKET || String(env.TEST_ACCESS_PASSWORD||"").length<20 || String(env.TEST_SESSION_KEY||"").length<32 || String(env.TEST_ADMIN_PASSWORD||"").length<12)
    throw new Error("Test configuration is incomplete.");
  const rows=await env.TEST_DB.prepare("SELECT name,value FROM test_environment").all();
  const meta=Object.fromEntries(rows.results.map(x=>[x.name,x.value]));
  if(meta.marker!==marker)throw new Error("This is not the test database.");
  for(const name of ["public_origin","admin_origin"])
    if(!/^https:\/\/[a-z0-9-]+\.pages\.dev$/.test(meta[name]||""))throw new Error("Test URLs are not configured.");
  const url=new URL(request.url);
  if(![meta.public_origin,meta.admin_origin].includes(url.origin))throw new Error("This hostname is not an approved test site.");
  const sandboxKey=String(env.HITPAY_SANDBOX_API_KEY||"").trim();
  const sandboxSalt=String(env.HITPAY_SANDBOX_WEBHOOK_SALT||"").trim();
  const mode=sandboxKey && sandboxSalt ? "sandbox" : sandboxKey || sandboxSalt ? "incomplete" : "simulated";
  // Production credentials and bindings never reach application code.
  return {TEST_MODE:marker,TEST_DB:env.TEST_DB,DB:env.TEST_DB,BUCKET:env.TEST_BUCKET,previewConfirmed:true,PAYMENT_REVIEW_ENABLED:"true",
    TEST_ACCESS_PASSWORD:env.TEST_ACCESS_PASSWORD,TEST_SESSION_KEY:env.TEST_SESSION_KEY,
    TEST_PAYMENT_MODE:mode,ADMIN_PASSWORD:env.TEST_ADMIN_PASSWORD,HITPAY_API_KEY:mode==="sandbox"?sandboxKey:"simulated-only",
    HITPAY_WEBHOOK_SALT:mode==="sandbox"?sandboxSalt:"simulated-signature-only",HITPAY_SALT:"",
    HITPAY_BASE:"https://api.sandbox.hit-pay.com/v1",RESEND_API_KEY:"simulated-only",MAIL_FROM:"sender@example.invalid",
    NOTIFY_MAIL:"owner@example.invalid",PUBLIC_URL:meta.public_origin,TEST_ADMIN_URL:meta.admin_origin,WAITLIST_ALERTS_ENABLED:"true"};
}
export async function gate(request,env) {
  const url=new URL(request.url), isLogin=url.pathname==="/_test/login";
  // HitPay cannot carry a browser cookie. Only this public callback may bypass
  // the browser gate; the application still verifies its endpoint signature.
  if(url.origin===env.PUBLIC_URL && url.pathname==="/_test/hitpay" && request.method==="POST") {
    if(env.TEST_PAYMENT_MODE!=="sandbox")return Response.json({error:"Sandbox callback is not configured."},{status:503});
    if(!request.headers.get("hitpay-signature"))return Response.json({error:"A signed sandbox event is required."},{status:401});
    return null;
  }
  const path=isLogin?"/":safePath(url.pathname+url.search), unsafe=!['GET','HEAD','OPTIONS'].includes(request.method);
  const origin=request.headers.get("origin"), site=request.headers.get("sec-fetch-site");
  // Browser privacy policies may suppress Origin on form submissions. In that
  // case, only the browser's exact same-origin metadata is accepted as fallback.
  const sameOrigin=origin===url.origin || ((origin===null || origin==="null") && site==="same-origin");
  if(unsafe && !sameOrigin) {
    if(isLogin)return loginPage("/","Please open this login page again and enter the test password.",403);
    return Response.json({error:"Open the test website before sending this request."},{status:403});
  }
  if(isLogin && request.method==="POST") {
    const body=new URLSearchParams(new TextDecoder().decode(await readBytes(request,2048))), next=safePath(body.get("next"));
    const attemptId=await sign(env.TEST_SESSION_KEY,"attempt|"+(request.headers.get("cf-connecting-ip")||"unknown"));
    const now=Date.now();
    const attempt=await env.DB.prepare("INSERT INTO test_access_attempts(id,started,attempts) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET started=CASE WHEN started<? THEN excluded.started ELSE started END,attempts=CASE WHEN started<? THEN 1 ELSE attempts+1 END RETURNING attempts")
      .bind(attemptId,now,now-900000,now-900000).first();
    if(attempt.attempts>10)return loginPage(next,"Too many attempts. Please wait 15 minutes.",429);
    if(!await equalSecret(body.get("password")||"",env.TEST_ACCESS_PASSWORD))return loginPage(next,"That test password is incorrect.",401);
    await env.DB.prepare("DELETE FROM test_access_attempts WHERE id=?").bind(attemptId).run();
    const payload=String(Date.now()+8*3600e3)+"."+crypto.randomUUID();
    const token=payload+"."+await sign(env.TEST_SESSION_KEY,url.host+"|"+payload);
    return new Response(null,{status:303,headers:{location:next,"set-cookie":`${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=28800`}});
  }
  const token=(request.headers.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(cookieName+"="))?.slice(cookieName.length+1)||"";
  const parts=token.split("."),expiry=Number(parts[0]);
  if(parts.length===3 && expiry>Date.now() && expiry<=Date.now()+8*3600e3 && /^[\da-f-]{36}$/.test(parts[1]) && /^[\da-f]{64}$/.test(parts[2])) {
    const expected=await sign(env.TEST_SESSION_KEY,url.host+"|"+parts[0]+"."+parts[1]);
    if(await equalSecret(expected,parts[2]))return null;
  }
  if(request.method!=="GET" || url.pathname.startsWith("/api/") || url.pathname.startsWith("/_test/control/"))
    return Response.json({error:"Please unlock the test website first."},{status:401});
  return loginPage(path);
}
export async function middleware(context) {
  try {
    const env=await testEnvironment(context.env,context.request), blocked=await gate(context.request,env);
    if(blocked)return protect(blocked);
    if(env.TEST_PAYMENT_MODE==="incomplete" && context.request.method==="POST" && /^\/api\/bookings\/\d+\/pay$/.test(new URL(context.request.url).pathname))
      return protect(Response.json({error:"Complete both HitPay sandbox secrets before creating a payment link."},{status:503}));
    context.data.previewEnv=env;
    return protect(await context.next());
  } catch(error) {
    return protect(Response.json({error:"The test site is not ready. Please contact the owner."},{status:error.inputStatus||503}));
  }
}
