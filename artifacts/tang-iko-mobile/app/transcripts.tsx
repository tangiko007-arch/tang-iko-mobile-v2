/**
 * app/transcripts.tsx
 *
 * FIX-012 — Saved Transcripts list screen.
 *
 * Shows all transcripts the authenticated user has saved or can access.
 * Tapping a row navigates to the full transcript viewer.
 * Long-press or trash icon triggers a delete confirmation (§16).
 * Empty state shows a helpful message explaining how transcripts are created.
 */

import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import { useColors } from "@/hooks/useColors";
import {
  getTranscripts,
  deleteTranscript,
  type TranscriptListItem,
} from "@/services/transcriptApi";

export default function TranscriptsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useColors();

  const [items,      setItems]      = useState<TranscriptListItem[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,      setError]      = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else           setLoading(true);
    setError(null);
    try {
      setItems(await getTranscripts());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load transcripts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Reload every time the screen is focused (e.g. after returning from viewer)
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const confirmDelete = useCallback((item: TranscriptListItem) => {
    Alert.alert(
      "Delete this transcript permanently?",
      "This cannot be undone. All saved text will be removed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteTranscript(item.id);
              setItems((prev) => prev.filter((t) => t.id !== item.id));
            } catch (e: unknown) {
              Alert.alert(
                "Delete failed",
                e instanceof Error ? e.message : "Please try again."
              );
            }
          },
        },
      ]
    );
  }, []);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* ── Header ── */}
      <View
        style={[
          styles.header,
          {
            paddingTop:        insets.top + 8,
            backgroundColor:   colors.surface,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <Pressable
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityLabel="Go back"
          accessibilityRole="button"
          hitSlop={8}
        >
          <Feather name="arrow-left" size={22} color={colors.text} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.text }]}>
          Saved Transcripts
        </Text>
        <View style={{ width: 38 }} />
      </View>

      {/* ── Body ── */}
      {loading ? (
        <View style={styles.centre}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.centreText, { color: colors.textMuted }]}>Loading transcripts…</Text>
        </View>
      ) : error ? (
        <View style={styles.centre}>
          <Feather name="alert-circle" size={36} color={colors.textMuted} />
          <Text style={[styles.centreText, { color: colors.textMuted }]}>
            {error}
          </Text>
          <Pressable
            onPress={() => load()}
            style={[styles.retryBtn, { borderColor: colors.border }]}
            accessibilityRole="button"
            accessibilityLabel="Retry loading transcripts"
          >
            <Text style={{ color: colors.primary, fontWeight: "600" }}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.centre}>
          <Feather name="file-text" size={44} color={colors.textMuted} />
          <Text style={[styles.centreText, { color: colors.textMuted }]}>
            No saved transcripts yet.
          </Text>
          <Text style={[styles.centreSubText, { color: colors.textMuted }]}>
            After a call with live captions, you can choose to save the
            transcript before leaving.
          </Text>
        </View>
      ) : (
        <ScrollView
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => load(true)}
              tintColor={colors.primary}
            />
          }
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
        >
          {items.map((item) => (
            <Pressable
              key={item.id}
              onPress={() =>
                router.push({
                  pathname: "/transcript/[callId]",
                  params: { callId: item.callId },
                })
              }
              accessibilityRole="button"
              accessibilityLabel={[
                new Date(item.savedAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
                item.callType ? `${item.callType.replace(/_/g, ' ')} call` : null,
                item.participantNames.length > 0 ? `with ${item.participantNames.join(', ')}` : null,
              ].filter(Boolean).join('. ')}
              accessibilityHint="Tap to view transcript"
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: colors.surface,
                  borderColor:     colors.border,
                  opacity:         pressed ? 0.8 : 1,
                },
              ]}
            >
              <View style={styles.cardTop}>
                <View style={styles.cardMeta}>
                  <Text style={[styles.cardDate, { color: colors.text }]}>
                    {new Date(item.savedAt).toLocaleDateString(undefined, {
                      weekday: "short",
                      year:    "numeric",
                      month:   "short",
                      day:     "numeric",
                    })}
                  </Text>
                  {item.callType ? (
                    <Text
                      style={[styles.cardType, { color: colors.textMuted }]}
                    >
                      {item.callType.replace(/_/g, " ")} call
                    </Text>
                  ) : null}
                  {item.participantNames.length > 0 && (
                    <Text
                      style={[
                        styles.cardParticipants,
                        { color: colors.textMuted },
                      ]}
                      numberOfLines={1}
                    >
                      {item.participantNames.join(", ")}
                    </Text>
                  )}
                </View>

                {/* Delete button — stopPropagation so card tap is not also fired */}
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    confirmDelete(item);
                  }}
                  hitSlop={12}
                  style={styles.trashBtn}
                  accessibilityLabel="Delete transcript"
                >
                  <Feather name="trash-2" size={18} color={colors.textMuted} />
                </Pressable>
              </View>

              {item.previewText ? (
                <Text
                  style={[styles.cardPreview, { color: colors.textMuted }]}
                  numberOfLines={2}
                >
                  {item.previewText}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection:     "row",
    alignItems:        "center",
    paddingHorizontal: 16,
    paddingBottom:     12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn:     { padding: 8, marginRight: 8 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: "700" },
  centre: {
    flex:           1,
    alignItems:     "center",
    justifyContent: "center",
    gap:            12,
    padding:        32,
  },
  centreText:    { fontSize: 15, textAlign: "center", lineHeight: 22 },
  centreSubText: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  retryBtn: {
    borderWidth:       1,
    borderRadius:      8,
    paddingHorizontal: 20,
    paddingVertical:   8,
  },
  list: { padding: 16, gap: 12, paddingBottom: 48 },
  card: {
    borderRadius: 14,
    padding:      16,
    borderWidth:  StyleSheet.hairlineWidth,
  },
  cardTop:          { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  cardMeta:         { flex: 1, gap: 3 },
  cardDate:         { fontSize: 15, fontWeight: "600" },
  cardType:         { fontSize: 12, textTransform: "capitalize" },
  cardParticipants: { fontSize: 12 },
  trashBtn:         { padding: 4 },
  cardPreview:      { fontSize: 13, lineHeight: 18, marginTop: 8 },
});
