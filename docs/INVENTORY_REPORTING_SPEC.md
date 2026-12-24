# DL Inventory Tracker: Inventory Value and COGS Reporting Spec

**Date:** December 24, 2026
**Owner:** Scott Buell
**Replaces:** Phase 2 in DL_Inventory_Session2_Build_Spec.md
**Reporting start date:** January 1, 2027

## Rules for whoever builds this

- Build one stage at a time. Stop after each stage so the output can be reviewed.
- Show every migration's full SQL. Do not run it. Scott runs it in Supabase after review.
- Do not commit or push unless told to.
- Do not add features, labels or files that are not in this spec.
- There is no test database. Local development writes to the live database. Tag test records with the note `Date Test`.
- Inventory stays transaction based. Stock on hand is always the sum of transactions.
- All dates use Eastern Time through `lib/dates.ts`. All reports use `transaction_date`, never `created_at`.
- Keep the English and Spanish labels on the warehouse forms. New warehouse text needs both languages.
- The app does not connect to QuickBooks. The CPA firm makes all QuickBooks entries.

## Facts about the live database

Older handoff documents are wrong on these points.

- `items` has no `unit_cost` column. Cost is text inside `items.description`, in the form `Source: X | Unit cost: $Y | notes`. `item-manager.tsx` and `kit-calculator.tsx` parse it.
- Transaction types are `receive`, `consume`, `adjust` and `return`. There is no `ship` or `count`.
- `bom_items` uses `quantity_required`.
- There is no `reference_number` column. References are inside `notes`.
- Kit shipments are identified only by text in `notes`: `Kit shipment: 4× Kit Name | reference`.
- The table holds more than 1,000 transactions. Supabase returns at most 1,000 rows per request by default. Any code that totals transactions must read every page or calculate in the database.

---

# Stage 1: Cost management

**Goal:** an admin can change any item's cost at any time without altering past periods.

### What the admin can do
- Edit an item's unit cost in Item Manager and choose the date the new cost takes effect. The default is today.
- Add a note explaining the change.
- See the full cost history for each item: date, cost, note, who entered it.
- Correct or remove a cost entry. The history shows who did it and when.
- Update many costs on one screen: a table of all items with an editable cost column, one effective date and one Save button.
- Enter the price paid per unit when receiving stock. The field is optional and visible to admins only.
- Mark an item "Exclude from inventory value." Example: MKT-002 promotional clips.

### How cost is calculated
Each item has a running quantity, a unit cost and a running dollar value. The unit cost changes only when an admin enters a cost change or stock is received with a price.

| Event | Effect |
|---|---|
| Received with a price | Quantity and value both rise. The unit cost becomes the weighted average: value divided by quantity. |
| Received without a price | Added at the current unit cost. |
| Shipped or used | Removed at the current unit cost. |
| Count adjustment | Added or removed at the current unit cost. |
| Admin changes the cost | Stock on hand is revalued at the new cost from the effective date. The difference is reported as "Cost change." |

Calculation rules:
- Process events by date. Within one day: cost changes first, then stock in, then stock out.
- Shipments, adjustments and receipts without a price leave the unit cost exactly as it was. The new running value is the new quantity times the unit cost, rounded to the cent. The movement's value is the new running value minus the old one, so reports always reconcile.
- After an admin cost change, keep the exact cost entered. Do not recalculate it from rounded values.
- When quantity reaches zero, the last movement removes all remaining value. Remember the last unit cost for later use.
- An item with no cost shows "No cost." It is never treated as $0. Reports exclude it from dollar totals and state how many items were excluded.
- Negative stock is valued at the last known cost and flagged.

### Data
- `item_cost_changes`: item, effective date, unit cost, note, created by, created at.
- `receipt_costs`: transaction, unit cost. Kept separate so the warehouse role cannot read it through the transactions table.
- `items.exclude_from_value`: true or false, default false.
- Copy each existing "Unit cost: $Y" from `description` into `item_cost_changes`, effective January 1, 2026. This migration (`007_item_costs.sql`) does not modify `description`, because the live app still reads cost from that text.
- Remove the cost text from `description` in a separate migration, after the new app code is deployed. It must be removed because the warehouse role can read that field. Leave the source and notes unchanged.
- Row level security: only admins can read or write the two cost tables.
- Item Manager and Kit Calculator must read cost from the new tables.

The calculation belongs in one shared, tested module. No page may calculate cost on its own.

---

# Stage 2: Movement classification and controls

**Goal:** every unit that leaves inventory is assigned to a report line.

