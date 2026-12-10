# LeadGen Hub v2 — 100% Cloud-Native Vercel B2B Lead Finder

Built specifically for your 5-user team (**50 leads/person/day, 5 days/week**):
- **Enterprise 1 & Enterprise 2** (`Enterprise_1`, `Enterprise_2`) — US SMB Software Outbound (shared pool, auto-deduped)
- **Real Estate 1 & Real Estate 2** (`RealEstate_1`, `RealEstate_2`) — Property Preservation, Property Maintenance & Architectural Drawing Outsourcing (shared pool, auto-deduped)
- **Nonprofit (501c3 EdTech)** (`Nonprofit_EdTech`) — Community Foundations, Workforce Development Boards & Grantmakers (includes $0 unlimited ProPublica IRS 990 API)

## Key Features
1. **Google Maps-Style Search Bar:** Pick a user, type any business category + location (or click a quick-search chip), and hit **Find Leads**.
2. **6 Clean Columns Output:** `Company / Org Name` | `Full Name` | `Job Position` | `Email Address` | `Phone Number` | `Website / Sub-Type` (takes whatever is available on Maps, never guesses missing fields, flags `[UNVERIFIED]`, `[Role Email]`, `[HQ]`).
3. **Cross-Rep Cloud Deduplication (Zero Database Needed):** Uses a `Master_Seen_Log` tab inside your Google Sheet so Enterprise 1 & 2 and Real Estate 1 & 2 never receive the same business.
4. **100% Vercel-Native $0 Enrichment:**
   - Website Contact + `/about` & `/team` Leadership Extractor (`cheerio`)
   - Live DNS/MX Email Verifier (Node `dns.promises.resolveMx` — no port 25 needed)
   - Office Gemini Pro `=AI()` formulas inside Google Sheets (optional extended mode)
5. **Apify Token Pool:** Supports single or comma-separated `APIFY_API_TOKENS` with live balance display and automatic rotation.
6. **Plug-and-Play Registry (`src/registry.ts`):** Add or remove any open-source tool, Apify actor, or enrichment API in one line.

## Deploy to Vercel in 5 Minutes
1. Push this folder to a private GitHub repository.
2. Import the repo into **Vercel** (*Note: Vercel Hobby is for non-commercial prototyping; upgrade to Vercel Pro when running active commercial operations*).
3. Open your master Google Sheet -> **Extensions -> Apps Script**, paste `scripts/google-apps-script.gs`, set `SECRET_TOKEN`, and deploy as a **Web App** (*Execute as: Me*, *Who has access: Anyone*).
4. In **Vercel -> Project Settings -> Environment Variables**, add:
   - `APP_ACCESS_PIN`
   - `NEXT_PUBLIC_APP_URL` (your `https://...vercel.app` URL)
   - `APIFY_WEBHOOK_SECRET` (random string)
   - `APIFY_API_TOKENS` (your Apify token(s))
   - `GOOGLE_APPS_SCRIPT_URL` & `GOOGLE_APPS_SCRIPT_SECRET`
5. Redeploy, open your Vercel URL, enter your PIN, and run a **10-lead pilot** (~$0.04) to verify rows land cleanly in your Google Sheet.
