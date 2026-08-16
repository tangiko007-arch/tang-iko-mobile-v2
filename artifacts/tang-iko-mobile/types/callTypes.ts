export type CallCategory =
  | 'medical'
  | 'legal'
  | 'banking'
  | 'family'
  | 'emergency'
  | 'technical';

export const CALL_CATEGORIES: {
  id: CallCategory;
  label: string;
  color: string;
  icon: string;
}[] = [
  { id: 'medical',   label: 'Medical',   color: '#E63946', icon: '🏥' },
  { id: 'legal',     label: 'Legal',     color: '#3B82F6', icon: '⚖️' },
  { id: 'banking',   label: 'Banking',   color: '#F59E0B', icon: '🏦' },
  { id: 'family',    label: 'Family',    color: '#8B5CF6', icon: '👨‍👩‍👧' },
  { id: 'emergency', label: 'Emergency', color: '#DC2626', icon: '🚨' },
  { id: 'technical', label: 'Technical', color: '#14B8A6', icon: '💻' },
];

export interface CallRequest {
  id: string;
  patientName: string;
  patientRole: string;
  category: CallCategory;
  notes: string;
  vocabulary: string[];
  requestedAt: string;
  urgency: 'normal' | 'high' | 'emergency';
}

export interface CallLog {
  id: string;
  date: string;
  durationSeconds: number;
  category: CallCategory;
  counterpartName: string;
  counterpartRole: string;
  rating?: number;
  feedback?: string;
  status: 'completed' | 'missed' | 'declined';
  direction?: 'incoming' | 'outgoing';
}

export interface PreCallContext {
  category: CallCategory | null;
  notes: string;
}
