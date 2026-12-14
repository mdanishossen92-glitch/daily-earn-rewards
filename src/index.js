
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Backend health check
    if (url.pathname === "/api/health") {
      return Response.json({
        success: true,
        app: "Daily Earn Rewards",
        backend: "Active"
      });
    }

    // Check-in API will be added after Telegram authentication
    if (url.pathname === "/api/checkin") {
      return Response.json({
        success: false,
        message: "Telegram authentication setup is required."
      }, { status: 401 });
    }

    // Serve the app's HTML files
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Daily Earn Rewards Backend is running.", {
      headers: { "Content-Type": "text/plain" }
    });
  }
};
