import bcrypt from "bcrypt";

import { logger, redis } from "../../config";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../errors";
import { type Prisma, Role, UserStatus } from "../../generated/prisma/client";
import { storageService } from "../../shared/storage.service";
import { findOrThrow } from "../../utils";
import { BCRYPT_SALT_ROUNDS } from "../auth/auth.constants";
import { revokePasswordReset } from "../auth/auth.password-reset";
import { getRefreshTokenKey, getUserSessionKey } from "../auth/auth.utils";
import { USER_NOT_FOUND_MESSAGE } from "./users.constants";
import { usersRepository } from "./users.repository";
import type {
  ChangePassword,
  NotificationPreferencesInput,
  UpdateHourlyRate,
  UpdateRoles,
  UpdateUser,
  UpdateUserStatus,
  UsersQuery,
} from "./users.schemas";
import { mapUserToResponse } from "./users.utils";

// Missing key means enabled (opt-out model — no key = user never touched it = receives notifications)
const toPrefsRecord = (raw: unknown): Record<string, boolean> =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, boolean>) : {};

const normalizePreferences = (raw: unknown) => {
  const stored = toPrefsRecord(raw);
  return {
    LOW_STOCK: stored.LOW_STOCK !== false,
    OUT_OF_STOCK: stored.OUT_OF_STOCK !== false,
    TASK_OVERDUE: stored.TASK_OVERDUE !== false,
    TASK_DUE_SOON: stored.TASK_DUE_SOON !== false,
    REORDER_RAISED: stored.REORDER_RAISED !== false,
    WARRANTY_EXPIRING: stored.WARRANTY_EXPIRING !== false,
    METER_SERVICE_DUE: stored.METER_SERVICE_DUE !== false,
  };
};

const revokeAllSessions = async (userId: string): Promise<void> => {
  const sessionKey = getUserSessionKey(userId);
  const tokenIds = await redis.smembers(sessionKey);

  if (tokenIds.length > 0) {
    await redis
      .pipeline()
      .del(...tokenIds.map((id) => getRefreshTokenKey(userId, id)), sessionKey)
      .exec();
  }
};

const LAST_ADMIN_MESSAGE = "At least one active admin must remain";

// Decides on the locked rows: refuses a change that leaves no active admin.
const assertAnotherAdminRemains =
  (userId: string) =>
  async (tx: Prisma.TransactionClient): Promise<void> => {
    const { isTargetActiveAdmin, otherActiveAdmins } = await usersRepository.lockAdmins(tx, userId);

    if (isTargetActiveAdmin && otherActiveAdmins === 0) {
      throw new ConflictError(LAST_ADMIN_MESSAGE);
    }
  };

