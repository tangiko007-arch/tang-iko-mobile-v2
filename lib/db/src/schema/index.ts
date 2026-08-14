// Export your models here. Add one export per file.
//
// Each model/table should define a Drizzle table, insert schema, and types:
//
//   import { pgTable, text, serial } from "drizzle-orm/pg-core";
//   import { createInsertSchema } from "drizzle-zod";
//   import { z } from "zod/v4";
//
//   export const postsTable = pgTable("posts", { ... });

import { pgEnum } from 'drizzle-orm/pg-core';
import { z } from 'zod/v4';

// ---------------------------------------------------------------------------
// User role enum — keep in sync with services/authStorage.ts USER_ROLES
// ---------------------------------------------------------------------------

export const USER_ROLES = [
  'deaf_user',       // Patient / Deaf User
  'doctor_nurse',    // Doctor / Nurse
  'interpreter',     // Sign Language Interpreter (requires admin approval)
  'family_member',   // Family Member
  'hearing_user',    // General / Hearing User
] as const;

export type UserRole = (typeof USER_ROLES)[number];

/** Postgres enum used by the users table */
export const userRoleEnum = pgEnum('user_role', USER_ROLES);

/** Zod validation schema — use on API route inputs/outputs */
export const userRoleSchema = z.enum(USER_ROLES);

/** Human-readable labels for each role */
export const USER_ROLE_LABELS: Record<UserRole, string> = {
  deaf_user: 'Patient / Deaf User',
  doctor_nurse: 'Doctor / Nurse',
  interpreter: 'Sign Language Interpreter',
  family_member: 'Family Member',
  hearing_user: 'General / Hearing User',
};

/** Roles that require admin approval before gaining full access */
export const ROLES_REQUIRING_APPROVAL: ReadonlySet<UserRole> = new Set([
  'interpreter',
]);
