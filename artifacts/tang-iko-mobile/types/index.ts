export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
  followers: number;
  following: number;
  totalStreams: number;
  isLive: boolean;
}

export type Category =
  | 'all'
  | 'gaming'
  | 'music'
  | 'sports'
  | 'tech'
  | 'art'
  | 'irl'
  | 'talk';

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'music', label: 'Music' },
  { id: 'sports', label: 'Sports' },
  { id: 'tech', label: 'Tech' },
  { id: 'art', label: 'Art' },
  { id: 'irl', label: 'IRL' },
  { id: 'talk', label: 'Talk' },
];

export interface Room {
  id: string;
  title: string;
  hostId: string;
  hostName: string;
  hostAvatarUrl?: string;
  category: Category;
  viewerCount: number;
  thumbnailColor: string; // gradient color for placeholder
  isLive: boolean;
  startedAt: string; // ISO date
  tags: string[];
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  text: string;
  timestamp: string;
  color: string; // user's chat color
}

export interface AuthState {
  user: User | null;
  isLoading: boolean;
}
