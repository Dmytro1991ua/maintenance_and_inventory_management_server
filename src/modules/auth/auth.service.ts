import bcrypt from "bcrypt";
import jwt, { type SignOptions } from "jsonwebtoken";
import { v4 as uuid } from "uuid";

import { env, logger, redis } from "../../config";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../errors";
import { UserStatus } from "../../generated/prisma/client";
import { emailService } from "../../shared/email.service";
import { invitesRepository } from "../users/invites.repository";
import { BCRYPT_SALT_ROUNDS, DUMMY_HASH, REFRESH_TOKEN_TTL_SECONDS } from "./auth.constants";
import { releasePasswordReset, replacePasswordReset } from "./auth.password-reset";
import { authRepository } from "./auth.repository";
import {
  AcceptInviteInput,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from "./auth.schemas";
import { getPasswordResetTokenKey, getRefreshTokenKey, getUserSessionKey } from "./auth.utils";

const storeRefreshToken = async (userId: string, tokenId: string, token: string): Promise<void> => {
  // Pipeline: three operations writes in one Redis round trip
  await redis
    .pipeline()
    .set(getRefreshTokenKey(userId, tokenId), token, "EX", REFRESH_TOKEN_TTL_SECONDS)
    .sadd(getUserSessionKey(userId), tokenId)
    .expire(getUserSessionKey(userId), REFRESH_TOKEN_TTL_SECONDS)
    .exec();
};

const deleteRefreshToken = async (userId: string, tokenId: string): Promise<void> => {
  // Pipeline: two operations deletes in one Redis round trip
  await redis
    .pipeline()
    .del(getRefreshTokenKey(userId, tokenId))
    .srem(getUserSessionKey(userId), tokenId)
    .exec();
};

const revokeAllSessions = async (userId: string): Promise<void> => {
  // Fetch token IDs first — needed to build the delete pipeline.
  // A read-then-delete cannot be batched into a single pipeline.
  const tokenIds = await redis.smembers(getUserSessionKey(userId));

  if (tokenIds.length === 0) return;

  await redis
    .pipeline()
    .del(...tokenIds.map((id) => getRefreshTokenKey(userId, id)), getUserSessionKey(userId))
    .exec();
};

const signAccessToken = (userId: string, userName: string, roles: string[]): string =>
  jwt.sign({ UserInfo: { id: userId, userName, roles } }, env.ACCESS_TOKEN_SECRET, {
    expiresIn: env.ACCESS_TOKEN_EXPIRES_IN as SignOptions["expiresIn"],
  });

const signRefreshToken = (userId: string, tokenId: string): string =>
  jwt.sign({ sub: userId, jti: tokenId }, env.REFRESH_TOKEN_SECRET, {
    expiresIn: env.REFRESH_TOKEN_EXPIRES_IN as SignOptions["expiresIn"],
  });

// Atomic, so two refreshes with one token can't both get it.
const CLAIM_REFRESH_TOKEN_SCRIPT = `
local token = redis.call("GET", KEYS[1])
if token then
  redis.call("DEL", KEYS[1])
  redis.call("SREM", KEYS[2], ARGV[1])
end
return token
`;

const claimRefreshToken = async (userId: string, tokenId: string): Promise<boolean> => {
  const token = await redis.eval(
    CLAIM_REFRESH_TOKEN_SCRIPT,
    2,
    getRefreshTokenKey(userId, tokenId),
    getUserSessionKey(userId),
    tokenId,
  );

  return token !== null;
};

const RESET_LINK_INVALID_MESSAGE = "Reset link is invalid or has expired";

export const authService = {
  register: async (input: RegisterInput) => {
    const [existingEmail, existingUserName] = await Promise.all([
      authRepository.findByEmail(input.email),
      authRepository.findByUserName(input.userName),
    ]);

    if (existingEmail) throw new ConflictError("Email already in use");
    if (existingUserName) throw new ConflictError("Username already taken");

    const hashedPassword = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

    const user = await authRepository.create({
      ...input,
      password: hashedPassword,
    });

    // Never return the password hash — even hashed
    return { id: user.id, userName: user.userName, email: user.email };
  },
  login: async (input: LoginInput) => {
    const user = await authRepository.findByEmail(input.email);

    // Always run bcrypt even when the user doesn't exist.
    // Without this, "user not found" returns in ~1ms while "wrong password"
    // takes ~300ms — a timing difference that reveals which emails are registered.
    const match = await bcrypt.compare(input.password, user?.password ?? DUMMY_HASH);

    if (!user || !match) throw new UnauthorizedError("Invalid credentials");
    if (user.status === UserStatus.INACTIVE)
      throw new ForbiddenError("Your account has been deactivated");

    // Unique identifier for a refresh-token session (jti)
    // Allows tracking, rotating, and revoking individual login sessions per device
    const tokenId = uuid();

    const roles = user.roles.map(String);

    const accessToken = signAccessToken(user.id, user.userName, roles);
    const refreshToken = signRefreshToken(user.id, tokenId);

    await storeRefreshToken(user.id, tokenId, refreshToken);

    return { accessToken, refreshToken, roles };
  },
  refresh: async (incomingToken: string) => {
    // Verify first: a forged token never touches Redis.
    let decodedToken: jwt.JwtPayload | string;

    try {
      decodedToken = jwt.verify(incomingToken, env.REFRESH_TOKEN_SECRET);
    } catch (err) {
      if (err instanceof jwt.JsonWebTokenError) throw new UnauthorizedError("Invalid token");

      throw err;
    }

    if (typeof decodedToken === "string" || !decodedToken.sub || !decodedToken.jti) {
      throw new UnauthorizedError("Invalid token");
    }

    const { sub: userId, jti: tokenId } = decodedToken;

    // The user is read before the token is used up: a database failure here must
    // leave the token valid, or the client's retry looks like a replay.
    const user = await authRepository.findById(userId);

    if (!user) {
      await revokeAllSessions(userId);

      throw new UnauthorizedError("Invalid token");
    }

    if (user.status === UserStatus.INACTIVE) {
      await revokeAllSessions(userId);

      throw new ForbiddenError("Your account has been deactivated");
    }

    // Signed but already used: a replay, so log out every device.
    if (!(await claimRefreshToken(userId, tokenId))) {
      logger.warn({ userId }, "Refresh token reuse attack detected — wiping all sessions");

      // Still 401, not 500, if the wipe fails.
      await revokeAllSessions(userId).catch((err: unknown) =>
        logger.error({ err }, "Failed to wipe sessions during reuse attack"),
      );

      throw new UnauthorizedError("Invalid token");
    }

    // Refresh Token Rotation — the old token is already gone, a new pair is issued.
    const newTokenId = uuid();
    const roles = user.roles.map(String);

    const newAccessToken = signAccessToken(user.id, user.userName, roles);
    const newRefreshToken = signRefreshToken(user.id, newTokenId);

    await storeRefreshToken(user.id, newTokenId, newRefreshToken);

    return { accessToken: newAccessToken, refreshToken: newRefreshToken, roles };
  },
  logout: async (incomingToken: string): Promise<void> => {
    const decodedToken = jwt.decode(incomingToken) as jwt.JwtPayload | null;

    // Malformed token — silently succeed.
    // Cookie is cleared by the controller regardless, so user is logged out.
    if (!decodedToken?.sub || !decodedToken?.jti) return;

    try {
      await deleteRefreshToken(decodedToken.sub, decodedToken.jti);
    } catch (err) {
      // Log but never throw — logout must always succeed from the user's perspective
      logger.error({ err }, "Failed to delete refresh token on logout");
    }
  },

  forgotPassword: async (input: ForgotPasswordInput): Promise<void> => {
    const user = await authRepository.findByEmail(input.email);

    // Always return silently — never reveal whether the email is registered.
    // The caller gets 204 regardless, so there's no timing difference to exploit.
    if (!user) return;

    // Only the newest link works: storing it cancels the one before.
    const token = uuid();
    await replacePasswordReset(user.id, token);

    const resetUrl = `${env.APP_URL}/reset-password?token=${token}`;

    try {
      await emailService.sendPasswordReset(user.email, resetUrl);
    } catch (err) {
      // Best-effort — don't expose email-delivery failures to the caller.
      // The token stays in Redis; user can request another reset if email doesn't arrive.
      logger.error({ err, userId: user.id }, "Failed to send password reset email");
    }
  },

  resetPassword: async (input: ResetPasswordInput): Promise<void> => {
    const tokenKey = getPasswordResetTokenKey(input.token);
    const userId = await redis.get(tokenKey);

    if (!userId) throw new BadRequestError(RESET_LINK_INVALID_MESSAGE);

    const hashed = await bcrypt.hash(input.newPassword, BCRYPT_SALT_ROUNDS);

    // Single use: only the request that deletes the key goes on.
    if ((await redis.del(tokenKey)) === 0) throw new BadRequestError(RESET_LINK_INVALID_MESSAGE);

    await releasePasswordReset(userId, input.token);

    // The account may have been deleted since the link was sent.
    if (!(await authRepository.findById(userId))) {
      throw new BadRequestError(RESET_LINK_INVALID_MESSAGE);
    }

    await authRepository.updatePassword(userId, hashed);

    // Password reset is a security event — log out all devices
    await revokeAllSessions(userId);
  },

  acceptInvite: async (input: AcceptInviteInput) => {
    const invite = await invitesRepository.findByToken(input.token);

    if (!invite) throw new NotFoundError("Invite not found");
    if (invite.usedAt) throw new BadRequestError("Invite has already been used");
    if (invite.expiresAt < new Date()) throw new BadRequestError("Invite has expired");

    const existingUserName = await authRepository.findByUserName(input.userName);

    if (existingUserName) throw new ConflictError("Username already taken");

    const hashedPassword = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

    const user = await authRepository.create(
      { userName: input.userName, email: invite.email, password: hashedPassword },
      [invite.role],
    );

    await invitesRepository.markUsed(invite.id);

    return { id: user.id, userName: user.userName, email: user.email };
  },
};
