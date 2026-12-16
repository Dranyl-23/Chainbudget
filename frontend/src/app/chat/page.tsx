"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useAuth } from "@/context/AuthContext";
import type { Socket } from "socket.io-client";
import {
  Send, Pin, PinOff, Trash2, Copy, Check, MessageSquare, RefreshCw,
  Smile, CheckCheck, UserCircle, Camera, Info, X, ChevronDown, ChevronUp,
  ShieldCheck, Users, Search, Paperclip, Download, Reply, Hash,
  Inbox, MoreHorizontal, ArrowUpRight, Clock, ArrowLeft
} from "lucide-react";
import toast from "react-hot-toast";
import api from "@/lib/api";
import { BACKEND_URL, resolveMediaUrl } from "@/lib/config";
import { getSafeHref } from "@/lib/urlValidation";
import { createAuthenticatedSocket } from "@/lib/socket";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import Image from "next/image";
import Link from "next/link";
import ConfirmModal from "@/components/ConfirmModal";
import { ThemeToggle } from "@/components/ui/OvertakePrimitives";

const REACTION_EMOJIS = ["👍", "❤️", "🥰", "😆", "👎", "😡"];

interface UserRef {
  _id: string;
  displayName?: string;
  avatarUrl?: string;
}

interface ReactionGroup {
  emoji: string;
  users: UserRef[];
}

/** Client-side only. 'sending' and 'failed' are never stored on the server. */
type MessageStatus = "sending" | "sent" | "delivered" | "read" | "failed";

interface ChatMessage {
  _id: string;
  organization: string;
  sender: {
    _id: string;
    displayName?: string;
    avatarUrl?: string;
    walletAddress?: string;
    email?: string;
  };
  content: string;
  messageType: "text" | "image" | "system";
  roleLevel: number;
  roleLabel: string;
  isPinned: boolean;
  pinnedBy?: {
    _id: string;
    displayName?: string;
  };
  pinnedAt?: string;
  reactions?: ReactionGroup[];
  seenBy?: UserRef[];
  deliveredTo?: UserRef[];
  replyTo?: {
    _id: string;
    content: string;
    roleLabel?: string;
    messageType?: string;
    sender?: {
      _id: string;
      displayName?: string;
      avatarUrl?: string;
    };
  };
  createdAt: string;
  /** Client-side delivery state — not persisted to DB */
  status?: MessageStatus;
  /** Client-generated idempotency key to prevent duplicates */
  clientMessageId?: string;
  /** Original text preserved for retry on failed messages */
  _localContent?: string;
}

/**
 * Always-visible message status indicator using Lucide icons.
 * Sending: grey clock | Sent: grey single-check | Delivered: grey double-check
 * Read: cyan double-check | Failed: red x-circle
 */
