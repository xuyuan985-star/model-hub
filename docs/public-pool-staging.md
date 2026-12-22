# Lingda public API campaign staging contract

The authenticated account service supports automatic XP grants and manually reviewed promotion grants. Each account can copy its own provider-issued key, base URL and model into an OpenAI-compatible text client. See [operator instructions](../card_service/ACCOUNT.md) for stocking and revocation.

- Opening 我的 → 工作与工具 → 公益 API 申请 checks RewardCenter for 15 claimed XP. The native client checks the persisted reward file for a recognized claimed medal. Every current medal is worth at least 15 XP. Opening the promotion link does not change eligibility.
- Trusted quota inputs for a future server response: each supported window has remaining (0–100) and tokens (safe nonnegative integer estimate for a verified, fixed model). Preserve server observedAt, resetAt and stale status when adding transport. Omit unsupported, unavailable or unverifiable numbers; never invent a denominator, exchange rate, model conversion, or reset timestamp. All cohorts share the two windows.
- UI fixture only: set window.LingdaPublicPoolPreview before launch in a test harness. Shape: {fiveHour: {remaining, tokens}, sevenDay: {remaining, tokens}, promo: 'pending' | 'confirmed'}. Fixture affects rendering only, never authorization. No app path populates it.
- Local eligibility is a client assertion that modified clients can forge. The account service uses pre-provisioned, independently restricted subkeys, issues at most one active binding per account and never distributes invitation credentials. Stock availability, session identity, expiry and revocation are checked on the server. XP can qualify a pending promotion applicant immediately.
- Every copy and in-app request checks the exact grant. The app writes only the chosen value to the clipboard, outside the WebView. Previously exported keys must be revoked at the provider.
- Provider step still needed: confirm approved quota sourcing and permitted redistribution, provider capability, distinct revocable restricted keys and zero unintended paid fallback before any issuance. Do not assume a public balance endpoint or scrape production from this branch.

Run the entry-point smoke test via python -X utf8 -B tools/test-public-pool.py with Playwright. Set LINGDA_TEST_BROWSER only if using an already available local browser binary instead of the Playwright default.

The isolated snapshot prototype in `card_service/public_pool_staging.py` has no trusted account identity. Its records are never imported into the account service. Run `python -B card_service/smoke_public_pool.py` for those fixtures.

Run `python -B card_service/smoke_pool_delivery.py` for the account service and `python -B tools/test-pool-delivery.py --reader READER_DIR --json-jar JSON_JAR` for the product UI with the JVM Android account client, temporary SQLite accounts and an isolated HTTPS chat provider. Both paths test in-app chat and an independent client using the values copied to the JVM fixture clipboard. Verify Android clipboard behavior separately on a physical device.
