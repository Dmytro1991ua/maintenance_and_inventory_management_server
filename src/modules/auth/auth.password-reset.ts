import { redis } from "../../config";
import { PASSWORD_RESET_TOKEN_TTL_SECONDS } from "./auth.constants";
import { getPasswordResetTokenKey, getUserPasswordResetKey } from "./auth.utils";

// One live reset link per user, indexed by the per-user key. Each change is one
// Lua script, so overlapping requests can't leave an unindexed link alive.
const TOKEN_KEY_PREFIX = getPasswordResetTokenKey("");

const REPLACE_SCRIPT = `
local old = redis.call("GET", KEYS[1])
if old then redis.call("DEL", ARGV[4] .. old) end
redis.call("SET", ARGV[4] .. ARGV[1], ARGV[2], "EX", ARGV[3])
redis.call("SET", KEYS[1], ARGV[1], "EX", ARGV[3])
`;

const REVOKE_SCRIPT = `
local old = redis.call("GET", KEYS[1])
if old then redis.call("DEL", ARGV[1] .. old) end
redis.call("DEL", KEYS[1])
`;

const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then redis.call("DEL", KEYS[1]) end
`;

/** Stores a new reset link for the user, cancelling the one before. */
export const replacePasswordReset = async (userId: string, token: string): Promise<void> => {
  await redis.eval(
    REPLACE_SCRIPT,
    1,
    getUserPasswordResetKey(userId),
    token,
    userId,
    PASSWORD_RESET_TOKEN_TTL_SECONDS,
    TOKEN_KEY_PREFIX,
  );
};

/** Cancels the user's outstanding reset link, if any. */
export const revokePasswordReset = async (userId: string): Promise<void> => {
  await redis.eval(REVOKE_SCRIPT, 1, getUserPasswordResetKey(userId), TOKEN_KEY_PREFIX);
};

/** After a link is used: drops the index if it still names that link. */
export const releasePasswordReset = async (userId: string, token: string): Promise<void> => {
  await redis.eval(RELEASE_SCRIPT, 1, getUserPasswordResetKey(userId), token);
};