function MessageStatusIndicator({ status }: { status: MessageStatus }) {
  if (status === "sending") {
    return <RefreshCw className="w-3 h-3 text-[var(--color-text-muted)] animate-spin" aria-hidden="true" />;
  }
  if (status === "failed") {
    return <X className="w-3 h-3 text-rose-500" aria-hidden="true" />;
  }
  if (status === "read") {
    return <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-[#9efc65]" aria-hidden="true" />;
  }
  if (status === "delivered") {
    return <CheckCheck className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />;
  }
  // "sent"
  return <Check className="w-3 h-3 text-[var(--color-text-muted)]" aria-hidden="true" />;
}

function ChatAvatar({
  src,
  name,
  size = 28,
  className = "",
}: {
  src?: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  const [hasError, setHasError] = useState(false);

  const formattedSrc = useMemo(() => resolveMediaUrl(src), [src]);

  const initial = (name || "M").trim().charAt(0).toUpperCase();

  if (!formattedSrc || hasError) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-full bg-[#122020] border border-[var(--color-border)] flex items-center justify-center text-[#9efc65] font-semibold text-[11px] select-none shrink-0 ${className}`}
      >
        {initial || <UserCircle className="w-full h-full text-[#9efc65]" />}
      </div>
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className={`rounded-full overflow-hidden border border-[var(--color-border)] bg-[var(--color-surface)] shrink-0 ${className}`}
    >
      <Image
        src={formattedSrc}
        alt={name || "Avatar"}
        width={size}
        height={size}
        unoptimized
        className="w-full h-full object-cover"
        onError={() => setHasError(true)}
      />
    </div>
  );
}

function getRoleBadge(roleLevel: number, roleLabel?: string) {
  const cleanLabel =
    roleLabel && roleLabel.trim()
      ? roleLabel.trim().replace(/^[\p{Emoji}\s]+/u, '')
      : roleLevel === 1
      ? "President"
      : roleLevel === 2
      ? "Auditor"
      : roleLevel === 3
      ? "Treasurer"
      : "Member";

  switch (roleLevel) {
    case 1:
      return {
        label: cleanLabel || "President",
        bg: "bg-[#122020] border-[#122020] text-[#9efc65] dark:bg-[#9efc65]/15 dark:border-[#9efc65]/35 dark:text-[#9efc65] font-semibold",
      };
    case 2:
      return {
        label: cleanLabel || "Auditor",
        bg: "bg-[#fde589]/45 border-[#f8c74a]/70 text-[#122020] dark:bg-[#fde589]/15 dark:border-[#fde589]/35 dark:text-[#fde589] font-semibold",
      };
    case 3:
      return {
        label: cleanLabel || "Treasurer",
        bg: "bg-[#ffbcfc]/40 border-[#ffbcfc]/80 text-[#122020] dark:bg-[#ffbcfc]/15 dark:border-[#ffbcfc]/35 dark:text-[#ffbcfc] font-semibold",
      };
    default:
      return {
        label: cleanLabel || "Member",
        bg: "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-secondary)] font-medium",
      };
  }
}

function formatChatTime(dateString: string) {
  const date = new Date(dateString);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();

  const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isToday) return timeStr;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${timeStr}`;
}

interface OrgMemberItem {
  _id: string;
  displayName?: string;
  avatarUrl?: string;
  email?: string;
  roleLevel: number;
  roleLabel: string;
}

interface OrgFullDetails {
  _id?: string;
  name?: string;
  description?: string;
  logoUrl?: string;
  contractAddress?: string;
  treasuryWallet?: string;
  walletAddress?: string;
  highValueThreshold?: number;
  requiredApprovals?: number;
}

interface ChatBootstrapResponse {
  organization?: OrgFullDetails;
  messages: ChatMessage[];
  pinned?: ChatMessage[];
  onlineUserIds?: string[];
  hasMore?: boolean;
  serverTime?: string;
}

interface RawUserMember {
  _id: string;
  displayName?: string;
  avatarUrl?: string;
  email?: string;
  memberships?: Array<{
    organization: string | { _id: string };
    roleLevel?: number;
    roleLabel?: string;
    isActive?: boolean;
  }>;
}

interface LocalChatCacheData {
  messages: ChatMessage[];
  pinned?: ChatMessage[];
  logoUrl?: string;
  cachedAt?: number;
}

function getLocalChatCache(userId: string | undefined, orgId: string): LocalChatCacheData | null {
  return readScopedCache<LocalChatCacheData>("local", "chat_cache", userId, orgId);
}

function setLocalChatCache(userId: string | undefined, orgId: string, data: LocalChatCacheData) {
  const payload: LocalChatCacheData = {
    ...data,
    messages: (data.messages || []).slice(-100),
    cachedAt: Date.now(),
  };
  writeScopedCache("local", "chat_cache", userId, orgId, payload);
}

function getLocalMembersCache(userId: string | undefined, orgId: string): OrgMemberItem[] {
  return readScopedCache<OrgMemberItem[]>("session", "chat_members", userId, orgId) || [];
}

function setLocalMembersCache(userId: string | undefined, orgId: string, members: OrgMemberItem[]) {
  writeScopedCache("session", "chat_members", userId, orgId, members);
}

interface OutboxItem {
  clientMessageId: string;
  orgId: string;
  content: string;
  messageType?: "text" | "image" | "system";
  replyToId?: string;
  createdAt: string;
}

function getLocalOutbox(userId: string | undefined, orgId: string): OutboxItem[] {
  return readScopedCache<OutboxItem[]>("local", "chat_outbox", userId, orgId) || [];
}

function saveLocalOutbox(userId: string | undefined, orgId: string, items: OutboxItem[]) {
  writeScopedCache("local", "chat_outbox", userId, orgId, items);
}

function addToLocalOutbox(userId: string | undefined, orgId: string, item: OutboxItem) {
  const current = getLocalOutbox(userId, orgId);
  if (!current.some((i) => i.clientMessageId === item.clientMessageId)) {
    saveLocalOutbox(userId, orgId, [...current, item]);
  }
}

function removeFromLocalOutbox(userId: string | undefined, orgId: string, clientMessageId: string) {
  const current = getLocalOutbox(userId, orgId);
  saveLocalOutbox(
    userId,
    orgId,
    current.filter((i) => i.clientMessageId !== clientMessageId)
  );
}

export default function StandaloneChatPage() {
  const { user, activeOrgId, setActiveOrgId, isConnected } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isSocketConnected, setIsSocketConnected] = useState(false);
  const [activeReactingMessageId, setActiveReactingMessageId] = useState<string | null>(null);
  const [activeTimestampMessageId, setActiveTimestampMessageId] = useState<string | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [orgLogoUrl, setOrgLogoUrl] = useState<string | undefined>(undefined);
  const [showChatInfoDrawer, setShowChatInfoDrawer] = useState(false);
  const [orgMembers, setOrgMembers] = useState<OrgMemberItem[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [orgFullDetails, setOrgFullDetails] = useState<OrgFullDetails | null>(null);
  const [openSection, setOpenSection] = useState<{ [key: string]: boolean }>({
    chatInfo: true,
    members: false,
    pinned: false,
    privacy: false,
  });

  // Messenger Search States (Web)
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatches, setSearchMatches] = useState<ChatMessage[]>([]);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [replyingToMessage, setReplyingToMessage] = useState<ChatMessage | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  const [selectedImagePreview, setSelectedImagePreview] = useState<string | null>(null);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);

  // Studio Admin Layout States
  const [activeTab, setActiveTab] = useState<"all" | "pinned" | "members">("all");
  const [composerTab, setComposerTab] = useState<"reply" | "note">("reply");
  const [activeChannel, setActiveChannel] = useState<string>("general");
  const [threadSearch, setThreadSearch] = useState("");
  const [mobilePanel, setMobilePanel] = useState<"channels" | "threads" | "chat">("chat");
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);

  const toggleSection = (key: string) => {
    setOpenSection((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const [hasMoreOlder, setHasMoreOlder] = useState(true);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  // Jump to specific message by ID and highlight it
  const jumpToMessage = useCallback((messageId: string) => {
    setHighlightedMessageId(messageId);
    const element = document.getElementById(`msg-${messageId}`);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setTimeout(() => {
      setHighlightedMessageId((prev) => (prev === messageId ? null : prev));
    }, 3500);
  }, []);

  // Debounced search effect (uses messagesRef so incoming chat messages don't re-trigger server searches)
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!isSearchActive || !searchQuery.trim()) {
        setSearchMatches([]);
        setCurrentMatchIndex(0);
        return;
      }

      const q = searchQuery.toLowerCase().trim();
      const localMatches = messagesRef.current.filter((m) =>
        m.content.toLowerCase().includes(q)
      );

      setIsSearchingServer(true);
      try {
        const res = await api.get<{ results: ChatMessage[] }>(
          `/chat/${activeOrgId}/search?q=${encodeURIComponent(q)}`
        );
        const serverResults = res.data?.results || [];

        const merged = [...localMatches];
        for (const s of serverResults) {
          if (!merged.some((m) => m._id === s._id)) {
            merged.push(s);
          }
        }

        setSearchMatches(merged);
        setCurrentMatchIndex(0);
        if (merged.length > 0) {
          jumpToMessage(merged[0]._id);
        }
      } catch {
        setSearchMatches(localMatches);
        if (localMatches.length > 0) {
          jumpToMessage(localMatches[0]._id);
        }
      } finally {
        setIsSearchingServer(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [searchQuery, isSearchActive, activeOrgId, jumpToMessage]);

  const handleNextMatch = () => {
    if (searchMatches.length === 0) return;
    const nextIdx = (currentMatchIndex + 1) % searchMatches.length;
    setCurrentMatchIndex(nextIdx);
    jumpToMessage(searchMatches[nextIdx]._id);
  };

  const handlePrevMatch = () => {
    if (searchMatches.length === 0) return;
    const prevIdx = (currentMatchIndex - 1 + searchMatches.length) % searchMatches.length;
    setCurrentMatchIndex(prevIdx);
    jumpToMessage(searchMatches[prevIdx]._id);
  };

  const currentUserId = user?.id || (user as { _id?: string })?._id;

  const currentMembership = useMemo(() => {
    return user?.memberships?.find(
      (m) =>
        (typeof m.organization === "object" ? m.organization?._id : m.organization) === activeOrgId
    );
  }, [user, activeOrgId]);

  const currentOrg = useMemo(() => {
    if (!currentMembership?.organization) return null;
    return typeof currentMembership.organization === "object"
      ? currentMembership.organization
      : { _id: currentMembership.organization, name: "Organization", logoUrl: undefined };
  }, [currentMembership]);

  const recentSenders = useMemo(() => {
    const seen = new Set<string>();
    const list: ChatMessage[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      const sid = msg.sender?._id;
      if (sid && !seen.has(sid)) {
        seen.add(sid);
        list.push(msg);
      }
      if (list.length >= 8) break;
    }
    return list;
  }, [messages]);

  const filteredMembers = useMemo(() => {
    if (!threadSearch.trim()) return orgMembers;
    const q = threadSearch.toLowerCase().trim();
    return orgMembers.filter(
      (m) =>
        m.displayName?.toLowerCase().includes(q) ||
        m.email?.toLowerCase().includes(q) ||
        m.roleLabel?.toLowerCase().includes(q)
    );
  }, [orgMembers, threadSearch]);

  const userRoleLevel = user?.isSuperAdmin ? 1 : currentMembership?.roleLevel || 4;
  const canEditOrgBranding = Boolean(user?.isSuperAdmin || userRoleLevel === 1);
  const canModerateMessages = Boolean(user?.isSuperAdmin || userRoleLevel === 1);
  const canPinMessages = Boolean(user?.isSuperAdmin || userRoleLevel <= 2);
  const canPostMessages = Boolean(user?.isSuperAdmin || userRoleLevel <= 3);
  const activeOrgLogo = orgLogoUrl || currentOrg?.logoUrl;
  const resolvedActiveOrgLogo = useMemo(() => resolveMediaUrl(activeOrgLogo), [activeOrgLogo]);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const isLogoVisible = Boolean(activeOrgLogo && activeOrgLogo !== failedLogoUrl);

  // Organization Switcher states (Discord/Slack style)
  const [fetchedOrgs, setFetchedOrgs] = useState<Array<{ _id: string; name: string; logoUrl?: string }>>([]);
  const [orgDropdownOpen, setOrgDropdownOpen] = useState(false);
  const orgDropdownRef = useRef<HTMLDivElement>(null);

  // Keep chat composer pinned cleanly above virtual keyboard on iOS Safari & Android Chrome
  const [keyboardViewportHeight, setKeyboardViewportHeight] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const handleViewportResize = () => {
      const heightDiff = window.innerHeight - vv.height;
      if (heightDiff > 80) {
        setKeyboardViewportHeight(Math.round(vv.height));
        if (window.scrollY > 0) {
          window.scrollTo(0, 0);
        }
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
        });
      } else {
        setKeyboardViewportHeight(null);
      }
    };
    vv.addEventListener("resize", handleViewportResize);
    vv.addEventListener("scroll", handleViewportResize);
    return () => {
      vv.removeEventListener("resize", handleViewportResize);
      vv.removeEventListener("scroll", handleViewportResize);
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;
    const fetchOrgs = async () => {
      try {
        const res = await api.get<Array<{ _id: string; name: string; logoUrl?: string }>>("/organizations");
        if (!isCancelled && Array.isArray(res.data)) {
          setFetchedOrgs(res.data);
        }
      } catch (err) {
        console.warn("Failed to load organizations:", err);
      }
    };
    if (isConnected) {
      void fetchOrgs();
    }
    return () => {
      isCancelled = true;
    };
  }, [isConnected]);

  // Combined list of organizations from API + memberships
  const availableOrgs = useMemo(() => {
    const map = new Map<string, { _id: string; name: string; logoUrl?: string }>();
    
    fetchedOrgs.forEach((o) => {
      if (o._id) map.set(o._id, o);
    });

    const memberships = (user?.memberships || []) as Array<{
      organization?: string | { _id: string; name?: string; logoUrl?: string };
    }>;
    memberships.forEach((m) => {
      const org = m.organization;
      if (typeof org === "object" && org?._id) {
        if (!map.has(org._id)) {
          map.set(org._id, { _id: org._id, name: org.name || "Organization", logoUrl: org.logoUrl });
        }
      } else if (typeof org === "string") {
        if (!map.has(org)) {
          map.set(org, { _id: org, name: "Organization" });
        }
      }
    });

    return Array.from(map.values());
  }, [fetchedOrgs, user]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (orgDropdownRef.current && !orgDropdownRef.current.contains(event.target as Node)) {
        setOrgDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeOrgId) return;

    if (!canEditOrgBranding) {
      toast.error("Only Organization Governors (Level 1) can change the organization emblem");
      return;
    }

    setIsUploadingLogo(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const uploadRes = await api.post<{ documentUrl?: string }>("/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      const uploadedUrl = uploadRes.data?.documentUrl;
      if (uploadedUrl) {
        await api.patch(`/organizations/${activeOrgId}`, { logoUrl: uploadedUrl });
        setOrgLogoUrl(uploadedUrl);
        toast.success("Organization profile picture updated successfully!");
      }
    } catch {
      toast.error("Failed to upload organization picture");
    } finally {
      setIsUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  };

  // Fetch organization members and full details
  const fetchOrgMembers = useCallback(async (orgId: string) => {
    if (!orgId) return;
    try {
      const [mRes, oRes] = await Promise.all([
        api.get<RawUserMember[]>(`/users/${orgId}/members`),
        api.get<OrgFullDetails>(`/organizations/${orgId}`),
      ]);
      const formatted: OrgMemberItem[] = (mRes.data || []).map((u) => {
        const m = u.memberships?.find(
          (mem) =>
            (typeof mem.organization === "object"
              ? mem.organization?._id
              : mem.organization) === orgId
        );
        return {
          _id: u._id,
          displayName: u.displayName || u.email?.split("@")[0] || "Member",
          avatarUrl: u.avatarUrl,
          email: u.email,
          roleLevel: m?.roleLevel || 4,
          roleLabel:
            m?.roleLabel ||
            (m?.roleLevel === 1 ? "President" : m?.roleLevel === 2 ? "Auditor" : m?.roleLevel === 3 ? "Treasurer" : "Member"),
        };
      });
      setOrgMembers(formatted);
      setLocalMembersCache(currentUserId, orgId, formatted);
      if (oRes.data) {
        setOrgFullDetails(oRes.data);
        if (oRes.data.logoUrl) {
          setOrgLogoUrl(oRes.data.logoUrl);
        }
      }
    } catch (e) {
      console.warn("[Chat] Failed to load organization members:", e);
    }
  }, [currentUserId]);

  // Hydrate members from session cache on mount/switch and background refresh
  useEffect(() => {
    let isCancelled = false;
    if (!activeOrgId) return;

    void (async () => {
      // 1. Instant Cache Hydration (0ms display!)
      const cached = getLocalMembersCache(currentUserId, activeOrgId);
      if (cached && cached.length > 0) {
        if (!isCancelled) {
          setOrgMembers(cached);
        }
      } else {
        if (!isCancelled) {
          setOrgMembers([]);
          setIsLoadingMembers(true);
        }
      }

      // 2. Fetch latest from API
      try {
        const [mRes, oRes] = await Promise.all([
          api.get<RawUserMember[]>(`/users/${activeOrgId}/members`),
          api.get<OrgFullDetails>(`/organizations/${activeOrgId}`),
        ]);
        if (isCancelled) return;
        const formatted: OrgMemberItem[] = (mRes.data || []).map((u) => {
          const m = u.memberships?.find(
            (mem) =>
              (typeof mem.organization === "object"
                ? mem.organization?._id
                : mem.organization) === activeOrgId
          );
          return {
            _id: u._id,
            displayName: u.displayName || u.email?.split("@")[0] || "Member",
            avatarUrl: u.avatarUrl,
            email: u.email,
            roleLevel: m?.roleLevel || 4,
            roleLabel:
              m?.roleLabel ||
              (m?.roleLevel === 1 ? "President" : m?.roleLevel === 2 ? "Auditor" : m?.roleLevel === 3 ? "Treasurer" : "Member"),
          };
        });
        setOrgMembers(formatted);
        setLocalMembersCache(currentUserId, activeOrgId, formatted);
        if (oRes.data) {
          setOrgFullDetails(oRes.data);
          if (oRes.data.logoUrl) {
            setOrgLogoUrl(oRes.data.logoUrl);
          }
        }
      } catch (e) {
        console.warn("[Chat] Failed to load organization members:", e);
      } finally {
        if (!isCancelled) {
          setIsLoadingMembers(false);
        }
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, currentUserId]);

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  // Mark all unread messages in current org as seen
  const markMessagesAsSeen = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      await api.post(`/chat/${activeOrgId}/seen`, {});
    } catch {
      // non-blocking
    }
  }, [activeOrgId]);

  // Load older messages (cursor pagination going upwards)
  const handleLoadOlderMessages = useCallback(async () => {
    if (!activeOrgId || isLoadingOlder || !hasMoreOlder || messages.length === 0) return;

    const oldest = messages[0];
    if (!oldest?.createdAt) return;

    setIsLoadingOlder(true);
    const container = messagesContainerRef.current;
    const prevScrollHeight = container ? container.scrollHeight : 0;
    const prevScrollTop = container ? container.scrollTop : 0;

    try {
      const res = await api.get<{ messages: ChatMessage[]; hasMore?: boolean }>(
        `/chat/${activeOrgId}/messages?before=${encodeURIComponent(oldest.createdAt)}&limit=30`
      );

      const olderMessages = res.data?.messages || [];
      if (olderMessages.length === 0) {
        setHasMoreOlder(false);
      } else {
        setHasMoreOlder(res.data?.hasMore ?? olderMessages.length === 30);
        setMessages((prev) => {
          const map = new Map<string, ChatMessage>();
          for (const m of olderMessages) {
            map.set(m._id, m);
          }
          for (const m of prev) {
            map.set(m._id, m);
          }
          const merged = Array.from(map.values()).sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          );
          setLocalChatCache(currentUserId, activeOrgId, {
            messages: merged,
            pinned: pinnedMessages,
            logoUrl: orgLogoUrl,
          });
          return merged;
        });

        // Maintain exact scroll position after prepending messages
        requestAnimationFrame(() => {
          if (container) {
            const newScrollHeight = container.scrollHeight;
            container.scrollTop = newScrollHeight - prevScrollHeight + prevScrollTop;
          }
        });
      }
    } catch (err) {
      console.error("[Chat] Failed to load older messages:", err);
    } finally {
      setIsLoadingOlder(false);
    }
  }, [activeOrgId, currentUserId, isLoadingOlder, hasMoreOlder, messages, pinnedMessages, orgLogoUrl]);

  // Detect reaching top of feed to load earlier messages
  const handleMessagesScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (e.currentTarget.scrollTop <= 40 && hasMoreOlder && !isLoadingOlder) {
      void handleLoadOlderMessages();
    }
  };

  // 1. Fetch initial chat history, pinned messages, organization details, and online members in a single fast roundtrip
  const fetchChatData = useCallback(async (showLoadingSpinner = false) => {
    if (!activeOrgId) return;
    if (showLoadingSpinner) setIsLoading(true);
    try {
      const res = await api.get<ChatBootstrapResponse>(`/chat/${activeOrgId}/bootstrap?limit=50`);
      const { messages: serverMsgs = [], pinned = [], organization: org, onlineUserIds: onlineIds = [], hasMore } = res.data || {};

      setMessages((prev) => {
        const optimistic = prev.filter((m) => m._id.startsWith("temp-"));
        const map = new Map<string, ChatMessage>();
        for (const m of serverMsgs) {
          map.set(m._id, m);
        }
        for (const opt of optimistic) {
          if (!map.has(opt._id)) {
            map.set(opt._id, opt);
          }
        }
        const merged = Array.from(map.values()).sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );
        setLocalChatCache(currentUserId, activeOrgId, {
          messages: merged,
          pinned,
          logoUrl: org?.logoUrl || orgLogoUrl,
        });
        return merged;
      });

      setPinnedMessages(pinned);
      if (typeof hasMore === "boolean") setHasMoreOlder(hasMore);
      if (org?.logoUrl) {
        setOrgLogoUrl(org.logoUrl);
      }
      if (onlineIds) {
        setOnlineUserIds(onlineIds);
      }
      setTimeout(() => scrollToBottom("auto"), 100);
      void markMessagesAsSeen();
    } catch (err: unknown) {
      console.error("[Chat] Failed to bootstrap chat data:", err);
      toast.error("Could not load organization chat history");
    } finally {
      setIsLoading(false);
    }
  }, [activeOrgId, currentUserId, markMessagesAsSeen, orgLogoUrl]);

  useEffect(() => {
    let isCancelled = false;

    if (!activeOrgId) return;

    // Silent Cache Hydration + Background Revalidation via Unified Bootstrap
    void (async () => {
      // 1. Instant Cache Hydration (0ms display!)
      const cached = getLocalChatCache(currentUserId, activeOrgId);
      if (cached && cached.messages && cached.messages.length > 0) {
        if (!isCancelled) {
          setMessages(cached.messages);
          if (cached.pinned) setPinnedMessages(cached.pinned);
          if (cached.logoUrl) setOrgLogoUrl(cached.logoUrl);
          setIsLoading(false);
          setTimeout(() => scrollToBottom("auto"), 20);
        }
      } else {
        if (!isCancelled) {
          setMessages([]);
          setPinnedMessages([]);
          setIsLoading(true);
        }
      }

      // 2. Background Revalidation via Unified Bootstrap
      try {
        const res = await api.get<ChatBootstrapResponse>(`/chat/${activeOrgId}/bootstrap?limit=50`);
        if (!isCancelled && res.data) {
          const { messages: serverMsgs = [], pinned = [], organization: org, onlineUserIds: onlineIds = [], hasMore } = res.data;
          setMessages((prev) => {
            const optimistic = prev.filter((m) => m._id.startsWith("temp-"));
            const map = new Map<string, ChatMessage>();
            for (const m of serverMsgs) {
              map.set(m._id, m);
            }
            for (const opt of optimistic) {
              if (!map.has(opt._id)) {
                map.set(opt._id, opt);
              }
            }
            const merged = Array.from(map.values()).sort(
              (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            );
            setLocalChatCache(currentUserId, activeOrgId, {
              messages: merged,
              pinned,
              logoUrl: org?.logoUrl,
            });
            return merged;
          });

          setPinnedMessages(pinned);
          if (typeof hasMore === "boolean") setHasMoreOlder(hasMore);
          if (org?.logoUrl) {
            setOrgLogoUrl(org.logoUrl);
          }
          if (onlineIds) {
            setOnlineUserIds(onlineIds);
          }
          setIsLoading(false);
          if (!cached || cached.messages.length === 0) {
            setTimeout(() => scrollToBottom("auto"), 50);
          }
          void markMessagesAsSeen();
        }
      } catch (err: unknown) {
        console.error("[Chat] Failed to bootstrap chat data:", err);
        if (!isCancelled) {
          if (!cached) {
            toast.error("Could not load organization chat history");
          }
          setIsLoading(false);
        }
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, currentUserId, markMessagesAsSeen]);

  // Flush local Outbox (automatically sends pending offline messages upon reconnect)
  const flushOutbox = useCallback(async () => {
    if (!activeOrgId) return;
    const pending = getLocalOutbox(currentUserId, activeOrgId);
    if (pending.length === 0) return;

    for (const item of pending) {
      try {
        const res = await api.post<{ message: ChatMessage }>(`/chat/${activeOrgId}/messages`, {
          content: item.content,
          messageType: item.messageType || "text",
          replyTo: item.replyToId || undefined,
          clientMessageId: item.clientMessageId,
        });

        removeFromLocalOutbox(currentUserId, activeOrgId, item.clientMessageId);

        if (res.data?.message) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientMessageId === item.clientMessageId || m._id === item.clientMessageId
                ? { ...res.data.message, status: "sent", _localContent: item.content }
                : m
            )
          );
        }
      } catch {
        break; // Stop and retry later if network still unavailable
      }
    }
  }, [activeOrgId, currentUserId]);

  // 2. Connect to Socket.IO for real-time chat updates using short-lived single-use ticket (H-05)
  useEffect(() => {
    if (!activeOrgId) return;

    let socket: Socket | null = null;
    let isCancelled = false;

    const setupSocket = async () => {
      if (isCancelled) return;

      socket = createAuthenticatedSocket({
        reconnection: true,
        reconnectionAttempts: 25,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        randomizationFactor: 0.5,
      });
      socketRef.current = socket;

      socket.on("connect", () => {
        setIsSocketConnected(true);
        socket?.emit("join_org", activeOrgId);
        socket?.emit("get_org_online", activeOrgId);
        void flushOutbox();
      });

      socket.on("connect_error", (err) => {
        console.warn("[Chat] Socket connection warning:", err.message);
      });

      socket.on("reconnect", () => {
        setIsSocketConnected(true);
        socket?.emit("join_org", activeOrgId);
        socket?.emit("get_org_online", activeOrgId);
        void flushOutbox();
      });

      socket.on("disconnect", () => {
        setIsSocketConnected(false);
      });

      socket.on("org_online_users", (data: { orgId: string; onlineUserIds: string[] }) => {
        if (data.orgId === activeOrgId && Array.isArray(data.onlineUserIds)) {
          setOnlineUserIds(data.onlineUserIds);
        }
      });

      socket.on("new_org_message", (data: { orgId: string; message: ChatMessage }) => {
        if (data.orgId === activeOrgId && data.message) {
          setMessages((prev) => {
            const tempMsg = prev.find(
              (m) =>
                (data.message.clientMessageId && m.clientMessageId === data.message.clientMessageId) ||
                (data.message.clientMessageId && m._id === data.message.clientMessageId) ||
                (m._id.startsWith("temp-") && m.content === data.message.content)
            );
            if (tempMsg) {
              return prev.map((m) =>
                m._id === tempMsg._id
                  ? { ...data.message, status: "sent" as MessageStatus, _localContent: data.message.content }
                  : m
              );
            }
            if (prev.some((m) => m._id === data.message._id)) return prev;
            return [...prev, data.message];
          });
          scrollToBottom("smooth");
          void markMessagesAsSeen();

          // Auto-acknowledge delivery for messages from OTHER users (fire-and-forget)
          if (data.message.sender?._id !== currentUserId) {
            api
              .post(`/chat/${activeOrgId}/messages/${data.message._id}/delivered`)
              .catch(() => {});
          }
        }
      });

      // Upgrade sender's tick from 'sent' → 'delivered' when recipient's browser receives it
      socket.on(
        "org_message_delivered",
        (data: { orgId: string; messageId: string; user: UserRef }) => {
          if (data.orgId === activeOrgId && data.user._id !== currentUserId) {
            setMessages((prev) =>
              prev.map((m) => {
                if (m._id !== data.messageId) return m;
                const alreadyDelivered = m.deliveredTo?.some((u) => u._id === data.user._id);
                if (alreadyDelivered) return m;
                return { ...m, deliveredTo: [...(m.deliveredTo || []), data.user] };
              })
            );
          }
        }
      );

      socket.on("org_message_reacted", (data: { orgId: string; messageId: string; reactions: ReactionGroup[] }) => {
        if (data.orgId === activeOrgId) {
          setMessages((prev) =>
            prev.map((m) => (m._id === data.messageId ? { ...m, reactions: data.reactions } : m))
          );
        }
      });

      socket.on("org_messages_seen", (data: { orgId: string; userId: string; user: UserRef }) => {
        if (data.orgId === activeOrgId && data.userId !== currentUserId) {
          setMessages((prev) =>
            prev.map((m) => {
              const alreadySeen = m.seenBy?.some((u) => u._id === data.userId);
              if (alreadySeen) return m;
              return { ...m, seenBy: [...(m.seenBy || []), data.user] };
            })
          );
        }
      });

      socket.on("org_message_pinned", (data: { orgId: string; message: ChatMessage }) => {
        if (data.orgId === activeOrgId && data.message) {
          setMessages((prev) =>
            prev.map((m) => (m._id === data.message._id ? data.message : m))
          );
          if (data.message.isPinned) {
            setPinnedMessages((prev) => [data.message, ...prev.filter((p) => p._id !== data.message._id)]);
          } else {
            setPinnedMessages((prev) => prev.filter((p) => p._id !== data.message._id));
          }
        }
      });

      socket.on("org_message_deleted", (data: { orgId: string; messageId: string }) => {
        if (data.orgId === activeOrgId) {
          setMessages((prev) => prev.filter((m) => m._id !== data.messageId));
          setPinnedMessages((prev) => prev.filter((p) => p._id !== data.messageId));
        }
      });

      socket.on("org_updated", (data: { orgId: string; logoUrl?: string; name?: string }) => {
        if (data.orgId === activeOrgId) {
          if (data.logoUrl) {
            setOrgLogoUrl(data.logoUrl);
          }
          void fetchOrgMembers(activeOrgId);
        }
      });

      socket.on("org_membership_updated", (data: { orgId: string }) => {
        if (data?.orgId === activeOrgId) {
          void fetchOrgMembers(activeOrgId);
        }
      });
    };

    void setupSocket();

    const handleOnline = () => {
      void flushOutbox();
    };
    window.addEventListener("online", handleOnline);

    return () => {
      isCancelled = true;
      window.removeEventListener("online", handleOnline);
      if (socket) {
        socket.emit("leave_org", activeOrgId);
        socket.disconnect();
      }
      socketRef.current = null;
    };
  }, [activeOrgId, currentUserId, markMessagesAsSeen, flushOutbox, fetchOrgMembers]);

  // 3. Fallback polling sync (every 3.5s) ONLY while WebSocket is disconnected
  useEffect(() => {
    if (!activeOrgId || isSocketConnected) return;

    const syncInterval = setInterval(() => {
      api
        .get<{ messages: ChatMessage[] }>(`/chat/${activeOrgId}/messages?limit=25`)
        .then((res) => {
          const freshList = res.data?.messages || [];
          if (freshList.length > 0) {
            setMessages((prev) => {
              let hasNew = false;
              const merged = [...prev];
              for (const fresh of freshList) {
                const exists = merged.some((m) => m._id === fresh._id);
                if (!exists) {
                  // Replace matching temporary optimistic message if any
                  const tempIdx = merged.findIndex(
                    (m) =>
                      (fresh.clientMessageId &&
                        (m.clientMessageId === fresh.clientMessageId || m._id === fresh.clientMessageId)) ||
                      ((m._id.startsWith("temp-") || m._id.startsWith("msg-")) &&
                        m.content === fresh.content &&
                        Math.abs(new Date(m.createdAt).getTime() - new Date(fresh.createdAt).getTime()) < 60000)
                  );
                  if (tempIdx !== -1) {
                    merged[tempIdx] = { ...fresh, status: "sent" as MessageStatus };
                    hasNew = true;
                  } else {
                    merged.push(fresh);
                    hasNew = true;
                  }
                }
              }
              if (!hasNew) return prev;
              merged.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
              setLocalChatCache(currentUserId, activeOrgId, {
                messages: merged,
                pinned: pinnedMessages,
                logoUrl: orgLogoUrl,
              });
              return merged;
            });
          }
        })
        .catch(() => {});
    }, 3500);

    return () => {
      clearInterval(syncInterval);
    };
  }, [activeOrgId, isSocketConnected, currentUserId, pinnedMessages, orgLogoUrl]);

  /**
   * Derives the display status of a sent message from its data.
   * 'sending'/'failed' are client-side only. 'read' > 'delivered' > 'sent' on server.
   */
  const deriveStatus = (msg: ChatMessage): MessageStatus => {
    if (msg.status === "sending") return "sending";
    if (msg.status === "failed") return "failed";
    const otherSeen = (msg.seenBy || []).some((u) => u._id !== currentUserId);
    if (otherSeen) return "read";
    const otherDelivered = (msg.deliveredTo || []).some(
      (u) => (typeof u === "object" && u?._id ? u._id : u) !== currentUserId
    );
    if (otherDelivered) return "delivered";
    return "sent";
  };

  // 3. Instant Optimistic Send message handler (0ms UI latency)
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || isSending || !activeOrgId || !canPostMessages) return;

    const currentReply = replyingToMessage;
    const isAnnouncementNote = composerTab === "note" && canPinMessages;
    setReplyingToMessage(null);

    const clientMessageId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const tempId = `temp-${clientMessageId}`;
    const roleLevel = userRoleLevel;
    const roleLabel =
      currentMembership?.roleLabel ||
      (roleLevel === 1 ? "President" : roleLevel === 2 ? "Auditor" : roleLevel === 3 ? "Treasurer" : "Member");

    const optimisticMessage: ChatMessage = {
      _id: tempId,
      clientMessageId,
      organization: activeOrgId,
      sender: {
        _id: currentUserId || "me",
        displayName: user?.displayName || "Me",
        avatarUrl: user?.avatarUrl,
        walletAddress: user?.walletAddress,
        email: (user as { email?: string })?.email,
      },
      content: trimmed,
      messageType: "text",
      roleLevel,
      roleLabel,
      isPinned: false,
      reactions: [],
      seenBy: [
        {
          _id: currentUserId || "me",
          displayName: user?.displayName || "Me",
          avatarUrl: user?.avatarUrl,
        },
      ],
      deliveredTo: [],
      replyTo: currentReply
        ? {
            _id: currentReply._id,
            content: currentReply.content,
            roleLabel: currentReply.roleLabel,
            messageType: currentReply.messageType,
            sender: currentReply.sender,
          }
        : undefined,
      createdAt: new Date().toISOString(),
      status: "sending",
      _localContent: trimmed,
    };

    // 1. Instantly render in UI with 0ms delay!
    setInputText("");
    setMessages((prev) => [...prev, optimisticMessage]);
    setTimeout(() => scrollToBottom("smooth"), 20);
    setIsSending(true);

    // 2. Persist in local Outbox queue for offline resilience
    addToLocalOutbox(currentUserId, activeOrgId, {
      clientMessageId,
      orgId: activeOrgId,
      content: trimmed,
      messageType: "text",
      replyToId: currentReply?._id,
      createdAt: new Date().toISOString(),
    });

    try {
      const res = await api.post<{ message: ChatMessage; isDuplicate?: boolean }>(
        `/chat/${activeOrgId}/messages`,
        {
          content: trimmed,
          messageType: "text",
          replyTo: currentReply?._id || undefined,
          clientMessageId,
        }
      );

      removeFromLocalOutbox(currentUserId, activeOrgId, clientMessageId);

      const sentMsg = res.data.message;
      if (sentMsg) {
        setMessages((prev) =>
          prev.map((m) =>
            m._id === tempId || m.clientMessageId === clientMessageId
              ? { ...sentMsg, status: "sent", _localContent: trimmed }
              : m
          )
        );
        if (isAnnouncementNote && sentMsg._id) {
          try {
            await api.post(`/chat/${activeOrgId}/messages/${sentMsg._id}/pin`);
            setComposerTab("reply");
            toast.success("Officer announcement posted and pinned");
          } catch {
            toast.error("Message sent, but pinning failed");
          }
        }
      }
    } catch (err: unknown) {
      console.error("[Chat] Send failed:", err);
      // Keep message bubble with 'failed' status and in Outbox for manual/auto retry
      setMessages((prev) =>
        prev.map((m) =>
          m._id === tempId ? { ...m, status: "failed" } : m
        )
      );
      if (currentReply) {
        setReplyingToMessage(currentReply);
      }
    } finally {
      setIsSending(false);
    }
  };

  // 3b. Retry a failed message with idempotent key
  const handleRetryMessage = async (failedMsg: ChatMessage) => {
    if (!failedMsg._localContent || !activeOrgId) return;
    const trimmed = failedMsg._localContent;
    const clientMessageId = failedMsg.clientMessageId || failedMsg._id;

    setMessages((prev) =>
      prev.map((m) =>
        m._id === failedMsg._id ? { ...m, status: "sending" } : m
      )
    );

    try {
      const res = await api.post<{ message: ChatMessage; isDuplicate?: boolean }>(
        `/chat/${activeOrgId}/messages`,
        {
          content: trimmed,
          messageType: failedMsg.messageType || "text",
          replyTo: failedMsg.replyTo?._id || undefined,
          clientMessageId,
        }
      );

      removeFromLocalOutbox(currentUserId, activeOrgId, clientMessageId);

      const sentMsg = res.data?.message;
      if (sentMsg) {
        setMessages((prev) =>
          prev.map((m) =>
            m._id === failedMsg._id || m.clientMessageId === clientMessageId
              ? { ...sentMsg, status: "sent", _localContent: trimmed }
              : m
          )
        );
      }
    } catch (err: unknown) {
      console.error("[Chat] Retry failed:", err);
      setMessages((prev) =>
        prev.map((m) =>
          m._id === failedMsg._id ? { ...m, status: "failed" } : m
        )
      );
    }
  };

  // 3.5 Send Image Attachment Handler
  const handleSendAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!activeOrgId) {
      toast.error("No active organization selected");
      return;
    }
    if (!e.target.files || !e.target.files[0]) return;
    const file = e.target.files[0];
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image size must be under 5MB");
      return;
    }

    setIsUploadingAttachment(true);
    const clientMessageId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const tempId = `temp-${clientMessageId}`;
    const roleLevel = userRoleLevel;
    const roleLabel =
      currentMembership?.roleLabel ||
      (roleLevel === 1 ? "President" : roleLevel === 2 ? "Auditor" : roleLevel === 3 ? "Treasurer" : "Member");

    const reader = new FileReader();
    reader.onload = async (event) => {
      const localDataUrl = event.target?.result as string;

      const optimisticMessage: ChatMessage = {
        _id: tempId,
        clientMessageId,
        organization: activeOrgId,
        sender: {
          _id: currentUserId || "me",
          displayName: user?.displayName || "Me",
          avatarUrl: user?.avatarUrl,
          walletAddress: user?.walletAddress,
          email: (user as { email?: string })?.email,
        },
        content: localDataUrl,
        messageType: "image",
        roleLevel,
        roleLabel,
        isPinned: false,
        reactions: [],
        seenBy: [
          {
            _id: currentUserId || "me",
            displayName: user?.displayName || "Me",
            avatarUrl: user?.avatarUrl,
          },
        ],
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, optimisticMessage]);
      setTimeout(() => scrollToBottom("smooth"), 20);

      try {
        const formData = new FormData();
        formData.append("file", file);
        const uploadRes = await api.post<{ documentUrl?: string }>("/upload", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });

        const finalUrl = uploadRes.data?.documentUrl || localDataUrl;

        const res = await api.post<{ message: ChatMessage }>(`/chat/${activeOrgId}/messages`, {
          content: finalUrl,
          messageType: "image",
          clientMessageId,
        });

        if (res.data?.message) {
          setMessages((prev) =>
            prev.map((m) =>
              m._id === tempId || m.clientMessageId === clientMessageId
                ? res.data.message
                : m
            )
          );
        }
      } catch (err: unknown) {
        console.error("Failed to send image attachment:", err);
        toast.error("Failed to upload image");
        setMessages((prev) => prev.filter((m) => m._id !== tempId));
      } finally {
        setIsUploadingAttachment(false);
        if (attachmentInputRef.current) attachmentInputRef.current.value = "";
      }
    };
    reader.readAsDataURL(file);
  };

  // 4. Toggle Reaction Handler
  const handleToggleReaction = async (messageId: string, emoji: string) => {
    setActiveReactingMessageId(null);
    try {
      const res = await api.post<{ reactions: ReactionGroup[] }>(
        `/chat/${activeOrgId}/messages/${messageId}/react`,
        { emoji }
      );
      setMessages((prev) =>
        prev.map((m) => (m._id === messageId ? { ...m, reactions: res.data.reactions } : m))
      );
    } catch {
      toast.error("Failed to update reaction");
    }
  };

  // 5. Pin / Unpin message handler
  const handleTogglePin = async (message: ChatMessage) => {
    try {
      await api.post(`/chat/${activeOrgId}/messages/${message._id}/pin`);
      toast.success(message.isPinned ? "Message unpinned" : "Message pinned to announcements");
    } catch {
      toast.error("Failed to update pin state");
    }
  };

  // 6. Delete message handler
  const [messageToDeleteId, setMessageToDeleteId] = useState<string | null>(null);
  const [isDeletingMessage, setIsDeletingMessage] = useState(false);

  const handleDeleteMessage = (messageId: string) => {
    setMessageToDeleteId(messageId);
  };

  const confirmDeleteMessage = async () => {
    if (!messageToDeleteId || !activeOrgId) return;
    setIsDeletingMessage(true);
    try {
      await api.delete(`/chat/${activeOrgId}/messages/${messageToDeleteId}`);
      toast.success("Message deleted");
      setMessageToDeleteId(null);
    } catch {
      toast.error("Failed to delete message");
    } finally {
      setIsDeletingMessage(false);
    }
  };

  // 7. Copy text helper
  const handleCopyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSendMessage();
    }
  };

  if (!isConnected || !activeOrgId) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[var(--color-bg)] p-6 text-center select-none">
        <div className="ot-card max-w-md w-full p-8 flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-[#122020] flex items-center justify-center text-[#9efc65] mb-5 shadow-sm">
            <MessageSquare className="w-7 h-7" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[var(--color-text-primary)] tracking-tight mb-2">
            No Active Organization Selected
          </h2>
          <p className="text-xs text-[var(--color-text-secondary)] max-w-sm mb-6 leading-relaxed">
            Please select an active organization in your dashboard or log in to participate in decentralized DAO chat channels.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 w-full">
            <Link
              href="/dashboard"
              className="ot-btn-secondary inline-flex items-center gap-2 text-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Dashboard</span>
            </Link>
            <Link
              href="/"
              className="ot-btn-primary inline-flex items-center gap-2 text-xs"
            >
              Connect Wallet
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={
        keyboardViewportHeight
          ? { height: `${keyboardViewportHeight}px`, minHeight: `${keyboardViewportHeight}px` }
          : undefined
      }
      className="w-full h-dvh min-h-dvh bg-[var(--color-bg)] flex flex-col overflow-hidden text-[var(--color-text-primary)] select-none"
    >
      
      {/* ── TOP HEADER (FULL-WIDTH OVERTAKE STANDALONE BAR) ── */}
      <header className="h-14 px-4 bg-[var(--color-surface-card)] border-b border-[var(--color-border)] flex items-center justify-between shrink-0 z-30 select-none">
        {/* Left: Back to Dashboard */}
        <div className="flex items-center gap-2.5">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] text-[var(--color-text-primary)] text-xs font-semibold transition"
            title="Return to Dashboard"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Back to Dashboard</span>
            <span className="sm:hidden">Back</span>
          </Link>
        </div>

        {/* Center: Search conversations... */}
        <div className="hidden md:flex items-center w-72 lg:w-96">
          <div className="flex items-center gap-2 bg-[var(--color-surface)] border border-[var(--color-border)] focus-within:border-[#122020] dark:focus-within:border-[#9efc65] rounded-full px-3.5 py-1.5 text-xs text-[var(--color-text-secondary)] w-full transition">
            <Search className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search conversations, channels..."
              aria-label="Search conversations and channels"
              className="bg-transparent text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] outline-none w-full"
            />
            <kbd className="hidden lg:inline-block px-1.5 py-0.5 text-[10px] font-mono text-[var(--color-text-muted)] bg-[var(--color-surface-card)] rounded-md border border-[var(--color-border)]">
              /
            </kbd>
          </div>
        </div>

        {/* Right: Network Status, Theme, Refresh, User Profile */}
        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono bg-[#122020] text-[#9efc65] border border-[#1e2b2b]">
            <span className="w-2 h-2 rounded-full bg-[#9efc65] animate-pulse" aria-hidden="true" />
            <span>Polygon Amoy</span>
          </div>

          <ThemeToggle />

          <button
            type="button"
            onClick={() => void fetchChatData(true)}
            className="p-2 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition cursor-pointer"
            title="Refresh Feed"
            aria-label="Refresh chat feed"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          {/* User Profile */}
          <div className="flex items-center gap-2 pl-2 border-l border-[var(--color-border)]">
            <div className="relative">
              <ChatAvatar src={user?.avatarUrl} name={user?.displayName} size={28} />
              <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#9efc65] border-2 border-[var(--color-surface-card)]" />
            </div>
            <span className="text-xs font-semibold text-[var(--color-text-primary)] hidden lg:inline max-w-[120px] truncate">
              {user?.displayName || "Member"}
            </span>
          </div>
        </div>
      </header>

      {/* ── 3-COLUMN WORKSPACE (EDGE-TO-EDGE, FILLING REMAINING HEIGHT) ── */}
      <div className="flex-1 min-h-0 w-full flex flex-col xl:flex-row bg-[var(--color-bg)] overflow-hidden relative">
      
      {/* ── MOBILE & TABLET VIEW NAVIGATION SWITCHER BAR (BELOW xl) ── */}
      <div className="xl:hidden flex items-center justify-between p-2.5 bg-[var(--color-surface-card)] border-b border-[var(--color-border)] shrink-0 select-none">
        <div className="flex items-center gap-1 p-1 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-full w-full">
          <button
            type="button"
            onClick={() => setMobilePanel("channels")}
            className={`flex-1 py-1.5 px-2.5 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobilePanel === "channels"
                ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold shadow-xs"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <Hash className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Channels</span>
          </button>

          <button
            type="button"
            onClick={() => setMobilePanel("threads")}
            className={`flex-1 py-1.5 px-2.5 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobilePanel === "threads"
                ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold shadow-xs"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <Inbox className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Inbox</span>
            <span className={`text-[10px] font-mono px-1.5 rounded-full ${
              mobilePanel === "threads"
                ? "bg-[#9efc65]/20 text-[#9efc65] dark:bg-[#0b0b0c]/15 dark:text-[#0b0b0c] font-bold"
                : "bg-[var(--color-surface-card)] text-[var(--color-text-muted)]"
            }`}>
              {messages.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobilePanel("chat")}
            className={`flex-1 py-1.5 px-2.5 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              mobilePanel === "chat"
                ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold shadow-xs"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Chat</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* ── 1. COLUMN 1: INBOXES & CHANNELS (LEFT SIDEBAR) ── */}
      <div className={`w-full xl:w-64 shrink-0 flex-col bg-[var(--color-surface)] border-r border-[var(--color-border)] select-none ${
        mobilePanel === "channels" ? "flex" : "hidden xl:flex"
      }`}>
        {/* ── DISCORD / SLACK STYLE ORGANIZATION SELECTOR HEADER ── */}
        <div className="relative border-b border-[var(--color-border)] shrink-0" ref={orgDropdownRef}>
          <button
            type="button"
            onClick={() => setOrgDropdownOpen((prev) => !prev)}
            className="w-full px-3.5 py-3 flex items-center justify-between hover:bg-[var(--color-surface-card)] transition-colors text-left group select-none cursor-pointer"
            title="Click to switch organization"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#122020] border border-[#1e2b2b] flex items-center justify-center font-bold text-xs text-[#9efc65] uppercase shrink-0 overflow-hidden shadow-xs">
                {resolvedActiveOrgLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={resolvedActiveOrgLogo} alt={currentOrg?.name || "Org"} className="w-full h-full object-cover" />
                ) : (
                  <span>{(currentOrg?.name || "O").charAt(0)}</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-xs text-[var(--color-text-primary)] truncate max-w-[130px]">
                    {currentOrg?.name || "Select Organization"}
                  </span>
                  <span className="w-2 h-2 rounded-full bg-[#9efc65] ring-2 ring-[#122020]/15 shrink-0" />
                </div>
                <p className="text-[10px] text-[var(--color-text-muted)] truncate">
                  {currentMembership?.roleLabel || "Member"} • Switch DAO
                </p>
              </div>
            </div>

            <ChevronDown
              className={`w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[var(--color-text-primary)] transition-transform shrink-0 ${
                orgDropdownOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          {/* Dropdown Menu */}
          {orgDropdownOpen && (
            <div className="absolute top-full left-2 right-2 mt-1 bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-2xl shadow-2xl py-1.5 z-50 animate-fade-in">
              <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)] border-b border-[var(--color-border)] flex items-center justify-between">
                <span>Select Organization</span>
                <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">{availableOrgs.length}</span>
              </div>
              <div className="max-h-56 overflow-y-auto custom-scrollbar p-1.5 space-y-0.5">
                {availableOrgs.map((org) => {
                  const isSelected = org._id === activeOrgId;
                  return (
                    <button
                      key={org._id}
                      type="button"
                      onClick={() => {
                        setActiveOrgId(org._id);
                        setOrgDropdownOpen(false);
                        toast.success(`Switched to ${org.name}`);
                      }}
                      className={`w-full px-2.5 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold"
                          : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-6 h-6 rounded-lg bg-[#122020] border border-[#1e2b2b] flex items-center justify-center font-bold text-[11px] text-[#9efc65] shrink-0 overflow-hidden">
                          {resolveMediaUrl(org.logoUrl) ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={resolveMediaUrl(org.logoUrl) || ""} alt={org.name} className="w-full h-full object-cover" />
                          ) : (
                            <span>{org.name.charAt(0)}</span>
                          )}
                        </div>
                        <span className="truncate text-left">{org.name}</span>
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })}
                {availableOrgs.length === 0 && (
                  <div className="px-3 py-3 text-xs text-[var(--color-text-muted)] italic text-center">
                    No other organizations
                  </div>
                )}
              </div>
              <div className="border-t border-[var(--color-border)] mt-1 pt-1 px-1.5">
                <Link
                  href="/dashboard"
                  onClick={() => setOrgDropdownOpen(false)}
                  className="w-full px-2.5 py-1.5 rounded-xl text-[11px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] flex items-center justify-between transition"
                >
                  <span>Manage in Dashboard</span>
                  <ArrowUpRight className="w-3 h-3 text-[var(--color-text-muted)]" aria-hidden="true" />
                </Link>
              </div>
            </div>
          )}
        </div>

        {/* Quick Search Conversations Input */}
        <div className="p-3 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-2 bg-[var(--color-surface-card)] border border-[var(--color-border)] focus-within:border-[#122020] dark:focus-within:border-[#9efc65] rounded-full px-3 py-1.5 text-xs transition">
            <Search className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search conversations..."
              aria-label="Search sidebar conversations"
              className="bg-transparent text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] outline-none w-full"
            />
          </div>
        </div>

        {/* Inboxes Navigation List */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5 custom-scrollbar">
          <div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setActiveChannel("general");
                  setActiveTab("all");
                  setMobilePanel("chat");
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  activeChannel === "general" && activeTab === "all"
                    ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)]"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Inbox className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Inbox</span>
                </span>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                  activeChannel === "general" && activeTab === "all"
                    ? "bg-white/15 text-[#9efc65] dark:bg-[#0b0b0c]/15 dark:text-[#0b0b0c]"
                    : "bg-[var(--color-surface-card)] text-[var(--color-text-secondary)] border border-[var(--color-border)]"
                }`}>
                  {messages.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab("pinned");
                  setMobilePanel("threads");
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === "pinned"
                    ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)]"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pinned</span>
                </span>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                  activeTab === "pinned"
                    ? "bg-white/15 text-[#9efc65] dark:bg-[#0b0b0c]/15 dark:text-[#0b0b0c]"
                    : "bg-[var(--color-surface-card)] text-[var(--color-text-secondary)] border border-[var(--color-border)]"
                }`}>
                  {pinnedMessages.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab("members");
                  setMobilePanel("threads");
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === "members"
                    ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)]"
                }`}
              >
                <span className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Members</span>
                </span>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                  activeTab === "members"
                    ? "bg-white/15 text-[#9efc65] dark:bg-[#0b0b0c]/15 dark:text-[#0b0b0c]"
                    : "bg-[var(--color-surface-card)] text-[var(--color-text-secondary)] border border-[var(--color-border)]"
                }`}>
                  {orgMembers.length}
                </span>
              </button>
            </div>
          </div>

          {/* DAO Channels Section */}
          <div>
            <span className="px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)] block mb-1.5">
              Channels
            </span>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setActiveChannel("general");
                  setMobilePanel("chat");
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  activeChannel === "general"
                    ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] font-semibold"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)]"
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Hash className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">general-discussion</span>
                </span>
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
              </button>

              <Link
                href="/dashboard/dao"
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition-colors"
              >
                <span className="flex items-center gap-2 truncate">
                  <Hash className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  <span className="truncate">dao-governance</span>
                </span>
                <ArrowUpRight className="w-3 h-3 text-[var(--color-text-muted)]" aria-hidden="true" />
              </Link>

              <Link
                href="/dashboard/treasury"
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition-colors"
              >
                <span className="flex items-center gap-2 truncate">
                  <Hash className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  <span className="truncate">treasury-vault</span>
                </span>
                <ArrowUpRight className="w-3 h-3 text-[var(--color-text-muted)]" aria-hidden="true" />
              </Link>

              <Link
                href="/dashboard/approvals"
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition-colors"
              >
                <span className="flex items-center gap-2 truncate">
                  <Hash className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  <span className="truncate">multi-sig-queue</span>
                </span>
                <ArrowUpRight className="w-3 h-3 text-[var(--color-text-muted)]" aria-hidden="true" />
              </Link>

              <Link
                href="/dashboard/audit"
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition-colors"
              >
                <span className="flex items-center gap-2 truncate">
                  <Hash className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  <span className="truncate">cryptographic-audit</span>
                </span>
                <ArrowUpRight className="w-3 h-3 text-[var(--color-text-muted)]" aria-hidden="true" />
              </Link>
            </div>
          </div>

          {/* Views & Accountability */}
          <div>
            <span className="px-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)] block mb-1.5">
              Views
            </span>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setShowChatInfoDrawer(true)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 truncate">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  <span className="truncate">Executive Signers</span>
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--color-surface-card)] text-[var(--color-text-secondary)] border border-[var(--color-border)]">
                  {orgMembers.filter((m) => m.roleLevel <= 2).length || 2}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* User Profile Footer Pill */}
        <div className="p-3 border-t border-[var(--color-border)] bg-[var(--color-surface-card)] flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <ChatAvatar src={user?.avatarUrl} name={user?.displayName || "Me"} size={28} />
              <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#9efc65] border-2 border-[var(--color-surface-card)]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--color-text-primary)] truncate">{user?.displayName || "Member"}</p>
              <p className="text-[10px] text-[var(--color-text-muted)] truncate">{currentMembership?.roleLabel || "Member"}</p>
            </div>
          </div>
          <Link
            href="/dashboard/settings"
            aria-label="Open profile settings"
            className="p-1.5 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] transition"
          >
            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* ── 2. COLUMN 2: CONVERSATION & THREAD LIST (MIDDLE PANEL) ── */}
      <div className={`w-full xl:w-80 shrink-0 flex flex-col bg-[var(--color-surface-card)] border-r border-[var(--color-border)] ${
        mobilePanel === "threads" ? "flex" : "hidden xl:flex"
      }`}>
        {/* Panel Header */}
        <div className="px-4 py-3.5 border-b border-[var(--color-border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobilePanel("channels")}
              className="xl:hidden p-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] flex items-center gap-1 text-xs mr-1 cursor-pointer"
              title="Open Channels"
              aria-label="Open channels sidebar"
            >
              <Hash className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <Inbox className="w-4 h-4 text-[var(--color-text-primary)]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[var(--color-text-primary)] tracking-tight">Inbox</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void fetchChatData(true)}
              className="p-1.5 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] transition cursor-pointer"
              title="Refresh conversation list"
              aria-label="Refresh conversation list"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setMobilePanel("chat")}
              className="xl:hidden px-2.5 py-1 rounded-full bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] flex items-center gap-1 text-xs font-semibold cursor-pointer"
              title="Open Chat"
            >
              <span>Chat</span>
              <MessageSquare className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Segmented Filter Tabs */}
        <div className="flex items-center border-b border-[var(--color-border)] px-3 gap-4 text-xs bg-[var(--color-surface)]">
          <button
            type="button"
            onClick={() => setActiveTab("all")}
            className={`py-2.5 font-medium transition-all cursor-pointer ${
              activeTab === "all"
                ? "text-[var(--color-text-primary)] font-semibold border-b-2 border-[#122020] dark:border-[#9efc65]"
                : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            All ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("pinned")}
            className={`py-2.5 font-medium transition-all cursor-pointer ${
              activeTab === "pinned"
                ? "text-[var(--color-text-primary)] font-semibold border-b-2 border-[#122020] dark:border-[#9efc65]"
                : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            Pinned ({pinnedMessages.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("members")}
            className={`py-2.5 font-medium transition-all cursor-pointer ${
              activeTab === "members"
                ? "text-[var(--color-text-primary)] font-semibold border-b-2 border-[#122020] dark:border-[#9efc65]"
                : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            Members ({orgMembers.length})
          </button>
        </div>

        {/* Thread Cards List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-border)] custom-scrollbar">
          {activeTab === "all" && (
            <>
              {/* Pinned Announcements Section Header */}
              {pinnedMessages.length > 0 && (
                <div className="bg-[#fde589]/25 dark:bg-[#fde589]/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#122020] dark:text-[#fde589] flex items-center gap-1.5">
                  <Pin className="w-3 h-3" aria-hidden="true" />
                  <span>Pinned ({pinnedMessages.length})</span>
                </div>
              )}

              {pinnedMessages.map((pinned) => (
                <div
                  key={`pin-thread-${pinned._id}`}
                  onClick={() => {
                    jumpToMessage(pinned._id);
                    setMobilePanel("chat");
                  }}
                  className="p-3 hover:bg-[var(--color-surface)] cursor-pointer transition-colors border-l-[3px] border-l-[#f8c74a]"
                >
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <ChatAvatar src={pinned.sender?.avatarUrl} name={pinned.sender?.displayName || "Officer"} size={22} />
                      <span className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                        {pinned.sender?.displayName || "Officer"}
                      </span>
                    </div>
                    <span className="text-[10px] text-[var(--color-text-muted)] font-mono shrink-0">
                      {formatChatTime(pinned.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-text-secondary)] line-clamp-2 leading-relaxed">
                    {pinned.content}
                  </p>
                </div>
              ))}

              {/* General Active Chat Discussion Card */}
              <div className="bg-[var(--color-surface)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)] flex items-center gap-1.5">
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>Active Conversation</span>
              </div>

              <div
                onClick={() => setMobilePanel("chat")}
                className="p-3 bg-[var(--color-surface)]/80 border-l-[3px] border-l-[#122020] dark:border-l-[#9efc65] cursor-pointer transition-colors"
              >
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="relative shrink-0">
                      <div className="w-8 h-8 rounded-xl bg-[#122020] flex items-center justify-center text-xs font-bold text-[#9efc65] uppercase overflow-hidden">
                        {(currentOrg?.name || "O").charAt(0)}
                      </div>
                      <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#9efc65] border-2 border-[var(--color-surface-card)]" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-[var(--color-text-primary)] block truncate">
                        {currentOrg?.name || "Organization General"}
                      </span>
                      <span className="text-[10px] text-emerald-700 dark:text-[#9efc65] font-semibold block">
                        Active DAO Channel
                      </span>
                    </div>
                  </div>
                  <span className="text-[10px] text-[var(--color-text-muted)] font-mono shrink-0">
                    {messages.length > 0 ? formatChatTime(messages[messages.length - 1].createdAt) : "Just now"}
                  </span>
                </div>
                <p className="text-xs text-[var(--color-text-secondary)] line-clamp-2 leading-relaxed pl-10">
                  {messages.length > 0 ? messages[messages.length - 1].content : "No messages yet. Start the conversation!"}
                </p>
              </div>

              {/* Recent Active Members in Chat */}
              {recentSenders.length > 0 && (
                <>
                  <div className="bg-[var(--color-surface)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                    Recent Participants
                  </div>
                  {recentSenders.map((msg) => (
                    <div
                      key={`sender-${msg._id}`}
                      onClick={() => {
                        jumpToMessage(msg._id);
                        setMobilePanel("chat");
                      }}
                      className="p-3 hover:bg-[var(--color-surface)] cursor-pointer transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <ChatAvatar src={msg.sender?.avatarUrl} name={msg.sender?.displayName || "Member"} size={22} />
                          <span className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                            {msg.sender?.displayName || "Member"}
                          </span>
                        </div>
                        <span className="text-[10px] text-[var(--color-text-muted)] font-mono shrink-0">
                          {formatChatTime(msg.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)] line-clamp-1 leading-relaxed pl-7">
                        {msg.content}
                      </p>
                    </div>
                  ))}
                </>
              )}
            </>
          )}

          {activeTab === "pinned" && (
            <div className="p-2.5 space-y-2">
              {pinnedMessages.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--color-text-muted)]">
                  <Pin className="w-6 h-6 mx-auto mb-2 opacity-50" aria-hidden="true" />
                  No pinned announcements in this channel
                </div>
              ) : (
                pinnedMessages.map((pin) => (
                  <div
                    key={`pinned-tab-${pin._id}`}
                    onClick={() => {
                      jumpToMessage(pin._id);
                      setMobilePanel("chat");
                    }}
                    className="p-3 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-[var(--color-text-primary)]">{pin.sender?.displayName || "Officer"}</span>
                      <span className="text-[10px] font-mono text-[var(--color-text-muted)]">{formatChatTime(pin.createdAt)}</span>
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">{pin.content}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "members" && (
            <div className="p-2.5 space-y-1">
              {isLoadingMembers && orgMembers.length === 0 ? (
                <div className="space-y-2 p-2">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="flex items-center justify-between p-2 rounded-xl bg-[var(--color-surface)] animate-pulse">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-full bg-[var(--color-border)]" />
                        <div className="space-y-1.5">
                          <div className="w-24 h-3 bg-[var(--color-border)] rounded" />
                          <div className="w-12 h-2 bg-[var(--color-border)]/70 rounded" />
                        </div>
                      </div>
                      <div className="w-14 h-4 bg-[var(--color-border)] rounded-full" />
                    </div>
                  ))}
                </div>
              ) : filteredMembers.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--color-text-muted)]">
                  <Users className="w-6 h-6 mx-auto mb-2 opacity-50" aria-hidden="true" />
                  {threadSearch.trim() ? "No members matching your search" : "No members found in this organization"}
                </div>
              ) : (
                filteredMembers.map((m) => {
                  const badge = getRoleBadge(m.roleLevel, m.roleLabel);
                  const isOnline = onlineUserIds.includes(m._id);
                  return (
                    <div
                      key={`member-tab-${m._id}`}
                      className="p-2.5 rounded-xl hover:bg-[var(--color-surface)] flex items-center justify-between gap-2 text-xs transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative shrink-0">
                          <ChatAvatar src={m.avatarUrl} name={m.displayName || "Member"} size={26} />
                          {isOnline && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#9efc65] border-2 border-[var(--color-surface-card)]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <span className="font-semibold text-[var(--color-text-primary)] block truncate">{m.displayName || "Member"}</span>
                          <span className={`text-[10px] ${isOnline ? "text-emerald-700 dark:text-[#9efc65] font-semibold" : "text-[var(--color-text-muted)]"}`}>
                            {isOnline ? "Active now" : "Offline"}
                          </span>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[9px] border shrink-0 ${badge.bg}`}>
                        {badge.label}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── 3. COLUMN 3: ACTIVE CONVERSATION & OVERTAKE COMPOSER (MAIN PANEL) ── */}
      <div className={`flex-1 flex flex-col bg-[var(--color-bg)] min-w-0 min-h-0 h-full relative ${
        mobilePanel === "chat" ? "flex" : "hidden xl:flex"
      }`}>
        {/* Top Active Chat Header Bar */}
        <div className="px-4 py-3 bg-[var(--color-surface-card)] border-b border-[var(--color-border)] flex items-center justify-between shadow-xs shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {/* Back button on mobile / tablet */}
            <div className="xl:hidden flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setMobilePanel("threads")}
                className="px-2.5 py-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-primary)] flex items-center gap-1 text-xs font-medium cursor-pointer"
                title="Back to Inbox"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="text-[11px]">Inbox</span>
              </button>
            </div>

            {/* Org Logo / Avatar with Live Dot */}
            <div className="relative group/logo shrink-0">
              <input
                type="file"
                ref={logoInputRef}
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleLogoUpload(e)}
              />
              <button
                type="button"
                onClick={() => {
                  if (canEditOrgBranding) {
                    logoInputRef.current?.click();
                  }
                }}
                disabled={!canEditOrgBranding || isUploadingLogo}
                className={`w-10 h-10 rounded-xl bg-[#122020] border border-[#1e2b2b] flex items-center justify-center text-[#9efc65] font-bold overflow-hidden relative ${
                  canEditOrgBranding ? "cursor-pointer hover:opacity-90" : "cursor-default"
                }`}
                title={canEditOrgBranding ? "Click to change organization emblem" : "Organization Emblem"}
                aria-label={canEditOrgBranding ? "Change organization emblem" : "Organization emblem"}
              >
                {isUploadingLogo ? (
                  <RefreshCw className="w-4 h-4 text-[#9efc65] animate-spin" aria-hidden="true" />
                ) : isLogoVisible && resolvedActiveOrgLogo ? (
                  <Image
                    src={resolvedActiveOrgLogo}
                    alt="Org"
                    width={40}
                    height={40}
                    className="w-full h-full object-cover"
                    unoptimized
                    onError={() => setFailedLogoUrl(activeOrgLogo || null)}
                  />
                ) : (
                  <div className="w-full h-full bg-[#122020] flex items-center justify-center text-[#9efc65] text-sm font-bold uppercase">
                    {(currentOrg?.name || "O").charAt(0)}
                  </div>
                )}

                {canEditOrgBranding && !isUploadingLogo && (
                  <div className="absolute inset-0 bg-black/55 opacity-0 group-hover/logo:opacity-100 flex items-center justify-center transition">
                    <Camera className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                  </div>
                )}
              </button>
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[var(--color-surface-card)] pointer-events-none ${
                  isSocketConnected ? "bg-[#9efc65]" : "bg-[#f8c74a]"
                }`}
                title={isSocketConnected ? "Live Connected" : "Connecting..."}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold text-[var(--color-text-primary)] tracking-tight truncate">
                  {currentOrg?.name || "Organization"} • General
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#122020] text-[#9efc65]">
                  DAO
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-text-secondary)] truncate">
                {onlineUserIds.length > 0 ? `${onlineUserIds.length} online` : "Connected"} • Active DAO • Polygon Amoy
              </p>
            </div>
          </div>

          {/* Quick Header Actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsSearchActive((prev) => !prev)}
              className={`p-2 rounded-full transition border cursor-pointer ${
                isSearchActive
                  ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65]"
                  : "bg-[var(--color-surface)] hover:border-[#122020] dark:hover:border-[#9efc65] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border-[var(--color-border)]"
              }`}
              title="Search conversation"
              aria-label="Toggle message search"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => void fetchChatData(true)}
              className="p-2 rounded-full bg-[var(--color-surface)] hover:border-[#122020] dark:hover:border-[#9efc65] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition border border-[var(--color-border)] cursor-pointer"
              title="Refresh Messages"
              aria-label="Refresh messages"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setShowChatInfoDrawer((prev) => !prev)}
              className={`p-2 rounded-full transition border cursor-pointer ${
                showChatInfoDrawer
                  ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65]"
                  : "bg-[var(--color-surface)] hover:border-[#122020] dark:hover:border-[#9efc65] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border-[var(--color-border)]"
              }`}
              title="Chat details & DAO stats"
              aria-label="Toggle chat details drawer"
            >
              <Info className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Inline Search Bar (when active) */}
        {isSearchActive && (
          <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--color-surface)] border-b border-[var(--color-border)] gap-3">
            <div className="flex items-center gap-2 flex-1">
              <Search className="w-4 h-4 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
              <input
                ref={searchInputRef}
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search messages in this conversation..."
                aria-label="Search messages in conversation"
                className="bg-transparent text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none flex-1"
              />
              {isSearchingServer && <RefreshCw className="w-3.5 h-3.5 text-[var(--color-text-muted)] animate-spin" aria-hidden="true" />}
              {searchQuery && !isSearchingServer && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search query"
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] p-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {searchMatches.length > 0 && (
                <div className="flex items-center gap-1 bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-full px-2.5 py-1 text-xs text-[var(--color-text-primary)]">
                  <span className="font-mono text-[11px] font-bold">
                    {currentMatchIndex + 1}/{searchMatches.length}
                  </span>
                  <button
                    type="button"
                    onClick={handlePrevMatch}
                    className="p-0.5 hover:bg-[var(--color-surface)] rounded-full transition cursor-pointer"
                    title="Previous match"
                    aria-label="Previous search match"
                  >
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMatch}
                    className="p-0.5 hover:bg-[var(--color-surface)] rounded-full transition cursor-pointer"
                    title="Next match"
                    aria-label="Next search match"
                  >
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsSearchActive(false);
                  setSearchQuery("");
                  setSearchMatches([]);
                  setHighlightedMessageId(null);
                }}
                className="px-3 py-1 text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] rounded-full transition cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Pinned Announcement Pill Alert */}
        {pinnedMessages.length > 0 && (
          <div
            onClick={() => jumpToMessage(pinnedMessages[0]._id)}
            className="px-4 py-2 bg-[#fde589]/25 dark:bg-[#fde589]/10 border-b border-[#f8c74a]/40 dark:border-[#fde589]/20 flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-[#fde589]/35 dark:hover:bg-[#fde589]/15 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#122020] text-[#fde589] flex items-center gap-1 shrink-0">
                <Pin className="w-3 h-3" aria-hidden="true" /> Pinned
              </span>
              <p className="text-[var(--color-text-primary)] font-medium truncate">
                {pinnedMessages[0].content}
              </p>
            </div>
            <span className="text-[10px] text-[var(--color-text-secondary)] font-mono shrink-0">
              {pinnedMessages[0].sender?.displayName || "Officer"}
            </span>
          </div>
        )}

        {/* ── MESSAGES CHAT STREAM ── */}
        <div
          ref={messagesContainerRef}
          onScroll={handleMessagesScroll}
          className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6 space-y-4 custom-scrollbar"
        >
          {isLoadingOlder && (
            <div className="flex items-center justify-center py-2 text-xs text-[var(--color-text-muted)] gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>Loading older messages...</span>
            </div>
          )}

          {isLoading ? (
            <div className="flex flex-col items-center justify-center h-full text-[var(--color-text-secondary)] text-sm gap-3">
              <RefreshCw className="w-6 h-6 animate-spin text-[#122020] dark:text-[#9efc65]" aria-hidden="true" />
              <span>Loading organization messages...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center p-8">
              <div className="w-16 h-16 rounded-2xl bg-[#122020] flex items-center justify-center text-[#9efc65] mb-4 shadow-sm">
                <MessageSquare className="w-8 h-8" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-[var(--color-text-primary)] mb-1">
                Welcome to {currentOrg?.name || "Org"} Chat!
              </h3>
              <p className="text-xs text-[var(--color-text-secondary)] max-w-sm leading-relaxed">
                Start the discussion! Send proposals, clarify fund liquidation questions, or share updates with your organization members.
              </p>
            </div>
          ) : (
            messages.map((msg, index) => {
              const isMe = msg.sender?._id === currentUserId;
              const badge = getRoleBadge(msg.roleLevel, msg.roleLabel);
              const senderName = msg.sender?.displayName || "Member";

              const isLastInSequence =
                index === messages.length - 1 ||
                messages[index + 1]?.sender?._id !== msg.sender?._id;

              const otherSeenUsers = (msg.seenBy || []).filter(
                (u) => u._id !== currentUserId && u._id !== msg.sender?._id
              );

              return (
                <div
                  key={msg._id}
                  className={`group flex items-end gap-2.5 ${isMe ? "justify-end" : "justify-start"}`}
                >
                  {/* Left Avatar for other members */}
                  {!isMe && (
                    <div className="w-7 h-7 shrink-0 mb-1 relative">
                      {isLastInSequence ? (
                        <>
                          <ChatAvatar
                            src={msg.sender?.avatarUrl}
                            name={senderName}
                            size={28}
                          />
                          {onlineUserIds.includes(msg.sender?._id || "") && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#9efc65] border-2 border-[var(--color-bg)]" />
                          )}
                        </>
                      ) : (
                        <div className="w-7 h-7" />
                      )}
                    </div>
                  )}

                  {/* Message Bubble Container */}
                  <div className={`max-w-[82%] md:max-w-[65%] flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                    {/* Reply Header if Quoted */}
                    {msg.replyTo ? (
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)] font-medium mb-1 px-1">
                        <Reply className="w-3 h-3" aria-hidden="true" />
                        <span>
                          {isMe
                            ? `You replied to ${msg.replyTo.sender?._id === user?.id ? "yourself" : msg.replyTo.sender?.displayName || "Member"}`
                            : `${senderName} replied to ${msg.replyTo.sender?._id === user?.id ? "you" : msg.replyTo.sender?.displayName || "Member"}`}
                        </span>
                      </div>
                    ) : !isMe ? (
                      <div className="flex items-center gap-1.5 mb-1 px-1">
                        <span className="text-[11px] font-semibold text-[var(--color-text-primary)]">{senderName}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] border ${badge.bg}`}>
                          {badge.label}
                        </span>
                      </div>
                    ) : null}

                    {/* Quoted Message Pill */}
                    {msg.replyTo && (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          if (msg.replyTo?._id) jumpToMessage(msg.replyTo._id);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs max-w-sm mb-1 cursor-pointer select-none transition-all bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:border-[#122020] dark:hover:border-[#9efc65] ${
                          isMe ? "self-end" : "self-start"
                        }`}
                      >
                        <p className="line-clamp-2 text-[12px] leading-snug opacity-90">{msg.replyTo.content}</p>
                      </div>
                    )}

                    {/* Message Bubble + Floating Hover Toolbar */}
                    <div className="relative group/bubble">
                      <div
                        id={`msg-${msg._id}`}
                        onClick={() =>
                          setActiveTimestampMessageId(
                            activeTimestampMessageId === msg._id ? null : msg._id
                          )
                        }
                        className={`px-4 py-2.5 rounded-2xl text-xs leading-relaxed cursor-pointer select-text transition-all ${
                          isMe
                            ? `bg-[#122020] text-white dark:bg-[#9efc65] dark:text-[#0b0b0c] font-normal rounded-tr-xs shadow-xs ${msg.replyTo ? "rounded-tr-xs" : ""}`
                            : `bg-[var(--color-surface-card)] border border-[var(--color-border)] text-[var(--color-text-primary)] rounded-tl-xs shadow-xs ${msg.replyTo ? "rounded-tl-xs" : ""}`
                        } ${msg.isPinned ? "ring-2 ring-[#f8c74a]" : ""} ${
                          highlightedMessageId === msg._id
                            ? "ring-2 ring-[#9efc65] scale-[1.01]"
                            : msg.status === "failed" && isMe
                            ? "ring-2 ring-rose-500/70"
                            : ""
                        }`}
                      >
                        {msg.isPinned && (
                          <div className={`flex items-center gap-1 text-[10px] font-bold mb-1 pb-1 border-b ${
                            isMe
                              ? "text-[#fde589] border-white/15 dark:text-[#122020] dark:border-[#0b0b0c]/15"
                              : "text-amber-700 dark:text-[#fde589] border-[var(--color-border)]"
                          }`}>
                            <Pin className="w-3 h-3" aria-hidden="true" /> Pinned Announcement
                          </div>
                        )}
                        {(() => {
                          const contentStr = typeof msg.content === "string" ? msg.content.trim() : "";
                          const isSafeInlineImage =
                            msg.messageType === "image"
                              ? contentStr.startsWith("data:image/") ||
                                contentStr.startsWith("/uploads/") ||
                                contentStr.startsWith("https://")
                              : contentStr.startsWith("data:image/") ||
                                ((contentStr.startsWith("https://") || contentStr.startsWith("/uploads/")) &&
                                  /^[^\s]+\.(jpeg|jpg|png|gif|webp)(\?[^\s]*)?$/i.test(contentStr));
                          if (!isSafeInlineImage) {
                            return <p className="whitespace-pre-wrap wrap-break-word">{msg.content}</p>;
                          }
                          const imgSrc = contentStr.startsWith("/") ? `${BACKEND_URL}${contentStr}` : contentStr;
                          return (
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedImagePreview(imgSrc);
                              }}
                              className="rounded-xl overflow-hidden my-1 max-w-xs cursor-pointer group/img relative border border-[var(--color-border)] shadow-xs transition-all"
                            >
                              <Image
                                src={imgSrc}
                                alt="Shared photo"
                                width={320}
                                height={240}
                                unoptimized
                                className="w-full max-h-72 object-cover transition-transform duration-200 group-hover/img:scale-105"
                              />
                            </div>
                          );
                        })()}
                      </div>

                      {/* Always-visible Status Row (own messages only) */}
                      {isMe && (
                        <div className="text-[10px] mt-1 font-mono flex items-center gap-1.5 px-1 text-[var(--color-text-muted)] justify-end">
                          <span>{formatChatTime(msg.createdAt)}</span>
                          <MessageStatusIndicator status={deriveStatus(msg)} />
                          {deriveStatus(msg) === "failed" && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleRetryMessage(msg);
                              }}
                              className="flex items-center gap-1 bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 text-[10px] font-bold px-2 py-0.5 rounded-full transition-colors ml-1 cursor-pointer"
                            >
                              <RefreshCw className="w-2.5 h-2.5" aria-hidden="true" />
                              Retry
                            </button>
                          )}
                        </div>
                      )}

                      {/* Hover / Tap / Focus Action Toolbar */}
                      <div
                        className={`absolute top-0 -translate-y-1/2 ${
                          activeTimestampMessageId === msg._id ? "flex" : "hidden"
                        } group-hover/bubble:flex group-focus-within/bubble:flex items-center gap-0.5 p-1 bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-full shadow-lg z-20 ${
                          isMe ? "right-2" : "left-2"
                        }`}
                      >
                        {/* Reply button */}
                        <button
                          type="button"
                          onClick={() => {
                            setReplyingToMessage(msg);
                            textareaRef.current?.focus();
                          }}
                          className="p-1.5 hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] rounded-full transition cursor-pointer"
                          title="Reply to message"
                          aria-label="Reply to message"
                        >
                          <Reply className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setActiveReactingMessageId(
                              activeReactingMessageId === msg._id ? null : msg._id
                            )
                          }
                          className="p-1.5 hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] rounded-full transition cursor-pointer"
                          title="React with emoji"
                          aria-label="React with emoji"
                        >
                          <Smile className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopyText(msg._id, msg.content)}
                          className="p-1.5 hover:bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] rounded-full transition cursor-pointer"
                          title="Copy message"
                          aria-label="Copy message"
                        >
                          {copiedId === msg._id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-[#9efc65]" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>

                        {canPinMessages && (
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(msg)}
                            className={`p-1.5 hover:bg-[var(--color-surface)] rounded-full transition cursor-pointer ${
                              msg.isPinned
                                ? "text-amber-600 dark:text-[#fde589]"
                                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                            }`}
                            title={msg.isPinned ? "Unpin message" : "Pin announcement"}
                            aria-label={msg.isPinned ? "Unpin message" : "Pin announcement"}
                          >
                            {msg.isPinned ? (
                              <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        )}

                        {(isMe || canModerateMessages) && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteMessage(msg._id)}
                            className="p-1.5 hover:bg-rose-500/15 text-[var(--color-text-secondary)] hover:text-rose-500 rounded-full transition cursor-pointer"
                            title="Delete message"
                            aria-label="Delete message"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {/* Emoji Picker Popup */}
                      {activeReactingMessageId === msg._id && (
                        <div
                          className={`absolute -top-12 ${
                            isMe ? "right-0" : "left-0"
                          } flex items-center gap-1 bg-[var(--color-surface-card)] border border-[var(--color-border)] p-1.5 rounded-full shadow-2xl z-30 animate-in zoom-in-90 duration-150`}
                        >
                          {REACTION_EMOJIS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => void handleToggleReaction(msg._id, emoji)}
                              aria-label={`React with ${emoji}`}
                              className="text-lg hover:scale-125 hover:bg-[var(--color-surface)] p-1 rounded-full transition transform cursor-pointer"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Reactions Pills */}
                    {msg.reactions && msg.reactions.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5 px-1">
                        {msg.reactions.map((r, rIdx) => {
                          const hasReacted = r.users.some((u) => u._id === currentUserId);
                          return (
                            <button
                              key={rIdx}
                              type="button"
                              onClick={() => void handleToggleReaction(msg._id, r.emoji)}
                              className={`flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs border transition cursor-pointer ${
                                hasReacted
                                  ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65] font-bold"
                                  : "bg-[var(--color-surface-card)] border-[var(--color-border)] text-[var(--color-text-primary)] hover:border-[#122020] dark:hover:border-[#9efc65]"
                              }`}
                              title={r.users.map((u) => u.displayName || "Member").join(", ")}
                            >
                              <span>{r.emoji}</span>
                              <span className="text-[10px] font-bold font-mono">{r.users.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Seen by avatars */}
                    {isMe && otherSeenUsers.length > 0 && isLastInSequence && (
                      <div
                        className="flex items-center gap-1 mt-1 pr-1 self-end"
                        title={`Seen by ${otherSeenUsers.map((u) => u.displayName || "Member").join(", ")}`}
                      >
                        <span className="text-[9px] text-[var(--color-text-muted)] font-medium mr-0.5">Seen</span>
                        <div className="flex -space-x-1 overflow-hidden">
                          {otherSeenUsers.slice(0, 4).map((u) => (
                            <ChatAvatar
                              key={u._id}
                              src={u.avatarUrl}
                              name={u.displayName || "M"}
                              size={14}
                              className="text-[7px]"
                            />
                          ))}
                        </div>
                        {otherSeenUsers.length > 4 && (
                          <span className="text-[8px] text-[var(--color-text-muted)]">+{otherSeenUsers.length - 4}</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sender Avatar for own messages */}
                  {isMe && (
                    <div className="w-7 h-7 shrink-0 mb-1">
                      {isLastInSequence ? (
                        <ChatAvatar
                          src={msg.sender?.avatarUrl}
                          name={senderName}
                          size={28}
                        />
                      ) : (
                        <div className="w-7 h-7" />
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* ── OVERTAKE COMPOSER (BOTTOM PANEL) ── */}
        <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:p-4 bg-[var(--color-surface-card)] border-t border-[var(--color-border)] shrink-0">
          {!canPostMessages ? (
            <div className="px-4 py-3 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] text-center text-xs text-[var(--color-text-muted)]">
              Read-only viewer access — only active organization members (Level 1–3) can post messages in this channel.
            </div>
          ) : (
          <>
          {/* Mode Switcher Tabs (Reply | Officer Announcement) */}
          <div className="flex items-center gap-4 mb-2 px-1">
            <button
              type="button"
              onClick={() => setComposerTab("reply")}
              className={`text-xs pb-1 font-medium transition-colors cursor-pointer ${
                composerTab === "reply"
                  ? "text-[var(--color-text-primary)] font-semibold border-b-2 border-[#122020] dark:border-[#9efc65]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
              }`}
            >
              Reply
            </button>

            {canPinMessages && (
              <button
                type="button"
                onClick={() => setComposerTab("note")}
                className={`text-xs pb-1 font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                  composerTab === "note"
                    ? "text-[var(--color-text-primary)] font-semibold border-b-2 border-[#122020] dark:border-[#9efc65]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                }`}
              >
                <Pin className="w-3 h-3 text-amber-600 dark:text-[#fde589]" aria-hidden="true" />
                <span>Officer Announcement</span>
              </button>
            )}
          </div>

          {/* Replying Preview Banner */}
          {replyingToMessage && (
            <div className="flex items-center justify-between px-3 py-1.5 mb-2 bg-[var(--color-surface)] border border-[var(--color-border)] border-l-[3px] border-l-[#122020] dark:border-l-[#9efc65] rounded-xl text-xs shadow-xs">
              <div className="flex items-center gap-2 overflow-hidden mr-2">
                <Reply className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                <div className="truncate">
                  <span className="font-semibold text-[var(--color-text-primary)] mr-1.5">
                    Replying to {replyingToMessage.sender?.displayName || "Member"}:
                  </span>
                  <span className="text-[var(--color-text-secondary)] italic">
                    {replyingToMessage.content}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReplyingToMessage(null)}
                className="p-1 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition shrink-0 cursor-pointer"
                title="Cancel reply"
                aria-label="Cancel reply"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Input Card Container */}
          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] focus-within:border-[#122020] dark:focus-within:border-[#9efc65] rounded-2xl p-3 shadow-xs transition-colors">
            <textarea
              ref={textareaRef}
              rows={2}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => {
                setTimeout(() => {
                  messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
                }, 180);
              }}
              placeholder={
                composerTab === "note"
                  ? "Post an official pinned announcement to all organization members..."
                  : replyingToMessage
                  ? `Reply to ${replyingToMessage.sender?.displayName || "message"}... (Enter to send)`
                  : `Type your message... (Enter to send, Shift+Enter for new line)`
              }
              aria-label="Message input"
              className="w-full bg-transparent text-base sm:text-xs text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none resize-none max-h-32 custom-scrollbar"
            />

            {/* Bottom Actions Toolbar inside Card */}
            <div className="flex items-center justify-between pt-2 border-t border-[var(--color-border)] mt-1">
              <div className="flex items-center gap-1 text-[var(--color-text-secondary)]">
                <input
                  type="file"
                  ref={attachmentInputRef}
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleSendAttachment(e)}
                />

                <button
                  type="button"
                  onClick={() => attachmentInputRef.current?.click()}
                  disabled={isUploadingAttachment || isSending}
                  className="p-1.5 rounded-full hover:bg-[var(--color-surface-card)] hover:text-[var(--color-text-primary)] transition disabled:opacity-50 cursor-pointer"
                  title="Attach file or photo"
                  aria-label="Attach photo"
                >
                  {isUploadingAttachment ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Paperclip className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setIsEmojiPickerOpen((prev) => !prev)}
                  className="p-1.5 rounded-full hover:bg-[var(--color-surface-card)] hover:text-[var(--color-text-primary)] transition cursor-pointer"
                  title="Insert emoji"
                  aria-label="Insert emoji"
                >
                  <Smile className="w-4 h-4" aria-hidden="true" />
                </button>

                {isEmojiPickerOpen && (
                  <div className="absolute bottom-16 left-4 flex items-center gap-1 bg-[var(--color-surface-card)] border border-[var(--color-border)] p-1.5 rounded-full shadow-2xl z-30 animate-in zoom-in-95 duration-150">
                    {REACTION_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          setInputText((prev) => prev + emoji);
                          setIsEmojiPickerOpen(false);
                          textareaRef.current?.focus();
                        }}
                        aria-label={`Insert ${emoji}`}
                        className="text-lg hover:scale-125 hover:bg-[var(--color-surface)] p-1 rounded-full transition transform cursor-pointer"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Send Button */}
              <button
                type="button"
                onClick={(e) => void handleSendMessage(e)}
                disabled={!inputText.trim() || isSending}
                className="bg-[#122020] hover:bg-[#1e2b2b] text-[#9efc65] dark:bg-[#9efc65] dark:hover:bg-[#b8fd8c] dark:text-[#0b0b0c] px-4 py-1.5 rounded-full font-semibold text-xs flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-xs cursor-pointer"
              >
                {isSending ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <>
                    <span>Send</span>
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </div>
          </>
          )}
        </div>
      </div>

      {/* ── FULLSCREEN IMAGE PREVIEW MODAL ── */}
      {selectedImagePreview && (
        <div 
          onClick={() => setSelectedImagePreview(null)}
          className="fixed inset-0 z-9999 bg-[#0b0b0c]/85 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in cursor-zoom-out"
        >
          <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setSelectedImagePreview(null)}
              className="absolute -top-12 right-0 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
              title="Close image"
              aria-label="Close image preview"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="rounded-3xl overflow-hidden border border-white/15 shadow-2xl bg-[#0b0b0c]">
              <Image
                src={selectedImagePreview}
                alt="Enlarged photo"
                width={800}
                height={600}
                unoptimized
                className="max-h-[82vh] w-auto object-contain"
              />
            </div>
            <div className="mt-3 flex items-center gap-3">
              {(() => {
                const safeImgHref = getSafeHref(selectedImagePreview);
                return safeImgHref ? (
                  <a
                    href={safeImgHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="chat-image"
                    className="px-5 py-2 rounded-full bg-[#9efc65] hover:bg-[#b8fd8c] text-[#0b0b0c] text-xs font-bold flex items-center gap-2 shadow-sm transition"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" /> Open Full Image
                  </a>
                ) : null;
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── OVERTAKE CHAT INFO DRAWER (SLIDE-OVER) ── */}
      {showChatInfoDrawer && (
        <div className="fixed inset-y-0 right-0 w-full max-w-sm bg-[var(--color-surface-card)] border-l border-[var(--color-border)] shadow-2xl z-50 flex flex-col animate-in slide-in-from-right duration-200">
          {/* Drawer Header */}
          <div className="p-4 border-b border-[var(--color-border)] flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
              <Info className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" /> Chat details
            </h2>
            <button
              type="button"
              onClick={() => setShowChatInfoDrawer(false)}
              className="p-1.5 rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] transition cursor-pointer"
              title="Close info"
              aria-label="Close chat details drawer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Drawer Body Scroll */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
            {/* Org Profile Anchor Header */}
            <div className="ot-anchor-dark ot-dot-matrix rounded-2xl p-5 flex flex-col items-center text-center">
              <div className="relative group/avatar mb-3">
                <div className="w-20 h-20 rounded-2xl bg-[#1e2b2b] border border-white/15 flex items-center justify-center text-[#9efc65] font-bold overflow-hidden shadow-sm">
                  {activeOrgLogo && !failedLogoUrl ? (
                    <Image
                      src={activeOrgLogo.startsWith("/") ? `${BACKEND_URL}${activeOrgLogo}` : activeOrgLogo}
                      alt="Org"
                      width={80}
                      height={80}
                      className="w-full h-full object-cover"
                      unoptimized
                      onError={() => setFailedLogoUrl(activeOrgLogo)}
                    />
                  ) : (
                    <span className="text-2xl">{currentOrg?.name?.charAt(0).toUpperCase() || "O"}</span>
                  )}
                </div>

                {canEditOrgBranding && (
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="absolute -bottom-1 -right-1 p-1.5 bg-[#9efc65] hover:bg-[#b8fd8c] rounded-full text-[#0b0b0c] shadow-md transition cursor-pointer"
                    title="Change picture"
                    aria-label="Change organization picture"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <h3 className="text-base font-bold text-white">{currentOrg?.name}</h3>
              <p className="text-xs text-white/70 mt-0.5">
                {orgMembers.length > 0 ? `${orgMembers.length} members` : "Organization Group"} • Active DAO
              </p>

              {/* Quick Actions */}
              <div className="flex items-center justify-center gap-2 mt-4 w-full">
                <button
                  type="button"
                  onClick={() => {
                    setShowChatInfoDrawer(false);
                    setIsSearchActive(true);
                  }}
                  className="flex-1 py-2 px-2.5 bg-white/10 hover:bg-white/15 border border-white/15 rounded-full text-xs font-medium text-white flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" /> Search
                </button>
                {canEditOrgBranding && (
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="flex-1 py-2 px-2.5 bg-[#9efc65] hover:bg-[#b8fd8c] rounded-full text-xs font-bold text-[#0b0b0c] flex items-center justify-center gap-1.5 transition shadow-sm cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" /> Photo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const wallet =
                      orgFullDetails?.contractAddress ||
                      orgFullDetails?.treasuryWallet ||
                      orgFullDetails?.walletAddress;
                    if (wallet) {
                      void navigator.clipboard.writeText(wallet);
                      toast.success("Treasury contract address copied!");
                    } else {
                      toast.error("No treasury contract address configured yet");
                    }
                  }}
                  className="flex-1 py-2 px-2.5 bg-white/10 hover:bg-white/15 border border-white/15 rounded-full text-xs font-medium text-white flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" /> Copy
                </button>
              </div>
            </div>

            {/* Accordion 1: Chat Info */}
            <div className="border border-[var(--color-border)] rounded-2xl overflow-hidden bg-[var(--color-surface)]">
              <button
                type="button"
                onClick={() => toggleSection("chatInfo")}
                className="w-full p-3.5 flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Info className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" /> Chat info
                </span>
                {openSection.chatInfo ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                )}
              </button>

              {openSection.chatInfo && (
                <div className="p-3.5 border-t border-[var(--color-border)] text-xs space-y-3 text-[var(--color-text-secondary)] bg-[var(--color-surface-card)]">
                  {orgFullDetails?.description && (
                    <div>
                      <span className="text-[10px] uppercase font-bold text-[var(--color-text-muted)] block mb-0.5">Description</span>
                      <p className="text-[var(--color-text-secondary)] leading-relaxed">{orgFullDetails.description}</p>
                    </div>
                  )}

                  <div>
                    <span className="text-[10px] uppercase font-bold text-[var(--color-text-muted)] block mb-0.5">Treasury Address</span>
                    <p className="font-mono text-[11px] text-[var(--color-text-primary)] break-all">
                      {orgFullDetails?.contractAddress ||
                        orgFullDetails?.treasuryWallet ||
                        orgFullDetails?.walletAddress ||
                        "Not deployed yet"}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="p-2.5 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                      <span className="text-[10px] uppercase font-bold text-[var(--color-text-muted)] block mb-0.5">Threshold</span>
                      <span className="font-bold text-[var(--color-text-primary)]">
                        ₱{Number(orgFullDetails?.highValueThreshold || 5000).toLocaleString()}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                      <span className="text-[10px] uppercase font-bold text-[var(--color-text-muted)] block mb-0.5">Approvals</span>
                      <span className="font-bold text-[var(--color-text-primary)]">
                        {orgFullDetails?.requiredApprovals || 2} Signatures
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 2: Chat Members */}
            <div className="border border-[var(--color-border)] rounded-2xl overflow-hidden bg-[var(--color-surface)]">
              <button
                type="button"
                onClick={() => toggleSection("members")}
                className="w-full p-3.5 flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" /> Chat members ({orgMembers.length})
                </span>
                {openSection.members ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                )}
              </button>

              {openSection.members && (
                <div className="p-3 border-t border-[var(--color-border)] space-y-2 max-h-60 overflow-y-auto bg-[var(--color-surface-card)]">
                  {orgMembers.map((m, idx) => {
                    const badge = getRoleBadge(m.roleLevel, m.roleLabel);
                    const mName = m.displayName || "Member";
                    const isOnline = onlineUserIds.includes(m._id);
                    return (
                      <div key={m._id || idx} className="flex items-center justify-between text-xs py-1.5 border-b border-[var(--color-border)] last:border-0">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="relative shrink-0">
                            <ChatAvatar src={m.avatarUrl} name={mName} size={26} />
                            {isOnline && (
                              <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#9efc65] border-2 border-[var(--color-surface-card)]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <span className="font-semibold text-[var(--color-text-primary)] block truncate">{mName}</span>
                            {isOnline && (
                              <span className="text-[10px] text-emerald-700 dark:text-[#9efc65] font-semibold flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-[#9efc65] inline-block" /> Active now
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] border shrink-0 ${badge.bg}`}>
                          {badge.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Accordion 3: Pinned Announcements */}
            <div className="border border-[var(--color-border)] rounded-2xl overflow-hidden bg-[var(--color-surface)]">
              <button
                type="button"
                onClick={() => toggleSection("pinned")}
                className="w-full p-3.5 flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Pin className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" /> Pinned announcements ({pinnedMessages.length})
                </span>
                {openSection.pinned ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                )}
              </button>

              {openSection.pinned && (
                <div className="p-3 border-t border-[var(--color-border)] space-y-2 bg-[var(--color-surface-card)]">
                  {pinnedMessages.length === 0 ? (
                    <p className="text-xs text-[var(--color-text-muted)]">No pinned announcements</p>
                  ) : (
                    pinnedMessages.map((pin) => (
                      <div key={pin._id} className="p-2.5 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl text-xs space-y-1">
                        <p className="text-[var(--color-text-primary)]">{pin.content}</p>
                        <span className="text-[10px] text-[var(--color-text-muted)] font-mono block">
                          Pinned by {pin.sender?.displayName || "Officer"}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Accordion 4: Privacy & Governance */}
            <div className="border border-[var(--color-border)] rounded-2xl overflow-hidden bg-[var(--color-surface)]">
              <button
                type="button"
                onClick={() => toggleSection("privacy")}
                className="w-full p-3.5 flex items-center justify-between text-xs font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-card)] transition cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" /> Privacy & governance
                </span>
                {openSection.privacy ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                )}
              </button>

              {openSection.privacy && (
                <div className="p-3.5 border-t border-[var(--color-border)] text-xs text-[var(--color-text-secondary)] space-y-2 bg-[var(--color-surface-card)] leading-relaxed">
                  <p>All organizational budget votes, multi-sig signoffs, and expense liquidations are cryptographically recorded and decentralized.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      </div>

      {/* ── Delete Message Confirmation Modal ── */}
      <ConfirmModal
        isOpen={Boolean(messageToDeleteId)}
        title="Delete Message"
        message="Are you sure you want to delete this message? This message will be permanently removed from this channel."
        confirmText="Delete Message"
        variant="danger"
        isLoading={isDeletingMessage}
        onConfirm={confirmDeleteMessage}
        onCancel={() => setMessageToDeleteId(null)}
      />
    </div>
  );
}
