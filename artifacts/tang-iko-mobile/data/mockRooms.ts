/**
 * MOCK_ROOMS — Go Live streaming feature preview data.
 *
 * This file belongs to the Go Live / live-streaming product feature
 * (app/room/[id].tsx, components/RoomCard.tsx). It is NOT part of the
 * interpreter-call system. Room data is currently local-only while the
 * streaming backend is in development; it must NOT be imported by any
 * production call/interpreter/emergency code path.
 */
import { Room } from '@/types';

function minsAgo(mins: number): string {
  return new Date(Date.now() - mins * 60 * 1000).toISOString();
}

export const MOCK_ROOMS: Room[] = [
  {
    id: '1',
    title: 'Late night coding session — building a real-time app from scratch',
    hostId: 'host1',
    hostName: 'devwithkola',
    category: 'tech',
    viewerCount: 1243,
    thumbnailColor: '#008A44',
    isLive: true,
    startedAt: minsAgo(87),
    tags: ['coding', 'react', 'live'],
  },
  {
    id: '2',
    title: 'Afrobeats mix 🔥 vibing all night',
    hostId: 'host2',
    hostName: 'djsoulfire',
    category: 'music',
    viewerCount: 3820,
    thumbnailColor: '#F36F21',
    isLive: true,
    startedAt: minsAgo(140),
    tags: ['afrobeats', 'djset', 'music'],
  },
  {
    id: '3',
    title: 'FIFA 25 ranked grind | Road to Elite',
    hostId: 'host3',
    hostName: 'naijagoalz',
    category: 'gaming',
    viewerCount: 567,
    thumbnailColor: '#6366F1',
    isLive: true,
    startedAt: minsAgo(22),
    tags: ['fifa25', 'gaming', 'ranked'],
  },
  {
    id: '4',
    title: 'Painting Lagos sunset — live canvas session',
    hostId: 'host4',
    hostName: 'artbyadaeze',
    category: 'art',
    viewerCount: 289,
    thumbnailColor: '#EC4899',
    isLive: true,
    startedAt: minsAgo(55),
    tags: ['art', 'lagos', 'painting'],
  },
  {
    id: '5',
    title: 'IRL: Street food tour — Balogun Market',
    hostId: 'host5',
    hostName: 'lagoswalks',
    category: 'irl',
    viewerCount: 1890,
    thumbnailColor: '#F59E0B',
    isLive: true,
    startedAt: minsAgo(33),
    tags: ['lagos', 'foodtour', 'irl'],
  },
  {
    id: '6',
    title: 'Startup talk: Growing your SaaS in Africa with zero budget',
    hostId: 'host6',
    hostName: 'techforafrica',
    category: 'talk',
    viewerCount: 4201,
    thumbnailColor: '#14B8A6',
    isLive: true,
    startedAt: minsAgo(120),
    tags: ['startup', 'africa', 'saas'],
  },
  {
    id: '7',
    title: 'Valorant ranked — Top 50 Leaderboard push',
    hostId: 'host7',
    hostName: 'swiftxpro',
    category: 'gaming',
    viewerCount: 2103,
    thumbnailColor: '#3B82F6',
    isLive: true,
    startedAt: minsAgo(70),
    tags: ['valorant', 'fps', 'ranked'],
  },
  {
    id: '8',
    title: 'Gym session — leg day accountability stream',
    hostId: 'host8',
    hostName: 'fitwithtemi',
    category: 'irl',
    viewerCount: 418,
    thumbnailColor: '#8B5CF6',
    isLive: true,
    startedAt: minsAgo(41),
    tags: ['fitness', 'gym', 'accountability'],
  },
];
