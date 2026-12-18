const User = require("../models/User");
const Notification = require("../models/Notification");
const { sendEmail, escapeHtml } = require("./email");
const notificationQueue = require("./notificationQueue");

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_CHUNK_SIZE = 100;

/**
 * NotificationService
 *
 * Centralized notification engine managing:
 * - Multi-channel delivery (Push via Expo, In-App via DB & WebSocket, Email via Nodemailer)
 * - User notification preference enforcement
 * - Push token batching and automatic dead token cleanup (DeviceNotRegistered)
 * - Structured event-based notification dispatchers with queue worker buffering
 */
class NotificationService {
  /**
   * Cleans up invalid or expired push tokens from a user's record.
   * @param {string} token
   */
  static async removeInvalidPushToken(token) {
    try {
      await User.updateMany(
        { "pushTokens.token": token },
        { $pull: { pushTokens: { token } } }
      );
      console.log(`[NotificationService] Pruned dead push token: ${token.slice(0, 20)}...`);
    } catch (err) {
      console.error("[NotificationService] Error pruning dead push token:", err.message);
    }
  }

  /**
   * Sends push notifications to a list of user IDs while respecting their preferences.
   *
   * @param {string[]} userIds - Array of MongoDB User IDs
   * @param {object} options
   * @param {string} options.title - Notification title
   * @param {string} options.body - Notification message body
   * @param {string} [options.category] - Preference key ('daoProposals', 'approvals', 'transactions', 'chatMentions', 'securityAlerts')
   * @param {string} [options.channelId] - Android notification channel ID
   * @param {object} [options.data] - Extra payload data for deep linking (e.g. { txId, screen })
   */
  static async sendPush(userIds, { title, body, category, channelId, data = {} }) {
    if (!userIds || userIds.length === 0) return;

    try {
      const users = await User.find({
        _id: { $in: userIds },
        "pushTokens.0": { $exists: true },
      })
        .select("pushTokens notificationPreferences")
        .lean();

      // Filter tokens by user preferences
      const tokens = [];
      for (const u of users) {
        const prefs = u.notificationPreferences || {};
        if (prefs.push === false) continue;
        if (category && prefs[category] === false) continue;

        if (u.pushTokens && u.pushTokens.length > 0) {
          for (const pt of u.pushTokens) {
            tokens.push(pt.token);
          }
        }
      }

      if (tokens.length === 0) {
        return;
      }

      const messages = tokens.map((to) => ({
        to,
        sound: "default",
        title,
        body,
        data,
        priority: "high",
        channelId: channelId || "chainbudget-default",
        _displayInForeground: true,
      }));

      const headers = {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      };
      if (process.env.EXPO_ACCESS_TOKEN) {
        headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
      }

      // Send in chunks of 100
      for (let i = 0; i < messages.length; i += EXPO_CHUNK_SIZE) {
        const chunk = messages.slice(i, i + EXPO_CHUNK_SIZE);
        try {
          const response = await fetch(EXPO_PUSH_URL, {
            method: "POST",
            headers,
            body: JSON.stringify(chunk),
          });

          const rawText = await response.text();
          let result = {};
          try {
            result = rawText ? JSON.parse(rawText) : {};
          } catch {
            result = { raw: rawText };
          }

          if (!response.ok) {
            console.error(
              `[NotificationService] Expo Push HTTP ${response.status}:`,
              rawText.slice(0, 300)
            );
            continue;
          }

          if (Array.isArray(result.errors) && result.errors.length > 0) {
            console.error(
              "[NotificationService] Expo Push top-level errors:",
              JSON.stringify(result.errors)
            );
          }

          // Handle dead tokens & log any non-ok ticket errors (e.g. InvalidCredentials, MessageRateExceeded)
          if (result.data && Array.isArray(result.data)) {
            let okCount = 0;
            result.data.forEach((ticket, idx) => {
              if (ticket.status === "ok") {
                okCount++;
                return;
              }
              const targetToken = chunk[idx]?.to;
              console.warn(
                `[NotificationService] Expo ticket error (${ticket.details?.error || "unknown"}):`,
                ticket.message || JSON.stringify(ticket)
              );
              if (ticket.details?.error === "DeviceNotRegistered" && targetToken) {
                NotificationService.removeInvalidPushToken(targetToken);
              }
            });
            if (okCount > 0) {
              console.log(
                `[NotificationService] Dispatched ${okCount}/${chunk.length} push notification(s) [channel=${channelId || "chainbudget-default"}]`
              );
            }
          }
        } catch (chunkErr) {
          console.error(`[NotificationService] Chunk dispatch error:`, chunkErr.message);
        }
      }
    } catch (err) {
      console.error("[NotificationService] Push delivery error:", err.message);
    }
  }

