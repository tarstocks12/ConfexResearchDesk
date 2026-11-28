/**
 * Phase 0 Security Test Specification for NexusOps Firestore Security Rules.
 * Verifies all "Dirty Dozen" adversarial payloads and valid owner-scoped operations.
 * Run with Firebase Emulator Suite & @firebase/rules-unit-testing when emulators are available.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  actor: { uid: string | null; emailVerified?: boolean };
  operation: "get" | "list" | "create" | "update" | "delete";
  path: string;
  payload?: Record<string, unknown>;
  expected: "PERMISSION_DENIED" | "ALLOW";
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: "Unauthenticated read on user event",
    actor: { uid: null },
    operation: "get",
    path: "/users/uid_alice/events/evt-1",
    expected: "PERMISSION_DENIED",
  },
  {
    id: 2,
    name: "Unverified email write attempt",
    actor: { uid: "uid_alice", emailVerified: false },
    operation: "create",
    path: "/users/uid_alice",
    payload: {
      ownerId: "uid_alice",
      displayName: "Alice",
      eventsSyncedCount: 0,
      sponsorsSyncedCount: 0,
      speakersSyncedCount: 0,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 3,
    name: "Cross-tenant event creation spoofing",
    actor: { uid: "uid_bob", emailVerified: true },
    operation: "create",
    path: "/users/uid_alice/events/evt-spoof",
    payload: { ownerId: "uid_alice", eventId: "evt-spoof", name: "Spoof" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 4,
    name: "Cross-tenant sponsor list scraping",
    actor: { uid: "uid_bob", emailVerified: true },
    operation: "list",
    path: "/users/uid_alice/sponsors",
    expected: "PERMISSION_DENIED",
  },
  {
    id: 5,
    name: "Shadow field injection on event create",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "create",
    path: "/users/uid_alice/events/evt-shadow",
    payload: {
      ownerId: "uid_alice",
      eventId: "evt-shadow",
      name: "Shadow Event",
      isAdmin: true,
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 6,
    name: "Shadow field injection on event update",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "update",
    path: "/users/uid_alice/events/evt-1",
    payload: { name: "Updated", isVerified: true },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 7,
    name: "Immortal ownerId mutation on update",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "update",
    path: "/users/uid_alice/events/evt-1",
    payload: { ownerId: "uid_bob" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 8,
    name: "Orphaned sponsor creation without parent event",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "create",
    path: "/users/uid_alice/sponsors/sp-orphan",
    payload: {
      ownerId: "uid_alice",
      sponsorId: "sp-orphan",
      eventId: "evt-missing-parent",
      companyName: "Orphan Co",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 9,
    name: "Path variable ID poisoning with invalid characters",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "create",
    path: "/users/uid_alice/events/bad..id$poison",
    payload: { ownerId: "uid_alice", eventId: "bad..id$poison" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 10,
    name: "Value poisoning exceeding maxLength on event name",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "update",
    path: "/users/uid_alice/events/evt-1",
    payload: { name: "A".repeat(2000), brandFit: "INVALID" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 11,
    name: "Client timestamp forgery on create",
    actor: { uid: "uid_alice", emailVerified: true },
    operation: "create",
    path: "/users/uid_alice/events/evt-time",
    payload: {
      ownerId: "uid_alice",
      eventId: "evt-time",
      createdAt: "2020-01-01T00:00:00Z",
    },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 12,
    name: "Master Gate bypass without parent /users/{userId} doc",
    actor: { uid: "uid_charlie", emailVerified: true },
    operation: "create",
    path: "/users/uid_charlie/events/evt-bypass",
    payload: {
      ownerId: "uid_charlie",
      eventId: "evt-bypass",
      name: "Bypass Attempt",
    },
    expected: "PERMISSION_DENIED",
  },
];
