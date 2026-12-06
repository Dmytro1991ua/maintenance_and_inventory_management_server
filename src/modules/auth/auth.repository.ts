import { prisma } from "../../config";
import { Role, User } from "../../generated/prisma/client";
import { changeLogRepository } from "../change-log/change-log.repository";
import { RegisterInput } from "./auth.schemas";

/**
 * Pure DB layer — no business logic, no error handling beyond what Prisma throws.
 * Service layer catches and interprets DB errors.
 */
export const authRepository = {
  findByEmail: (email: string): Promise<User | null> => {
    return prisma.user.findUnique({ where: { email } });
  },

  findById: (id: string): Promise<User | null> => {
    return prisma.user.findUnique({ where: { id } });
  },

  findByUserName: (userName: string): Promise<User | null> => {
    return prisma.user.findUnique({ where: { userName } });
  },

  updatePassword: (id: string, hashedPassword: string): Promise<void> =>
    prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id } });

      await tx.user.update({ where: { id }, data: { password: hashedPassword } });
      await changeLogRepository.record(tx, {
        action: "UPDATE",
        entityType: "USER",
        entityId: id,
        entityLabel: before.userName,
        before,
        after: { password: hashedPassword },
        user: { id, userName: before.userName },
      });
    }),

  create: (data: RegisterInput, roles?: Role[]): Promise<User> =>
    prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          userName: data.userName,
          email: data.email,
          password: data.password,
          roles: roles ?? ["TECHNICIAN"],
        },
      });

      await changeLogRepository.record(tx, {
        action: "CREATE",
        entityType: "USER",
        entityId: user.id,
        entityLabel: user.userName,
        after: user,
        user: { id: user.id, userName: user.userName },
      });

      return user;
    }),
};
