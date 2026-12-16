import React from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  TouchableWithoutFeedback,
  ScrollView,
  Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useOrg } from '../context/OrgContext';
import { triggerLightHaptic } from '../lib/biometrics';
import { resolveBackendAssetUrl } from '../lib/api';
import ScaleButton from './ScaleButton';

type OrgBottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  organizations: any[];
  activeOrgId: string | null;
  onSelectOrg: (orgId: string) => void;
};

function OrgBottomSheet({
  visible,
  onClose,
  organizations,
  activeOrgId,
  onSelectOrg,
}: OrgBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { colors, isDark } = useTheme();
  const { refreshUser } = useAuth();
  const { refreshOrgs } = useOrg();

  const wasVisibleRef = React.useRef(false);

  // Auto-refresh organizations list once on the false -> true transition of visible (C-12)
  React.useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      refreshOrgs();
      if (refreshUser) refreshUser();
    }
    wasVisibleRef.current = visible;
  }, [visible, refreshOrgs, refreshUser]);

  if (!visible) return null;

  return (
    <Modal
      transparent
      visible={visible}
      animationType="fade"
      statusBarTranslucent={true}
      onRequestClose={onClose}
    >
      <TouchableWithoutFeedback onPress={onClose}>
        <View 
          style={{ backgroundColor: colors.modalBackdrop }}
          className="flex-1 justify-end"
        >
          <TouchableWithoutFeedback>
            <View
              style={{
                backgroundColor: colors.card,
                borderTopColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 20) + 16,
                maxHeight: '80%',
              }}
              className="rounded-t-[32px] border-t px-6 pt-4 shadow-2xl"
            >
              {/* Top Drag Indicator Pill */}
              <View className="items-center mb-4">
                <View 
                  style={{ backgroundColor: colors.borderStrong }}
                  className="w-12 h-1.5 rounded-full"
                />
              </View>

              {/* Header */}
              <View className="flex-row justify-between items-center mb-6">
                <View>
                  <Text style={{ color: colors.textPrimary }} className="text-xl font-extrabold">Switch Organization</Text>
                  <Text style={{ color: colors.textSecondary }} className="text-xs mt-0.5">
                    Select a workspace or DAO treasury to manage
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={onClose}
                  style={{ backgroundColor: colors.cardGlass, borderColor: colors.border }}
                  className="w-8 h-8 rounded-full items-center justify-center border"
                >
                  <Ionicons name="close" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              {/* Organization List */}
              <ScrollView showsVerticalScrollIndicator={false}>
                {organizations.map((org) => {
                  const isActive = org._id === activeOrgId;

                  return (
                    <TouchableOpacity
                      key={org._id}
                      activeOpacity={0.7}
                      onPress={() => {
                        triggerLightHaptic();
                        onSelectOrg(org._id);
                        onClose();
                      }}
                      style={{
                        backgroundColor: isActive ? colors.anchorDark : colors.surface,
                        borderColor: isActive ? colors.anchorDark : colors.border,
                      }}
                      className="flex-row items-center p-4 rounded-2xl mb-3 border shadow-sm"
                    >
                      {/* Org Avatar */}
                      <View
                        style={{
                          backgroundColor: isActive ? colors.anchorDarkMuted : colors.card,
                          borderColor: isActive ? 'rgba(158, 252, 101, 0.35)' : colors.border,
                        }}
                        className="w-12 h-12 rounded-2xl items-center justify-center mr-4 border overflow-hidden"
                      >
                        {resolveBackendAssetUrl(org.logoUrl) ? (
                          <Image
                            source={{ uri: resolveBackendAssetUrl(org.logoUrl)! }}
                            style={{ width: '100%', height: '100%' }}
                            resizeMode="cover"
                          />
                        ) : (
                          <Ionicons
                            name="business"
                            size={22}
                            color={isActive ? colors.accentLime : colors.textMuted}
                          />
                        )}
                      </View>

                      {/* Org Details */}
                      <View className="flex-1 mr-2">
                        <View className="flex-row items-center gap-2">
                          <Text
                            style={{ color: isActive ? '#ffffff' : colors.textPrimary }}
                            className="font-bold text-base"
                            numberOfLines={1}
                          >
                            {org.name}
                          </Text>
                          {org.isDao && (
                            <View 
                              style={{
                                backgroundColor: isActive ? 'rgba(158, 252, 101, 0.16)' : colors.anchorDark,
                                borderColor: isActive ? 'rgba(158, 252, 101, 0.35)' : colors.anchorDark,
                              }}
                              className="px-2 py-0.5 rounded-full border"
                            >
                              <Text style={{ color: colors.accentLime }} className="text-[9px] font-extrabold uppercase">
                                DAO
                              </Text>
                            </View>
                          )}
                        </View>

                        <Text
                          style={{ color: isActive ? 'rgba(255,255,255,0.65)' : colors.textMuted }}
                          className="text-xs font-mono mt-0.5"
                          numberOfLines={1}
                        >
                          {org.vaultAddress || org.contractAddress
                            ? `${(org.vaultAddress || org.contractAddress).slice(0, 8)}...${(
                                org.vaultAddress || org.contractAddress
                              ).slice(-6)}`
                            : 'Treasury Vault'}
                        </Text>
                      </View>

                      {/* Active Indicator */}
                      <Ionicons
                        name={isActive ? 'checkmark-circle' : 'chevron-forward'}
                        size={22}
                        color={isActive ? colors.accentLime : colors.textMuted}
                      />
                    </TouchableOpacity>
                  );
                })}

                {/* Create New Organization Button -> Navigates to CreateOrganization Screen */}
                <ScaleButton
                  onPress={() => {
                    triggerLightHaptic();
                    onClose();
                    navigation.navigate('CreateOrganization');
                  }}
                  style={{
                    backgroundColor: colors.primary,
                    borderRadius: 999,
                    paddingVertical: 14,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginTop: 6,
                    marginBottom: 16,
                    gap: 8,
                  }}
                >
                  <Ionicons name="add-circle-outline" size={20} color={colors.textInverse} />
                  <Text style={{ color: colors.textInverse, fontWeight: '800', fontSize: 14 }}>
                    Create New Organization
                  </Text>
                </ScaleButton>
              </ScrollView>
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
}

export default React.memo(OrgBottomSheet);
