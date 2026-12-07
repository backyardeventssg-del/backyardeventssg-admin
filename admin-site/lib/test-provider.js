// Shared test copies: simulated email; optional HitPay sandbox payments only.
export async function previewFetch(env, input, options = {}) {
  if (!env.previewConfirmed || env.DB !== env.TEST_DB) throw new Error("Test environment is not verified.");
  const url = new URL(typeof input === "string" ? input : input.url);
  const json = (value, status = 200) => Response.json(value, {status});
  if (url.origin === "https://api.resend.com" && url.pathname === "/emails" && options.method === "POST") {
    const noticeKey = new Headers(options.headers).get("idempotency-key");
    const id = "simulated-email-" + crypto.randomUUID(), payload = JSON.parse(options.body);
    await env.DB.prepare("INSERT INTO test_mail(id,notice_key,payload) VALUES(?,?,?) ON CONFLICT(notice_key) DO NOTHING")
      .bind(id,noticeKey,JSON.stringify(payload)).run();
    const saved = noticeKey ? await env.DB.prepare("SELECT id FROM test_mail WHERE notice_key=?").bind(noticeKey).first() : {id};
    return json({id:saved.id});
  }
  if (url.origin !== "https://api.sandbox.hit-pay.com") throw new Error("External services are disabled in this test copy.");
  async function sandbox(form) {
    if(env.TEST_PAYMENT_MODE!=="sandbox")throw new Error("Sandbox connection is incomplete.");
    if(form){form.set("send_email","false");form.set("send_sms","false");}
    // Manual redirects work with the deployed runtime and never forward credentials.
    const response = await fetch(url.href,{method:form?"POST":"GET",redirect:"manual",
      headers:{"X-BUSINESS-API-KEY":env.HITPAY_API_KEY,"X-Requested-With":"XMLHttpRequest","Accept":"application/json",
        ...(form?{"content-type":"application/x-www-form-urlencoded"}:{})},...(form?{body:form}:{}),
      signal:AbortSignal.timeout(15000)});
    if(response.status>=300 && response.status<400)throw Object.assign(new Error("HitPay returned an unexpected redirect. Review the request before retrying."),{expose:true,providerStatus:response.status});
    return response;
  }
  if (url.pathname === "/v1/payment-requests" && options.method === "POST") {
    const form = new URLSearchParams(options.body), id = "sample-" + crypto.randomUUID();
    if(env.TEST_PAYMENT_MODE!=="simulated")return sandbox(form);
    const payment = {id,reference_number:form.get("reference_number"),amount:form.get("amount"),currency:form.get("currency"),
      status:"pending",url:env.PUBLIC_URL+"/_test/checkout/"+id,payments:[]};
    await env.DB.prepare("INSERT INTO test_payments(id,payload) VALUES(?,?)").bind(id,JSON.stringify(payment)).run();
    return json(payment,201);
  }
  if (/^\/v1\/payment-requests\/[^/]+$/.test(url.pathname) && (!options.method || options.method === "GET")) {
    const id = decodeURIComponent(url.pathname.split("/").at(-1));
    const row = await env.DB.prepare("SELECT payload FROM test_payments WHERE id=?").bind(id).first();
    if(row)return env.TEST_SANDBOX_CALLBACK ? json({message:"Simulated payments do not accept external callbacks"},409) : json(JSON.parse(row.payload));
    if(env.TEST_PAYMENT_MODE==="sandbox" && !id.startsWith("sample-"))return sandbox();
    return json({message:"Test payment not found"},404);
  }
  throw new Error("This test provider action is unavailable.");
}
