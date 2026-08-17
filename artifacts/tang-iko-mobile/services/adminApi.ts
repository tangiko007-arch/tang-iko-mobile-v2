/**
 * Admin API service for Tang Ikô.
 *
 * All endpoints require isAdmin = true (enforced server-side by requireAdmin).
 * FIX-019 — real PostgreSQL-backed admin operations.
 */

import { authedFetch, BASE_URL } from '@/services/apiClient';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AdminDashboard {
  totalUsers: number;
  approvedInterpreters: number;
  pendingInterpreters: number;
  rejectedInterpreters: number;
  activeCalls: number;
  completedCallsToday: number;
  openEmergencyRequests: number;
  matchedEmergencyRequests: number;
  upcomingBookings: number;
  bookingsToday: number;
  fetchedAt: string;
}

export interface AdminCall {
  id: string;
  callType: string;
  status: string;
  createdAt: string;
  ringingAt: string | null;
  connectedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  creatorName: string | null;
  creatorPhone: string | null;
  participantCount: number;
  hasTranscript: boolean;
}

export interface AdminEmergency {
  id: string;
  status: string;
  priority: string;
  lga: string | null;
  situationDescription: string | null;
  createdAt: string;
  matchedAt: string | null;
  acceptedAt: string | null;
  connectedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  callId: string | null;
  requesterId: string;
  requesterName: string | null;
  requesterPhone: string | null;
  matchedInterpreterId: string | null;
  matchedInterpreterName: string | null;
}

export interface AdminBooking {
  id: string;
  serviceType: string;
  preferredLanguage: string;
  purpose: string;
  bookingDate: string;
  startTime: string;
  duration: number;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  createdAt: string;
  requesterId: string;
  requesterName: string | null;
  requesterPhone: string | null;
  interpreterId: string;
  interpreterName: string | null;
}

// ─── API calls ────────────────────────────────────────────────────────────────

async function adminFetch<T>(path: string): Promise<T> {
  const res = await authedFetch(`${BASE_URL}/admin${path}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Admin API error ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function getAdminDashboard(): Promise<AdminDashboard> {
  return adminFetch<AdminDashboard>('/dashboard');
}

export async function getAdminCalls(): Promise<AdminCall[]> {
  const data = await adminFetch<{ calls: AdminCall[] }>('/calls');
  return data.calls;
}

export async function getAdminEmergencies(): Promise<AdminEmergency[]> {
  const data = await adminFetch<{ emergencies: AdminEmergency[] }>('/emergency-requests');
  return data.emergencies;
}

export async function getAdminBookings(): Promise<AdminBooking[]> {
  const data = await adminFetch<{ bookings: AdminBooking[] }>('/bookings');
  return data.bookings;
}
