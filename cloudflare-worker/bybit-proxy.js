/**
 * Bybit API Proxy - Cloudflare Worker
 *
 * Deploy this to Cloudflare Workers to proxy requests to Bybit API
 * This bypasses IP-based blocking from Bybit's WAF
 *
 * Setup instructions:
 * 1. Go to https://dash.cloudflare.com/
 * 2. Click "Workers & Pages" in the sidebar
 * 3. Click "Create Worker"
 * 4. Replace the code with this file's contents
 * 5. Click "Deploy"
 * 6. Copy your worker URL (e.g., https://bybit-proxy.YOUR_SUBDOMAIN.workers.dev)
 * 7. Add it to your app's environment as BYBIT_PROXY_URL
 */

// Allowed Bybit API base URLs
const ALLOWED_TARGETS = [
  'https://api.bybit.com',
  'https://api-testnet.bybit.com',
  'https://api-demo.bybit.com',
];

// Optional: Add your app's domain for CORS (or use '*' for testing)
const ALLOWED_ORIGINS = [
  'https://wrai.trading',
  'http://localhost:5000',
  'http://localhost:3000',
];

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return handleCORS(request);
    }

    try {
      const url = new URL(request.url);

      // Health check endpoint
      if (url.pathname === '/health') {
        return new Response(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }), {
          headers: { 'Content-Type': 'application/json' }
        });
      }

      // Get the target URL from the request
      // Expected format: /proxy?target=https://api-demo.bybit.com&path=/v5/market/time
      // Or POST body: { target: "https://api-demo.bybit.com", path: "/v5/account/wallet-balance", ... }

      let targetBase, targetPath, targetMethod, targetHeaders, targetBody;

      if (request.method === 'GET') {
        targetBase = url.searchParams.get('target');
        targetPath = url.searchParams.get('path');
        targetMethod = 'GET';

        // Forward all other query params to the target
        const forwardParams = new URLSearchParams();
        for (const [key, value] of url.searchParams) {
          if (key !== 'target' && key !== 'path') {
            forwardParams.set(key, value);
          }
        }
        if (forwardParams.toString()) {
          targetPath += '?' + forwardParams.toString();
        }
      } else {
        // POST request - get params from body
        const body = await request.json();
        targetBase = body.target;
        targetPath = body.path;
        targetMethod = body.method || 'POST';
        targetHeaders = body.headers || {};
        targetBody = body.body;
      }

      // Validate target
      if (!targetBase || !ALLOWED_TARGETS.includes(targetBase)) {
        return new Response(JSON.stringify({
          error: 'Invalid or missing target',
          allowed: ALLOWED_TARGETS
        }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (!targetPath) {
        return new Response(JSON.stringify({ error: 'Missing path parameter' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      // Build the target URL
      const targetUrl = targetBase + targetPath;

      // Build headers - include browser-like headers to avoid WAF blocks
      const finalHeaders = new Headers();

      // Add browser-like headers first
      finalHeaders.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      finalHeaders.set('Accept', 'application/json, text/plain, */*');
      finalHeaders.set('Accept-Language', 'en-US,en;q=0.9');
      finalHeaders.set('Accept-Encoding', 'gzip, deflate, br');
      finalHeaders.set('Connection', 'keep-alive');

      // Then add any custom headers from the request (like Bybit auth headers)
      if (targetHeaders) {
        for (const [key, value] of Object.entries(targetHeaders)) {
          finalHeaders.set(key, value);
        }
      }

      // Set Content-Type for POST requests
      if (targetMethod === 'POST' && targetBody) {
        finalHeaders.set('Content-Type', 'application/json; charset=utf-8');
      }

      // Forward the request to Bybit
      const bybitRequest = new Request(targetUrl, {
        method: targetMethod,
        headers: finalHeaders,
        body: targetBody ? JSON.stringify(targetBody) : undefined,
      });

      // Make the request to Bybit
      const bybitResponse = await fetch(bybitRequest);

      // Get the response body
      const responseBody = await bybitResponse.text();

      // Return the response with CORS headers
      const origin = request.headers.get('Origin');
      const corsHeaders = {
        'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      };

      return new Response(responseBody, {
        status: bybitResponse.status,
        headers: {
          'Content-Type': bybitResponse.headers.get('Content-Type') || 'application/json',
          ...corsHeaders,
        }
      });

    } catch (error) {
      return new Response(JSON.stringify({
        error: 'Proxy error',
        message: error.message
      }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }
};

function handleCORS(request) {
  const origin = request.headers.get('Origin');
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-BAPI-API-KEY, X-BAPI-TIMESTAMP, X-BAPI-RECV-WINDOW, X-BAPI-SIGN, X-BAPI-SIGN-TYPE',
      'Access-Control-Max-Age': '86400',
    }
  });
}
