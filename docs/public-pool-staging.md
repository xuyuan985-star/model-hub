# Lingda public API campaign staging contract

The authenticated account service now supports a reviewed, per-account text grant. The preview and quota fixtures remain separate. No upstream secret belongs in preview data. See [operator instructions](../card_service/ACCOUNT.md) for the private review commands and revocation steps.

- User entry: 我的 → 工作与工具 → 公益 API 申请. The app reads claimed XP from RewardCenter, and checks a threshold of 15 for display only. The promotion opens the app's existing third-party merchant URL with a promotion label. Opening it does not alter status.
- Trusted quota inputs for a future server response: each supported window has remaining (0–100) and tokens (safe nonnegative integer estimate for a verified, fixed model). Preserve server observedAt, resetAt and stale status when adding transport. Omit unsupported, unavailable or unverifiable numbers; never invent a denominator, exchange rate, model conversion, or reset timestamp. All cohorts share the two windows.
- UI fixture only: set window.LingdaPublicPoolPreview before launch in a test harness. Shape: {fiveHour: {remaining, tokens}, sevenDay: {remaining, tokens}, promo: 'pending' | 'confirmed'}. Fixture affects rendering only, never authorization. No app path populates it.
- Applications use the authenticated session and store the selected route in the account database. The operator verifies each claim independently. Neither local XP nor the preview object confers access. Only the private approval command can bind an independently provisioned restricted subkey. The service does not mint provider keys or store SIM applicant data.
- On refresh the app displays the decision. The user selects the public option in the model picker. Each inference checks the exact binding. Stale, revoked or unavailable grants cannot select another key. The native client exposes only display fields to the WebView.
- Provider step still needed: confirm approved quota sourcing and permitted redistribution, provider capability, distinct revocable restricted keys and zero unintended paid fallback before any issuance. Do not assume a public balance endpoint or scrape production from this branch.

Run the entry-point smoke test via python -X utf8 -B tools/test-public-pool.py with Playwright. Set LINGDA_TEST_BROWSER only if using an already available local browser binary instead of the Playwright default.

The isolated snapshot prototype in `card_service/public_pool_staging.py` has no trusted account identity. Its records are never imported into the account service. Run `python -B card_service/smoke_public_pool.py` for those fixtures.

Run `python -B card_service/smoke_pool_delivery.py` for the account service and `python -B tools/test-pool-delivery.py --reader READER_DIR --json-jar JSON_JAR` for the product UI with the JVM Android account client, temporary SQLite accounts and an isolated HTTPS chat provider. Both the XP path with an existing invitation and the promotion path without one are tested. These checks do not install an APK or access a live provider.
