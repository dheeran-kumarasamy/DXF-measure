# Database & Data Persistence Reference

## Executive summary

No relational or document database integration is present in the active code paths analyzed in this repository. Persistence is file-based for material profiles and request/response data is transient in API execution.

## Verified findings

### Database engines / ORMs

- No SQLAlchemy/Alembic usage identified in backend sources.
- No Django ORM, Peewee, Pony, or direct SQL driver usage identified in audited backend modules.
- No DB migration directory or migration scripts found.

### Connection settings

- No `DATABASE_URL`-style configuration found in analyzed environment/config files.
- `.env.example` contains API/model/profile/file-size settings, not database credentials.

### Persistent storage in use

- **Profiles storage:** File-based profile persistence via `PROFILES_DIR` (default `./profiles`) exposed through:
  - `GET /profiles`
  - `POST /profiles`

### API data contracts

- Backend response structures are defined in `backend/main.py` contracts/models.
- Frontend consumes generated API types from `frontend/src/api/generated.ts` with source OpenAPI schema under `frontend/src/api/openapi.json`.

## Data entities (logical, not DB tables)

Primary logical entities passed through the system include:

- Plan metadata / units
- Walls
- Openings (doors/windows/gates)
- Columns
- Material profiles
- Reconciliation findings/warnings
- Volume summary and material breakdowns

These are API payload structures rather than database records.

## Implications for next agent

1. Any future multi-user persistence, auditing, or historical analytics will require introducing a true database layer and migration strategy.
2. Current statefulness is minimal; deployments should treat profile files as persistent volume data.
3. If adding DB support, preserve existing API contracts to avoid frontend breakage.

## Unverified items

- External services beyond the analyzed code (if any) were not inspected.
- No runtime infra secret store was audited in this pass.
