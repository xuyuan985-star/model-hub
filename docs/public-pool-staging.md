# Lingda public API campaign staging contract

Current worktree adds the in-App entry and a non-live preview. It does not issue keys, open an application, collect subscriber data, or connect to OpenDesign. No upstream secret belongs in preview data.

- User entry: 我的 → 工作与工具 → 公益 API 申请. The app reads claimed XP from RewardCenter, and checks a threshold of 15 for display only. The promotion opens the app's existing third-party merchant URL with a promotion label. Opening it does not alter status.
- Trusted quota inputs for a future server response: each supported window has remaining (0–100) and tokens (safe nonnegative integer estimate for a verified, fixed model). Preserve server observedAt, resetAt and stale status when adding transport. Omit unsupported, unavailable or unverifiable numbers; never invent a denominator, exchange rate, model conversion, or reset timestamp. All cohorts share the two windows.
- UI fixture only: set window.LingdaPublicPoolPreview before launch in a test harness. Shape: {fiveHour: {remaining, tokens}, sevenDay: {remaining, tokens}, promo: 'pending' | 'confirmed'}. Fixture affects rendering only, never authorization. No app path populates it.
- Future persistence/authorization: separate public read-only shared snapshot from authenticated per-account application records. Promotion approval requires a verified admin workflow, an account-bound decision and no stored SIM applicant PII. Claimed XP is local and must not authorize delivery of credentials; use server-side evidence or explicit review. When eligible, use idempotent account-bound entitlement, fail closed on expired/unconfirmed inputs, and do not include keys in the public snapshot or working tree.
- Provider step still needed: confirm approved quota sourcing and permitted redistribution, provider capability, distinct revocable restricted keys and zero unintended paid fallback before any issuance. Do not assume a public balance endpoint or scrape production from this branch.

Run the entry-point smoke test via python -X utf8 -B tools/test-public-pool.py with Playwright. Set LINGDA_TEST_BROWSER only if using an already available local browser binary instead of the Playwright default.

Local server boundary: card_service/public_pool_staging.py implements SQLite snapshots and application/approval records. No routes import it. Run python -B card_service/smoke_public_pool.py to exercise persistence, stale/replay protection and account/admin boundaries.
