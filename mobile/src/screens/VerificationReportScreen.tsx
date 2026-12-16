import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRoute, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../lib/api';
import { getExplorerTxUrl } from '../config/contracts';
import { useTheme } from '../context/ThemeContext';

const VALID_VERIFY_ID_REGEX = /^(0x[0-9a-fA-F]{64}|[0-9a-fA-F]{24}|\d+)$/;

export default function VerificationReportScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  
  const hash = route.params?.hash;
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (hash) {
      verifyTransaction(hash);
    } else {
      setError('No transaction hash provided.');
      setLoading(false);
    }
  }, [hash]);

  const verifyTransaction = async (txHash: string) => {
    const cleaned = String(txHash || '').trim();
    if (!VALID_VERIFY_ID_REGEX.test(cleaned)) {
      setError('Invalid transaction hash or ID format.');
      setLoading(false);
      return;
    }
    try {
      // L-35: Validate & URI-encode transaction hash/ID before constructing endpoint path
      const res = await api.get(`/public/verify/${encodeURIComponent(cleaned)}`);
      setReport(res.data);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.error || 'Verification failed. This transaction may not exist or is private.');
    } finally {
      setLoading(false);
    }
  };

  const openPolygonScan = () => {
    if (report?.transactionHash && /^0x[0-9a-fA-F]{64}$/.test(String(report.transactionHash))) {
      Linking.openURL(getExplorerTxUrl(String(report.transactionHash)));
    }
  };

  const openIpfsReceipt = () => {
    const url = typeof report?.receiptUrl === 'string' ? report.receiptUrl.trim() : '';
    if (url && /^https:\/\//i.test(url)) {
      Linking.openURL(url);
    }
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return 'N/A';
    try {
      const d = new Date(dateString);
      return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return dateString;
    }
  };

  if (loading) {
    return (
      <View style={{ backgroundColor: colors.background }} className="flex-1 items-center justify-center">
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={{ color: colors.textSecondary }} className="mt-4">Querying blockchain...</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={{ backgroundColor: colors.background, paddingTop: (insets.top || 0) + 12 }} className="flex-1 p-6">
        <TouchableOpacity 
          onPress={() => navigation.goBack()} 
          style={{ backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }}
          className="w-10 h-10 items-center justify-center mb-6 rounded-full"
        >
          <Ionicons name="close" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <View className="items-center mt-10">
          <View 
            style={{ backgroundColor: colors.errorBg, borderColor: colors.errorBorder }}
            className="w-20 h-20 rounded-full items-center justify-center mb-6 border"
          >
            <Ionicons name="close-circle" size={40} color={colors.error} />
          </View>
          <Text style={{ color: colors.textPrimary }} className="text-2xl font-black mb-2">Verification Failed</Text>
          <Text style={{ color: colors.textSecondary }} className="text-center px-4 leading-relaxed">{error}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ backgroundColor: colors.background }} className="flex-1">
      <View 
        style={{ 
          paddingTop: (insets.top || 0) + 8,
          backgroundColor: colors.headerBackground,
          borderBottomColor: colors.borderSubtle,
        }} 
        className="flex-row items-center justify-between px-4 pb-3 border-b"
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={{
            width: 38,
            height: 38,
            borderRadius: 999,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="close" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={{ color: colors.textPrimary }} className="font-extrabold text-lg">Audit Report</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView className="flex-1 p-4" showsVerticalScrollIndicator={false}>
        {/* Status Anchor Hero Card */}
        <View
          style={{
            backgroundColor: colors.anchorDark,
            borderColor: report.isVerified ? 'rgba(158, 252, 101, 0.25)' : 'rgba(253, 229, 137, 0.30)',
            borderWidth: 1,
            borderRadius: 28,
            padding: 24,
            alignItems: 'center',
            marginBottom: 16,
          }}
        >
          <View 
            style={{
              backgroundColor: report.isVerified ? 'rgba(158, 252, 101, 0.14)' : 'rgba(253, 229, 137, 0.16)',
              borderColor: report.isVerified ? 'rgba(158, 252, 101, 0.35)' : 'rgba(253, 229, 137, 0.38)',
            }}
            className="w-20 h-20 rounded-full items-center justify-center mb-4 border"
          >
            <Ionicons 
              name={report.isVerified ? 'shield-checkmark' : 'warning'} 
              size={40} 
              color={report.isVerified ? colors.accentLime : colors.accentYellow} 
            />
          </View>
          <Text style={{ color: '#ffffff' }} className="text-2xl font-black mb-2 text-center">
            {report.isVerified ? 'Verified Authentic' : 'Pending Verification'}
          </Text>
          <Text style={{ color: '#b7bcbc' }} className="text-center px-2 text-xs leading-5">
            {report.isVerified 
              ? 'This transaction exists on the Polygon blockchain and matches our internal ledger.' 
              : 'This transaction is recognized but has not yet been cryptographically verified on-chain.'}
          </Text>
        </View>

        {/* Amount & Organization */}
        <View 
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
          className="rounded-3xl border p-5 mb-4"
        >
          <Text style={{ color: colors.textMuted }} className="text-[10px] uppercase font-bold tracking-widest mb-1">Total Amount</Text>
          <Text 
            style={{ color: report.type === 'expense' ? colors.error : colors.success }}
            className="text-4xl font-black mb-4"
          >
            ₱{report.amount?.toLocaleString()}
          </Text>

          <View style={{ backgroundColor: colors.borderSubtle }} className="h-px w-full mb-4" />
          
          <Text style={{ color: colors.textMuted }} className="text-[10px] uppercase font-bold tracking-widest mb-1">Organization</Text>
          <Text style={{ color: colors.textPrimary }} className="font-bold text-lg">{report.organizationName}</Text>
          
          <View style={{ backgroundColor: colors.borderSubtle }} className="h-px w-full my-4" />
          
          <Text style={{ color: colors.textMuted }} className="text-[10px] uppercase font-bold tracking-widest mb-1">Description</Text>
          <Text style={{ color: colors.textSecondary }}>{report.description}</Text>
          <View 
            style={{ backgroundColor: colors.anchorDark, borderRadius: 999 }}
            className="flex-row items-center mt-3 self-start px-3 py-1"
          >
            <Text style={{ color: colors.accentLime }} className="text-xs font-bold">{report.category}</Text>
          </View>
        </View>

        {/* Blockchain Details */}
        <View 
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
          className="rounded-3xl border p-5 mb-4"
        >
          <Text style={{ color: colors.textPrimary }} className="font-extrabold mb-4 text-lg">Blockchain Data</Text>
          
          <View className="mb-4">
            <Text style={{ color: colors.textMuted }} className="text-xs mb-1">Transaction Hash</Text>
            <Text style={{ color: colors.success }} className="font-mono text-xs">{report.transactionHash || 'N/A'}</Text>
          </View>

          <View className="mb-4">
            <Text style={{ color: colors.textMuted }} className="text-xs mb-1">Smart Contract Address</Text>
            <Text style={{ color: colors.textPrimary }} className="font-mono text-xs">{report.contractAddress || 'N/A'}</Text>
          </View>

          <View className="mb-4">
            <Text style={{ color: colors.textMuted }} className="text-xs mb-1">Timestamp</Text>
            <Text style={{ color: colors.textPrimary }} className="font-mono text-xs">
              {formatDate(report.timestamp)}
            </Text>
          </View>

          <TouchableOpacity 
            onPress={openPolygonScan} 
            style={{
              backgroundColor: isDark ? colors.accentLime : colors.anchorDark,
              borderRadius: 999,
            }}
            className="flex-row items-center py-3.5 px-4 justify-center mt-2"
          >
            <Ionicons name="open-outline" size={16} color={isDark ? '#0b0b0c' : colors.accentLime} style={{ marginRight: 8 }} />
            <Text style={{ color: isDark ? '#0b0b0c' : colors.accentLime }} className="font-extrabold">View on PolygonScan</Text>
          </TouchableOpacity>
        </View>

        {/* Receipt & Signatures */}
        {(report.receiptUrl || report.signatures?.length > 0) && (
          <View 
            style={{ backgroundColor: colors.surface, borderColor: colors.border }}
            className="rounded-3xl border p-5 mb-8"
          >
            <Text style={{ color: colors.textPrimary }} className="font-extrabold mb-4 text-lg">Audit Trail</Text>
            
            {report.receiptUrl && (
              <TouchableOpacity 
                onPress={openIpfsReceipt} 
                style={{ backgroundColor: colors.card, borderColor: colors.borderStrong }}
                className="flex-row items-center justify-between p-4 rounded-2xl border mb-4"
              >
                <View className="flex-row items-center">
                  <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.anchorDark, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                    <Ionicons name="document-text" size={20} color={colors.accentLime} />
                  </View>
                  <View>
                    <Text style={{ color: colors.textPrimary }} className="font-extrabold">View Original Receipt</Text>
                    <Text style={{ color: colors.textMuted }} className="text-xs font-mono mt-0.5">Stored on IPFS</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            )}

            {report.signatures?.length > 0 && (
              <View>
                <Text style={{ color: colors.textMuted }} className="text-xs uppercase font-bold mb-3">Digital Signatures ({report.signatures.length})</Text>
                {report.signatures.map((sig: any, idx: number) => (
                  <View 
                    key={idx} 
                    style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1 }}
                    className="p-3.5 rounded-2xl mb-2"
                  >
                    <Text style={{ color: colors.textPrimary }} className="font-bold text-sm mb-1">{sig.name}</Text>
                    <Text style={{ color: colors.textMuted }} className="text-[10px] font-mono mb-2">{sig.wallet}</Text>
                    <View 
                      style={{ backgroundColor: colors.anchorDark, borderRadius: 999 }}
                      className="flex-row items-center self-start px-2.5 py-1"
                    >
                      <Ionicons name="checkmark-done" size={12} color={colors.accentLime} style={{ marginRight: 4 }} />
                      <Text style={{ color: colors.accentLime }} className="text-[10px] font-mono font-bold" numberOfLines={1}>Signed</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
        
        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}
