import {
  authenticate,
  errorResponse,
  json,
  requirePermission,
} from "../_lib/authz.js";
import { supabaseAdmin } from "../_lib/supabase-admin.js";

export async function POST(request: Request): Promise<Response> {
  try {
    if (!supabaseAdmin)
      throw Object.assign(new Error("Server unavailable"), { status: 500 });
    const ctx = await authenticate(request);
    const body: any = await request.json();
    const action = new URL(request.url).searchParams.get("action") || "";
    const stationId = String(body.stationId || "");
    if (action === "create-po") {
      await requirePermission(ctx, stationId, "purchase.create");
      const items = Array.isArray(body.items) ? body.items : [];
      if (
        items.length === 0 ||
        !items.every(
          (i: any) =>
            Number(i.quantity) > 0 &&
            Number.isFinite(Number(i.unitCost)) &&
            Number(i.unitCost) >= 0,
        )
      )
        throw Object.assign(
          new Error("Every item needs a quantity above zero and a price"),
          { status: 400 },
        );
      const total = items.reduce(
        (s: number, i: any) =>
          s + Number(i.quantity || 0) * Number(i.unitCost || 0),
        0,
      );
      const { data: po, error } = await supabaseAdmin
        .from("purchase_order_ledger")
        .insert({
          station_id: stationId,
          supplier_id: body.supplierId || null,
          order_number: body.orderNumber || `PO-${Date.now()}`,
          status: body.status || "draft",
          currency: body.currency || "KES",
          ordered_amount: total,
          created_by: ctx.userId,
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      if (items.length) {
        const { error: itemError } = await supabaseAdmin
          .from("purchase_order_items_ledger")
          .insert(
            items.map((i: any) => ({
              purchase_order_id: po.id,
              product_id: i.productId || null,
              fuel_type_id: i.fuelTypeId || null,
              description: i.description || "Item",
              quantity: Number(i.quantity),
              unit_cost: Number(i.unitCost),
            })),
          );
        if (itemError) {
          // Never leave an order behind with no items on it.
          await supabaseAdmin
            .from("purchase_order_ledger")
            .delete()
            .eq("id", po.id);
          throw new Error(itemError.message);
        }
      }
      return json({ success: true, data: po });
    }
    if (action === "receive") {
      await requirePermission(ctx, stationId, "purchase.receive");
      await claimOrderItems(stationId, body);
      const { data: delivery, error } = await supabaseAdmin
        .from("supplier_deliveries")
        .insert({
          station_id: stationId,
          purchase_order_id: body.purchaseOrderId || null,
          supplier_id: body.supplierId || null,
          delivery_note: body.deliveryNote || null,
          tanker_registration: body.tankerRegistration || null,
          received_by: ctx.userId,
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      for (const i of body.items || []) {
        let tankMovementId: null | string = null,
          inventoryMovementId: null | string = null;
        if (i.fuelTypeId) {
          const { data: m, error: me } = await supabaseAdmin
            .from("tank_movements")
            .insert({
              station_id: stationId,
              fuel_type_id: i.fuelTypeId,
              tank_id: i.tankId || null,
              movement_type: "delivery",
              quantity_litres: Number(i.quantity),
              reference_type: "supplier_delivery",
              reference_id: delivery.id,
              unit_cost: i.unitCost ?? null,
              created_by: ctx.userId,
            })
            .select("id")
            .single();
          if (me) throw new Error(me.message);
          tankMovementId = m.id;
        } else if (i.productId) {
          const { data: m, error: me } = await supabaseAdmin
            .from("inventory_movements")
            .insert({
              station_id: stationId,
              product_id: i.productId,
              movement_type: "purchase",
              quantity: Number(i.quantity),
              reference_type: "supplier_delivery",
              reference_id: delivery.id,
              unit_cost: i.unitCost ?? null,
              created_by: ctx.userId,
            })
            .select("id")
            .single();
          if (me) throw new Error(me.message);
          inventoryMovementId = m.id;
          await addToStock({
            stationId,
            productId: i.productId,
            quantity: Number(i.quantity),
            unitCost: i.unitCost ?? null,
            deliveryId: delivery.id,
            userId: ctx.userId,
          });
        }
        await supabaseAdmin.from("supplier_delivery_items").insert({
          delivery_id: delivery.id,
          fuel_type_id: i.fuelTypeId || null,
          product_id: i.productId || null,
          quantity: Number(i.quantity),
          unit_cost: i.unitCost ?? null,
          tank_movement_id: tankMovementId,
          inventory_movement_id: inventoryMovementId,
        });
      }
      if (body.purchaseOrderId) {
        const { data: remaining, error: remainingError } = await supabaseAdmin
          .from("purchase_order_items_ledger")
          .select("quantity,received_quantity")
          .eq("purchase_order_id", body.purchaseOrderId);
        if (remainingError) throw new Error(remainingError.message);
        const fullyReceived = (remaining || []).every(
          (row: any) =>
            Number(row.received_quantity || 0) >= Number(row.quantity || 0),
        );
        await supabaseAdmin
          .from("purchase_order_ledger")
          .update({ status: fullyReceived ? "received" : "part_received" })
          .eq("id", body.purchaseOrderId);
      }
      return json({ success: true, data: delivery });
    }
    return json({ success: false, error: "Unknown action" }, 400);
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * Mark the quantities as received before anything else is written. Each update
 * only succeeds against the quantity that was read, so pressing Receive twice
 * or on two devices cannot add the same goods to stock twice.
 */
async function claimOrderItems(stationId: string, body: any): Promise<void> {
  const items = Array.isArray(body.items) ? body.items : [];
  const bad = (message: string, status = 400) =>
    Object.assign(new Error(message), { status });
  if (items.length === 0 || !items.every((i: any) => Number(i.quantity) > 0))
    throw bad("Enter the quantity received");
  if (!body.purchaseOrderId) return;
  const { data: po, error } = await supabaseAdmin!
    .from("purchase_order_ledger")
    .select("id,status")
    .eq("id", body.purchaseOrderId)
    .eq("station_id", stationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!po) throw bad("Order not found", 404);
  if (po.status === "received" || po.status === "cancelled")
    throw bad(`This order is already ${po.status}`, 409);

  const { data: rows, error: rowsError } = await supabaseAdmin!
    .from("purchase_order_items_ledger")
    .select("id,description,quantity,received_quantity")
    .eq("purchase_order_id", po.id);
  if (rowsError) throw new Error(rowsError.message);
  const byId = new Map((rows || []).map((r: any) => [r.id, r]));
  // Check every line before changing any of them.
  for (const i of items) {
    if (!i.itemId) continue;
    const row: any = byId.get(i.itemId);
    if (!row) throw bad("An item is not on this order");
    const left = Number(row.quantity) - Number(row.received_quantity || 0);
    if (Number(i.quantity) > left)
      throw bad(`${row.description}: only ${left} left to receive`, 409);
  }
  for (const i of items) {
    if (!i.itemId) continue;
    const row: any = byId.get(i.itemId);
    const { data: claimed, error: claimError } = await supabaseAdmin!
      .from("purchase_order_items_ledger")
      .update({
        received_quantity:
          Number(row.received_quantity || 0) + Number(i.quantity),
      })
      .eq("id", i.itemId)
      .eq("received_quantity", row.received_quantity)
      .select("id");
    if (claimError) throw new Error(claimError.message);
    if (!claimed?.length)
      throw bad("Someone else just received this order. Reload it.", 409);
  }
}

/** Raise a product's stock and write the line shown in Stock History. */
async function addToStock(input: {
  stationId: string;
  productId: string;
  quantity: number;
  unitCost: number | null;
  deliveryId: string;
  userId: string;
}): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: product, error } = await supabaseAdmin!
      .from("products")
      .select("stock_quantity,owner_id")
      .eq("id", input.productId)
      .eq("station_id", input.stationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!product) throw new Error("Product not found at this station");
    const before = Number(product.stock_quantity || 0);
    const after = before + input.quantity;
    let update = supabaseAdmin!
      .from("products")
      .update({ stock_quantity: after })
      .eq("id", input.productId);
    // Only against the quantity just read: a sale may happen meanwhile.
    update =
      product.stock_quantity == null
        ? update.is("stock_quantity", null)
        : update.eq("stock_quantity", product.stock_quantity);
    const { data: changed, error: updateError } = await update.select("id");
    if (updateError) throw new Error(updateError.message);
    if (!changed?.length) continue;
    const { error: logError } = await supabaseAdmin!
      .from("inventory_transactions")
      .insert({
        station_id: input.stationId,
        product_id: input.productId,
        transaction_type: "purchase",
        quantity_change: input.quantity,
        previous_quantity: before,
        new_quantity: after,
        unit_cost: input.unitCost,
        reference_id: input.deliveryId,
        reference_type: "supplier_delivery",
        notes: "Shop order received",
        performed_by: input.userId,
        owner_id: product.owner_id,
      });
    if (logError) throw new Error(logError.message);
    return;
  }
  throw new Error("Stock is changing too quickly. Try again.");
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (!supabaseAdmin) throw new Error("Server unavailable");
    const ctx = await authenticate(request);
    const url = new URL(request.url);
    const stationId = String(url.searchParams.get("stationId") || "");
    await requirePermission(ctx, stationId, "station.read");
    let q = supabaseAdmin
      .from("purchase_order_ledger")
      .select("*,purchase_order_items_ledger(*)")
      .eq("station_id", stationId)
      .order("created_at", { ascending: false });
    const status = url.searchParams.get("status");
    if (status) q = q.eq("status", status);
    const { data: orders, error } = await q;
    if (error) throw new Error(error.message);
    const supplierIds = [
      ...new Set((orders || []).map((o: any) => o.supplier_id).filter(Boolean)),
    ];
    let suppliers: any[] = [];
    if (supplierIds.length) {
      const result = await supabaseAdmin
        .from("suppliers")
        .select("id,name,email,phone")
        .in("id", supplierIds);
      if (!result.error) suppliers = result.data || [];
    }
    const supplierMap = new Map(suppliers.map((s: any) => [s.id, s]));
    return json({
      success: true,
      data: (orders || []).map((o: any) => ({
        ...o,
        total_amount: o.ordered_amount,
        purchase_order_items: o.purchase_order_items_ledger || [],
        suppliers: o.supplier_id
          ? supplierMap.get(o.supplier_id) || null
          : null,
      })),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
