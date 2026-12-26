import { z } from "zod";

import { EmailInput } from "../../shared/email.schema";
import { HourlyRateInput } from "../../shared/money.schema";

export const UsersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
    limit: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
    role: z.enum(["ADMIN", "MANAGER", "TECHNICIAN"]).optional().openapi({ example: "TECHNICIAN" }),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional().openapi({ example: "ACTIVE" }),
    available: z.stringbool().optional().openapi({ example: true }),
    sortBy: z.enum(["createdAt", "userName", "email"]).default("createdAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  })
  .openapi("UsersQuery");

export const UpdateUserStatusSchema = z
  .object({
    status: z.enum(["ACTIVE", "INACTIVE"]).openapi({ example: "INACTIVE" }),
  })
  .strict()
  .openapi("UpdateUserStatusInput");

export const UpdateHourlyRateSchema = z
  .object({
    // Null clears the rate; entries logged afterwards then carry no cost.
    hourlyRate: HourlyRateInput.nullable().openapi({ example: "25.00" }),
  })
  .strict()
  .openapi("UpdateHourlyRateInput");

export const HourlyRateResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({
      id: z.uuid(),
      userName: z.string(),
      hourlyRate: z.string().nullable().openapi({ example: "25.00" }),
    }),
  })
  .openapi("HourlyRateResponse");

export const UpdateUserSchema = z
  .object({
    userName: z
      .string()
      .min(3, { error: "Username must be at least 3 characters" })
      .max(30, { error: "Username must be at most 30 characters" })
      .regex(/^[a-zA-Z0-9_]+$/, {
        error: "Username can only contain letters, numbers and underscores",
      })
      .optional()
      .openapi({ example: "johndoe2" }),
    email: EmailInput.optional().openapi({ example: "newemail@example.com" }),
  })
  .strict()
  .openapi("UpdateUserInput");

export const UpdateRolesSchema = z
  .object({
    roles: z
      .array(z.enum(["ADMIN", "MANAGER", "TECHNICIAN"]))
      .min(1, { error: "At least one role is required" })
      // Duplicates would be stored as given (["ADMIN", "ADMIN"]).
      .transform((roles) => [...new Set(roles)])
      .openapi({ example: ["MANAGER"] }),
  })
  .strict()
  .openapi("UpdateRolesInput");

export const UserIdParamSchema = z.object({
  id: z.uuid({ error: "Invalid user ID" }),
});

export const ChangePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, { error: "Current password is required" })
      .openapi({ example: "OldPassword123" }),
    newPassword: z
      .string()
      .min(8, { error: "Password must be at least 8 characters" })
      .max(64, { error: "Password must be at most 64 characters" })
      .regex(/[A-Z]/, { error: "Password must contain at least one uppercase letter" })
      .regex(/[0-9]/, { error: "Password must contain at least one number" })
      .openapi({ example: "NewPassword456" }),
  })
  .strict()
  .openapi("ChangePasswordInput");

export const NotificationPreferencesSchema = z
  .object({
    LOW_STOCK: z.boolean().optional().openapi({ example: true }),
    OUT_OF_STOCK: z.boolean().optional().openapi({ example: true }),
    TASK_OVERDUE: z.boolean().optional().openapi({ example: false }),
    TASK_DUE_SOON: z.boolean().optional().openapi({ example: true }),
    REORDER_RAISED: z.boolean().optional().openapi({ example: true }),
    WARRANTY_EXPIRING: z.boolean().optional().openapi({ example: true }),
    METER_SERVICE_DUE: z.boolean().optional().openapi({ example: true }),
  })
  .strict()
  .openapi("NotificationPreferencesInput");

// — Response schemas — documentation only ——————————————————————————————————

export const UserSchema = z
  .object({
    id: z.uuid(),
    userName: z.string().openapi({ example: "johndoe" }),
    email: z.email().openapi({ example: "john@example.com" }),
    roles: z.array(z.enum(["ADMIN", "MANAGER", "TECHNICIAN"])),
    status: z.enum(["ACTIVE", "INACTIVE"]).openapi({ example: "ACTIVE" }),
    availability: z
      .enum(["AVAILABLE", "RESERVED", "BUSY"])
      .nullable()
      .openapi({ example: "AVAILABLE", description: "Technicians only. null for ADMIN/MANAGER." }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("User");

export const UserResponseSchema = z
  .object({
    success: z.literal(true),
    data: UserSchema,
  })
  .openapi("UserResponse");

export const UsersListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.array(UserSchema),
    meta: z.object({
      total: z.number(),
      page: z.number(),
      limit: z.number(),
      pages: z.number(),
    }),
  })
  .openapi("UsersListResponse");

export const NotificationPreferencesResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({
      LOW_STOCK: z.boolean(),
      OUT_OF_STOCK: z.boolean(),
      TASK_OVERDUE: z.boolean(),
      TASK_DUE_SOON: z.boolean(),
      REORDER_RAISED: z.boolean(),
      WARRANTY_EXPIRING: z.boolean(),
      METER_SERVICE_DUE: z.boolean(),
    }),
  })
  .openapi("NotificationPreferencesResponse");

export type UsersQuery = z.infer<typeof UsersQuerySchema>;
export type UpdateUser = z.infer<typeof UpdateUserSchema>;
export type UpdateRoles = z.infer<typeof UpdateRolesSchema>;
export type UpdateUserStatus = z.infer<typeof UpdateUserStatusSchema>;
export type UpdateHourlyRate = z.infer<typeof UpdateHourlyRateSchema>;
export type UserIdParam = z.infer<typeof UserIdParamSchema>;
export type ChangePassword = z.infer<typeof ChangePasswordSchema>;
export type NotificationPreferencesInput = z.infer<typeof NotificationPreferencesSchema>;
