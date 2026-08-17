---
name: TangIKO accessibility patterns
description: Accessibility conventions established during FIX-024 audit — live regions, modal sheets, loading states, composite labels.
---

## Rules established in FIX-024

### Live regions
- `accessibilityLiveRegion="polite"` on status Text that changes in-place (search status, connection badge).
- LiveCaptionsOverlay: `accessibilityLiveRegion={caption.final ? 'polite' : 'none'}` on inner View — prevents TalkBack from announcing every partial STT fragment.

### Modal bottom sheets
- Add `accessibilityViewIsModal` to the inner content View (not the scrim Pressable) of every bottom-sheet overlay to block TalkBack navigation behind it on Android.

### Loading spinners
- Always pair `<ActivityIndicator>` with a sibling `<Text>` label ("Loading …"). RN/TalkBack reads the text; `accessibilityLabel` on the spinner itself does not work reliably.

### Composite row labels
- History rows: build a single `accessibilityLabel` string covering name + direction + callType + status + date + duration + transcript flag. Reduces swipe count from ~8 to 1 per row.

### Selection state
- Use `accessibilityState={{ selected }}` (not `checked`) for tab-style filter chips.

### Decorative elements
- Mark decorative icon Views with `accessible={false}` + `importantForAccessibility="no-hide-descendants"`.

**Why:** TalkBack on Android and VoiceOver on iOS require explicit labels and roles on all interactive elements; RN does not inherit HTML semantics.
