// ============================================================
// Vacation Service — Telegram Bot v3
// + Password verification on /link
// + Raw inline_keyboard format for buttons
// + Command menu via setMyCommands
// ============================================================

require("dotenv").config();
const { Telegraf } = require("telegraf");
const { createClient } = require("@supabase/supabase-js");

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL || "10000");

if (!BOT_TOKEN || !SUPABASE_URL || !SUPABASE_SERVICE_KEY || !SUPABASE_ANON_KEY) {
  console.error("Missing env vars: TELEGRAM_BOT_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY");
  process.exit(1);
}

// Service client (full access for DB operations)
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
// Anon client (for password verification via Auth)
const supabaseAuth = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const bot = new Telegraf(BOT_TOKEN);
const pendingRejects = new Map();
const pendingLinks = new Map(); // chatId -> { email, timestamp }

// ---- Helpers ----

function fmtDate(d) {
  if (!d) return "\u2014";
  return new Date(d + "T00:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}
function shortDate(d) {
  if (!d) return "\u2014";
  return new Date(d + "T00:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}
function makeButtons(rid) {
  return { reply_markup: JSON.stringify({ inline_keyboard: [[
    { text: "\u2705 \u041e\u0434\u043e\u0431\u0440\u0438\u0442\u044c", callback_data: "approve:" + rid },
    { text: "\u274c \u041e\u0442\u043a\u043b\u043e\u043d\u0438\u0442\u044c", callback_data: "reject:" + rid }
  ]]})};
}
async function getEmpByChat(cid) {
  const { data } = await supabase.from("employees").select("*").eq("telegram_chat_id", cid).eq("is_active", true).single();
  return data;
}
async function getEmp(id) {
  const { data } = await supabase.from("employees").select("*").eq("id", id).single();
  return data;
}
const ROLES = { director: "\u0414\u0438\u0440\u0435\u043a\u0442\u043e\u0440", manager: "\u0420\u0443\u043a\u043e\u0432\u043e\u0434\u0438\u0442\u0435\u043b\u044c", hr: "HR", employee: "\u0421\u043e\u0442\u0440\u0443\u0434\u043d\u0438\u043a" };

// ============================================================
// COMMANDS
// ============================================================

bot.start(async (ctx) => {
  const emp = await getEmpByChat(ctx.chat.id);
  if (emp) {
    await ctx.reply(
      "\u0417\u0434\u0440\u0430\u0432\u0441\u0442\u0432\u0443\u0439\u0442\u0435, " + emp.full_name + "!\n\n" +
      "\u2705 \u0412\u044b \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u044b.\n\u0420\u043e\u043b\u044c: " + (ROLES[emp.role] || emp.role)
    );
  } else {
    await ctx.reply(
      "\u0414\u043e\u0431\u0440\u043e \u043f\u043e\u0436\u0430\u043b\u043e\u0432\u0430\u0442\u044c!\n\n" +
      "\u041f\u0440\u0438\u0432\u044f\u0436\u0438\u0442\u0435 \u0430\u043a\u043a\u0430\u0443\u043d\u0442:\n/link email@company.ru"
    );
  }
});

// /link — step 1: ask for password
bot.command("link", async (ctx) => {
  const email = ctx.message.text.split(" ").slice(1).join(" ").trim().toLowerCase();
  if (!email || !email.includes("@")) return ctx.reply("\u0423\u043a\u0430\u0436\u0438\u0442\u0435 email:\n/link email@company.ru");

  const existing = await getEmpByChat(ctx.chat.id);
  if (existing) return ctx.reply("\u0412\u0430\u0448 Telegram \u0443\u0436\u0435 \u043f\u0440\u0438\u0432\u044f\u0437\u0430\u043d \u043a " + existing.full_name);

  const { data: emp } = await supabase.from("employees").select("*").eq("email", email).eq("is_active", true).single();
  if (!emp) return ctx.reply("\u0421\u043e\u0442\u0440\u0443\u0434\u043d\u0438\u043a \u0441 " + email + " \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d.");
  if (emp.telegram_chat_id) return ctx.reply("\u041a " + email + " \u0443\u0436\u0435 \u043f\u0440\u0438\u0432\u044f\u0437\u0430\u043d \u0434\u0440\u0443\u0433\u043e\u0439 Telegram.");

  // Store pending link — wait for password
  pendingLinks.set(ctx.chat.id, { email: email, employeeId: emp.id, employeeName: emp.full_name, role: emp.role, timestamp: Date.now() });

  await ctx.reply(
    "\ud83d\udd10 \u0414\u043b\u044f \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d\u0438\u044f \u0432\u0432\u0435\u0434\u0438\u0442\u0435 \u043f\u0430\u0440\u043e\u043b\u044c \u043e\u0442 \u0430\u043a\u043a\u0430\u0443\u043d\u0442\u0430 " + email + ":\n\n" +
    "(\u0442\u043e\u0442 \u0436\u0435 \u043f\u0430\u0440\u043e\u043b\u044c, \u0447\u0442\u043e \u0438 \u0434\u043b\u044f \u0432\u0445\u043e\u0434\u0430 \u0432 \u0432\u0435\u0431-\u043f\u0440\u0438\u043b\u043e\u0436\u0435\u043d\u0438\u0435)"
  );
});

bot.command("unlink", async (ctx) => {
  const emp = await getEmpByChat(ctx.chat.id);
  if (!emp) return ctx.reply("Telegram \u043d\u0435 \u043f\u0440\u0438\u0432\u044f\u0437\u0430\u043d.");
  await supabase.from("employees").update({ telegram_chat_id: null, telegram_username: null }).eq("id", emp.id);
  await ctx.reply("Telegram \u043e\u0442\u0432\u044f\u0437\u0430\u043d.");
});

bot.command("status", async (ctx) => {
  const emp = await getEmpByChat(ctx.chat.id);
  if (!emp) return ctx.reply("\u0421\u043d\u0430\u0447\u0430\u043b\u0430: /link email@company.ru");
  const { data: reqs } = await supabase.from("vacation_requests").select("*")
    .eq("employee_id", emp.id).neq("status", "cancelled").order("start_date", { ascending: false }).limit(5);
  if (!reqs || !reqs.length) return ctx.reply("\u041d\u0435\u0442 \u0437\u0430\u044f\u0432\u043e\u043a.");
  const em = { draft: "\ud83d\udcdd", pending: "\u23f3", approved: "\u2705", rejected: "\u274c" };
  const lb = { draft: "\u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a", pending: "\u043e\u0436\u0438\u0434\u0430\u0435\u0442", approved: "\u043e\u0434\u043e\u0431\u0440\u0435\u043d\u043e", rejected: "\u043e\u0442\u043a\u043b\u043e\u043d\u0435\u043d\u043e" };
  let msg = "\ud83d\udccb \u0412\u0430\u0448\u0438 \u0437\u0430\u044f\u0432\u043a\u0438:\n\n";
  for (const r of reqs) msg += (em[r.status] || "?") + " " + shortDate(r.start_date) + " \u2014 " + shortDate(r.end_date) + " (" + r.calendar_days + " \u0434\u043d.) \u2014 " + (lb[r.status] || r.status) + "\n";
  const { data: used } = await supabase.rpc("used_vacation_days", { p_emp: emp.id, p_year: new Date().getFullYear() });
  msg += "\n\ud83d\udcca \u0418\u0441\u043f\u043e\u043b\u044c\u0437\u043e\u0432\u0430\u043d\u043e: " + (used || 0) + " \u0438\u0437 " + emp.total_vacation_days;
  msg += "\n\ud83d\udca4 \u041e\u0441\u0442\u0430\u0442\u043e\u043a: " + (emp.total_vacation_days - (used || 0));
  await ctx.reply(msg);
});

bot.command("pending", async (ctx) => {
  const emp = await getEmpByChat(ctx.chat.id);
  if (!emp) return ctx.reply("\u0421\u043d\u0430\u0447\u0430\u043b\u0430: /link email@company.ru");
  if (emp.role !== "manager" && emp.role !== "director") return ctx.reply("\u0422\u043e\u043b\u044c\u043a\u043e \u0434\u043b\u044f \u0440\u0443\u043a\u043e\u0432\u043e\u0434\u0438\u0442\u0435\u043b\u0435\u0439.");
  const { data: reqs } = await supabase.from("vacation_requests")
    .select("*, employee:employees!employee_id(full_name)")
    .eq("approver_id", emp.id).eq("status", "pending").order("created_at");
  if (!reqs || !reqs.length) return ctx.reply("\u2705 \u041d\u0435\u0442 \u0437\u0430\u044f\u0432\u043e\u043a.");
  for (const r of reqs) {
    const text = "\ud83d\udccb \u0417\u0430\u044f\u0432\u043a\u0430\n\n\u0421\u043e\u0442\u0440\u0443\u0434\u043d\u0438\u043a: " + (r.employee?.full_name || "\u2014") +
      "\n\u041f\u0435\u0440\u0438\u043e\u0434: " + shortDate(r.start_date) + " \u2014 " + shortDate(r.end_date) + "\n\u0414\u043d\u0435\u0439: " + r.calendar_days;
    await bot.telegram.sendMessage(ctx.chat.id, text, makeButtons(r.id));
  }
});

bot.command("help", (ctx) => {
  ctx.reply(
    "\ud83d\udcd6 \u041a\u043e\u043c\u0430\u043d\u0434\u044b:\n\n" +
    "/start \u2014 \u043f\u0440\u0438\u0432\u0435\u0442\u0441\u0442\u0432\u0438\u0435\n" +
    "/link email \u2014 \u043f\u0440\u0438\u0432\u044f\u0437\u0430\u0442\u044c (\u043d\u0443\u0436\u0435\u043d \u043f\u0430\u0440\u043e\u043b\u044c)\n" +
    "/unlink \u2014 \u043e\u0442\u0432\u044f\u0437\u0430\u0442\u044c\n" +
    "/status \u2014 \u043c\u043e\u0438 \u0437\u0430\u044f\u0432\u043a\u0438\n" +
    "/pending \u2014 \u043d\u0430 \u0441\u043e\u0433\u043b\u0430\u0441\u043e\u0432\u0430\u043d\u0438\u0435\n" +
    "/help \u2014 \u0441\u043f\u0440\u0430\u0432\u043a\u0430"
  );
});

// ============================================================
// INLINE BUTTONS
// ============================================================

bot.on("callback_query", async (ctx) => {
  const data = ctx.callbackQuery.data;
  if (!data) return;
  console.log("[cb]", data);
  const emp = await getEmpByChat(ctx.chat.id);
  if (!emp) return ctx.answerCbQuery("Telegram \u043d\u0435 \u043f\u0440\u0438\u0432\u044f\u0437\u0430\u043d.");

  if (data.startsWith("approve:")) {
    const rid = data.slice(8);
    try {
      const { data: req } = await supabase.from("vacation_requests")
        .select("*, employee:employees!employee_id(full_name)").eq("id", rid).single();
      if (!req) return ctx.answerCbQuery("\u041d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d\u0430.");
      if (req.status !== "pending") return ctx.answerCbQuery("\u0423\u0436\u0435 \u043e\u0431\u0440\u0430\u0431\u043e\u0442\u0430\u043d\u0430.");
      if (req.approver_id !== emp.id && emp.role !== "director") return ctx.answerCbQuery("\u041d\u0435\u0442 \u043f\u0440\u0430\u0432.");

      await supabase.from("vacation_requests").update({ status: "approved", approved_at: new Date().toISOString() }).eq("id", rid);

      const re = await getEmp(req.employee_id);
      if (re && re.telegram_chat_id) {
        await bot.telegram.sendMessage(re.telegram_chat_id,
          "\u2705 \u0412\u0430\u0448 \u043e\u0442\u043f\u0443\u0441\u043a \u043e\u0434\u043e\u0431\u0440\u0435\u043d!\n\n" +
          fmtDate(req.start_date) + " \u2014 " + fmtDate(req.end_date) + "\n" +
          req.calendar_days + " \u0434\u043d\u0435\u0439\n\n\u041e\u0434\u043e\u0431\u0440\u0438\u043b: " + emp.full_name);
      }
      await supabase.from("notifications").insert({
        recipient_id: req.employee_id, request_id: rid, type: "request_approved",
        message: "Approved", is_sent: true, sent_at: new Date().toISOString()
      });
      try { await ctx.editMessageText(ctx.callbackQuery.message.text + "\n\n\u2705 \u041e\u0434\u043e\u0431\u0440\u0435\u043d\u043e"); } catch(e) {}
      await ctx.answerCbQuery("\u041e\u0434\u043e\u0431\u0440\u0435\u043d\u043e!");
    } catch (err) { console.error("Approve err:", err); ctx.answerCbQuery("\u041e\u0448\u0438\u0431\u043a\u0430."); }
  }

  else if (data.startsWith("reject:")) {
    const rid = data.slice(7);
    const { data: req } = await supabase.from("vacation_requests").select("*").eq("id", rid).single();
    if (!req || req.status !== "pending") return ctx.answerCbQuery("\u0423\u0436\u0435 \u043e\u0431\u0440\u0430\u0431\u043e\u0442\u0430\u043d\u0430.");
    try { await ctx.editMessageText(ctx.callbackQuery.message.text + "\n\n\u274c \u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u043f\u0440\u0438\u0447\u0438\u043d\u0443 \u043e\u0442\u043a\u043b\u043e\u043d\u0435\u043d\u0438\u044f:"); } catch(e) {}
    pendingRejects.set(ctx.chat.id, {
      requestId: rid, employeeId: req.employee_id, startDate: req.start_date,
      endDate: req.end_date, calendarDays: req.calendar_days,
      approverId: emp.id, approverName: emp.full_name, timestamp: Date.now()
    });
    await ctx.answerCbQuery("\u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u043f\u0440\u0438\u0447\u0438\u043d\u0443");
  }
});

// ============================================================
// TEXT HANDLER (password for link / reason for reject)
// ============================================================

bot.on("text", async (ctx) => {
  if (ctx.message.text.startsWith("/")) return;
  const chatId = ctx.chat.id;

  // --- Password verification for /link ---
  const linkPending = pendingLinks.get(chatId);
  if (linkPending) {
    if (Date.now() - linkPending.timestamp > 3 * 60 * 1000) {
      pendingLinks.delete(chatId);
      return ctx.reply("\u0412\u0440\u0435\u043c\u044f \u0438\u0441\u0442\u0435\u043a\u043b\u043e. \u041d\u0430\u0447\u043d\u0438\u0442\u0435 \u0437\u0430\u043d\u043e\u0432\u043e: /link email");
    }

    const password = ctx.message.text.trim();

    // Delete the password message for security
    try { await ctx.deleteMessage(ctx.message.message_id); } catch(e) {}

    try {
      // Verify password via Supabase Auth (anon client)
      const { data: authData, error: authErr } = await supabaseAuth.auth.signInWithPassword({
        email: linkPending.email,
        password: password
      });

      if (authErr || !authData?.user) {
        pendingLinks.delete(chatId);
        return ctx.reply("\u274c \u041d\u0435\u0432\u0435\u0440\u043d\u044b\u0439 \u043f\u0430\u0440\u043e\u043b\u044c. \u041f\u043e\u043f\u0440\u043e\u0431\u0443\u0439\u0442\u0435: /link " + linkPending.email);
      }

      // Sign out the temporary session
      await supabaseAuth.auth.signOut();

      // Password correct — link the account
      const { error: updErr } = await supabase.from("employees")
        .update({ telegram_chat_id: chatId, telegram_username: ctx.from.username || null })
        .eq("id", linkPending.employeeId);

      pendingLinks.delete(chatId);

      if (updErr) return ctx.reply("\u041e\u0448\u0438\u0431\u043a\u0430 \u043f\u0440\u0438\u0432\u044f\u0437\u043a\u0438.");

      await ctx.reply(
        "\u2705 \u0410\u043a\u043a\u0430\u0443\u043d\u0442 \u043f\u0440\u0438\u0432\u044f\u0437\u0430\u043d!\n\n" +
        linkPending.employeeName + "\n" + linkPending.email + "\n" +
        "\u0420\u043e\u043b\u044c: " + (ROLES[linkPending.role] || linkPending.role) + "\n\n" +
        "\u0422\u0435\u043f\u0435\u0440\u044c \u0432\u044b \u0431\u0443\u0434\u0435\u0442\u0435 \u043f\u043e\u043b\u0443\u0447\u0430\u0442\u044c \u0443\u0432\u0435\u0434\u043e\u043c\u043b\u0435\u043d\u0438\u044f."
      );
    } catch (err) {
      console.error("Link verify error:", err);
      pendingLinks.delete(chatId);
      ctx.reply("\u041e\u0448\u0438\u0431\u043a\u0430 \u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0438. \u041f\u043e\u043f\u0440\u043e\u0431\u0443\u0439\u0442\u0435 \u043f\u043e\u0437\u0436\u0435.");
    }
    return;
  }

  // --- Reject reason ---
  const rejectPending = pendingRejects.get(chatId);
  if (rejectPending) {
    if (Date.now() - rejectPending.timestamp > 5 * 60 * 1000) {
      pendingRejects.delete(chatId);
      return ctx.reply("\u0412\u0440\u0435\u043c\u044f \u0438\u0441\u0442\u0435\u043a\u043b\u043e.");
    }
    const reason = ctx.message.text.trim();
    if (!reason) return ctx.reply("\u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u043f\u0440\u0438\u0447\u0438\u043d\u0443.");
    try {
      await supabase.from("vacation_requests").update({ status: "rejected", reject_reason: reason }).eq("id", rejectPending.requestId);
      const re = await getEmp(rejectPending.employeeId);
      if (re && re.telegram_chat_id) {
        await bot.telegram.sendMessage(re.telegram_chat_id,
          "\u274c \u041e\u0442\u043f\u0443\u0441\u043a \u043e\u0442\u043a\u043b\u043e\u043d\u0451\u043d\n\n" +
          fmtDate(rejectPending.startDate) + " \u2014 " + fmtDate(rejectPending.endDate) + "\n" +
          rejectPending.calendarDays + " \u0434\u043d.\n\n\u041f\u0440\u0438\u0447\u0438\u043d\u0430: " + reason +
          "\n\u041e\u0442\u043a\u043b\u043e\u043d\u0438\u043b: " + rejectPending.approverName);
      }
      await supabase.from("notifications").insert({
        recipient_id: rejectPending.employeeId, request_id: rejectPending.requestId,
        type: "request_rejected", message: reason, is_sent: true, sent_at: new Date().toISOString()
      });
      await ctx.reply("\u2705 \u0417\u0430\u044f\u0432\u043a\u0430 \u043e\u0442\u043a\u043b\u043e\u043d\u0435\u043d\u0430.\n\u041f\u0440\u0438\u0447\u0438\u043d\u0430: \"" + reason + "\"");
      pendingRejects.delete(chatId);
    } catch (err) { console.error("Reject err:", err); ctx.reply("\u041e\u0448\u0438\u0431\u043a\u0430."); }
    return;
  }
});

// ============================================================
// NOTIFICATION POLLER
// ============================================================

async function pollNotifications() {
  try {
    const { data: notifs, error } = await supabase.from("notifications")
      .select("*, recipient:employees!recipient_id(full_name, telegram_chat_id, role), request:vacation_requests!request_id(start_date, end_date, calendar_days, employee_id, status)")
      .eq("is_sent", false).order("created_at", { ascending: true }).limit(20);

    if (error) { console.error("[poll] err:", error.message); return; }
    if (!notifs || !notifs.length) return;
    console.log("[poll] " + notifs.length + " unsent");

    for (const n of notifs) {
      const chatId = n.recipient ? n.recipient.telegram_chat_id : null;
      if (!chatId) {
        await supabase.from("notifications").update({ is_sent: true, sent_at: new Date().toISOString() }).eq("id", n.id);
        continue;
      }
      try {
        const req = n.request;
        let msg = ""; let opts = {};

        if (n.type === "new_request") {
          const who = await getEmp(req ? req.employee_id : null);
          msg = "\ud83d\udccb \u041d\u043e\u0432\u0430\u044f \u0437\u0430\u044f\u0432\u043a\u0430\n\n\u0421\u043e\u0442\u0440\u0443\u0434\u043d\u0438\u043a: " + (who ? who.full_name : "\u2014") +
            "\n\u041f\u0435\u0440\u0438\u043e\u0434: " + fmtDate(req ? req.start_date : null) + " \u2014 " + fmtDate(req ? req.end_date : null) +
            "\n\u0414\u043d\u0435\u0439: " + (req ? req.calendar_days : "\u2014") + "\n\n\u0412\u044b\u0431\u0435\u0440\u0438\u0442\u0435 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0435:";
          opts = makeButtons(n.request_id);
        } else if (n.type === "request_approved") {
          msg = "\u2705 \u041e\u0442\u043f\u0443\u0441\u043a \u043e\u0434\u043e\u0431\u0440\u0435\u043d!\n\n" +
            fmtDate(req ? req.start_date : null) + " \u2014 " + fmtDate(req ? req.end_date : null) + "\n" + (req ? req.calendar_days : "\u2014") + " \u0434\u043d.";
        } else if (n.type === "request_rejected") {
          msg = "\u274c \u041e\u0442\u043f\u0443\u0441\u043a \u043e\u0442\u043a\u043b\u043e\u043d\u0451\u043d\n\n" +
            fmtDate(req ? req.start_date : null) + " \u2014 " + fmtDate(req ? req.end_date : null) + "\n" +
            (req ? req.calendar_days : "\u2014") + " \u0434\u043d.\n\n\u041f\u0440\u0438\u0447\u0438\u043d\u0430: " + n.message;
        } else if (n.type === "escalation_reminder") {
          const who = await getEmp(req ? req.employee_id : null);
          msg = "\u26a0\ufe0f \u041d\u0430\u043f\u043e\u043c\u0438\u043d\u0430\u043d\u0438\u0435\n\n\u0417\u0430\u044f\u0432\u043a\u0430 " + (who ? who.full_name : "") + " \u043e\u0436\u0438\u0434\u0430\u0435\u0442 >2 \u0434\u043d.";
          if (n.request_id) opts = makeButtons(n.request_id);
        } else if (n.type === "escalation_director") {
          const who = await getEmp(req ? req.employee_id : null);
          msg = "\ud83d\udd34 \u042d\u0441\u043a\u0430\u043b\u0430\u0446\u0438\u044f\n\n\u0417\u0430\u044f\u0432\u043a\u0430 " + (who ? who.full_name : "") + " >3 \u0434\u043d\u0435\u0439 \u0431\u0435\u0437 \u043e\u0442\u0432\u0435\u0442\u0430.";
          if (n.request_id) opts = makeButtons(n.request_id);
        } else { msg = n.message || "\u0423\u0432\u0435\u0434\u043e\u043c\u043b\u0435\u043d\u0438\u0435"; }

        console.log("[poll] " + n.type + " -> " + chatId);
        await bot.telegram.sendMessage(chatId, msg, opts);
        await supabase.from("notifications").update({ is_sent: true, sent_at: new Date().toISOString() }).eq("id", n.id);
      } catch (e) {
        console.error("[poll] fail " + chatId + ":", e.message);
        if (e.response && e.response.error_code === 403) {
          await supabase.from("notifications").update({ is_sent: true, sent_at: new Date().toISOString() }).eq("id", n.id);
        }
      }
    }
  } catch (err) { console.error("[poll]", err); }
}

// ============================================================
// START
// ============================================================

async function main() {
  console.log("Vacation Bot v3 starting...");
  const { error } = await supabase.from("employees").select("id").limit(1);
  if (error) { console.error("Supabase err:", error.message); process.exit(1); }
  console.log("\u2705 Supabase OK");

  await bot.telegram.setMyCommands([
    { command: "start", description: "\u041f\u0440\u0438\u0432\u0435\u0442\u0441\u0442\u0432\u0438\u0435" },
    { command: "link", description: "\u041f\u0440\u0438\u0432\u044f\u0437\u0430\u0442\u044c Telegram (\u043d\u0443\u0436\u0435\u043d \u043f\u0430\u0440\u043e\u043b\u044c)" },
    { command: "unlink", description: "\u041e\u0442\u0432\u044f\u0437\u0430\u0442\u044c Telegram" },
    { command: "status", description: "\u041c\u043e\u0438 \u0437\u0430\u044f\u0432\u043a\u0438" },
    { command: "pending", description: "\u041d\u0430 \u0441\u043e\u0433\u043b\u0430\u0441\u043e\u0432\u0430\u043d\u0438\u0435" },
    { command: "help", description: "\u0421\u043f\u0440\u0430\u0432\u043a\u0430" },
  ]);
  console.log("\u2705 Commands OK");

  setInterval(pollNotifications, POLL_INTERVAL);
  console.log("\u2705 Polling every " + (POLL_INTERVAL / 1000) + "s");

  await bot.launch();
  const me = await bot.telegram.getMe();
  console.log("\u2705 @" + me.username + " started");

  process.once("SIGINT", () => bot.stop("SIGINT"));
  process.once("SIGTERM", () => bot.stop("SIGTERM"));
}

main().catch(console.error);
