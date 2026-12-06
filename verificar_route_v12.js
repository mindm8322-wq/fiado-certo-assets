import { NextResponse } from "next/server";
import * as webpushModulo from "web-push";
import { createClient } from "@supabase/supabase-js";

// funciona com versões antigas (CommonJS) e novas (ESM) da biblioteca
const webpush = webpushModulo.default || webpushModulo;

export const dynamic = "force-dynamic";

function dataSP(offsetDias = 0) {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const [a, m, d] = hoje.split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + offsetDias));
  return dt.toISOString().slice(0, 10);
}
const brl = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(v) || 0);
const dataBR = (iso) => iso.split("-").reverse().join("/");

async function handler(req) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }

  webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);

  // Com o banco trancado, o aviso automático precisa da chave de serviço (fica só no servidor)
  const chaveServico = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!chaveServico) return NextResponse.json({ erro: "SUPABASE_SERVICE_ROLE_KEY não configurada no .env.local" }, { status: 500 });
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, chaveServico, { auth: { persistSession: false, autoRefreshToken: false } });

  const hoje = dataSP(0);
  const amanha = dataSP(1);

  const { data: abertas, error } = await supabase.from("venda_parcelas").select("*").eq("pago", false).lte("vencimento", amanha);
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });

  const { data: jaEnviadas } = await supabase.from("notificacoes_vendas").select("parcela_id, tipo");
  const enviado = new Set((jaEnviadas || []).map((n) => `${n.parcela_id}:${n.tipo}`));

  const vendaIds = [...new Set((abertas || []).map((p) => p.venda_id))];
  const { data: vendas } = vendaIds.length
    ? await supabase.from("vendas").select("id, produto_nome, cliente_id, user_id, tipo, excluido_em").in("id", vendaIds)
    : { data: [] };
  const clienteIds = [...new Set((vendas || []).map((v) => v.cliente_id).filter(Boolean))];
  const { data: clientes } = clienteIds.length
    ? await supabase.from("clientes").select("id, nome_completo").in("id", clienteIds)
    : { data: [] };
  const vendaPor = Object.fromEntries((vendas || []).map((v) => [v.id, v]));
  const clientePor = Object.fromEntries((clientes || []).map((c) => [c.id, c]));
  const quem = (p) => {
    const v = vendaPor[p.venda_id];
    const c = v && v.cliente_id ? clientePor[v.cliente_id] : null;
    const oque = v ? (v.tipo === "emprestimo" ? "empréstimo" : v.produto_nome) : "venda";
    return c ? `${c.nome_completo} (${oque})` : oque;
  };

  // cada dono recebe só os avisos das parcelas dele
  const porDono = {};
  const registrar = [];
  for (const p of abertas || []) {
    const v = vendaPor[p.venda_id];
    if (!v || v.excluido_em) continue; // venda na lixeira não avisa
    const venc = String(p.vencimento).slice(0, 10);
    let tipo = null;
    if (venc === amanha) tipo = "vespera";
    else if (venc === hoje) tipo = "hoje";
    else if (venc < hoje) tipo = "atraso";
    const chave = `${tipo}@${venc}`;
    if (!tipo || enviado.has(`${p.id}:${chave}`)) continue;
    registrar.push({ parcela_id: p.id, tipo: chave });
    const dono = v.user_id || "sem_dono";
    const d = (porDono[dono] = porDono[dono] || { msgs: [], atrasos: [] });
    if (tipo === "atraso") { d.atrasos.push(p); continue; }
    d.msgs.push({ title: tipo === "hoje" ? "Parcela vence hoje" : "Parcela vence amanhã", body: `${quem(p)} · ${brl(p.valor)} em ${dataBR(venc)}`, url: `/?venda=${p.venda_id}` });
  }
  for (const d of Object.values(porDono)) {
    if (d.atrasos.length === 1) {
      const p = d.atrasos[0];
      d.msgs.push({ title: "Parcela atrasada", body: `${quem(p)} · ${brl(p.valor)}, venceu ${dataBR(String(p.vencimento).slice(0, 10))}`, url: `/?venda=${p.venda_id}` });
    } else if (d.atrasos.length > 1) {
      const total = d.atrasos.reduce((a, p) => a + Number(p.valor), 0);
      d.msgs.push({ title: `${d.atrasos.length} parcelas atrasadas`, body: `Total de ${brl(total)} pra cobrar. Abre o app pra ver.`, url: "/" });
    }
  }

  const totalMsgs = Object.values(porDono).reduce((a, d) => a + d.msgs.length, 0);
  if (totalMsgs === 0) {
    if (registrar.length) await supabase.from("notificacoes_vendas").insert(registrar);
    return NextResponse.json({ ok: true, enviadas: 0 });
  }

  const { data: subs } = await supabase.from("push_subscriptions").select("*");
  let enviadas = 0;
  for (const s of subs || []) {
    const d = porDono[s.user_id || "sem_dono"];
    if (!d || !d.msgs.length) continue;
    const sub = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
    for (const m of d.msgs) {
      try {
        await webpush.sendNotification(sub, JSON.stringify(m));
        enviadas++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", s.id);
          break;
        }
      }
    }
  }
  if (registrar.length) await supabase.from("notificacoes_vendas").insert(registrar);
  return NextResponse.json({ ok: true, mensagens: totalMsgs, enviadas });
}

export const GET = handler;
export const POST = handler;
