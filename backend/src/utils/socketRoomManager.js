"use strict";

/**
 * L-12: Socket room & presence lifecycle manager.
 *
 * Ensures that whenever a socket re-authenticates (re-binds) to a different or
 * updated identity, all prior `user:*` and `org:*` rooms and online-presence
 * registrations are cleanly vacated before joining the new user's rooms.
 */

function createSocketSession({
  socket,
  User,
  redisService,
  userActiveSockets,
  broadcastOrgOnline,
}) {
  let boundUserId = null;
  let mongoUserId = null;
  const userOrgIds = new Set();

  async function leaveCurrentRoomsAndPresence() {
    if (boundUserId) {
      socket.leave(`user:${boundUserId}`);
    }
    if (mongoUserId && mongoUserId !== boundUserId) {
      socket.leave(`user:${mongoUserId}`);
    }

    const prevOrgIds = [...userOrgIds];
    for (const orgId of prevOrgIds) {
      socket.leave(`org:${orgId}`);
    }
    userOrgIds.clear();

    if (mongoUserId) {
      const userSockets = userActiveSockets.get(mongoUserId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          userActiveSockets.delete(mongoUserId);
          for (const orgId of prevOrgIds) {
            await redisService.removeOrgOnlineUser(orgId, mongoUserId);
            await broadcastOrgOnline(orgId);
          }
        }
      }
    }

    boundUserId = null;
    mongoUserId = null;
    socket.mongoUserId = null;
  }

  async function bindUserToSocket(userId, authSource) {
    if (!userId) return;

    // L-12: Always leave previous user/org rooms and presence before rebinding
    await leaveCurrentRoomsAndPresence();

    boundUserId = userId;
    socket.userId = userId;
    socket.authSource = authSource;
    socket.join(`user:${userId}`);

    try {
      let user;
      if (authSource === "chainbudget" || authSource === "ticket") {
        user = await User.findById(userId).select("_id isActive memberships").lean();
      } else {
        user = await User.findOne({ asgardeoId: userId }).select("_id isActive memberships").lean();
      }
      // P1-8: Reject inactive users and abort if socket disconnected during async DB lookup
      if (user && user.isActive !== false && !socket.disconnected) {
        mongoUserId = user._id.toString();
        socket.mongoUserId = mongoUserId;
        socket.join(`user:${mongoUserId}`);

        if (!userActiveSockets.has(mongoUserId)) {
          userActiveSockets.set(mongoUserId, new Set());
        }
        userActiveSockets.get(mongoUserId).add(socket.id);

        if (user.memberships) {
          for (const m of user.memberships.filter((entry) => entry.isActive)) {
            if (socket.disconnected) break;
            const orgId = (m.organization?._id || m.organization).toString();
            userOrgIds.add(orgId);
            socket.join(`org:${orgId}`);
            await redisService.addOrgOnlineUser(orgId, mongoUserId);
            void broadcastOrgOnline(orgId);
          }
        }
        if (socket.disconnected) {
          await leaveCurrentRoomsAndPresence();
          return;
        }
        socket.emit("authenticated", { userId: mongoUserId });
      }
    } catch (err) {
      console.error("[socket:bindUserToSocket]", err);
    }
  }

  return {
    bindUserToSocket,
    leaveCurrentRoomsAndPresence,
    getMongoUserId: () => mongoUserId,
    userOrgIds,
  };
}

module.exports = { createSocketSession };