### Kit shipments
- Save the kit type on each transaction in a new `kit_type_id` column, not only in the note text.
- Fill the column for past shipments by matching the kit name in `notes`. Match the full name, because "STEM Fundamentals - Essentials" is also the beginning of two other kit names. List any rows that do not match.

### Individual shipments and adjustments
- Require a reason. Starting list:
  - Shipments: Part of a kit order (also asks for the kit type), Sold separately, Free replacement, Donation, Marketing or sample, Internal use.
  - Adjustments: Count difference, Damaged or lost, Entry correction.
- Old records without a reason appear as "Unclassified."

### What the admin can do
- Add, rename, reorder or retire reasons.
- Set the report line name for each reason and each kit type. The CPA firm can then receive the names it uses.
- Correct the date, reason, kit type, note or price paid on an existing transaction. Quantity is changed only by an adjustment. Every correction is recorded: old value, new value, who, when.
- Lock a period by setting a "locked through" date. No transaction, correction or cost change dated on or before it can be saved, by any role. An admin can move the date back. Each change of the lock date is recorded. Enforce this in the database as well as in the app.

### Safety change
- Remove the "Level Zero Reset" function and its component. It deletes every transaction, which would erase the accounting history.

---

# Stage 3: Inventory comparison report

**Location:** `/reports`, in the sidebar, admins only. Enforce this on the server.

### Periods
- Type: day, week, month, quarter, year, or custom start and end dates.
- Compare with: previous period, same period last year, or any period the admin chooses.
- Show from 1 to 12 periods side by side in one table. Two is the default.
- A "Balances on dates" mode compares stock on chosen dates only. Example: January 1, 2027 and January 30, 2027.
- A balance on a date includes all activity through the end of that day. A period's opening balance is the balance at the end of the day before it starts.
- A period that has not ended is labeled "to date."

### Three views

**1. Inventory value.** One row per item. For each period: units, unit cost and value. Then change in units, change in value and percent change. A totals row is at the bottom.

**2. Movement.** One row per item for each period, in units and dollars:
opening + received - used ± adjustments ± cost change = closing.
The report checks this equation and shows an error if it does not balance.

**3. COGS by report line.** One row per kit type and one per shipment reason. Count adjustments and cost changes have separate rows. Each row opens to show items, units, unit cost and total.

### Options on every view
- Choose items individually, or filter by product line, kit type, source or active status. Include Select All and Deselect All.
- Group by item, product line or source.
- Show units, dollars or both.
- Choose and reorder columns.
- Hide items with zero stock and no activity.
- Sort by any column.
- Click any number to see the transactions behind it.

Items used in more than one kit type, such as drones, appear once in inventory value. Only their usage is split by kit type.

---

# Stage 4: Saved reports and export

- Save any report setup with a name. Open, rename, copy or delete it later. Relative periods such as "last month" update automatically.
- Set one saved report as the default.
- Share a saved report with all admins or keep it private.
- Export the table exactly as shown to CSV and Excel, including its period dates, filters, the time it was run and any "No cost" warnings.
- Provide a print layout suitable for saving as a PDF.
- Settings page: first month of the fiscal year (default January), reporting start date, default comparison, number of decimals.

---

# Tests that must pass

1. **Tello example.** Opening 0. Receive 250 at $125.00 on December 1. Use 25 in a STEM kit in December. Closing: 225 units, $28,125.00. COGS for that kit type: $3,125.00.
2. **Price change through a receipt.** Hold 288 at $125.00. Receive 100 at $140.00. Value $50,000.00, unit cost $128.87 when rounded. Use 25: COGS $3,221.65. Closing: 363 units, $46,778.35.
3. **Admin cost change.** Hold 100 at $10.00. Set the cost to $12.00 effective February 10. February: opening $1,000.00, cost change $200.00, closing $1,200.00. January is unchanged.
4. **Balances on dates.** January 1 and January 30 each include activity on that day and nothing after it.
5. **Late evening entry.** An entry saved at 11:30 PM Eastern on December 31 is dated December 31.
6. **No cost.** An item without a cost shows "No cost" and the total states that one item is excluded.
7. **More than 1,000 transactions.** Report units match the `current_inventory` view for every item.
8. **Locked period.** With January locked, a transaction dated January 31 is refused in the app and in the database.
9. **Access.** A warehouse user cannot open `/reports` and cannot read any cost.
10. **Similar kit names.** An "Essentials Large Class" shipment is never counted as "Essentials."
