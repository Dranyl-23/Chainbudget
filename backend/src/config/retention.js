"use strict";

/**
 * L-43: Centralized data retention policy and MongoDB TTL constants.
 *
 * Financial ledger records (Transaction, Approval, Proposal, AuditLog) are kept
 * indefinitely for auditability; however raw IP addresses on AuditLog expire
 * after AUDIT_IP_RETENTION_DAYS, while operational collections (Notification,
 * Feedback, ChatMessage) enforce MongoDB TTL indexes.
 */

const SECONDS_PER_DAY = 24 * 60 * 60;

function parsePositiveInt(raw, fallback) {
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : fallback;
}

const RETENTION_POLICY = Object.freeze({
  NOTIFICATION_TTL_SECONDS: parsePositiveInt(
    process.env.NOTIFICATION_TTL_SECONDS,
    90 * SECONDS_PER_DAY
  ),
  FEEDBACK_TTL_SECONDS: parsePositiveInt(
    process.env.FEEDBACK_TTL_SECONDS,
    365 * SECONDS_PER_DAY
  ),
  CHAT_MESSAGE_TTL_SECONDS: parsePositiveInt(
    process.env.CHAT_MESSAGE_TTL_SECONDS,
    365 * SECONDS_PER_DAY
  ),
  AUDIT_IP_RETENTION_DAYS: parsePositiveInt(
    process.env.AUDIT_IP_RETENTION_DAYS,
    90
  ),
  ORG_DOCUMENT_RETENTION_DAYS: parsePositiveInt(
    process.env.ORG_DOCUMENT_RETENTION_DAYS,
    30
  ),
});

module.exports = {
  SECONDS_PER_DAY,
  RETENTION_POLICY,
};
