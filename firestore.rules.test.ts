/**
 * Security Rules Verification Suite (Dirty Dozen Vectors)
 * Aligns with security_spec.md and firestore.rules.
 */
export interface SecurityTestCase {
  id: number;
  name: string;
  targetPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Self-Approval Escalation',
    targetPath: '/members/attackerUid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Non-admin create enforces approvalStatus == pending and seatRole == member.',
  },
  {
    id: 2,
    name: 'Shadow Ghost Field Injection',
    targetPath: '/members/memberUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidMember enforces keys().hasOnly(...) and affectedKeys().hasOnly(...).',
  },
  {
    id: 3,
    name: 'Unverified Email Admin Spoof',
    targetPath: '/admins/spoofUid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isBootstrappedAdmin mandates email_verified == true.',
  },
  {
    id: 4,
    name: 'Cross-Member PII Read',
    targetPath: '/memberPrivate/otherUid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    rationale: 'memberPrivate get restricted strictly to owner uid or admin.',
  },
  {
    id: 5,
    name: 'Guest Reading Events',
    targetPath: '/events',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'events requires isApprovedMember(); guests are chat-only.',
  },
  {
    id: 6,
    name: 'Guest Reading Jamia Collection',
    targetPath: '/collections/col1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    rationale: 'collections requires isApprovedMember().',
  },
  {
    id: 7,
    name: 'Guest Creating Private Thread',
    targetPath: '/privateThreads/guest_member',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'privateThreads requires isApprovedMember().',
  },
  {
    id: 8,
    name: 'Impersonated Group Message',
    targetPath: '/groupMessages/msg1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'senderUid must strictly match request.auth.uid.',
  },
  {
    id: 9,
    name: 'Timestamp Forgery on Event',
    targetPath: '/events/ev1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'createdAt and updatedAt must equal request.time.',
  },
  {
    id: 10,
    name: 'Closed Jamia Contribution Mutation',
    targetPath: '/collections/closedCol/contributions/memberUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Non-admin contribution writes check parent status == open.',
  },
  {
    id: 11,
    name: 'Non-Creator Closing Jamia',
    targetPath: '/collections/col1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only isAdmin() or existing().createdByUid can update collection.',
  },
  {
    id: 12,
    name: 'ID Poisoning & Oversized Payload',
    targetPath: '/groupMessages/' + 'a'.repeat(200),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidId enforces <= 128 chars and regex; text <= 2000 chars.',
  },
  {
    id: 13,
    name: 'Member Renames Another Member',
    targetPath: '/members/otherUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only isAdmin() may change displayName/fullName of another member; a member edits only his own (from حسابي).',
  },
  {
    id: 14,
    name: 'Oversized Name',
    targetPath: '/members/memberUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'displayName is 1–60 chars and fullName at most 80, even for the admin.',
  },
  {
    id: 15,
    name: 'Forged Prayer Times',
    targetPath: '/prayerTimes/2026-12-06',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'prayerTimes is written only by the Worker (service account); members and the admin may only read it.',
  },
  {
    id: 16,
    name: 'Member Posts an Announcement',
    targetPath: '/diwaniya/announcement',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only isAdmin() writes diwaniya/announcement (text ≤ 140, expiry ≤ 8 days); approved members only read it.',
  },
  {
    id: 17,
    name: 'Forged Adhan Line',
    targetPath: '/groupMessages/adhan_2026-12-06_asr',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: "type 'system' group lines come only from the Worker; nobody (not even the admin) creates, edits or reacts to one from the app.",
  },
  {
    id: 18,
    name: "Changing Another Member's Adhan Setting",
    targetPath: '/members/otherUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'prayerNotify { enabled, prayers ⊆ five prayers } is written by the member himself only.',
  },
  {
    id: 19,
    name: 'Member Turns Off the Adhan Line',
    targetPath: '/diwaniyaSettings/main',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'adhanGroupMessage (bool) on diwaniyaSettings/main is the admin\'s switch.',
  },
];
