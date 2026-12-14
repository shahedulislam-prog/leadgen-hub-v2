# LeadGen Hub v3 — Zero-Webhook Deterministic Vercel Lead Pipeline

Re-architected for 100% reliability on Vercel:
1. **Zero Apify Webhooks:** Client polls Apify status (`GET /api/jobs/status`) and triggers `/api/jobs/finalize` directly when done—eliminating `NEXT_PUBLIC_APP_URL` and webhook delivery failures forever.
2. **Official Apify Google Maps Schema:** Uses separate `searchStringsArray` + `locationQuery` + `skipClosedPlaces: true` for accurate results at `$0.004/place`.
3. **1-Click Google Sheet Diagnostic (`GET /api/health`):** Verifies your Apps Script URL, `Anyone` permissions, and `SECRET_TOKEN` before spending $0.0001.
4. **Hard Time-Budget Enrichment:** `site-intel.ts` enforces a 22-second deadline so Vercel never times out even on 50–100 leads.
5. **Live 6-Column Table + CSV Backup:** Every run displays leads directly inside the browser alongside Google Sheets sync status.
 