  /**
   * Creates an in-app notification record and broadcasts via Socket.IO.
   *
   * @param {object} params
   * @param {string} params.organizationId
   * @param {string} [params.recipientUserId=null] - Specific user recipient or null for org broadcast
   * @param {string} params.title
   * @param {string} params.message
   * @param {string} [params.type='info'] - 'urgent' | 'blockchain' | 'system' | 'info'
   * @param {object} [params.io] - Socket.io server instance
   * @returns {Promise<object>}
   */
  static async createInAppNotification({ organizationId, recipientUserId = null, title, message, type = "info", io = null }) {
    try {
      const notif = await Notification.create({
        organization: organizationId,
        recipientUser: recipientUserId || null,
        title,
        message,
        type,
        readBy: [],
      });

      if (io) {
        const payload = {
          _id: notif._id,
          title: notif.title,
          message: notif.message,
          type: notif.type,
          organization: organizationId,
          createdAt: notif.createdAt,
        };

        if (recipientUserId) {
          io.to(`user:${recipientUserId.toString()}`).emit("new_notification", payload);
          io.to(`user:${recipientUserId.toString()}`).emit("notification", payload);
        } else if (organizationId) {
          io.to(`org:${organizationId}`).emit("new_notification", payload);
          io.to(`org:${organizationId}`).emit("notification", payload);
        }
      }

      return notif;
    } catch (err) {
      console.error("[NotificationService] Failed to create in-app notification:", err.message);
      return null;
    }
  }

  // ── High-Level Event Handlers (Queue-Backed & Idempotent per L-22) ──────────

  /**
   * Event: Transaction Created / Approval Needed
   */
  static notifyTransactionCreated({ transaction, creator, organization, approverUserIds = [], io = null }) {
    const idempotencyKey = transaction?._id ? `tx_created:${transaction._id}` : undefined;
    return notificationQueue.enqueue(
      "transaction_created",
      async (ctx) => {
        const isUrgent = transaction.urgency === "urgent";
        const title = isUrgent
          ? `🚨 Urgent Approval Needed: ₱${transaction.amount.toLocaleString()}`
          : `New Transaction: ₱${transaction.amount.toLocaleString()}`;
        const body = `${creator.displayName || "A member"} recorded "${transaction.description}" in ${organization.name}.`;

        // 1. In-App Notification (executed once across retries)
        await ctx.runOnce("in_app", () =>
          NotificationService.createInAppNotification({
            organizationId: organization._id,
            title,
            message: body,
            type: isUrgent ? "urgent" : "info",
            io,
          })
        );

        // 2. Push Notification to Approvers (idempotent per recipient)
        for (const approverId of approverUserIds) {
          await ctx.runOnce(`push:${approverId}`, () =>
            NotificationService.sendPush([approverId], {
              title,
              body,
              category: "approvals",
              channelId: "chainbudget-approvals",
              data: {
                txId: transaction._id.toString(),
                screen: "Approvals",
                urgency: transaction.urgency,
              },
            })
          );
        }
      },
      { idempotencyKey }
    );
  }

  /**
   * Event: Approval Action (Approved / Completed)
   */
  static notifyApprovalAction({ transaction, approver, organization, isFinalApproval, io = null }) {
    const idempotencyKey =
      transaction?._id && approver?._id
        ? `approval_action:${transaction._id}:${approver._id}:${isFinalApproval ? "final" : "step"}`
        : undefined;
    return notificationQueue.enqueue(
      "approval_action",
      async (ctx) => {
        const title = isFinalApproval
          ? `Transaction Fully Approved: ₱${transaction.amount.toLocaleString()}`
          : `Approval Recorded: ₱${transaction.amount.toLocaleString()}`;
        const body = `${approver.displayName || "An officer"} approved "${transaction.description}".`;

        // 1. In-App Notification (Targeted specifically to the submitter)
        await ctx.runOnce("in_app", () =>
          NotificationService.createInAppNotification({
            organizationId: organization._id,
            recipientUserId: transaction.submittedBy ? transaction.submittedBy.toString() : null,
            title,
            message: body,
            type: isFinalApproval ? "blockchain" : "info",
            io,
          })
        );

        // 2. Push Notification to Submitter
        if (transaction.submittedBy) {
          const submitterId = transaction.submittedBy.toString();
          await ctx.runOnce(`push:${submitterId}`, () =>
            NotificationService.sendPush([submitterId], {
              title,
              body,
              category: "transactions",
              channelId: "chainbudget-approvals",
              data: {
                txId: transaction._id.toString(),
                screen: "TransactionDetail",
              },
            })
          );
        }
      },
      { idempotencyKey }
    );
  }

