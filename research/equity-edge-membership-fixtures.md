# Nasdaq 100 historical membership audit fixtures

This is a two-event test set, **not** an index history or price feed.

| Removed | Added | Index change effective before the session opens | Corporate action, a separate event |
| --- | --- | --- | --- |
| ATVI | TTD | 2023-07-17 ([Nasdaq](https://ir.nasdaq.com/news-releases/news-release-details/trade-desk-inc-join-nasdaq-100-index-beginning-july-17th-2023)) | Cash merger 2023-10-13, $95 per eligible unadjusted share ([Activision 8-K](https://www.sec.gov/Archives/edgar/data/718877/000110465923108985/tm2328253d1_8k.htm)). Index removal was not a delisting. |
| SPLK | LIN | 2024-03-18 ([Nasdaq](https://ir.nasdaq.com/node/107211)) | Cash merger 2024-03-18, $157 per eligible unadjusted share ([Splunk 8-K](https://www.sec.gov/Archives/edgar/data/1353283/000110465924035289/tm248979d1_8k.htm)). Confirm the halt/session chronology before modelling any outstanding orders. |

Initial reconciliation checkpoint: [QQQ holdings as of 2020-12-31, filed 2021-02-26](https://www.sec.gov/Archives/edgar/data/1067839/0001752724-21-043706-index.htm). Treat it as a membership cross-check, not an exact effective-date history. Join on issuer and share class, retaining ticker aliases and distinguishing announcement from effective date. Supplement scheduled changes with dated intra-year notices. Reconcile independently to multiple holdings snapshots.

Validate the last tradable bar and cash proceeds in the same split-adjustment units as the entry. A verified cash conversion is neither a market open nor evidence that a simulated order was filled. A known stop before an absent bar remains resolved; missing pre-exit history is not repaired by a later trade or by inventing a fill. Track open positions and unfilled intended trades separately when constructing a capital backtest.

## Price-source acceptance tests

A manual secondary cross-check ([SPLK historical display](https://stockanalysis.com/stocks/splk/history/)) shows repeated $156.90 rows dated after the reported 2024-03-15 last Nasdaq session, sometimes with nonzero volume. Treat that pattern as a contamination fixture, not evidence that an executable market existed. Use the issuer's [SEC filing](https://www.sec.gov/Archives/edgar/data/1353283/000110465924035289/tm248979d1_8k.htm) for suspension/merger terms, the validated last venue session cutoff for price bars, and $157 as separately timestamped cash consideration. ATVI's July 17 index removal and October trading termination are different cutoffs: retain valid interim bars for positions already entered, without admitting new signals as a member. No price data was copied into the pilot from these web displays.

Before adopting an alternate vendor, confirm exchange venue and terminal chronology, price units and split factors, coverage for both removed-name cases, and usable data rights. EODHD's default OHLC is raw and adjusted close is not interchangeable with split-only OHLC; Sharadar SEP and EODHD have not passed this audit. No paid access has been requested.
