/**
 * app/transcript/[callId].tsx
 *
 * FIX-012 — Transcript viewer screen.
 *
 * Shows the saved transcript for a given call: date, call type, and
 * chronologically-ordered segments with speaker attribution.
 *
 * The delete action prompts for confirmation before permanently removing the
 * transcript (§16). Only the creator can delete (enforced server-side); any
 * call participant can view.
 */

import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Feather from "@expo/vector-icons/Feather";
import { useColors } from "@/hooks/useColors";
import {
  getTranscript,
  deleteTranscript,
  type TranscriptWithSegments,
} from "@/services/transcriptApi";

export default function TranscriptViewerScreen() {
  const { callId } = useLocalSearchParams<{ callId: string }>();
  const router     = useRouter();
  const insets     = useSafeAreaInsets();
  const colors     = useColors();

  const [data,     setData]     = useState<TranscriptWithSegments | null>(null);
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!callId) { setLoading(false); return; }
    setLoading(true);
    setError(null);
    getTranscript(callId)
      .then(setData)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : "Failed to load transcript")
      )
      .finally(() => setLoading(false));
  }, [callId]);

  const handleDelete = () => {
    Alert.alert(
      "Delete this transcript permanently?",
      "This cannot be undone. All saved text will be removed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            if (!data) return;
            setDeleting(true);
            try {
              await deleteTranscript(data.transcript.id);
              router.back();
            } catch (e: unknown) {
              Alert.alert(
                "Delete failed",
                e instanceof Error ? e.message : "Please try again."
              );
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  };

  const callDate = data?.transcript.savedAt
    ? new Date(data.transcript.savedAt).toLocaleDateString(undefined, {
        weekday: "short",
        year:    "numeric",
        month:   "short",
        day:     "numeric",
      })
    : "";

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {/* ── Header ── */}
      <View
        style={[
          styles.header,
          {
            paddingTop:      insets.top + 8,
            backgroundColor: colors.surface,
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
          Transcript
        </Text>
        {data && (
          <Pressable
            onPress={handleDelete}
            style={styles.deleteBtn}
            disabled={deleting}
            accessibilityLabel="Delete transcript"
            accessibilityHint="Permanently delete this saved transcript"
          >
            {deleting ? (
              <ActivityIndicator size="small" color={colors.destructive} />
            ) : (
              <Feather name="trash-2" size={20} color={colors.destructive} />
            )}
          </Pressable>
        )}
      </View>

      {/* ── Content ── */}
      {loading ? (
        <View style={styles.centre}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.centreText, { color: colors.textMuted }]}>Loading transcript…</Text>
        </View>
      ) : error ? (
        <View style={styles.centre}>
          <Feather name="alert-circle" size={40} color={colors.textMuted} />
          <Text style={[styles.centreText, { color: colors.textMuted }]}>
            {error}
          </Text>
        </View>
      ) : !data || data.segments.length === 0 ? (
        <View style={styles.centre}>
          <Feather name="file-text" size={40} color={colors.textMuted} />
          <Text style={[styles.centreText, { color: colors.textMuted }]}>
            No transcript is available for this call.
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
        >
          {/* Meta card */}
          <View
            style={[
              styles.metaCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.metaDate, { color: colors.text }]}>
              {callDate}
            </Text>
            {data.transcript.callType ? (
              <Text style={[styles.metaType, { color: colors.textMuted }]}>
                {data.transcript.callType.replace(/_/g, " ")} call
              </Text>
            ) : null}
          </View>

          {/* Segments — grouped by speaker */}
          <View style={styles.segments}>
            {data.segments.map((seg, i) => {
              const prevSpeaker =
                i > 0 ? data.segments[i - 1]!.speakerName : null;
              const showSpeaker = seg.speakerName !== prevSpeaker;
              return (
                <View
                  key={seg.id}
                  style={[styles.segBlock, showSpeaker && styles.segNewSpeaker]}
                >
                  {showSpeaker && (
                    <Text style={[styles.speakerName, { color: colors.primary }]}>
                      {seg.speakerName}
                    </Text>
                  )}
                  <Text style={[styles.segText, { color: colors.text }]}>
                    {seg.text}
                  </Text>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root:         { flex: 1 },
  header: {
    flexDirection:     "row",
    alignItems:        "center",
    paddingHorizontal: 16,
    paddingBottom:     12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn:     { padding: 8, marginRight: 8 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: "700" },
  deleteBtn:   { padding: 8 },
  centre: {
    flex:            1,
    alignItems:      "center",
    justifyContent:  "center",
    gap:             12,
    padding:         32,
  },
  centreText: { fontSize: 15, textAlign: "center", lineHeight: 22 },
  scroll:     { padding: 16, paddingBottom: 48 },
  metaCard: {
    borderRadius:  12,
    padding:       16,
    borderWidth:   StyleSheet.hairlineWidth,
    marginBottom:  16,
  },
  metaDate:    { fontSize: 16, fontWeight: "700" },
  metaType: {
    fontSize:       13,
    marginTop:      2,
    textTransform:  "capitalize",
  },
  segments:    { gap: 2 },
  segBlock:    { paddingVertical: 2 },
  segNewSpeaker: { marginTop: 16 },
  speakerName: {
    fontSize:    13,
    fontWeight:  "700",
    marginBottom: 3,
  },
  segText: {
    fontSize:   15,
    lineHeight: 22,
  },
});
