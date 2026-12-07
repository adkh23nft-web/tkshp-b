const sha = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/")) return next();

  const kv = env.PAGE_KV;
  if (!kv) return new Response("KV is not set", { status: 500 });

  if (path === "/api/page" && request.method === "GET") {
    const data = await kv.get("page");
    return new Response(data || "{}", {
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  if (path === "/api/posts" && request.method === "GET") {
    const index = JSON.parse((await kv.get("blog:index")) || "[]");
    return json(index);
  }

  if (path === "/api/post" && request.method === "GET") {
    const id = url.searchParams.get("id");
    if (!id) return json({ error: "no id" }, 400);
    const post = await kv.get("blog:post:" + id);
    if (!post) return json({ error: "not found" }, 404);
    return new Response(post, {
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const pw = request.headers.get("x-pw") || "";
  const saved = await kv.get("auth");
  const ok = saved ? (await sha(pw)) === saved : pw === (env.EDIT_PASSWORD || "changeme");
  if (!ok) {
    await new Promise((r) => setTimeout(r, 800));
    return new Response("unauthorized", { status: 401 });
  }

  if (path === "/api/login") return new Response("ok");

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }

  if (path === "/api/page") {
    if (!body || !Array.isArray(body.blocks)) return new Response("bad data", { status: 400 });
    delete body.pw;
    await kv.put("page", JSON.stringify(body));
    return new Response("ok");
  }

  if (path === "/api/post/save") {
    const id = body.id || String(Date.now());
    const date = body.date || new Date().toISOString().slice(0, 10);
    const title = String(body.title || "無題の記事").slice(0, 100);
    const text = String(body.text || "");
    const image = body.image ? String(body.image) : "";
    const summary = text.replace(/\s+/g, " ").slice(0, 80);

    const postData = { id, date, title, text, image };
    await kv.put("blog:post:" + id, JSON.stringify(postData));

    let index = JSON.parse((await kv.get("blog:index")) || "[]");
    index = index.filter((item) => item.id !== id);
    index.unshift({ id, date, title, summary, hasImage: !!image });
    index.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : Number(b.id) - Number(a.id)));
    await kv.put("blog:index", JSON.stringify(index));

    return json({ ok: true, id });
  }

  if (path === "/api/post/delete") {
    const id = String(body.id || "");
    if (!id) return new Response("no id", { status: 400 });
    await kv.delete("blog:post:" + id);
    let index = JSON.parse((await kv.get("blog:index")) || "[]");
    index = index.filter((item) => item.id !== id);
    await kv.put("blog:index", JSON.stringify(index));
    return new Response("ok");
  }

  if (path === "/api/password") {
    if (typeof body.pw !== "string" || body.pw.length < 6) return new Response("too short", { status: 400 });
    await kv.put("auth", await sha(body.pw));
    return new Response("ok");
  }

  return new Response("Not Found", { status: 404 });
}