  /**
   * Event: DAO Proposal Created
   */
  static notifyDaoProposalCreated({ proposal, creator, organization, memberUserIds = [], io = null }) {
    const idempotencyKey = proposal?._id ? `dao_proposal:${proposal._id}` : undefined;
    return notificationQueue.enqueue(
      "dao_proposal_created",
      async (ctx) => {
        const title = `New DAO Proposal: ${proposal.title}`;
        const body = `${creator.displayName || "A member"} submitted a new budget proposal in ${organization.name}.`;

        // 1. In-App Notification
        await ctx.runOnce("in_app", () =>
          NotificationService.createInAppNotification({
            organizationId: organization._id,
            title,
            message: body,
            type: "system",
            io,
          })
        );

        // 2. Push Notification to Org Members (idempotent per member)
        for (const memberId of memberUserIds) {
          await ctx.runOnce(`push:${memberId}`, () =>
            NotificationService.sendPush([memberId], {
              title,
              body,
              category: "daoProposals",
              channelId: "chainbudget-dao",
              data: {
                proposalId: proposal._id.toString(),
                screen: "DAO",
              },
            })
          );
        }
      },
      { idempotencyKey }
    );
  }

  /**
   * Event: Chat Message Sent (Real-time Status Bar & Lock Screen Notification)
   */
  static notifyChatMessage({ orgId, orgName, sender, content, messageType = "text", recipientUserIds = [] }) {
    if (!recipientUserIds || recipientUserIds.length === 0) return;

    return notificationQueue.enqueue("chat_message", async (ctx) => {
      const senderName = sender?.displayName || "A member";
      const safeContent = typeof content === "string" ? content.trim() : "";
      const preview =
        messageType === "image"
          ? "Sent a photo"
          : safeContent.length > 80
            ? `${safeContent.substring(0, 77)}...`
            : safeContent || "Sent a new message";

      for (const recipientId of recipientUserIds) {
        await ctx.runOnce(`push:${recipientId}`, () =>
          NotificationService.sendPush([recipientId], {
            title: orgName || "Organization Chat",
            body: `${senderName}: ${preview}`,
            category: "chatMentions",
            channelId: "chainbudget-chat",
            data: {
              orgId: orgId.toString(),
              screen: "OrgChat",
            },
          })
        );
      }
    });
  }

  /**
   * Event: Organization Verification Application Decision (Phase 3)
   */
  static notifyOrgApplicationDecision({
    application,
    organization = null,
    decision,
    applicantMessage = "",
    io = null,
  }) {
    const applicantId = String(application.applicant?._id || application.applicant);
    const orgName =
      (application.basics && application.basics.displayName) ||
      (organization && organization.name) ||
      "Your Organization";

    // Immediate real-time WebSocket update to the applicant's personal room
    if (io && applicantId) {
      io.to(`user:${applicantId}`).emit("org_verification_updated", {
        applicationId: String(application._id),
        status: application.status,
        decision,
        applicantMessage,
        organizationId: organization ? String(organization._id) : null,
      });
    }

    const idempotencyKey = application?._id
      ? `org_app_decision:${application._id}:${decision}:${application.status}`
      : undefined;

    return notificationQueue.enqueue(
      "org_application_decision",
      async (ctx) => {
        let title = `Organization Update: ${orgName}`;
        let body = applicantMessage || "Your organization application status has changed.";

        if (decision === "approve") {
          title = `Organization Verified: ${orgName}`;
          body =
            applicantMessage ||
            `"${orgName}" has been verified and provisioned on ChainBudget.`;
        } else if (decision === "needs_info") {
          title = `Action Required: ${orgName}`;
          body =
            applicantMessage ||
            "Please update your organization application with the requested information.";
        } else if (decision === "reject") {
          title = `Application Not Approved: ${orgName}`;
        }

        if (organization && organization._id) {
          await ctx.runOnce("in_app", () =>
            NotificationService.createInAppNotification({
              organizationId: organization._id,
              recipientUserId: applicantId,
              title,
              message: body,
              type: "system",
              io,
            })
          );
        }

        if (applicantId) {
          await ctx.runOnce(`push:${applicantId}`, () =>
            NotificationService.sendPush([applicantId], {
              title,
              body,
              category: "securityAlerts",
              channelId: "chainbudget-system",
              data: {
                applicationId: String(application._id),
                organizationId: organization ? String(organization._id) : undefined,
                screen: "CreateOrganization",
              },
            })
          );
        }

        const email = application.contact && application.contact.email;
        if (email) {
          await ctx.runOnce(`email:${email}`, () => {
            const html = `
              <div style="font-family:Arial,sans-serif;max-width:520px">
                <h2>${escapeHtml(title)}</h2>
                <p>${escapeHtml(body)}</p>
                <p style="font-size:12px;color:#666">Application ID: ${escapeHtml(
                  String(application._id)
                )} · Status: ${escapeHtml(String(application.status))}</p>
              </div>`;
            return sendEmail(email, `ChainBudget — ${title}`, html);
          });
        }
      },
      { idempotencyKey }
    );
  }
}

module.exports = NotificationService;
