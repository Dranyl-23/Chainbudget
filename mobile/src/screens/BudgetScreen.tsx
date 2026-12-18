/**
 * BudgetScreen.tsx — FP-2
 * Full budget category management: view utilization, add categories, edit, and delete.
 */
import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
  RefreshControl,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useOrg } from '../context/OrgContext';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import { triggerSuccessHaptic, triggerErrorHaptic, triggerLightHaptic } from '../lib/biometrics';
import { getCachedBudgets, setCachedBudgets } from '../lib/cache';

const PRESET_COLORS = [
  '#9efc65', '#122020', '#ffbcfc', '#fde589',
  '#15803d', '#f8c74a', '#0f766e', '#ef4444',
];

export default function BudgetScreen() {
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { activeOrgId } = useOrg();
  const { showToast } = useToast();
  const { colors, isDark } = useTheme();

  const orgId: string = route.params?.orgId || activeOrgId;

  const [budgets, setBudgets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Form state
  const [catName, setCatName] = useState('');
  const [catAmount, setCatAmount] = useState('');
  const [catColor, setCatColor] = useState(PRESET_COLORS[0]);

  // Get user role in this org
  const myMembership = user?.memberships?.find(
    (m: any) => (m.organization?._id || m.organization) === orgId
  );
  const roleLevel = myMembership?.roleLevel || 4;
  const canManage = roleLevel <= 2 || (user as any)?.isSuperAdmin;

  // Android BackHandler for modal
  useEffect(() => {
    const onBackPress = () => {
      if (modalVisible) {
        setModalVisible(false);
        return true;
      }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => sub.remove();
  }, [modalVisible]);

  useEffect(() => {
    let cancelled = false;
    if (orgId) {
      getCachedBudgets(orgId)
        .then((cached) => {
          if (!cancelled && cached && cached.length > 0) {
            setBudgets(cached);
            setLoading(false);
          }
        })
        .catch(() => {});
      fetchBudgets();
    } else {
      setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const fetchBudgets = async () => {
    try {
      const res = await api.get(`/budget?orgId=${orgId}`);
      const data = res.data || [];
      setBudgets(data);
      if (orgId) setCachedBudgets(orgId, data).catch(() => {});
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = () => {
    setRefreshing(true);
    fetchBudgets().then(() => setRefreshing(false));
  };

  const totalAllocated = budgets.reduce(
    (s: number, b: any) => s + (b.allocated ?? b.allocatedAmount ?? 0),
    0
  );
  const totalSpent = budgets.reduce(
    (s: number, b: any) => s + (b.spent ?? b.spentAmount ?? 0),
    0
  );
  const totalRemaining = totalAllocated - totalSpent;

  const openCreateModal = () => {
    setIsEditing(false);
    setEditingId(null);
    setCatName('');
    setCatAmount('');
    setCatColor(PRESET_COLORS[0]);
    setModalVisible(true);
  };

  const openEditModal = (budget: any) => {
    if (!canManage) return;
    setIsEditing(true);
    setEditingId(budget._id);
    setCatName(budget.name || '');
    setCatAmount((budget.allocated ?? budget.allocatedAmount ?? 0).toString());
    setCatColor(budget.color || PRESET_COLORS[0]);
    setModalVisible(true);
  };

  const handleSave = async () => {
    if (!catName.trim() || !catAmount) {
      showToast('Please enter a category name and amount.', 'warning');
      return;
    }
    const allocatedNum = Number(catAmount);
    if (isNaN(allocatedNum) || allocatedNum <= 0) {
      showToast('Please enter a valid positive number.', 'warning');
      return;
    }

    setSubmitting(true);
    try {
      if (isEditing && editingId) {
        await api.put(`/budget/${editingId}`, {
          name: catName.trim(),
          allocated: allocatedNum,
          allocatedAmount: allocatedNum,
          color: catColor,
        });
        showToast('Category updated successfully!', 'success');
      } else {
        await api.post('/budget', {
          organizationId: orgId,
          name: catName.trim(),
          allocated: allocatedNum,
          allocatedAmount: allocatedNum,
          color: catColor,
        });
        showToast('Category created successfully!', 'success');
      }
      setModalVisible(false);
      setCatName('');
      setCatAmount('');
      fetchBudgets();
    } catch (err: any) {
      showToast(err.response?.data?.error || 'Failed to save category.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (budget: any) => {
    if (!canManage) return;
    Alert.alert(
      'Delete Category',
      `Are you sure you want to delete "${budget.name}"? Past transactions categorized under it will remain.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.delete(`/budget/${budget._id}`);
              showToast('Category deleted successfully', 'info');
              setModalVisible(false);
              fetchBudgets();
            } catch (err: any) {
              showToast(err.response?.data?.error || 'Failed to delete category.', 'error');
            }
          },
        },
      ]
    );
  };


  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {/* Summary Anchor Card */}
        <View
          style={{
            backgroundColor: colors.anchorDark,
            borderColor: 'rgba(158, 252, 101, 0.22)',
            borderWidth: 1,
            borderRadius: 26,
            padding: 16,
            marginBottom: 20,
            flexDirection: 'row',
            gap: 8,
          }}
        >
          {[
            { label: 'Allocated', value: totalAllocated, color: '#ffffff' },
            { label: 'Spent', value: totalSpent, color: '#ffbcfc' },
            { label: 'Remaining', value: totalRemaining, color: colors.accentLime },
          ].map(({ label, value, color }) => (
            <View
              key={label}
              style={{
                flex: 1,
                backgroundColor: colors.anchorDarkMuted,
                borderColor: 'rgba(255, 255, 255, 0.08)',
                borderWidth: 1,
                borderRadius: 18,
                padding: 12,
              }}
            >
              <Text
                style={{
                  color: '#b7bcbc',
                  fontSize: 10,
                  fontWeight: '700',
                  marginBottom: 4,
                  textTransform: 'uppercase',
                }}
              >
                {label}
              </Text>
              <Text style={{ color, fontWeight: '900', fontSize: 14 }} numberOfLines={1}>
                ₱{value.toLocaleString()}
              </Text>
            </View>
          ))}
        </View>

        {/* Category List */}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 18 }}>
            Categories
          </Text>
          {canManage && budgets.length > 0 && (
            <Text style={{ color: colors.textMuted, fontSize: 11 }}>
              Tap a category to edit
            </Text>
          )}
        </View>

        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 32 }} />
        ) : budgets.length === 0 ? (
          <View style={{ alignItems: 'center', paddingVertical: 48 }}>
            <Ionicons name="wallet-outline" size={48} color={colors.textMuted} />
            <Text style={{ color: colors.textSecondary, marginTop: 12, fontWeight: '600' }}>
              No categories yet
            </Text>
            {canManage && (
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                Tap + to add a budget category
              </Text>
            )}
          </View>
        ) : (
          budgets.map((b: any) => {
            const allocated = b.allocated ?? b.allocatedAmount ?? 0;
            const spent = b.spent ?? b.spentAmount ?? 0;
            const pct = allocated > 0 ? Math.round((spent / allocated) * 100) : 0;
            const isOver = pct >= 100;
            const isHigh = pct >= 85;
            const barColor = isOver
              ? colors.error
              : isHigh
              ? colors.warning || '#F59E0B'
              : b.color || colors.primary;

            return (
              <TouchableOpacity
                key={b._id}
                activeOpacity={canManage ? 0.7 : 1}
                onPress={() => canManage && openEditModal(b)}
                style={{
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 20,
                  padding: 16,
                  marginBottom: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 10,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <View
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 6,
                        backgroundColor: b.color || colors.primary,
                        marginRight: 8,
                      }}
                    />
                    <Text
                      style={{ color: colors.textPrimary, fontWeight: '700', flex: 1 }}
                      numberOfLines={1}
                    >
                      {b.name}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {(isOver || isHigh) && (
                      <View
                        style={{
                          backgroundColor: isOver ? colors.errorBg : colors.warningBg,
                          borderColor: isOver ? colors.errorBorder : colors.warningBorder,
                          borderWidth: 1,
                          borderRadius: 999,
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                        }}
                      >
                        <Text
                          style={{
                            color: isOver ? colors.error : colors.warning,
                            fontSize: 9,
                            fontWeight: '800',
                          }}
                        >
                          {isOver ? 'OVER BUDGET' : 'HIGH USAGE'}
                        </Text>
                      </View>
                    )}
                    {canManage && (
                      <Ionicons name="pencil-outline" size={16} color={colors.textMuted} />
                    )}
                  </View>
                </View>

                <View
                  style={{
                    height: 8,
                    backgroundColor: colors.cardGlass,
                    borderRadius: 4,
                    overflow: 'hidden',
                    marginBottom: 8,
                  }}
                >
                  <View
                    style={{
                      width: `${Math.min(pct, 100)}%`,
                      height: '100%',
                      backgroundColor: barColor,
                      borderRadius: 4,
                    }}
                  />
                </View>

                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                    ₱{spent.toLocaleString()} of ₱{allocated.toLocaleString()}
                  </Text>
                  <Text style={{ color: barColor, fontSize: 11, fontWeight: '700' }}>
                    {pct}%
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>

      {/* FAB — Level 1 & 2 only (Overtake Signature) */}
      {canManage && (
        <TouchableOpacity
          onPress={openCreateModal}
          activeOpacity={0.85}
          style={{
            position: 'absolute',
            bottom: 24,
            right: 24,
            width: 58,
            height: 58,
            borderRadius: 29,
            backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
            justifyContent: 'center',
            alignItems: 'center',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.25,
            shadowRadius: 8,
            elevation: 6,
          }}
        >
          <Ionicons name="add" size={30} color={isDark ? '#0b0b0c' : colors.accentLime} />
        </TouchableOpacity>
      )}

      {/* Create / Edit Category Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={{ flex: 1, backgroundColor: colors.modalBackdrop, justifyContent: 'flex-end' }}
        >
          <View
            style={{
              backgroundColor: colors.card,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              borderTopWidth: 1,
              borderColor: colors.border,
              maxHeight: '90%',
            }}
          >
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 24, paddingBottom: 32 }}
            >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 20,
              }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 20, fontWeight: '900' }}>
                {isEditing ? 'Edit Category' : 'Add Budget Category'}
              </Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={{ color: colors.textSecondary, marginBottom: 6, fontWeight: '700', fontSize: 12 }}>
              Category Name
            </Text>
            <TextInput
              style={{
                backgroundColor: colors.inputBackground,
                color: colors.textPrimary,
                borderColor: colors.inputBorder,
                borderWidth: 1,
                borderRadius: 14,
                padding: 13,
                marginBottom: 16,
              }}
              placeholder="e.g. Events, Supplies, Transport"
              placeholderTextColor={colors.inputPlaceholder}
              value={catName}
              onChangeText={setCatName}
            />

            <Text style={{ color: colors.textSecondary, marginBottom: 6, fontWeight: '700', fontSize: 12 }}>
              Allocated Amount (PHP)
            </Text>
            <TextInput
              style={{
                backgroundColor: colors.inputBackground,
                color: colors.textPrimary,
                borderColor: colors.inputBorder,
                borderWidth: 1,
                borderRadius: 14,
                padding: 13,
                marginBottom: 16,
              }}
              placeholder="e.g. 25000"
              placeholderTextColor={colors.inputPlaceholder}
              keyboardType="numeric"
              value={catAmount}
              onChangeText={setCatAmount}
            />

            <Text style={{ color: colors.textSecondary, marginBottom: 10, fontWeight: '700', fontSize: 12 }}>
              Color
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 24 }}>
              {PRESET_COLORS.map((c) => (
                <TouchableOpacity
                  key={c}
                  onPress={() => setCatColor(c)}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    backgroundColor: c,
                    borderWidth: catColor === c ? 3 : 1,
                    borderColor: catColor === c ? colors.textPrimary : colors.border,
                  }}
                />
              ))}
            </View>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              {isEditing && (
                <TouchableOpacity
                  onPress={() => handleDelete({ _id: editingId, name: catName })}
                  style={{
                    backgroundColor: colors.errorBg,
                    borderColor: colors.errorBorder,
                    borderWidth: 1,
                    padding: 16,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                    flex: 1,
                  }}
                >
                  <Text style={{ color: colors.error, fontWeight: '800', fontSize: 15 }}>
                    Delete
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={handleSave}
                disabled={submitting}
                activeOpacity={0.85}
                style={{
                  flex: isEditing ? 2 : 1,
                  backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
                  padding: 16,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {submitting ? (
                  <ActivityIndicator color={isDark ? '#0b0b0c' : colors.accentLime} />
                ) : (
                  <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime, fontWeight: '800', fontSize: 16 }}>
                    {isEditing ? 'Save Changes' : 'Create Category'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

