// Export your models here. Add one export per file.

import { pgEnum, pgTable, text, boolean, timestamp, doublePrecision, integer } from 'drizzle-orm/pg-core';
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

// ---------------------------------------------------------------------------
// users table
// ---------------------------------------------------------------------------

export const usersTable = pgTable('users', {
  id:               text('id').primaryKey(),
  phone:            text('phone').notNull().unique(),
  fullName:         text('full_name'),
  occupationRole:   text('occupation_role'),
  state:            text('state').notNull().default('Akwa Ibom'),
  lga:              text('lga'),
  gender:           text('gender'),
  emergencyContact: text('emergency_contact'),
  role:             text('role').notNull().default('deaf_user'),
  approvalStatus:   text('approval_status'),
  isOnboarded:      boolean('is_onboarded').notNull().default(false),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:        timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type DbUser = typeof usersTable.$inferSelect;
export type NewDbUser = typeof usersTable.$inferInsert;

// ---------------------------------------------------------------------------
// emergency_requests table
// ---------------------------------------------------------------------------

export const emergencyRequestsTable = pgTable('emergency_requests', {
  id:             text('id').primaryKey(),
  userId:         text('user_id').notNull().references(() => usersTable.id),
  userName:       text('user_name'),
  userPhone:      text('user_phone').notNull(),
  lga:            text('lga'),
  addressDetails: text('address_details'),
  latitude:       doublePrecision('latitude'),
  longitude:      doublePrecision('longitude'),
  status:               text('status').notNull().default('pending'),
  situationDescription: text('situation_description'),
  requestedAt:          timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
});

export type DbEmergencyRequest = typeof emergencyRequestsTable.$inferSelect;

// ---------------------------------------------------------------------------
// interpreters table
// ---------------------------------------------------------------------------

export const interpretersTable = pgTable('interpreters', {
  id:             text('id').primaryKey(),
  name:           text('name').notNull(),
  avatarUrl:      text('avatar_url'),
  rating:         doublePrecision('rating').notNull().default(0),
  totalReviews:   integer('total_reviews').notNull().default(0),
  languages:      text('languages').notNull().default('[]'),   // JSON array
  availableSlots: text('available_slots').notNull().default('[]'), // JSON array
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type DbInterpreter = typeof interpretersTable.$inferSelect;

// ---------------------------------------------------------------------------
// bookings table
// ---------------------------------------------------------------------------

export const bookingsTable = pgTable('bookings', {
  id:                text('id').primaryKey(),
  userId:            text('user_id').notNull().references(() => usersTable.id),
  interpreterId:     text('interpreter_id').notNull().references(() => interpretersTable.id),
  serviceType:       text('service_type').notNull(),
  preferredLanguage: text('preferred_language').notNull(),
  purpose:           text('purpose').notNull(),
  bookingDate:       text('booking_date').notNull(),   // YYYY-MM-DD
  startTime:         text('start_time').notNull(),     // HH:MM
  duration:          integer('duration').notNull(),    // minutes
  description:       text('description'),
  specialRequests:   text('special_requests'),
  status:            text('status').notNull().default('pending'),
  createdAt:         timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type DbBooking = typeof bookingsTable.$inferSelect;
export type NewDbBooking = typeof bookingsTable.$inferInsert;
