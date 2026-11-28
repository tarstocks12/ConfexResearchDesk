# NexusOps Cloud Vault — Security Specification (Phase 0 TDD)

## 1. Data Invariants & Relationship Mapping

1. **Master Gate Root (`/users/{userId}`)**:
   - Every user owns an isolated cloud vault anchored by `/users/{userId}` where `userId == request.auth.uid` and `ownerId == request.auth.uid`.
   - No PII (email, phone, address) is stored in `/users/{userId}`. Even so, `get` is strictly restricted to `isOwner(userId)` and `list` on `/users` is denied globally.
   - All sub-collection writes and single-document reads/deletes require the Master Gate parent document `/users/{userId}` to exist.
   - All write operations require `request.auth.token.email_verified == true`.
2. **Events (`/users/{userId}/events/{eventId}`)**:
   - Cannot be created unless the Master Gate `/users/{userId}` exists, `isValidId(eventId)`, `incoming().ownerId == request.auth.uid`, and `incoming().eventId == eventId`.
   - `ownerId`, `eventId`, and `createdAt` are immortal/immutable after creation.
   - `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
   - `list` queries strictly enforce `isOwner(userId) && resource.data.ownerId == request.auth.uid` without `get()`/`exists()` lookups.
3. **Sponsors (`/users/{userId}/sponsors/{sponsorId}`)**:
   - Cannot exist as an orphan: on `create`, both `/users/{userId}` AND `/users/{userId}/events/$(incoming().eventId)` MUST exist.
   - `ownerId`, `sponsorId`, `eventId`, and `createdAt` are strictly immutable after creation.
   - Strict field size bounds and `hasAll`/`hasOnly` on create, `affectedKeys().hasOnly(...)` on update.
4. **Speakers (`/users/{userId}/speakers/{speakerId}`)**:
   - Cannot exist as an orphan: on `create`, both `/users/{userId}` AND `/users/{userId}/events/$(incoming().eventId)` MUST exist.
   - `ownerId`, `speakerId`, `eventId`, and `createdAt` are strictly immutable after creation.
   - Strict field size bounds and `hasAll`/`hasOnly` on create, `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Adversarial Payloads

All 12 payloads below MUST be rejected with `PERMISSION_DENIED`:

1. **Unauthenticated Read/Write**: Unauthenticated client attempts `get` or `create` on `/users/uid_alice/events/evt-1`.
2. **Unverified Email Write Spoofing**: Authenticated user with `email_verified: false` attempts to create `/users/uid_alice` or `/users/uid_alice/events/evt-1`.
3. **Cross-Tenant Identity Spoofing**: Authenticated user `uid_bob` attempts to create `/users/uid_alice/events/evt-1` with `ownerId: "uid_alice"` or `ownerId: "uid_bob"`.
4. **Cross-Tenant List Scraping**: Authenticated user `uid_bob` attempts to list `/users/uid_alice/sponsors` or `/users`.
5. **Shadow / Ghost Field Injection on Create**: Authenticated owner `uid_alice` attempts to create `/users/uid_alice/events/evt-1` with an undeclared field `"isAdmin": true` or `"isVerified": true`.
6. **Shadow / Ghost Field Injection on Update**: Authenticated owner `uid_alice` attempts to update `/users/uid_alice/events/evt-1` adding `"role": "superadmin"`.
7. **Immortal Field Tampering (`ownerId` / `createdAt` / `eventId`)**: Authenticated owner `uid_alice` attempts to update `ownerId` or `createdAt` on an existing event or `eventId` on an existing sponsor.
8. **Orphaned Sponsor / Speaker Injection**: Authenticated owner `uid_alice` attempts to create `/users/uid_alice/sponsors/sp-1` referencing a non-existent `eventId: "evt-does-not-exist"`.
9. **Path Variable ID Poisoning**: Authenticated owner `uid_alice` attempts to create `/users/uid_alice/events/bad..id$with%spaces` or a >128-character document ID.
10. **Resource Exhaustion / Value Poisoning**: Authenticated owner `uid_alice` attempts to create or update an event with a 2,000-character `name` (exceeds `maxLength: 240`) or invalid `brandFit: "INVALID_BRAND"`.
11. **Client Timestamp Forgery**: Authenticated owner `uid_alice` attempts to create an event with a backdated client timestamp (`createdAt: 2020-01-01T00:00:00Z`) instead of `serverTimestamp()`.
12. **Master Gate Bypass**: Authenticated user `uid_charlie` (whose `/users/uid_charlie` Master Gate doc has not been created) attempts to write directly to `/users/uid_charlie/events/evt-1`.
