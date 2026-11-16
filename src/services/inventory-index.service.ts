import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryMovement } from "../models/InventoryMovement.js";
import { InventorySettings } from "../models/InventorySettings.js";
import { Product } from "../models/Product.js";
import { ProductCategory } from "../models/ProductCategory.js";
import { Warehouse } from "../models/Warehouse.js";

/** Creates required inventory indexes without deleting or replacing collection data. */
export async function ensureInventoryIndexes(): Promise<void> {
  await Promise.all([
    Product.createIndexes(),
    ProductCategory.createIndexes(),
    Warehouse.createIndexes(),
    InventoryBalance.createIndexes(),
    InventoryMovement.createIndexes(),
    InventorySettings.createIndexes(),
  ]);
}
