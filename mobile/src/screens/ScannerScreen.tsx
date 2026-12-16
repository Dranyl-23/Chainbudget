import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, Image, TextInput, ActivityIndicator, Alert, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRoute, useNavigation } from '@react-navigation/native';
import api from '../lib/api';
import { useOrg } from '../context/OrgContext';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { triggerSuccessHaptic, triggerErrorHaptic, triggerLightHaptic } from '../lib/biometrics';

export default function ScannerScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const { activeOrgId, organizations } = useOrg();
  const { showToast } = useToast();

  const currentOrgId = route.params?.orgId || activeOrgId;

  const [image, setImage] = useState<string | null>(null);
  const [imageMeta, setImageMeta] = useState<{ name: string; type: string } | null>(null);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (currentOrgId) {
      fetchCategories(currentOrgId);
    }
  }, [currentOrgId]);

  const fetchCategories = async (orgId: string) => {
    try {
      // L-35: Validate & encode orgId before sending to query string
      if (!/^[0-9a-fA-F]{24}$/.test(orgId.trim())) return;
      const res = await api.get(`/budget`, { params: { orgId: orgId.trim() } });
      const cats = res.data || [];
      setCategories(cats);
      if (cats.length > 0 && !selectedCategory) {
        setSelectedCategory(cats[0].name);
      }
    } catch {
      // Fallback
    }
  };

  const resolveImageMime = (uri: string, mimeType?: string | null): { name: string; type: string } => {
    const rawName = uri.split('/').pop() || 'receipt.jpg';
    const match = /\.(\w+)$/.exec(rawName);
    const ext = match ? match[1].toLowerCase() : 'jpg';
    const normalizedExt = ext === 'jpg' ? 'jpeg' : ext;
    const type =
      mimeType && mimeType.startsWith('image/')
        ? mimeType === 'image/jpg'
          ? 'image/jpeg'
          : mimeType
        : ['jpeg', 'png', 'webp', 'gif'].includes(normalizedExt)
        ? `image/${normalizedExt}`
        : 'image/jpeg';
    return { name: rawName, type };
  };

  const pickImage = async (useCamera: boolean) => {
    await triggerLightHaptic();
    let result;
    if (useCamera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        showToast('Camera permission is required to scan receipts.', 'warning');
        return;
      }
      result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.6,
      });
    } else {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showToast('Photo library permission is required to select receipts.', 'warning');
        return;
      }
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.6,
      });
    }

    if (!result.canceled && result.assets?.[0]?.uri) {
      const asset = result.assets[0];
      const meta = resolveImageMime(asset.uri, asset.mimeType);
      setImage(asset.uri);
      setImageMeta(meta);
      performRealAIScan(asset.uri, meta);
    }
  };

  const performRealAIScan = async (uri: string, meta?: { name: string; type: string }) => {
    setIsScanning(true);
    try {
      const resolved = meta || resolveImageMime(uri);

      const formData = new FormData();
      formData.append('receipt', {
        uri,
        name: resolved.name,
        type: resolved.type,
      } as any);

      const res = await api.post('/ai/scan-receipt', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 30000, // AI multimodal processing can take 15-30s
      });

      const parsedTotal = Number(res.data?.totalAmount);
      if (Number.isFinite(parsedTotal) && parsedTotal > 0) {
        setAmount(String(Math.round(parsedTotal)));
      }
      setDescription(`${res.data.merchant ? res.data.merchant + ' - ' : ''}Receipt`);

      // Backend returns `suggestedCategory` (also accept legacy `category` if present)
      const aiCategory = res.data?.suggestedCategory || res.data?.category;
      if (aiCategory) {
        const matched = categories.find(
          (c) => c.name.toLowerCase() === String(aiCategory).toLowerCase()
        );
        if (matched) {
          setSelectedCategory(matched.name);
        }
      }

      showToast('AI scanned receipt details successfully!', 'success');
    } catch (err: any) {
      console.error("AI Scan Error:", err);
      showToast(err.response?.data?.error || 'Failed to scan receipt. Please enter manually.', 'error');
    } finally {
      setIsScanning(false);
    }
  };

  const submitRequest = async () => {
    const parsedAmount = Number(amount);
    if (!amount || !Number.isInteger(parsedAmount) || parsedAmount < 1) {
      showToast('Please enter a valid whole-number amount (e.g. 500).', 'warning');
      return;
    }
    if (!description.trim()) {
      showToast('Please enter a description for this request.', 'warning');
      return;
    }
    if (!currentOrgId) {
      showToast('No organization selected.', 'warning');
      return;
    }
    if (categories.length > 0 && !selectedCategory) {
      showToast('Please select a budget category.', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      let documentUrl: string | undefined;
      let documentHash: string | undefined;

      // Upload the scanned receipt photo so it is attached and hashed on the transaction (C-15)
      if (image) {
        const meta = imageMeta || resolveImageMime(image);
        const uploadData = new FormData();
        uploadData.append('file', {
          uri: image,
          name: meta.name,
          type: meta.type,
        } as any);
        const uploadRes = await api.post('/upload', uploadData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 30000,
        });
        documentUrl = uploadRes.data?.documentUrl;
        documentHash = uploadRes.data?.documentHash;
      }

      await api.post(`/transactions`, {
        organizationId: currentOrgId,
        type: 'expense',
        amount: parsedAmount,
        description: description.trim(),
        category: selectedCategory || categories[0]?.name || 'General',
        ...(documentUrl ? { documentUrl } : {}),
        ...(documentHash ? { documentHash } : {}),
      });

      await triggerSuccessHaptic();
      showToast('Fund request submitted successfully!', 'success');
      setImage(null);
      setImageMeta(null);
      setAmount('');
      setDescription('');
    } catch (err: any) {
      await triggerErrorHaptic();
      showToast(err.response?.data?.error || err.message || 'Failed to submit request', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };



  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <KeyboardAwareScrollView 
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={{ padding: 16, paddingTop: (insets.top || 0) + 16, paddingBottom: 120 }}
        keyboardShouldPersistTaps="handled"
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={Platform.OS === 'android' ? 110 : 60}
        showsVerticalScrollIndicator={false}
      >
      <View className="mb-6">
        <Text style={{ color: colors.textPrimary }} className="text-2xl font-bold mb-1">Request Funds</Text>
        <Text style={{ color: colors.textSecondary }} className="text-sm">
          Scan a receipt using AI or enter details manually to request reimbursement.
        </Text>
      </View>

      {/* Action Buttons: Camera & Gallery */}
      <View style={{ flexDirection: 'row', gap: 12, marginBottom: 24 }}>
        <TouchableOpacity 
          onPress={() => pickImage(true)}
          activeOpacity={0.8}
          style={{ 
            flex: 1,
            height: 52,
            backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
            borderRadius: 999,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 12,
          }}
        >
          <Ionicons name="camera" size={19} color={isDark ? '#0b0b0c' : colors.accentLime} style={{ marginRight: 8 }} />
          <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime, fontWeight: '800', fontSize: 14, textAlign: 'center' }}>
            Camera
          </Text>
        </TouchableOpacity>
        
        <TouchableOpacity 
          onPress={() => pickImage(false)}
          activeOpacity={0.8}
          style={{ 
            flex: 1,
            height: 52,
            backgroundColor: colors.surface, 
            borderColor: colors.borderStrong,
            borderWidth: 1,
            borderRadius: 999,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 12,
          }}
        >
          <Ionicons name="image" size={19} color={colors.textPrimary} style={{ marginRight: 8 }} />
          <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14, textAlign: 'center' }}>
            Gallery
          </Text>
        </TouchableOpacity>
      </View>

      {image && (
        <View className="mb-6 items-center">
          <Image source={{ uri: image }} className="w-48 h-64 rounded-3xl border" style={{ borderColor: colors.border }} resizeMode="cover" />
          {isScanning && (
            <View 
              style={{ backgroundColor: colors.modalBackdrop }}
              className="absolute inset-0 rounded-3xl items-center justify-center"
            >
              <ActivityIndicator color={colors.accentLime} size="large" />
              <Text style={{ color: colors.accentLime }} className="font-extrabold mt-2">AI Scanning...</Text>
            </View>
          )}
        </View>
      )}

      <View 
        style={{ backgroundColor: colors.surface, borderColor: colors.border }}
        className="p-5 rounded-3xl border mb-8 space-y-4"
      >
        <View className="mb-4">
          <Text style={{ color: colors.textSecondary }} className="text-xs uppercase tracking-widest font-bold mb-2">
            Amount (PHP)
          </Text>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="numeric"
            placeholder="0.00"
            placeholderTextColor={colors.inputPlaceholder}
            style={{ 
              backgroundColor: colors.inputBackground,
              borderColor: colors.inputBorder,
              color: colors.textPrimary,
            }}
            className="border p-4 rounded-2xl text-lg font-bold"
          />
        </View>

        <View className="mb-4">
          <Text style={{ color: colors.textSecondary }} className="text-xs uppercase tracking-widest font-bold mb-2">
            Description
          </Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="What is this for?"
            placeholderTextColor={colors.inputPlaceholder}
            style={{ 
              backgroundColor: colors.inputBackground,
              borderColor: colors.inputBorder,
              color: colors.textPrimary,
            }}
            className="border p-4 rounded-2xl"
            multiline
          />
        </View>

        <View>
          <Text style={{ color: colors.textSecondary }} className="text-xs uppercase tracking-widest font-bold mb-2">
            Budget Category
          </Text>
          {categories.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row py-1">
              {categories.map((cat) => {
                const isSelected = selectedCategory === cat.name;
                return (
                  <TouchableOpacity
                    key={cat._id}
                    onPress={() => {
                      triggerLightHaptic();
                      setSelectedCategory(cat.name);
                    }}
                    style={{
                      backgroundColor: isSelected ? colors.primary : colors.card,
                      borderColor: isSelected ? colors.primary : colors.border,
                      borderWidth: 1,
                      borderRadius: 999,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      marginRight: 8,
                      flexDirection: 'row',
                      alignItems: 'center',
                    }}
                  >
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: isSelected ? colors.accentLime : (cat.color || colors.primary),
                        marginRight: 6,
                      }}
                    />
                    <Text
                      style={{
                        color: isSelected ? colors.textInverse : colors.textSecondary,
                        fontWeight: isSelected ? '800' : '600',
                        fontSize: 13,
                      }}
                    >
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : (
            <TextInput
              value={selectedCategory}
              onChangeText={setSelectedCategory}
              placeholder="e.g. Operations, Supplies, Travel"
              placeholderTextColor={colors.inputPlaceholder}
              style={{
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
                color: colors.textPrimary,
              }}
              className="border p-4 rounded-2xl"
            />
          )}
        </View>
      </View>

      <TouchableOpacity 
        onPress={submitRequest}
        disabled={isSubmitting || isScanning}
        activeOpacity={0.85}
        style={{
          backgroundColor: isSubmitting || isScanning
            ? colors.borderStrong
            : isDark
              ? colors.accentLime
              : colors.anchorDark,
          borderRadius: 999,
        }}
        className="w-full py-4 items-center justify-center mb-10"
      >
        {isSubmitting ? (
          <ActivityIndicator color={isDark ? '#0b0b0c' : colors.accentLime} />
        ) : (
          <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime }} className="font-extrabold text-base">
            Submit Request
          </Text>
        )}
      </TouchableOpacity>
      </KeyboardAwareScrollView>
    </KeyboardAvoidingView>
  );
}
