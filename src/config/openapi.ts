import {
  extendZodWithOpenApi,
  OpenApiGeneratorV3,
  OpenAPIRegistry,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

// Adds .openapi() to all Zod schemas. Must run before any schema file
// is imported anywhere in the app — imported first in app.ts for this reason.
extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

registry.registerComponent("securitySchemes", "bearerAuth", {
  type: "http",
  scheme: "bearer",
  bearerFormat: "JWT",
});

export const ErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: z.object({
      code: z.string().openapi({ example: "VALIDATION_ERROR" }),
      message: z.string().openapi({ example: "Validation failed" }),
      fields: z.record(z.string(), z.array(z.string())).optional(),
    }),
  })
  .openapi("ErrorResponse");

type OpenApiDocument = ReturnType<OpenApiGeneratorV3["generateDocument"]>;

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
});

// 400 for routes with input, 401 for protected ones: added once, not per route.
const addCommonErrorResponses = (document: OpenApiDocument): OpenApiDocument => {
  for (const pathItem of Object.values(document.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];

      if (!operation) continue;

      const hasInput = Boolean(operation.requestBody) || (operation.parameters?.length ?? 0) > 0;

      if (hasInput && !operation.responses["400"]) {
        operation.responses["400"] = errorResponse("Invalid input (body, path or query)");
      }

      if (operation.security?.length && !operation.responses["401"]) {
        operation.responses["401"] = errorResponse("Missing, invalid or expired access token");
      }
    }
  }

  return document;
};

export const generateOpenApiDocument = () => {
  const generator = new OpenApiGeneratorV3(registry.definitions);

  return addCommonErrorResponses(
    generator.generateDocument({
      openapi: "3.0.0",
      info: {
        title: "Maintenance & Inventory Management API",
        version: "1.0.0",
        description:
          "REST API for managing equipment, inventory, maintenance tasks, and notifications.",
      },
      servers: [{ url: "/api/v1" }],
      tags: [
        { name: "Auth", description: "Registration, login, token rotation" },
        { name: "Users", description: "User profiles and role management" },
        { name: "Assets", description: "Physical equipment registry and maintenance history" },
        { name: "Inventory", description: "Equipment and stock management" },
        {
          name: "Meters",
          description: "Usage counters on assets (hours, km, cycles) and their readings",
        },
        { name: "Tasks", description: "Maintenance task assignment and tracking" },
        { name: "Notifications", description: "User notifications" },
        {
          name: "Reports",
          description: "Operational analytics across assets, tasks, and inventory",
        },
        {
          name: "Reorders",
          description:
            "Inventory replenishment orders, auto-raised when stock hits the reorder point",
        },
        {
          name: "Work Order Requests",
          description: "Maintenance requests submitted for manager triage into tasks",
        },
      ],
    }),
  );
};
