
async function verifyTelegram(initData, botToken) {
  if (
    typeof initData !== "string" ||
    !initData ||
    typeof botToken !== "string" ||
    !botToken
  ) {
    return null;
  }

  try {
    const params = new URLSearchParams(initData);
    const receivedHash = params.get("hash");

    if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash)) {
      return null;
    }

    params.delete("hash");

    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const encoder = new TextEncoder();

    // Telegram Web App official HMAC derivation
    const secretKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const secret = await crypto.subtle.sign(
      "HMAC",
      secretKey,
      encoder.encode(botToken)
    );

    const dataKey = await crypto.subtle.importKey(
      "raw",
      secret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const calculatedSignature = await crypto.subtle.sign(
      "HMAC",
      dataKey,
      encoder.encode(dataCheckString)
    );

    const calculatedHash = Array.from(
      new Uint8Array(calculatedSignature)
    )
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");

    // Constant-time hash comparison
    let difference = calculatedHash.length ^ receivedHash.length;

    for (let i = 0; i < calculatedHash.length; i++) {
      difference |=
        calculatedHash.charCodeAt(i) ^
        (receivedHash.charCodeAt(i) || 0);
    }

    if (difference !== 0) return null;

    const authDate = Number(params.get("auth_date"));
    const now = Math.floor(Date.now() / 1000);

    if (
      !Number.isFinite(authDate) ||
      authDate <= 0 ||
      now - authDate > 86400 ||
      authDate > now + 60
    ) {
      return null;
    }

    const userData = params.get("user");
    if (!userData) return null;

    const user = JSON.parse(userData);

    if (!user || !user.id) return null;

    return user;
  } catch {
    return null;
  }
}

function jsonResponse(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store"
    }
  });
}

function getBangladeshDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = {};
  for (const part of parts) {
    values[part.type] = part.value;
  }

  return `${values.year}-${values.month}-${values.day}`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        }
      });
    }

    // Health check
    if (path === "/api/health") {
      try {
        await env.DB.prepare("SELECT 1").first();

        return jsonResponse({
          success: true,
          app: "Daily Earn Rewards",
          backend: "Active",
          database: "Connected"
        });
      } catch {
        return jsonResponse({
          success: false,
          app: "Daily Earn Rewards",
          backend: "Active",
          database: "Error"
        }, 500);
      }
    }

    // Telegram user and check-in APIs
    if (path === "/api/me" || path === "/api/checkin") {
      if (request.method !== "POST") {
        return jsonResponse({
          success: false,
          message: "POST method required."
        }, 405);
      }

      try {
        const body = await request.json();

        const user = await verifyTelegram(
          body.initData,
          env.TELEGRAM_BOT_TOKEN
        );

        if (!user || !user.id) {
          return jsonResponse({
            success: false,
            message: "Invalid Telegram authentication."
          }, 401);
        }

        const telegramId = String(user.id);
        const username = user.username || "";

        // Create or update user
        await env.DB.prepare(`
          INSERT INTO users (telegram_id, username)
          VALUES (?, ?)
          ON CONFLICT(telegram_id)
          DO UPDATE SET username = excluded.username
        `).bind(telegramId, username).run();

        // Wallet API
        if (path === "/api/me") {
          const account = await env.DB.prepare(`
            SELECT telegram_id, username, points
            FROM users
            WHERE telegram_id = ?
          `).bind(telegramId).first();

          return jsonResponse({
            success: true,
            user: account
          });
        }

        // Daily check-in API
        const today = getBangladeshDate();
        const reward = 10;

        const result = await env.DB.prepare(`
          INSERT INTO checkins (
            telegram_id,
            checkin_date,
            points_earned
          )
          VALUES (?, ?, ?)
          ON CONFLICT(telegram_id, checkin_date) DO NOTHING
        `).bind(telegramId, today, reward).run();

        if (result.meta.changes === 0) {
          const account = await env.DB.prepare(`
            SELECT points
            FROM users
            WHERE telegram_id = ?
          `).bind(telegramId).first();

          return jsonResponse({
            success: false,
            alreadyCheckedIn: true,
            message: "You have already checked in today.",
            points: account?.points ?? 0
          });
        }

        await env.DB.prepare(`
          UPDATE users
          SET points = points + ?
          WHERE telegram_id = ?
        `).bind(reward, telegramId).run();

        const account = await env.DB.prepare(`
          SELECT points
          FROM users
          WHERE telegram_id = ?
        `).bind(telegramId).first();

        return jsonResponse({
          success: true,
          message: "Daily check-in successful!",
          pointsEarned: reward,
          totalPoints: account.points
        });

      } catch (error) {
        // Do not log Telegram tokens or initData
        return jsonResponse({
          success: false,
          message: "Server error. Please try again."
        }, 500);
      }
    }

    // Serve frontend files
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Daily Earn Rewards Backend is running.");
  }
};
