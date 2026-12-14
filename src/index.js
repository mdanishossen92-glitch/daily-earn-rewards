
async function verifyTelegram(initData, botToken) {
  if (!initData || !botToken) return null;
  console.log("Telegram initData received:", !!initData);
console.log("Bot token available:", !!botToken);
console.log("initData length:", initData ? initData.length : 0);

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");

  if (!receivedHash) return null;

  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const encoder = new TextEncoder();

  // Step 1: Derive Telegram validation secret
  const key1 = await crypto.subtle.importKey(
    "raw",
    encoder.encode("WebAppData"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const secret = await crypto.subtle.sign(
    "HMAC",
    key1,
    encoder.encode(botToken)
  );

  // Step 2: Calculate the expected hash
  const key2 = await crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key2,
    encoder.encode(dataCheckString)
  );

  const calculatedHash = [...new Uint8Array(signature)]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");

  if (calculatedHash !== receivedHash) return null;

  const authDate = Number(params.get("auth_date"));
  const now = Math.floor(Date.now() / 1000);

  if (!Number.isFinite(authDate) || now - authDate > 86400 || authDate > now + 60) {
    return null;
  }

  try {
    return JSON.parse(params.get("user") || "null");
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const headers = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers });
    }

    if (url.pathname === "/api/health") {
      return Response.json({
        success: true,
        app: "Daily Earn Rewards",
        backend: "Active",
        database: "Connected"
      }, { headers });
    }

    if (
      url.pathname === "/api/checkin" ||
      url.pathname === "/api/me"
    ) {
      if (request.method !== "POST") {
        return Response.json(
          { success: false, message: "POST method required." },
          { status: 405, headers }
        );
      }

      try {
        const body = await request.json();
        const user = await verifyTelegram(
          body.initData,
          env.TELEGRAM_BOT_TOKEN
        );

        if (!user || !user.id) {
          return Response.json(
            { success: false, message: "Invalid Telegram authentication." },
            { status: 401, headers }
          );
        }

        const telegramId = String(user.id);
        const username = user.username || "";
        
        await env.DB.prepare(`
          INSERT INTO users (telegram_id, username)
          VALUES (?, ?)
          ON CONFLICT(telegram_id)
          DO UPDATE SET username = excluded.username
        `).bind(telegramId, username).run();

        if (url.pathname === "/api/me") {
          const account = await env.DB.prepare(
            "SELECT telegram_id, username, points FROM users WHERE telegram_id = ?"
          ).bind(telegramId).first();

          return Response.json({
            success: true,
            user: account
          }, { headers });
        }

        const today = new Date().toISOString().slice(0, 10);
        const reward = 10;

        const result = await env.DB.prepare(`
          INSERT INTO checkins (telegram_id, checkin_date, points_earned)
          VALUES (?, ?, ?)
          ON CONFLICT(telegram_id, checkin_date) DO NOTHING
        `).bind(telegramId, today, reward).run();

        if (result.meta.changes === 0) {
          const account = await env.DB.prepare(
            "SELECT points FROM users WHERE telegram_id = ?"
          ).bind(telegramId).first();

          return Response.json({
            success: false,
            message: "You have already checked in today.",
            points: account.points
          }, { headers });
        }

        await env.DB.prepare(
          "UPDATE users SET points = points + ? WHERE telegram_id = ?"
        ).bind(reward, telegramId).run();

        const account = await env.DB.prepare(
          "SELECT points FROM users WHERE telegram_id = ?"
        ).bind(telegramId).first();

        return Response.json({
          success: true,
          message: "Daily check-in successful!",
          pointsEarned: reward,
          totalPoints: account.points
        }, { headers });

      } catch (error) {
        return Response.json({
          success: false,
          message: "Server error. Please try again."
        }, { status: 500, headers });
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Daily Earn Rewards Backend is running.");
  }
};
