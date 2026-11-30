# Kit

A self-hosted personal toolbox: security lookups, network checks, encode/decode, data and text
utilities, generators, PDF tools (including edit & sign) and image tools, in one small web app.

Most tools run entirely in your browser. The ones that send data to the server say so on the
page: threat-intel lookups, DNS/mail/TLS/HTTP checks, and PDF compress/OCR/protect/unlock.

## Login

Kit supports one login method: **Cloudflare Access**. It checks the Access token itself and only
lets in the emails you list. Without that configuration every page returns 401.

> **`DEV_USER_EMAIL` turns login off.** Use it only to try Kit on your own machine. Anyone who can
> reach an instance with it set can use your API keys and make requests from your server.

## Try it locally

```sh
cp .env.example .env
# in .env: DEV_USER_EMAIL=me@example.com
docker compose up -d --build
```

Open http://localhost:1983

## Run it for real

1. Put a Cloudflare tunnel in front of `127.0.0.1:1983`, and an Access application on its hostname.
2. In `.env`, set `ACCESS_TEAM_DOMAIN` (`your-team.cloudflareaccess.com`), `ACCESS_AUD` (the
   application's audience tag) and `ALLOWED_EMAILS` (comma separated). Leave `DEV_USER_EMAIL` empty.
3. `docker compose up -d --build`

Keep the port on loopback. Kit trusts the forwarded client address, so don't expose it directly.

## Optional

- **API keys** (`IPINFO_TOKEN`, `VT_API_KEY`, `ABUSEIPDB_KEY`, `SHODAN_KEY`): each lookup says when
  its key is missing. Check each service's terms for your use.
- **Background remover:** off by default, because the BRIA RMBG-1.4 model is licensed for
  non-commercial use only. To include it: `WITH_BG_MODEL=1 docker compose build`
- **`ALLOW_PRIVATE_TARGETS=true`** lets the DNS/TLS/HTTP checks reach private addresses.

## Development

Static single-page app, no build step. `web/tools/registry.js` lists every tool; each names a
module in `web/tools/` that exports a mount function. Pure helpers are in `web/tools/lib/`.

```sh
for t in tests/*.test.mjs; do node "$t" || break; done
docker compose run --rm --no-deps kit python -m pytest -q tests
```

Syntax-check browser modules with `node --input-type=module --check < file.js`.

## License

MIT. Downloaded libraries, programs and the optional model have their own licenses: see
[THIRD_PARTY.md](THIRD_PARTY.md).
