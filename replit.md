# TangIKO React Native

A live streaming mobile app built with Expo (React Native). Users can discover live rooms by category, watch streams with real-time chat, and go live themselves. Built around the locked TangIKO brand palette on a dark theme.

## Run & Operate

- `pnpm --filter @workspace/tang-iko-mobile run dev` — run the Expo dev server (QR code in console)
- `pnpm --filter @workspace/api-server run dev` — run the API server (port varies)
- `pnpm run typecheck` — full typecheck across all packages

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- **Mobile**: Expo SDK 54, Expo Router (file-based), React Native 0.81
- **State**: React Query (server), AsyncStorage (local), React Context (shared)
- **UI**: @expo/vector-icons (Feather), expo-haptics, expo-blur, NativeTabs (iOS 26 liquid glass)
- **Live media**: Architecture ready for @livekit/react-native — requires a native dev build (not Expo Go compatible)
- API: Express 5
- DB: PostgreSQL + Drizzle ORM (not yet used by mobile; AsyncStorage only)
- Codegen: Orval (from OpenAPI spec)

## Where Things Live

```
artifacts/tang-iko-mobile/
  app/
    _layout.tsx                 # Root layout — providers: Auth, QueryClient, SafeArea, ErrorBoundary
    (tabs)/
      _layout.tsx               # Tab bar (NativeTabs iOS 26 / classic BlurView fallback)
      index.tsx                 # Discover screen — live rooms grid
      golive.tsx                # Go Live screen — stream setup
      profile.tsx               # Profile + onboarding
    room/[id].tsx               # Live room — video area + live chat
  components/
    RoomCard.tsx                # Live room card with thumbnail, LIVE badge, host, tags
    LiveBadge.tsx               # "LIVE" + viewer count badge
    CategoryChip.tsx            # Category filter pill
  context/
    AuthContext.tsx             # User session (AsyncStorage backed)
  data/
    mockRooms.ts                # Mock live room data for Discover screen
  constants/colors.ts           # TangIKO locked brand palette
  types/index.ts                # TypeScript types: Room, User, Category, ChatMessage
lib/api-spec/openapi.yaml       # OpenAPI contract (expand when adding backend endpoints)
```

## Brand Palette (Locked)

| Token | Hex |
|-------|-----|
| brandGreen | `#008A44` |
| brandOrange | `#F36F21` |
| bgDark | `#0F172A` |
| surfaceDark | `#1E293B` |
| textWhite | `#FFFFFF` |
| textMuted | `#94A3B8` |

## Architecture Decisions

- **Dark-only app**: Both `light` and `dark` keys in `constants/colors.ts` use the TangIKO dark palette, ensuring brand consistency regardless of device setting.
- **LiveKit stubbed for Expo Go**: `@livekit/react-native` requires native modules — incompatible with Expo Go. The Go Live screen is fully built but shows a prompt to use a dev build for actual WebRTC. Install `@livekit/react-native @livekit/react-native-webrtc` only when building a custom native client.
- **AsyncStorage for auth**: No backend auth yet. User profile is persisted locally via `context/AuthContext.tsx`. Swap `signIn` for a real JWT flow when a backend auth endpoint is ready.
- **NativeTabs + BlurView**: Uses `isLiquidGlassAvailable()` to choose iOS 26 NativeTabs or classic BlurView-backed tabs on older iOS/Android.

## User Preferences

_Populate as you build._

## Gotchas

- Never run `npx expo start` directly — always use the `WorkflowsRestart` tool with `artifacts/tang-iko-mobile: expo`.
- LiveKit packages crash Expo Go — keep them out of package.json until a native build is set up.
- `pnpm --filter @workspace/tang-iko-mobile run typecheck` to verify types without needing `PORT`/`BASE_PATH`.
- Any new backend endpoints: update `lib/api-spec/openapi.yaml` → run `pnpm --filter @workspace/api-spec run codegen` → use generated hooks.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
- See the `expo` skill for Expo-specific patterns and pitfalls.
