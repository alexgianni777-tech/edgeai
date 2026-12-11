# OMXS30 research fixture: SKF Vertevo

Three separate facts, not interchangeable:

- **2026-11-26:** SKF first traded ex-distribution. Each five corresponding SKF shares entitled an existing shareholder to one SKF Vertevo share; record date **2026-11-27**. [Issuer prospectus announcement](https://www.skfvertevo.com/global/en/newsroom/press-releases/skf-vertevo-publishes-listing-prospectus-including-its-financial-targe)
- **Index membership:** Nasdaq says add SKFVER B on the distribution date and retain it through the **2026-12-01** reconstitution effective date. It does not specify the final deletion cutoff. The production helper's November 30 stop is not proof of an official deletion date. [Nasdaq OMXS30 notice](https://view.news.eu.nasdaq.com/view?id=b9f99d088ca06195b95a6c562a9649c20&lang=en)
- **2026-12-01:** First child trading session. Do not equate any index placeholder, entitlement or vendor pre-listing bar with executable exchange liquidity. [Nasdaq listing notice](https://view.news.eu.nasdaq.com/view?id=b259d29515c5cc4fd62dcb7d17b3bf9c9&lang=en)

Acceptance cases:

1. No standalone SKFVER B fill before December 1, even if a vendor supplies a price. After listing, require actual eligible trading bars and the frozen strategy's lookback.
2. Keep membership and trading eligibility separate. Mark post-December 1 membership unverified here until a dated official deletion or composition file is found.
3. For an SKF B position held across the entitlement, reconcile in unadjusted share units before comparing price returns. With synthetic marks of SEK 200 before, SEK 190 after and SEK 50 for one child share at a common valuation time, five parent shares reconcile to SEK 1,000 (5 × 190 + 50). Do not manufacture a tradable ex-day child price or assume the synthetic marks are real. With verified vendor spin-off adjustment, do not add the distribution a second time. Handle fractional entitlements and short obligations separately if required; otherwise mark affected positions unresolved.
4. An unadjusted corporate-action discontinuity must not itself trigger the parent ATR stop or breakout. Do not use any lookahead child closing price as an ex-day execution price. If adjustments and fills cannot be reconciled, flag affected observations and report the exclusion.

No production change; fixture only.
