import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { CALL_CATEGORIES, CallRequest } from '@/types/callTypes';

interface InterpreterCallCardProps {
  request: CallRequest;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}

function getUrgencyColor(urgency: CallRequest['urgency']): string {
  if (urgency === 'emergency') return '#DC2626';
  if (urgency === 'high') return '#F59E0B';
  return '#008A44';
}

function formatWait(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  return `${Math.floor(diff / 60)}m ago`;
}

export function InterpreterCallCard({ request, onAccept, onDecline }: InterpreterCallCardProps) {
  const colors = useColors();
  const cat = CALL_CATEGORIES.find((c) => c.id === request.category);
  const urgencyColor = getUrgencyColor(request.urgency);

  const handleAccept = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onAccept(request.id);
  };

  const handleDecline = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    onDecline(request.id);
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor:
            request.urgency === 'emergency' ? urgencyColor : colors.border,
          borderWidth: request.urgency === 'emergency' ? 1.5 : 1,
        },
      ]}
    >
      {/* Top row: category + wait time */}
      <View style={styles.topRow}>
        <View
          style={[
            styles.catBadge,
            { backgroundColor: (cat?.color ?? '#888') + '33' },
          ]}
        >
          <Text style={styles.catEmoji}>{cat?.icon ?? '📞'}</Text>
          <Text style={[styles.catLabel, { color: cat?.color ?? '#888' }]}>
            {cat?.label ?? request.category}
          </Text>
        </View>
        <View style={styles.rightMeta}>
          {request.urgency !== 'normal' && (
            <View
              style={[
                styles.urgencyPill,
                { backgroundColor: urgencyColor + '22', borderColor: urgencyColor },
              ]}
            >
              <Text style={[styles.urgencyText, { color: urgencyColor }]}>
                {request.urgency.toUpperCase()}
              </Text>
            </View>
          )}
          <Text style={[styles.waitText, { color: colors.textMuted }]}>
            {formatWait(request.requestedAt)}
          </Text>
        </View>
      </View>

      {/* Patient info */}
      <Text style={[styles.patientName, { color: colors.text }]}>
        {request.patientName}
      </Text>
      <Text style={[styles.patientRole, { color: colors.textMuted }]}>
        {request.patientRole}
      </Text>

      {/* Warm-Up Flash Brief */}
      <View style={[styles.warmup, { backgroundColor: colors.primary + '11', borderColor: colors.primary + '44' }]}>
        <View style={styles.warmupHeader}>
          <Feather name="zap" size={13} color={colors.primary} />
          <Text style={[styles.warmupTitle, { color: colors.primary }]}>
            Warm-Up Brief
          </Text>
        </View>

        {request.notes ? (
          <Text style={[styles.warmupNotes, { color: colors.text }]} numberOfLines={2}>
            {request.notes}
          </Text>
        ) : null}

        {request.vocabulary.length > 0 && (
          <View style={styles.vocabRow}>
            {request.vocabulary.map((word) => (
              <View
                key={word}
                style={[styles.vocabChip, { backgroundColor: colors.primary + '22', borderColor: colors.primary + '44' }]}
              >
                <Text style={[styles.vocabText, { color: colors.primary }]}>
                  {word}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Action buttons */}
      <View style={styles.actions}>
        <Pressable
          onPress={handleDecline}
          style={({ pressed }) => [
            styles.declineBtn,
            {
              backgroundColor: '#E63946' + '22',
              borderColor: '#E63946',
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Feather name="x" size={18} color="#E63946" />
          <Text style={[styles.declineBtnText, { color: '#E63946' }]}>
            Decline
          </Text>
        </Pressable>

        <Pressable
          onPress={handleAccept}
          style={({ pressed }) => [
            styles.acceptBtn,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.85 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          <Feather name="phone-call" size={18} color="#FFFFFF" />
          <Text style={styles.acceptBtnText}>Accept</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  catBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  catEmoji: { fontSize: 13 },
  catLabel: { fontSize: 12, fontWeight: '700' },
  rightMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  urgencyPill: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  urgencyText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  waitText: { fontSize: 11 },
  patientName: { fontSize: 16, fontWeight: '800', letterSpacing: -0.2 },
  patientRole: { fontSize: 12, fontWeight: '500', marginTop: -6 },
  warmup: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  warmupHeader: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  warmupTitle: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  warmupNotes: { fontSize: 13, lineHeight: 18 },
  vocabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  vocabChip: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  vocabText: { fontSize: 11, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  declineBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 12,
  },
  declineBtnText: { fontSize: 14, fontWeight: '700' },
  acceptBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 12,
  },
  acceptBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
