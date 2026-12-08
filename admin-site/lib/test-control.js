import {onRequest as publicApi} from "./public-api.js";
import {onRequest as adminApi} from "./admin-api.js";
import {readJson} from "./booking-policy.js";
import {escape,sign} from "./test-access.js";
import {sampleStatements} from "./test-seed.js";

async function api(env,kind,path,method,body,headers={}) {
  const request=new Request((kind==="public"?env.PUBLIC_URL:env.TEST_ADMIN_URL)+"/api/"+path,{method,
    headers:{"content-type":"application/json",...(kind==="admin"?{authorization:"Bearer "+env.ADMIN_PASSWORD}:{}),...headers},
    ...(body===undefined?{}:{body:typeof body==="string"?body:JSON.stringify(body)})});
  return (kind==="public"?publicApi:adminApi)({request,env,params:{path:path.split("/")}});
}
async function complete(env,id) {
  const row=await env.DB.prepare("SELECT payload FROM test_payments WHERE id=?").bind(id).first();
  if(!row)return Response.json({error:"Test payment not found."},{status:404});
  const payment=JSON.parse(row.payload);payment.status="completed";payment.payments=[{status:"succeeded"}];
  await env.DB.prepare("UPDATE test_payments SET payload=? WHERE id=?").bind(JSON.stringify(payment),id).run();
  const simulatedEnv={...env,HITPAY_WEBHOOK_SALT:"simulated-signature-only"};
  const raw=JSON.stringify(payment),signature=await sign(simulatedEnv.HITPAY_WEBHOOK_SALT,raw);
  const response=await api(simulatedEnv,"public","hitpay","POST",raw,{"hitpay-signature":signature,"hitpay-event-object":"payment_request","hitpay-event-type":"completed"});
  return Response.json({http:response.status,body:await response.json()});
}
export async function control(context) {
  const env=context.data.previewEnv;
  if(!env?.previewConfirmed)return Response.json({error:"Test environment is not verified."},{status:503});
  const url=new URL(context.request.url),path=url.pathname.slice("/_test/".length);
  if(context.request.method==="POST" && path==="hitpay" && url.origin===env.PUBLIC_URL) {
    if(env.TEST_PAYMENT_MODE!=="sandbox" || !context.request.headers.get("hitpay-signature"))
      return Response.json({error:"A signed sandbox event is required."},{status:401});
    const response=await publicApi({request:context.request,env:{...env,HITPAY_SALT:"",TEST_SANDBOX_CALLBACK:true},params:{path:["hitpay"]}});
    // Keep only the latest test receipt. Never retain the body, signature or credentials.
    const result=await response.clone().json().catch(()=>({}));
    const object=context.request.headers.get("hitpay-event-object"),type=context.request.headers.get("hitpay-event-type");
    const receipt={at:new Date().toISOString(),status:response.status,
      object:["payment_request","charge"].includes(object)?object:"other",
      type:["completed","failed","created","updated"].includes(type)?type:"other",
      outcome:response.status===200?(result.ignored?"ignored":"accepted"):
        ({400:"invalid_event",401:"invalid_signature",409:"payment_mismatch_or_incomplete",413:"too_large",502:"provider_unavailable",503:"unavailable"}[response.status]||"error")};
    try {
      await env.DB.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind("test_last_hitpay_callback",JSON.stringify(receipt)).run();
    } catch { console.warn("Could not save test callback receipt."); }
    return response;
  }
  if(context.request.method==="GET" && path==="guide") {
    const asset=await context.env.ASSETS.fetch(new Request(url.origin+"/test-guide.html"));
    const status={sandbox:"Sandbox settings are present. This does not confirm that HitPay accepts them. Use keys from a sandbox business, not the live dashboard. New payment links are sent only to HitPay's sandbox.",incomplete:"HitPay sandbox setup is incomplete. New payment links are blocked until both secrets are set.",simulated:"HitPay sandbox is not connected yet. Payment links and guide buttons are simulated."}[env.TEST_PAYMENT_MODE];
    const text=(await asset.text()).replaceAll("__PUBLIC_URL__",env.PUBLIC_URL).replaceAll("__ADMIN_URL__",env.TEST_ADMIN_URL).replaceAll("__PAYMENT_MODE__",escape(status)).replaceAll("__ADMIN_PASSWORD__",escape(env.ADMIN_PASSWORD));
    return new Response(text,{headers:{"content-type":"text/html; charset=utf-8"}});
  }
  if(context.request.method==="GET" && path==="control/state") {
    const [bookings,mail]=await Promise.all([env.DB.prepare("SELECT id,business,status FROM bookings ORDER BY id").all(),env.DB.prepare("SELECT payload,created_at FROM test_mail ORDER BY rowid DESC LIMIT 200").all()]);
    return Response.json({updated:{paymentMode:env.TEST_PAYMENT_MODE,bookings:bookings.results,mail:mail.results.map(m=>({...JSON.parse(m.payload),at:m.created_at}))}});
  }
  if(context.request.method==="POST" && path.startsWith("control/")) {
    const body=await readJson(context.request);
    if(path==="control/reset") {
      const statements=sampleStatements(env.PUBLIC_URL).map(s=>env.DB.prepare(s.sql).bind(...s.params));
      await env.DB.batch(statements);return Response.json({ok:true});
    }
    if(path==="control/complete")return complete(env,String(body.id||""));
    if(path==="control/waitlist") {
      const actions={cancel:["bookings/1","PATCH",{status:"Cancelled"}],check:["waitlist/notify","POST",{event_id:1}],approve:["bookings/2","PATCH",{status:"Approved"}]};
      if(!Object.hasOwn(actions,body.action))return Response.json({error:"Choose a listed test action."},{status:400});
      const response=await api(env,"admin",...actions[body.action]);
      return Response.json({http:response.status,body:await response.json()});
    }
  }
  if(context.request.method==="GET" && path.startsWith("checkout/")) {
    const id=path.slice(9),row=await env.DB.prepare("SELECT payload FROM test_payments WHERE id=?").bind(id).first();
    if(!row)return Response.json({error:"Test payment not found."},{status:404});
    const p=JSON.parse(row.payload);
    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test payment</title><body style="font:18px/1.6 system-ui;max-width:640px;margin:auto;padding:30px"><h1>Test payment</h1><p>No money is collected.</p><p>${escape(p.reference_number)}: ${escape(p.currency)} ${escape(p.amount)}</p><button id="pay" data-id="${escape(id)}" style="font:inherit;padding:12px">Complete test payment</button><p id="result" role="status"></p><p><a href="/api/paid?reference=${encodeURIComponent(id)}">Check booking confirmation</a></p><p><a href="/_test/guide">Test guide</a></p><script>document.querySelector('#pay').onclick=async function(){this.disabled=true;try{const r=await fetch('/_test/control/complete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:this.dataset.id})}),j=await r.json();document.querySelector('#result').textContent=j.http===200?'Test payment checked. Open booking confirmation.':(j.body?.error||j.error||'Unable to complete test payment.')}catch(e){document.querySelector('#result').textContent='Please try again.'}finally{this.disabled=false}}</script></body></html>`,{headers:{"content-type":"text/html; charset=utf-8"}});
  }
  return Response.json({error:"Test action not found."},{status:404});
}
