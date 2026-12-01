// Used only by the shared test copies. This module never performs network requests.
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
  if (url.pathname === "/v1/payment-requests" && options.method === "POST") {
    const form = new URLSearchParams(options.body), id = "sample-" + crypto.randomUUID();
    const payment = {id,reference_number:form.get("reference_number"),amount:form.get("amount"),currency:form.get("currency"),
      status:"pending",url:env.PUBLIC_URL+"/_test/checkout/"+id,payments:[]};
    await env.DB.prepare("INSERT INTO test_payments(id,payload) VALUES(?,?)").bind(id,JSON.stringify(payment)).run();
    return json(payment,201);
  }
  if (/^\/v1\/payment-requests\/[^/]+$/.test(url.pathname) && (!options.method || options.method === "GET")) {
    const id = decodeURIComponent(url.pathname.split("/").at(-1));
    const row = await env.DB.prepare("SELECT payload FROM test_payments WHERE id=?").bind(id).first();
    return row ? json(JSON.parse(row.payload)) : json({message:"Test payment not found"},404);
  }
  throw new Error("This test provider action is unavailable.");
}
