# Blood Ping Board - Offline Donor Call List

Small clinics and community blood drives lose time scrolling group chats to find a compatible donor during an emergency. This Kodular app keeps a consented donor registry in TinyDB and turns a recipient blood type and urgency level into a ranked, privacy-masked call list with an offline ping log. A bundled Node simulation mirrors the ranking rules so coordinators can test shortage cases before a live drive.

**Stack:** App Dev - Kodular  
**Edition:** Public  
**Maintainer:** Alpha Insiders

## Features
- Offline TinyDB donor registry and emergency ping log with no backend account
- Recipient blood-group compatibility matrix and 90-day donation cooldown checks
- Urgency radius tiers with automatic relaxation when fewer than three donors match
- Masked donor contact details and a ready-to-run Node plan simulator with tests

## Quick start
```bash
Run "node sim/router.mjs --limit 5" to simulate the default donors and request, or "node --test sim/router.test.mjs" for checks. Import kodular/BloodPing.bky into Kodular Blocks and recreate the listed Designer components from kodular/screen_inventory.json.
```

## Project layout
- `CHANGELOG.md`
- `LICENSE`
- `README.md`
- `VERSION`
- `docs/DEVLOG.md`
- `kodular/BloodPing.bky`
- `kodular/screen_inventory.json`
- `package.json`
- `sim/donors.json`
- `sim/request.json`
- `sim/router.mjs`
- `sim/router.test.mjs`

## Versioning
This repository follows a versioned commit timeline: each commit in the history records a concrete milestone, starting from 0.1.0 up to v1.0.0. See `CHANGELOG.md` for the full release timeline.

## License
MIT © 2026 Alpha Insiders
