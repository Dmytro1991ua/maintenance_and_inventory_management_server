-- NOT VALID: checks new writes only, so rows already negative don't fail the deploy.
ALTER TABLE "inventory_items"
  ADD CONSTRAINT "inventory_items_quantity_not_negative" CHECK ("quantity" >= 0) NOT VALID;
