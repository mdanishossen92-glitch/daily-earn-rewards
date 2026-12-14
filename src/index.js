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

    if (url.pathname === "/api/checkin" && request.method === "POST") {
      return Response.json({
        success: false,
        message: "Telegram authentication is required before check-in."
      }, { status: 401, headers });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Daily Earn Rewards Backend is running.", {
      headers: { "Content-Type": "text/plain" }
    });
  }
};
