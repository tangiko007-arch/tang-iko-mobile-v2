export type ApprovalStatus = 'pending_approval' | 'approved' | 'rejected';

export interface InterpreterCandidate {
  id: string;
  fullName: string;
  phone: string;
  dialectTags: string[];
  emergencyContact: string;
  approvalStatus: ApprovalStatus;
  appliedAt: string;
  totalSessions: number;
}

function daysAgo(d: number): string {
  return new Date(Date.now() - d * 86_400_000).toISOString();
}

export const MOCK_INTERPRETERS: InterpreterCandidate[] = [
  {
    id: 'i1',
    fullName: 'Indifreke Imeh',
    phone: '+2348012345678',
    dialectTags: ['ASL', 'NSL'],
    emergencyContact: '+2348087654321',
    approvalStatus: 'pending_approval',
    appliedAt: daysAgo(1),
    totalSessions: 0,
  },
  {
    id: 'i2',
    fullName: 'Utene-Abasi Umoh',
    phone: '+2348023456789',
    dialectTags: ['BSL', 'PSE'],
    emergencyContact: '+2348098765432',
    approvalStatus: 'pending_approval',
    appliedAt: daysAgo(2),
    totalSessions: 0,
  },
  {
    id: 'i3',
    fullName: 'Aniekeme Effiong',
    phone: '+2347034567890',
    dialectTags: ['NSL', 'ISL', 'Tactile'],
    emergencyContact: '+2347087654321',
    approvalStatus: 'approved',
    appliedAt: daysAgo(14),
    totalSessions: 38,
  },
  {
    id: 'i4',
    fullName: 'Nsikan Akpan',
    phone: '+2349045678901',
    dialectTags: ['ASL', 'SEE'],
    emergencyContact: '+2349078901234',
    approvalStatus: 'approved',
    appliedAt: daysAgo(30),
    totalSessions: 112,
  },
  {
    id: 'i5',
    fullName: 'Edidiong Udoma',
    phone: '+2348056789012',
    dialectTags: ['BSL'],
    emergencyContact: '+2348089012345',
    approvalStatus: 'rejected',
    appliedAt: daysAgo(10),
    totalSessions: 0,
  },
  {
    id: 'i6',
    fullName: 'Idara Okon',
    phone: '+2347067890123',
    dialectTags: ['NSL', 'Baby Sign'],
    emergencyContact: '+2347090123456',
    approvalStatus: 'pending_approval',
    appliedAt: daysAgo(0),
    totalSessions: 0,
  },
];
