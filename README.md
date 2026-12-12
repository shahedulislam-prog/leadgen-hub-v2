# LeadGen Hub v2 — 100% Cloud-Native Vercel B2B Lead Finder

Built for your 5-user team (**50 leads/person/day, 5 days/week**):
- **Enterprise 1 & Enterprise 2** (`Enterprise_1`, `Enterprise_2`) — US SMB Software Outbound (shared pool, auto-deduped)
- **Real Estate 1 & Real Estate 2** (`RealEstate_1`, `RealEstate_2`) — Property Preservation, Property Maintenance & Architectural Drawing Outsourcing (shared pool, auto-deduped)
- **Nonprofit (501c3 EdTech)** (`Nonprofit_EdTech`) — Community Foundations, Workforce Development Boards & Grantmakers (includes $0 unlimited ProPublica IRS 990 API + website resolver)

## Important GitHub Upload Rule (Do Not Flatten `src/`)
Next.js requires `src/app/` to stay inside `src/`.
- **Fastest way:** Extract this zip, open the `leadgen-hub-v2` folder, and run `PUSH_TO_GITHUB.bat` (Windows) or `bash push-to-github.sh` (Mac/Linux).
- **If uploading in browser on GitHub:** Drag the **entire `src` folder** (and `scripts` folder) onto GitHub's upload box—never select individual files inside subfolders, or GitHub will flatten them into the root directory and break `next build`.

## Vercel Environment Variables (Required)
Set these 6 variables in **Vercel -> Project Settings -> Environment Variables**:
- `APP_ACCESS_PIN` — Shared team PIN
- `NEXT_PUBLIC_APP_URL` — Your live `https://...vercel.app` URL (no trailing slash)
- `APIFY_WEBHOOK_SECRET` — Random 32-character secret
- `APIFY_API_TOKENS` — Your Apify API token (or comma-separated tokens with automatic failover)
- `GOOGLE_APPS_SCRIPT_URL` — Deployed Google Apps Script Web App `/exec` URL
- `GOOGLE_APPS_SCRIPT_SECRET` — Matching `SECRET_TOKEN` from `scripts/google-apps-script.gs`
