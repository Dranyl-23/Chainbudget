"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  Plus,
  X,
  Trash2,
  Shield,
  User as UserIcon,
  Crown,
  CheckCircle2,
  Eye,
  Edit2,
  Loader2,
} from "lucide-react";
import api from "@/lib/api";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import toast from "react-hot-toast";
import TableSkeleton from "@/components/TableSkeleton";
import Portal from "@/components/Portal";
import axios from "axios";
import ConfirmModal from "@/components/ConfirmModal";
import { getErrorMessage } from "@/lib/utils";
import CustomSelect, { CustomSelectOption } from "@/components/CustomSelect";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

const ACCESS_LEVEL_OPTIONS: CustomSelectOption[] = [
  { value: "1", label: "Level 1: Executive Approver", hint: "Required for multi-sig approvals" },
  {
    value: "2",
    label: "Level 2: Finance / Transaction Officer",
    hint: "Create and submit proposals",
  },
  {
    value: "3",
    label: "Level 3: Member / Contributor",
    hint: "View & participate in discussions",
  },
  { value: "4", label: "Level 4: Public Viewer", hint: "Read-only access" },
];

interface UserOrgRef {
  _id?: string;
  name?: string;
}

interface UserMembership {
  organization?: string | UserOrgRef;
  roleLevel: number;
  roleLabel?: string;
  isActive?: boolean;
}

interface MemberMembership {
  organization: string | UserOrgRef;
  roleLevel: number;
  roleLabel: string;
  isActive: boolean;
}

interface Member {
  _id: string;
  walletAddress: string;
  displayName?: string;
  email?: string;
  memberships: MemberMembership[];
}

interface InviteLookupResponse {
  found: boolean;
  displayName?: string;
  hasWallet?: boolean;
  alreadyMember?: boolean;
}

interface AddMemberFormData {
  walletAddress: string;
  displayName: string;
  email: string;
  roleLevel: number;
  roleLabel: string;
}

function getOrgId(org: string | UserOrgRef | undefined): string | undefined {
  if (!org) return undefined;
  return typeof org === "string" ? org : org._id;
}

