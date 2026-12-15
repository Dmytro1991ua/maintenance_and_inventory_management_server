import { Request, Response } from "express";

import type {
  CreateSupplier,
  SupplierIdParam,
  SuppliersQuery,
  UpdateSupplier,
} from "./suppliers.schemas";
import { suppliersService } from "./suppliers.service";

/**
 * Suppliers controller — HTTP layer only.
 */
export const suppliersController = {
  findAll: async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as SuppliersQuery;

    const result = await suppliersService.findAll(query);

    res.json({ success: true, ...result });
  },
  findById: async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params as SupplierIdParam;

    const supplier = await suppliersService.findById(id);

    res.json({ success: true, data: supplier });
  },
  create: async (req: Request, res: Response): Promise<void> => {
    const data = req.body as CreateSupplier;

    const supplier = await suppliersService.create(data);

    res.status(201).json({ success: true, data: supplier });
  },
  update: async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params as SupplierIdParam;
    const data = req.body as UpdateSupplier;

    const supplier = await suppliersService.update(id, data);

    res.json({ success: true, data: supplier });
  },
  delete: async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params as SupplierIdParam;

    await suppliersService.delete(id);

    res.status(204).send();
  },
};
