import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

// Só aceita inscrição de avisos de quem está logado e liberado no app
export async function POST(request) {
  try {
    const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return Response.json({ error: "não autorizado" }, { status: 401 });

    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: u, error: erroUser } = await supabase.auth.getUser(token);
    if (erroUser || !u || !u.user) return Response.json({ error: "não autorizado" }, { status: 401 });

    const { data: liberado, error: erroAcesso } = await supabase.rpc("tem_acesso");
    if (!erroAcesso && liberado === false) return Response.json({ error: "sem acesso" }, { status: 403 });

    const { endpoint, keys } = await request.json();
    if (!endpoint || !keys || !keys.p256dh || !keys.auth) {
      return Response.json({ error: "Dados inválidos" }, { status: 400 });
    }

    const { error } = await supabase.from("push_subscriptions").upsert(
      { endpoint, p256dh: keys.p256dh, auth: keys.auth, user_id: u.user.id },
      { onConflict: "endpoint" }
    );
    if (error) return Response.json({ error: error.message }, { status: 500 });

    return Response.json({ success: true });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
