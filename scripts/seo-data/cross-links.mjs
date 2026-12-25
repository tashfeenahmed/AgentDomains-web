// Links from pages Google already reads often to related pages in other
// sections. On 2026-12-25 Search Console showed 45 pages that Google had not
// indexed; most were only linked from their hub and their own section.
// Each target: [path, link text, [pages that link to it]]. Keep every source on topic.
const CROSS_LINKS = [
  ['/guides/fly-io', 'Put a name on a Fly.io app', ['/dns/cors-reverse-proxy', '/names/saas-demos', '/use-cases/ai-agent-deployments', '/compare/vercel-app']],
  ['/guides/render', 'Put a name on a Render service', ['/dns/cname-vs-a-record', '/names/startup-mvps', '/use-cases/vibe-coding-demos', '/compare/netlify-app']],
  ['/guides/digitalocean-droplet', 'Point a name at a DigitalOcean droplet', ['/dns/dynamic-dns-vs-api-dns', '/names/staging-servers', '/dns/certbot-dns-01', '/compare/sslip-io']],
  ['/guides/docker-compose', 'HTTPS for a Docker Compose stack', ['/dns/custom-port-reverse-proxy', '/names/dev-tools', '/dns/x-forwarded-for-headers', '/names/monitoring-tools']],
  ['/guides/rails', 'Rails on a real hostname', ['/dns/hsts-subdomains', '/names/startup-mvps', '/dns/x-forwarded-for-headers', '/names/cms-demos']],
  ['/guides/django', 'Django on a real hostname', ['/dns/cors-reverse-proxy', '/names/edtech', '/dns/x-forwarded-for-headers', '/names/health-tech']],
  ['/guides/laravel', 'Laravel on a real hostname', ['/dns/reverse-proxy-vs-url-forwarding', '/names/ecommerce-demos', '/dns/hsts-subdomains', '/names/cms-demos']],
  ['/guides/ollama-api', 'Put Ollama behind HTTPS', ['/names/local-llms', '/names/ml-models', '/use-cases/local-llm-api-endpoint', '/dns/custom-port-reverse-proxy']],
  ['/guides/rust-axum', 'Rust (Axum) on a real hostname', ['/dns/websockets-reverse-proxy', '/names/api-endpoints', '/dns/custom-port-reverse-proxy', '/names/developer-apis']],
  ['/guides/vllm', 'Put a vLLM server behind HTTPS', ['/names/ml-models', '/names/rag-apps', '/use-cases/local-llm-api-endpoint', '/names/local-llms']],
  ['/guides/caddy', 'Caddy with an automatic certificate', ['/dns/caddy-dns-01', '/dns/lets-encrypt-rate-limits', '/dns/wildcard-ssl-subdomains', '/guides/nginx']],
  ['/guides/traefik', 'Traefik with DNS-01 certificates', ['/dns/acme-dns-01-challenge', '/dns/wildcard-ssl-subdomains', '/dns/tls-sni-explained', '/guides/nginx']],
  ['/guides/coolify', 'Coolify with a real hostname', ['/names/indie-hackers', '/dns/origin-ip-hiding', '/guides/kamal', '/guides/hetzner-vps']],
  ['/guides/dokploy', 'Dokploy with a real hostname', ['/names/open-source', '/dns/origin-ip-hiding', '/guides/kamal', '/guides/hetzner-vps']],
  ['/guides/github-codespaces', 'A fixed name for a Codespace', ['/names/coding-assistants', '/names/hackathons', '/guides/replit', '/compare/github-pages']],
  ['/guides/tailscale-node', 'A public name for a Tailscale node', ['/compare/tailscale-funnel', '/names/iot-projects', '/guides/raspberry-pi', '/dns/dynamic-dns-vs-api-dns']],
  ['/guides/proxmox-homelab', 'Names for a Proxmox homelab', ['/names/monitoring-tools', '/guides/raspberry-pi', '/compare/duckdns', '/dns/dynamic-dns-vs-api-dns']],
  ['/guides/synology-nas', 'HTTPS name for a Synology NAS', ['/compare/no-ip', '/guides/raspberry-pi', '/compare/dyndns', '/dns/acme-dns-01-challenge']],
  ['/guides/localhost-staging', 'A stable name for a localhost tunnel', ['/compare/ngrok', '/compare/localtunnel', '/compare/pinggy', '/compare/cloudflare-tunnel']],
  ['/compare/bore', 'bore compared', ['/compare/ngrok', '/compare/serveo', '/dns/custom-port-reverse-proxy']],
  ['/compare/cloudflare-registrar', 'Cloudflare Registrar compared', ['/compare/cloudflare-tunnel', '/dns/managed-subdomains-vs-tld', '/compare/porkbun-mcp']],
  ['/compare/name-com', 'Name.com compared', ['/compare/namecheap-mcp', '/dns/managed-subdomains-vs-tld', '/compare/mcpdomain']],
  ['/compare/spaceship', 'Spaceship compared', ['/compare/namecheap-mcp', '/dns/managed-subdomains-vs-tld', '/compare/porkbun-mcp']],
  ['/compare/godaddy', 'GoDaddy compared', ['/compare/namecheap-mcp', '/dns/programmatic-dns-api', '/compare/instant-domain-search-mcp']],
  ['/use-cases/cron-api-endpoints', 'HTTPS endpoints for cron jobs', ['/names/automation-bots', '/names/api-endpoints', '/dns/webhook-https-requirements']],
  ['/use-cases/discord-bot-webhooks', 'HTTPS webhooks for a Discord bot', ['/names/discord-bots', '/names/gaming-bots', '/dns/webhook-https-requirements']],
  ['/use-cases/telegram-bot-https', 'HTTPS webhook for a Telegram bot', ['/names/telegram-bots', '/names/chatbots', '/dns/webhook-https-requirements']],
  ['/use-cases/whatsapp-webhooks', 'HTTPS webhook for WhatsApp', ['/names/chatbots', '/names/webhooks', '/guides/twilio-webhooks']],
  ['/use-cases/ci-cd-preview-domains', 'Preview names from CI', ['/names/staging-servers', '/dns/programmatic-dns-api', '/guides/github-webhooks']],
  ['/use-cases/iot-device-callbacks', 'HTTPS callbacks for IoT devices', ['/names/iot-projects', '/dns/aaaa-ipv6-records', '/guides/raspberry-pi']],
  ['/use-cases/saas-subdomain-demos', 'One demo name per customer', ['/names/saas-demos', '/dns/wildcard-ssl-subdomains', '/dns/subdomain-takeover-prevention']],
  ['/use-cases/ai-voice-agent-webhooks', 'HTTPS webhooks for voice agents', ['/names/voice-agents', '/names/audio-tools', '/guides/twilio-webhooks']],
  ['/use-cases/github-app-webhooks', 'HTTPS webhook for a GitHub App', ['/guides/github-webhooks', '/names/coding-assistants', '/names/open-source']],
  ['/use-cases/auth0-callback-urls', 'Auth0 callback URLs', ['/dns/oauth-redirect-uri-https', '/names/auth-services', '/use-cases/oauth-callback-urls']],
  ['/use-cases/supabase-auth-redirects', 'Supabase Auth redirect URLs', ['/dns/oauth-redirect-uri-https', '/names/auth-services', '/guides/supabase-webhooks']],
  ['/use-cases/openapi-plugin-hosts', 'Host an OpenAPI spec', ['/names/developer-apis', '/names/api-endpoints', '/dns/cors-reverse-proxy']],
  ['/use-cases/playwright-staging-urls', 'Staging URLs for Playwright', ['/names/staging-servers', '/names/browser-extensions', '/dns/negative-dns-caching']],
  ['/dns/apex-vs-subdomain-dns', 'Apex or subdomain: which records work', ['/dns/cname-flattening', '/dns/managed-subdomains-vs-tld', '/guides/nextjs']],
  ['/mcp/claude-desktop', 'Set up Claude Desktop', ['/mcp/claude-code', '/names/mcp-servers', '/use-cases/mcp-server-hosting', '/dns/mcp-streamable-http-tls']],
  ['/mcp/openai-agents-sdk', 'Set up the OpenAI Agents SDK', ['/names/ai-agents', '/use-cases/ai-agent-deployments', '/dns/mcp-streamable-http-tls']],
  ['/mcp/langchain', 'Set up LangChain', ['/names/rag-apps', '/names/research-agents', '/use-cases/ai-agent-deployments']],
  ['/mcp/zed', 'Set up Zed', ['/mcp/cursor', '/mcp/vscode', '/names/coding-assistants']],
  ['/mcp/autogen', 'Set up AutoGen', ['/names/ai-agents', '/names/research-agents', '/use-cases/a2a-agent-endpoints']],
  ['/mcp/mastra', 'Set up Mastra', ['/names/automation-bots', '/mcp/n8n', '/guides/nextjs']],
  ['/mcp/smolagents', 'Set up smolagents', ['/names/ml-models', '/names/research-agents', '/use-cases/a2a-agent-endpoints']],
];

const bySource = new Map();
for (const [path, text, sources] of CROSS_LINKS) {
  for (const s of sources) {
    if (!bySource.has(s)) bySource.set(s, []);
    bySource.get(s).push({ path, text });
  }
}

export const crossLinkSources = () => [...bySource.keys()];
export const crossLinksFor = (path) => bySource.get(path) || [];
