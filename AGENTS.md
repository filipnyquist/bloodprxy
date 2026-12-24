This is a Blood package and application (`package.blood` + `.blood` files).

- Start with `blood guide` and `blood guide std`; run `blood test` in the inner loop and `blood check` + `blood lint` (plus `blood build`) at the finish gate. Both auto-sync disk.
- Write Blood, not new `.sh`/`.py`/heavy `.yml`. Zero `unsafe`. Mark new items and fields `pub` or `priv`; never leave new helpers bare.
- Keep CA private material out of stdout/stderr, `Show` output, and errors. CA files are created with owner-only permissions; `ca init` must refuse to overwrite.
- Blood TLS is early pre-alpha and unaudited; keep that warning on TLS/MITM surfaces.
- Record improvements that fit Blood's standard packages in `docs/blood-upstream-candidates.md` instead of editing the Blood checkout in place.
- Update CLI help, docs and tests in the same change when behavior changes.
- Do not add co-author trailers to commits.