export default function TeamPage() {
  const { user, activeOrgId } = useAuth();
  const userId = user?.id;
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [editingMember, setEditingMember] = useState<{
    member: Member;
    roleLevel: number;
    roleLabel: string;
  } | null>(null);
  const [isUpdatingRole, setIsUpdatingRole] = useState(false);

  const [formData, setFormData] = useState<AddMemberFormData>({
    walletAddress: "",
    displayName: "",
    email: "",
    roleLevel: 3,
    roleLabel: "",
  });
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupResult, setLookupResult] = useState<InviteLookupResponse | null>(null);
  const autoFilledNameRef = useRef<string>("");
  const lookupSeqRef = useRef<number>(0);
  const lookupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null);
  const [isRemovingMember, setIsRemovingMember] = useState(false);

  const resetAddMemberModal = useCallback(() => {
    if (lookupTimerRef.current) {
      clearTimeout(lookupTimerRef.current);
      lookupTimerRef.current = null;
    }
    lookupSeqRef.current += 1;
    autoFilledNameRef.current = "";
    setLookingUp(false);
    setLookupResult(null);
    setError(null);
    setFormData({ walletAddress: "", displayName: "", email: "", roleLevel: 3, roleLabel: "" });
  }, []);

  useEffect(() => {
    return () => {
      if (lookupTimerRef.current) {
        clearTimeout(lookupTimerRef.current);
      }
      lookupSeqRef.current += 1;
    };
  }, []);

  const orgId = activeOrgId;

  const memberships = (user?.memberships || []) as UserMembership[];
  const currentUserRole =
    memberships.find((m) => getOrgId(m.organization) === orgId)?.roleLevel || 4;

  const canManage = Boolean(user?.isSuperAdmin || currentUserRole === 1);

  const refreshMembers = useCallback(async () => {
    if (!orgId) return;
    try {
      const res = await api.get<Member[]>(`/users/${orgId}/members`);
      const data = res.data || [];
      setMembers(data);
      writeScopedCache("session", "team", userId, orgId, data);
    } catch (err: unknown) {
      console.error("Failed to refresh members:", err);
    }
  }, [orgId, userId]);

  useEffect(() => {
    if (!orgId) return;

    let isCancelled = false;

    const loadMembers = async () => {
      await Promise.resolve();
      if (isCancelled) return;

      const cached = readScopedCache<Member[]>("session", "team", userId, orgId);
      if (cached) {
        setMembers(cached);
        setLoading(false);
      } else {
        setMembers([]);
        setLoading(true);
      }

      try {
        setPageError(null);
        const res = await api.get<Member[]>(`/users/${orgId}/members`);
        const data = res.data || [];
        if (!isCancelled) {
          setMembers(data);
          writeScopedCache("session", "team", userId, orgId, data);
        }
      } catch (err: unknown) {
        console.error("Failed to fetch members:", err);
        if (!isCancelled) {
          setPageError(getErrorMessage(err, "Failed to load team members."));
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void loadMembers();

    return () => {
      isCancelled = true;
    };
  }, [orgId, userId]);

  const handleIdentifierChange = useCallback(
    (value: string) => {
      if (lookupTimerRef.current) {
        clearTimeout(lookupTimerRef.current);
        lookupTimerRef.current = null;
      }

      const trimmed = value.trim();
      const isValidLookup = Boolean(orgId) && (WALLET_RE.test(trimmed) || EMAIL_RE.test(trimmed));

      if (!isValidLookup) {
        lookupSeqRef.current += 1;
        setLookingUp(false);
        setLookupResult(null);
        const prevAuto = autoFilledNameRef.current;
        autoFilledNameRef.current = "";
        setFormData((prev) => ({
          ...prev,
          email: value,
          displayName: prevAuto && prev.displayName === prevAuto ? "" : prev.displayName,
        }));
        return;
      }

      setFormData((prev) => ({ ...prev, email: value }));
      const seq = ++lookupSeqRef.current;
      lookupTimerRef.current = setTimeout(async () => {
        setLookingUp(true);
        try {
          let data: InviteLookupResponse | null = null;
          try {
            const res = await api.get<InviteLookupResponse>(`/users/${orgId}/invite-lookup`, {
              params: { identifier: trimmed },
            });
            data = res.data;
          } catch (primaryErr: unknown) {
            // Backward-compatible fallback if backend has not yet deployed /invite-lookup
            if (axios.isAxiosError(primaryErr) && primaryErr.response?.status === 404) {
              const fallbackUrl = WALLET_RE.test(trimmed)
                ? `/users/by-wallet/${encodeURIComponent(trimmed)}`
                : `/users/by-email/${encodeURIComponent(trimmed)}`;
              try {
                const fbRes = await api.get<{ displayName?: string; walletAddress?: string }>(
                  fallbackUrl
                );
                const rawName = (fbRes.data?.displayName || "").trim();
                const cleanName =
                  rawName === "New User" || rawName === "New Member" ? "" : rawName;
                data = {
                  found: true,
                  displayName: cleanName,
                  hasWallet: Boolean(fbRes.data?.walletAddress),
                  alreadyMember: false,
                };
              } catch (fbErr: unknown) {
                if (axios.isAxiosError(fbErr) && fbErr.response?.status === 404) {
                  data = { found: false, displayName: "", hasWallet: false, alreadyMember: false };
                } else {
                  throw fbErr;
                }
              }
            } else {
              throw primaryErr;
            }
          }

          if (seq !== lookupSeqRef.current) return;

          setLookupResult(data);

          if (data?.found) {
            const fetchedName = (data.displayName || "").trim();
            const prevAuto = autoFilledNameRef.current;
            autoFilledNameRef.current = fetchedName;
            setFormData((prev) => {
              const canOverwrite = !prev.displayName.trim() || prev.displayName === prevAuto;
              if (!canOverwrite) return prev;
              return { ...prev, displayName: fetchedName };
            });
          } else if (autoFilledNameRef.current) {
            const prevAuto = autoFilledNameRef.current;
            autoFilledNameRef.current = "";
            setFormData((prev) =>
              prev.displayName === prevAuto ? { ...prev, displayName: "" } : prev
            );
          }
        } catch (err: unknown) {
          if (seq !== lookupSeqRef.current) return;
          setLookupResult(null);
          if (!axios.isAxiosError(err) || err.response?.status !== 404) {
            console.warn("Member identifier lookup failed:", err);
          }
        } finally {
          if (seq === lookupSeqRef.current) {
            setLookingUp(false);
          }
        }
      }, 400);
    },
    [orgId]
  );

  const handleAddMember = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!formData.email.trim()) {
      setError("Email or Wallet Address is required.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await api.post(`/users/${orgId}/invite`, {
        identifier: formData.email.trim(),
        displayName: formData.displayName.trim(),
        roleLevel: Number(formData.roleLevel),
        roleLabel: formData.roleLabel.trim() || "Member",
      });
      toast.success("Team member added successfully!");
      setShowAddModal(false);
      resetAddMemberModal();
      await refreshMembers();
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Failed to add member."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEditRole = (member: Member) => {
    const membership = member.memberships.find((m) => getOrgId(m.organization) === orgId);
    setEditingMember({
      member,
      roleLevel: membership?.roleLevel || 3,
      roleLabel: membership?.roleLabel || "",
    });
  };

  const handleUpdateRole = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingMember || !orgId) return;

    setIsUpdatingRole(true);
    try {
      await api.put(`/users/${orgId}/members/${editingMember.member._id}/role`, {
        roleLevel: Number(editingMember.roleLevel),
        roleLabel: editingMember.roleLabel,
      });
      toast.success("Member role updated successfully!");
      setEditingMember(null);
      await refreshMembers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to update member role."));
    } finally {
      setIsUpdatingRole(false);
    }
  };

  const handleRemoveMember = (member: Member) => {
    setMemberToRemove(member);
  };

  const confirmRemoveMember = async () => {
    if (!memberToRemove) return;
    setIsRemovingMember(true);
    try {
      await api.delete(`/users/${orgId}/members/${memberToRemove._id}`);
      setMembers((prev) => prev.filter((m) => m._id !== memberToRemove._id));
      toast.success("Member removed");
      setMemberToRemove(null);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to remove member."));
    } finally {
      setIsRemovingMember(false);
    }
  };

  const getRoleBadge = (level: number) => {
    switch (level) {
      case 1:
        return (
          <span className="ot-badge ot-badge-onchain">
            <Crown className="w-3 h-3" aria-hidden="true" /> Executive
          </span>
        );
      case 2:
        return (
          <span className="ot-badge ot-badge-pending">
            <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Approver
          </span>
        );
      case 3:
        return (
          <span className="ot-badge bg-[#ffbcfc] text-[#0b0b0c]">
            <UserIcon className="w-3 h-3" aria-hidden="true" /> Member
          </span>
        );
      case 4:
        return (
          <span className="ot-badge bg-[var(--color-surface)] text-[var(--color-text-muted)] border border-[var(--color-border)]">
            <Eye className="w-3 h-3" aria-hidden="true" /> Public
          </span>
        );
      default:
        return null;
    }
  };

  const currentUserId = user?.id;

  return (
    <>
      <div className="pb-16 animate-fade-in space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="text-[11px] font-mono font-semibold text-[#9efc65] bg-[#122020] px-2.5 py-0.5 rounded-full">
                Soulbound RBAC
              </span>
              <span className="text-xs font-mono text-[var(--color-text-muted)]">
                {members.length} members
              </span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
              Team &amp; permissions
            </h1>
            <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1">
              View and manage organization members, multi-sig roles, and Soulbound access tiers.
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              className="ot-btn-primary self-start sm:self-auto"
              onClick={() => {
                resetAddMemberModal();
                setShowAddModal(true);
              }}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add member</span>
            </button>
          )}
        </header>

        {pageError && (
          <div className="p-4 rounded-2xl bg-rose-500/12 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs">
            {pageError}
          </div>
        )}

        {loading ? (
          <TableSkeleton />
        ) : (
          <div className="ot-table-container">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Role access</th>
                    <th>Position / title</th>
                    {canManage && <th className="text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {[1, 2, 3, 4].map((level) => {
                    const levelMembers = members.filter((member) => {
                      const membership = member.memberships.find(
                        (m) => getOrgId(m.organization) === orgId
                      );
                      return (membership?.roleLevel || 4) === level;
                    });

                    if (levelMembers.length === 0) return null;

                    const levelTitles: Record<number, string> = {
                      1: "Executive Approvers (Level 1)",
                      2: "Finance / Transaction Officers (Level 2)",
                      3: "Members / Contributors (Level 3)",
                      4: "Public Viewers (Level 4)",
                    };

                    return (
                      <React.Fragment key={`level-${level}`}>
                        <tr className="bg-[var(--color-surface)]/70">
                          <td
                            colSpan={canManage ? 4 : 3}
                            className="py-2! text-[11px]! font-display font-semibold text-[var(--color-text-muted)]! uppercase tracking-wider"
                          >
                            {levelTitles[level]}
                          </td>
                        </tr>
                        {levelMembers.map((member) => {
                          const membership = member.memberships.find(
                            (m) => getOrgId(m.organization) === orgId
                          );
                          const isSelf = Boolean(currentUserId && member._id === currentUserId);

                          return (
                            <tr key={member._id}>
                              <td>
                                <div className="flex items-center gap-3">
                                  <div
                                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                      level === 1
                                        ? "bg-[#122020] text-[#9efc65]"
                                        : "bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)]"
                                    }`}
                                  >
                                    {level === 1 ? (
                                      <Shield className="w-4 h-4" aria-hidden="true" />
                                    ) : (
                                      <UserIcon className="w-4 h-4" aria-hidden="true" />
                                    )}
                                  </div>
                                  <div>
                                    <p className="font-mono text-xs font-semibold text-[var(--color-text)]">
                                      {member.walletAddress
                                        ? `${member.walletAddress.slice(0, 6)}...${member.walletAddress.slice(-4)}`
                                        : "No Wallet"}
                                      {isSelf && (
                                        <span className="ml-2 px-2 py-0.5 rounded-full bg-[#9efc65] text-[#0b0b0c] text-[10px] font-display font-bold">
                                          You
                                        </span>
                                      )}
                                    </p>
                                    {member.displayName && (
                                      <p className="text-xs text-[var(--color-text-muted)]">
                                        {member.displayName}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td>{getRoleBadge(level)}</td>
                              <td>
                                <span className="text-xs text-[var(--color-text)] font-medium">
                                  {membership?.roleLabel || "Member"}
                                </span>
                              </td>
                              {canManage && (
                                <td className="text-right">
                                  <div className="flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditRole(member)}
                                      className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
                                      aria-label={`Edit role for ${member.displayName || member.walletAddress}`}
                                    >
                                      <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveMember(member)}
                                      disabled={isSelf}
                                      className={`w-8 h-8 rounded-full inline-flex items-center justify-center transition-colors ${
                                        isSelf
                                          ? "opacity-30 cursor-not-allowed text-[var(--color-text-muted)]"
                                          : "text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                      }`}
                                      aria-label={
                                        isSelf ? "Cannot remove yourself" : "Remove member"
                                      }
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                  {members.length === 0 && (
                    <tr>
                      <td
                        colSpan={canManage ? 4 : 3}
                        className="p-10 text-center text-[var(--color-text-muted)] text-xs"
                      >
                        No members found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ── Add Member Modal ── */}
      {showAddModal && (
        <Portal>
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setShowAddModal(false);
                resetAddMemberModal();
              }
            }}
          >
            <div className="ot-modal-card p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto">
              <div className="flex items-center justify-between mb-5 pb-3.5 border-b border-[var(--color-border)]">
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Add team member
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    resetAddMemberModal();
                  }}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {error && (
                <div className="mb-4 px-3.5 py-2.5 rounded-2xl text-xs text-rose-700 dark:text-rose-300 border border-rose-500/25 bg-rose-500/10">
                  {error}
                </div>
              )}

              <form onSubmit={handleAddMember} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Email or wallet address
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="e.g., user@cjc.edu.ph or 0x123..."
                      className="ot-input pr-10"
                      value={formData.email}
                      onChange={(e) => handleIdentifierChange(e.target.value)}
                      required
                    />
                    {lookingUp && (
                      <Loader2
                        className="w-4 h-4 animate-spin text-[var(--color-text-muted)] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  {lookupResult?.found ? (
                    <div className="mt-2 px-3 py-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {lookupResult.alreadyMember
                          ? `Already a member${lookupResult.displayName ? ` (${lookupResult.displayName})` : ""} — submitting updates their role.`
                          : `Registered account found${lookupResult.displayName ? `: ${lookupResult.displayName}` : ""}.`}
                      </span>
                    </div>
                  ) : lookupResult && !lookupResult.found ? (
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                      Not registered yet — an invite link will be sent when you add them.
                    </p>
                  ) : (
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                      An invite link will be sent if they haven&apos;t linked a wallet yet.
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-[var(--color-text)]">
                      Name
                    </label>
                    {lookupResult?.found &&
                      Boolean(lookupResult.displayName) &&
                      formData.displayName === lookupResult.displayName && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#122020] text-[#9efc65]">
                          Auto-filled
                        </span>
                      )}
                  </div>
                  <input
                    type="text"
                    placeholder="e.g., Alfie Lynard"
                    className="ot-input"
                    value={formData.displayName}
                    onChange={(e) => setFormData({ ...formData, displayName: e.target.value })}
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Access level
                  </label>
                  <CustomSelect
                    value={String(formData.roleLevel)}
                    onChange={(val) => setFormData({ ...formData, roleLevel: Number(val) })}
                    options={ACCESS_LEVEL_OPTIONS}
                  />
                  <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                    Level 1 is required for multi-sig approvals.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Position / title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Treasurer, Secretary"
                    className="ot-input"
                    value={formData.roleLabel}
                    onChange={(e) => setFormData({ ...formData, roleLabel: e.target.value })}
                  />
                </div>

                <div className="flex gap-2.5 pt-3 border-t border-[var(--color-border)]">
                  <button
                    type="button"
                    className="ot-btn-secondary flex-1"
                    onClick={() => {
                      setShowAddModal(false);
                      resetAddMemberModal();
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting} className="ot-btn-primary flex-1">
                    {isSubmitting ? "Saving..." : "Add member"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Edit Role Modal ── */}
      {editingMember && (
        <Portal>
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setEditingMember(null);
            }}
          >
            <div className="ot-modal-card p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4 pb-3.5 border-b border-[var(--color-border)]">
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Edit member role
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="mb-4 p-3.5 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl">
                <p className="text-[11px] text-[var(--color-text-muted)]">
                  Editing permissions for
                </p>
                <p className="font-display text-sm font-semibold text-[var(--color-text)] mt-0.5 truncate">
                  {editingMember.member.displayName ||
                    editingMember.member.email ||
                    editingMember.member.walletAddress}
                </p>
              </div>

              <form onSubmit={handleUpdateRole} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Access level
                  </label>
                  <CustomSelect
                    value={String(editingMember.roleLevel)}
                    onChange={(val) =>
                      setEditingMember({ ...editingMember, roleLevel: Number(val) })
                    }
                    options={ACCESS_LEVEL_OPTIONS}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Position / title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Treasurer, Secretary"
                    className="ot-input"
                    value={editingMember.roleLabel}
                    onChange={(e) =>
                      setEditingMember({ ...editingMember, roleLabel: e.target.value })
                    }
                  />
                </div>

                <div className="flex gap-2.5 pt-3 border-t border-[var(--color-border)]">
                  <button
                    type="button"
                    className="ot-btn-secondary flex-1"
                    onClick={() => setEditingMember(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingRole}
                    className="ot-btn-primary flex-1"
                  >
                    {isUpdatingRole ? "Saving..." : "Save role"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Remove Member Confirmation Modal ── */}
      <ConfirmModal
        isOpen={Boolean(memberToRemove)}
        title="Remove team member"
        message={`Are you sure you want to remove "${
          memberToRemove?.displayName || memberToRemove?.email || "this member"
        }" from the organization? They will lose dashboard and multi-signature authorization rights.`}
        confirmText="Remove member"
        variant="danger"
        isLoading={isRemovingMember}
        onConfirm={confirmRemoveMember}
        onCancel={() => setMemberToRemove(null)}
      />
    </>
  );
}