export const usersService = {
  findAll: async (query: UsersQuery) => {
    const result = await usersRepository.findAll(query);

    return { ...result, data: result.data.map(mapUserToResponse) };
  },
  findById: async (id: string) => {
    const user = await findOrThrow(() => usersRepository.findById(id), USER_NOT_FOUND_MESSAGE);

    return mapUserToResponse(user);
  },
  // A user can update their own profile.
  // An ADMIN can update any profile.
  // Nobody can update someone else's profile without ADMIN role.
  update: async (
    targetId: string,
    data: UpdateUser,
    requestingUser: { id: string; roles: Role[] },
  ) => {
    const isOwnProfile = requestingUser.id === targetId;
    const isAdmin = requestingUser.roles.includes(Role.ADMIN);

    if (!isOwnProfile && !isAdmin) {
      throw new ForbiddenError("You can only update your own profile");
    }

    const existing = await findOrThrow(
      () => usersRepository.findById(targetId),
      USER_NOT_FOUND_MESSAGE,
    );

    // Only check fields that are actually being changed —
    // avoids false conflicts when user submits their own current values.
    // service-level check is UX optimization — DB UNIQUE constraint is the real guard.
    const conflicts = await usersRepository.findConflicts({
      email: data.email === existing.email ? undefined : data.email,
      userName: data.userName === existing.userName ? undefined : data.userName,
      excludeId: targetId,
    });

    if (conflicts.email) throw new ConflictError("Email already in use");
    if (conflicts.userName) throw new ConflictError("Username already taken");

    return mapUserToResponse(await usersRepository.update(targetId, data));
  },
  // ADMIN only
  // but we also guard here as defense in depth
  updateRoles: async (targetId: string, data: UpdateRoles) => {
    await findOrThrow(() => usersRepository.findById(targetId), USER_NOT_FOUND_MESSAGE);
    const isRemovingAdmin = !data.roles.includes(Role.ADMIN);

    return mapUserToResponse(
      await usersRepository.updateRoles(
        targetId,
        data,
        isRemovingAdmin ? assertAnotherAdminRemains(targetId) : undefined,
      ),
    );
  },
  // ADMIN only
  updateStatus: async (targetId: string, data: UpdateUserStatus, requestingUserId: string) => {
    if (targetId === requestingUserId) {
      throw new ForbiddenError("You cannot change your own status");
    }

    const user = await findOrThrow(
      () => usersRepository.findById(targetId),
      USER_NOT_FOUND_MESSAGE,
    );

    // Also releases their open work.
    if (data.status === UserStatus.INACTIVE && user.status !== UserStatus.INACTIVE) {
      return mapUserToResponse(
        await usersRepository.deactivate(targetId, assertAnotherAdminRemains(targetId)),
      );
    }

    return mapUserToResponse(await usersRepository.updateStatus(targetId, data));
  },

  // ADMIN / MANAGER. Only future time entries use the new rate.
  updateHourlyRate: async (targetId: string, data: UpdateHourlyRate) => {
    await findOrThrow(() => usersRepository.findById(targetId), USER_NOT_FOUND_MESSAGE);

    const user = await usersRepository.updateHourlyRate(targetId, data.hourlyRate);

    return { ...user, hourlyRate: user.hourlyRate?.toFixed(2) ?? null };
  },

  uploadAvatar: async (userId: string, file: Express.Multer.File) => {
    const user = await findOrThrow(() => usersRepository.findById(userId), USER_NOT_FOUND_MESSAGE);

    const avatarUrl = await storageService.uploadAvatar(userId, file.buffer, file.mimetype);
    const updated = mapUserToResponse(await usersRepository.updateAvatar(userId, avatarUrl));

    // Delete the old file only after the new one is saved.
    if (user.avatarUrl) {
      try {
        await storageService.deleteAvatar(user.avatarUrl);
      } catch (err) {
        logger.warn({ err, userId }, "Failed to delete old avatar during upload");
      }
    }

    return updated;
  },

  changePassword: async (userId: string, data: ChangePassword): Promise<void> => {
    const user = await usersRepository.findByIdWithPassword(userId);

    if (!user) throw new UnauthorizedError("Not authenticated");

    const match = await bcrypt.compare(data.currentPassword, user.password);

    if (!match) throw new BadRequestError("Current password is incorrect");

    if (data.currentPassword === data.newPassword) {
      throw new BadRequestError("New password must be different from the current password");
    }

    const hashed = await bcrypt.hash(data.newPassword, BCRYPT_SALT_ROUNDS);

    await usersRepository.updatePassword(userId, hashed);

    // Security event: revoke every session and any open reset link.
    await revokeAllSessions(userId);
    await revokePasswordReset(userId);
  },

  signOutAllDevices: async (userId: string): Promise<void> => {
    await revokeAllSessions(userId);
  },

  getNotificationPreferences: async (userId: string) => {
    const result = await usersRepository.findNotificationPreferences(userId);

    if (!result) throw new NotFoundError(USER_NOT_FOUND_MESSAGE);

    return normalizePreferences(result.notificationPreferences);
  },

  updateNotificationPreferences: async (userId: string, data: NotificationPreferencesInput) => {
    const existing = await usersRepository.findNotificationPreferences(userId);

    if (!existing) throw new NotFoundError(USER_NOT_FOUND_MESSAGE);

    const stored = toPrefsRecord(existing.notificationPreferences);

    const merged = { ...stored, ...data };

    const updated = await usersRepository.updateNotificationPreferences(userId, merged);

    return normalizePreferences(updated.notificationPreferences);
  },

  deleteAccount: async (userId: string): Promise<void> => {
    const user = await findOrThrow(() => usersRepository.findById(userId), USER_NOT_FOUND_MESSAGE);

    // Delete first, so a refusal (last admin) leaves nothing half done.
    await usersRepository.delete(userId, assertAnotherAdminRemains(userId));

    await revokeAllSessions(userId);

    if (user.avatarUrl) {
      try {
        await storageService.deleteAvatar(user.avatarUrl);
      } catch (err) {
        logger.warn({ err, userId }, "Failed to delete avatar during account deletion");
      }
    }
  },

  // ADMIN only
  delete: async (targetId: string, requestingUserId: string) => {
    // Prevent self-deletion — an admin accidentally deleting themselves
    // would lock everyone out if they are the only admin
    if (targetId === requestingUserId) {
      throw new ForbiddenError("You cannot delete your own account");
    }

    await findOrThrow(() => usersRepository.findById(targetId), USER_NOT_FOUND_MESSAGE);

    await usersRepository.delete(targetId, assertAnotherAdminRemains(targetId));
  },
};
