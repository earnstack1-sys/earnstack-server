import mongoose from "mongoose";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryMovement } from "../models/InventoryMovement.js";
import { Product } from "../models/Product.js";
import { StoreDiscount } from "../models/StoreDiscount.js";
import { StoreOrder } from "../models/StoreOrder.js";
import { ApiError } from "../utils/ApiError.js";

export async function permanentlyDeleteProduct(businessId: string, productId: string): Promise<void> {
  if (!mongoose.isValidObjectId(productId))
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const product = await Product.findOne({ _id: productId, businessId });
  if (!product) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");

  const [stock, movement, order] = await Promise.all([
    InventoryBalance.exists({ businessId, productId, quantityOnHand: { $ne: 0 } }),
    InventoryMovement.exists({ businessId, productId }),
    StoreOrder.exists({ businessId, "items.productId": product._id }),
  ]);
  if (stock || movement || order) {
    throw new ApiError(
      409,
      "This product has stock or transaction history and cannot be permanently deleted. Clear any remaining stock, then archive it to remove it from active use while preserving records.",
      "PRODUCT_HAS_HISTORY",
    );
  }

  await Promise.all([
    InventoryBalance.deleteMany({ businessId, productId }),
    StoreDiscount.updateMany(
      { businessId, eligibleProductIds: product._id },
      { $pull: { eligibleProductIds: product._id } },
    ),
  ]);
  await Product.deleteOne({ _id: product._id, businessId });
}
