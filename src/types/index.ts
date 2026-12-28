export type Language = 'th' | 'en';
export type SyncStatus = 'online' | 'offline' | 'syncing';

export type BillStatus = 'saved' | 'paid' | 'voided';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type PaymentMethod = 'cash' | 'qr' | 'card' | 'transfer';
export type TableShape = 'square' | 'round' | 'rectangle';
export type TableStylePreset = 'standard' | 'booth' | 'bar';
export type ChairStylePreset = 'dining' | 'stool' | 'armchair' | 'sofa';
export type WageType = 'monthly' | 'daily' | 'hourly';
export type ExpenseType = 'fixed' | 'variable';

export interface BaseDoc {
  id: string;
  createdAt: string; // ISO string
  updatedAt: string; // ISO string
  version: number;
}

export interface SettingsDoc extends BaseDoc {
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  taxId: string;
  receiptHeader: string;
  receiptFooter: string;
  targetFoodCostPercent: number; // e.g. 30 for 30%
  vatPercent: number; // e.g. 7
  serviceChargePercent: number; // e.g. 10
  dailyClosingTime: string; // "04:00" or "00:00"
  qrImageId?: string;
  logoImageId?: string;
  pointsEarnUnitThb: number; // e.g. spend 100 THB get 1 point
  pointsRedeemValueThb: number; // e.g. 1 point = 1 THB discount
  // USALI-style Accounting & Costing Standards
  pricesIncludeVat?: boolean; // Menu prices already include VAT (default false)
  serviceChargeIncludedInPrice?: boolean; // Menu prices include service charge (default false)
  serviceChargeTreatment?: 'staff_pool' | 'retained'; // 'staff_pool' = pass-through, 'retained' = other revenue
  commissionBase?: 'net_food_sales'; // Commission base (default 'net_food_sales')
  commissionVatAsCost?: boolean; // If true, add 7% VAT on platform commission as a cost
  priceRounding?: 1 | 5 | 10; // Suggested price rounding (default 5 THB)
  defaultTicketSize?: number; // Optional default ticket size when no POS orders exist
  operatingDaysPerMonth?: number; // Number of operating days for daily break-even (default 30)
  incomeTaxRatePercent?: number; // Estimated income tax rate % (default 20)
  cogsVarianceThresholdPercent?: number; // Default 3% of net sales
  socialSecurityEnabled?: boolean; // Employer Social Security contribution (default false)
  socialSecurityRatePercent?: number; // Default 5%
  socialSecurityCapWage?: number; // Default 15,000 THB/month cap (750 THB max)
  // Online Ordering & Storefront Configuration
  onlineOrderingEnabled?: boolean;
  onlineDeliveryFee?: number;
  onlinePickupEnabled?: boolean;
  onlineDeliveryEnabled?: boolean;
  onlineEstimatedPrepMinutes?: number;
  onlinePublishDefaultIndex?: boolean;
  onlineLastPublishedAt?: string;
}

export interface IngredientDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  purchaseUnit: string; // 'kg', 'g', 'l', 'ml', 'piece', 'pack'
  purchasePrice: number; // Price per purchase pack/unit
  purchaseQuantity: number; // Quantity in purchase pack (e.g. 5 for 5kg)
  yieldPercent: number; // e.g. 85 for 85% yield after trimming
  baseUnit: 'g' | 'ml' | 'piece'; // Normalized unit
  costPerBaseUnit: number; // Automatic cost per g / ml / piece
  piecesPerPurchaseUnit?: number;
  piecesCountAlreadyYieldAdjusted?: boolean;
  costMethod?: 'latest' | 'average'; // 'latest' = current price, 'average' = avg of last 3 priceHistory
  priceHistory?: { date: string; price: number; yieldPercent: number }[];
}

export interface RecipeIngredientItem {
  ingredientId: string;
  quantity: number; // In base unit of ingredient (g, ml, piece)
}

export interface RecipeSubRecipeItem {
  subRecipeId: string;
  quantity: number; // In output unit of subRecipe
}

export interface RecipePackagingItem {
  packagingId: string;
  quantity: number;
}

export interface SubRecipeDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  outputUnit: string; // 'portion', 'g', 'ml', 'cup'
  outputQuantity: number; // Total output yield from this batch
  ingredients: RecipeIngredientItem[];
  subRecipes?: RecipeSubRecipeItem[]; // nested sub-recipes if any
}

export interface PackagingDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  cost: number;
  unit: string;
}

export interface OptionChoice {
  id: string;
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  price: number; // Additional price
  hasQuantity?: boolean; // Whether this choice uses a quantity multiplier
  quantity?: number; // Default quantity when hasQuantity is true (default: 1)
  cost?: number; // Direct manual or snapshot food cost per 1x choice (THB)
  costMenuId?: string; // Optional linked Food Cost menu ID
  costVariantId?: string; // Optional linked Food Cost variant ID
  costIngredientId?: string; // Optional linked Food Cost ingredient ID
  costIngredientQty?: number; // Quantity of linked Food Cost ingredient (in usageUnit/baseUnit)
  ingredients?: RecipeIngredientItem[]; // Cost lines for choice
}

export interface OptionGroupDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  minSelect: number;
  maxSelect: number;
  order: number;
  costMenuId?: string; // Optional linked Food Cost menu ID (mirrors DishDoc.costMenuId)
  choices: OptionChoice[];
}

export interface DishVariant {
  id: string;
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  price: number;
  costMenuId?: string;
  costVariantId?: string;
  ingredients: RecipeIngredientItem[];
  subRecipes: RecipeSubRecipeItem[];
  packaging: RecipePackagingItem[];
}

export interface DishDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  categoryId: string;
  imageId?: string;
  description?: string;
  descriptionTh?: string;
  descriptionEnManual?: boolean;
  costMenuId?: string;
  variants: DishVariant[]; // At least 1 default variant
  optionGroupIds: string[]; // Attached option groups
  order: number;
  /** Optional 0-based slot index inside the dish's own category 6x20 grid */
  gridSlot?: number;
  /** Optional 0-based slot index inside the "all categories" 6x20 grid */
  allGridSlot?: number;
}

export interface CategoryDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  order: number;
}

export interface ChannelDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  nameEnManual?: boolean;
  type: OrderType;
  commissionPercent: number; // e.g. 30% for delivery platforms
  packagingCost: number; // default packaging cost for channel
  priceMarkupPercent?: number; // e.g. 15 for 15% price markup on channel (default 0)
  gpBase?: 'gross_incl_vat' | 'net_ex_vat';
}

export interface TableDoc extends BaseDoc {
  name: string;
  zoneId: string;
  shape: TableShape;
  chairs: number;
  x: number; // px coordinate in floor plan
  y: number; // px coordinate in floor plan
  width?: number; // custom px width in floor plan
  height?: number; // custom px height in floor plan
  scale?: number; // scale multiplier (default 1)
  rotation?: number; // 0 | 90 | 180 | 270 degrees
  tableStyle?: TableStylePreset; // 'standard' | 'booth' | 'bar'
  itemKind?: 'table' | 'chair'; // separated table vs standalone chair item
  chairStyle?: ChairStylePreset; // 'dining' | 'stool' | 'armchair' | 'sofa'
  presetId?: string; // template preset id
  notes?: string;
  currentBillId?: string | null;
}

export type ZoneType = 'dine_in' | 'takeaway';

export interface ZoneDoc extends BaseDoc {
  name: string;
  nameTh?: string;
  order: number;
  zoneType?: ZoneType;
}

export interface OrderItemOption {
  groupId: string;
  groupName: string;
  choiceId: string;
  choiceName: string;
  choiceNameTh?: string;
  choiceNameEn?: string;
  price: number; // Price snapshot (total for chosen quantity)
  cost: number; // Cost snapshot (total for chosen quantity)
  quantity?: number; // Customer-selected quantity when option allows quantity
}

export interface OrderItem {
  dishId: string;
  dishName: string;
  dishNameTh?: string;
  dishNameEn?: string;
  variantId: string;
  variantName: string;
  variantNameTh?: string;
  variantNameEn?: string;
  unitPrice: number; // Snapshot of variant price (with channel markup if applicable) + options
  dishCostSnapshot: number; // Snapshot of dish cost
  optionsCostSnapshot: number; // Snapshot of options cost
  foodCostSnapshot?: number; // Snapshot of Food COGS only (ingredients + sub-recipes + options)
  packagingCostSnapshot?: number; // Snapshot of packaging only (variant packaging for takeaway/delivery)
  totalUnitCostSnapshot: number; // Food cost + packaging cost snapshot (backward compatibility)
  quantity: number;
  notes?: string;
  options: OrderItemOption[];
  hasRecipe: boolean;
}

export interface PaymentSplit {
  method: PaymentMethod;
  subMethod?: string;
  amount: number;
  tendered?: number; // Cash tendered
  change?: number; // Cash change
}

export interface BillDoc extends BaseDoc {
  billNumber: string; // e.g. "B-20261112-0001"
  status: BillStatus;
  workDate: string; // YYYY-MM-DD following daily closing time
  tableId?: string | null;
  tableName?: string;
  zoneType?: ZoneType;
  channelId: string;
  channelName: string;
  orderType: OrderType;
  items: OrderItem[];
  
  // Financial snapshots
  subtotal: number;
  discountAmount: number;
  memberId?: string | null;
  memberName?: string;
  pointsEarned?: number;
  pointsRedeemed?: number;
  serviceChargeRate: number;
  serviceChargeAmount: number;
  vatRate: number;
  vatAmount: number;
  grandTotal: number;
  netSales: number; // grandTotal - vat - serviceCharge (or subtotal - discount)
  totalFoodCost: number; // Snapshot of food cost for all items
  packagingCost: number;
  platformFee: number;
  
  payments: PaymentSplit[];
  paidAt?: string;
  voidReason?: string;
  voidedAt?: string;
  order?: number;

  // Delivery / Customer snapshot
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;

  // Whole-bill kitchen / staff note
  notes?: string;
}

export interface ExpenseDoc extends BaseDoc {
  title: string;
  titleTh?: string;
  category: 'rent' | 'electricity' | 'water' | 'gas' | 'marketing' | 'repairs' | 'supplies' | 'other';
  amount: number;
  date: string; // YYYY-MM-DD
  endDate?: string; // Optional YYYY-MM-DD end date for recurring expenses
  isFixed: boolean; // Fixed vs Variable
  isRecurring: boolean; // Monthly recurring
  isPayroll?: boolean; // Explicit payroll / staff wages marker (no keyword guessing)
}

export interface EmployeeDoc extends BaseDoc {
  name: string;
  role: string;
  department?: 'kitchen' | 'front_of_house' | 'management';
  roleCategory?: 'direct_kitchen' | 'direct_service' | 'indirect_management';
  wageType: WageType;
  wageAmount: number; // e.g. 15,000 / month or 450 / day or 60 / hour
  workDaysOrHoursPerMonth?: number; // Estimated days or hours for hourly/daily
  benefitsMonthly?: number;
  overtimeHoursMonthly?: number;
  overtimeRateMultiplier?: number;
  phone?: string;
  isActive: boolean;
}

export interface ShiftDoc extends BaseDoc {
  openedAt: string;
  closedAt?: string;
  startingCash: number;
  expectedCash?: number;
  countedCash?: number;
  discrepancy?: number;
  notes?: string;
  status: 'open' | 'closed';
  workDate: string;
}

export interface MemberDoc extends BaseDoc {
  name: string;
  phone: string;
  points: number;
  totalSpent: number;
  visitCount: number;
}

export interface CustomerDoc extends BaseDoc {
  name: string;
  phone: string;
  address: string;
  houseNumber?: string;
  villageName?: string;
  notes?: string;
  printCount?: number;
  lastPrintedAt?: string | number | null;
}

export interface ImageDoc extends BaseDoc {
  dataUrl: string; // Base64 data URL
  sizeBytes: number;
}

export interface DailySummaryDishStat {
  dishId: string;
  dishName: string;
  quantity: number;
  revenue: number;
  cost: number;
}

export interface DailySummaryChannelStat {
  orderCount: number;
  netSales: number;
  grossSales?: number;
  discounts?: number;
  platformFees?: number;
  totalFoodCost?: number;
  packagingCost?: number;
  serviceCharge?: number;
}

export interface DailySummaryDoc extends BaseDoc {
  date: string; // YYYY-MM-DD (matches daily closing time cycle)
  orderCount: number;
  grossSales: number; // subtotal
  discounts: number;
  netSales: number;
  serviceCharge: number;
  vat: number;
  totalFoodCost: number;
  packagingCost: number;
  platformFees: number;
  paymentTotals: Record<PaymentMethod, number>;
  channelTotals: Record<string, DailySummaryChannelStat>;
  dishStats: Record<string, DailySummaryDishStat>;
}

export interface CounterDoc extends BaseDoc {
  count: number;
  workDate: string;
}

// ==========================================
// Online Ordering, Public Storefront & Rider
// ==========================================

export type AppEntryMode = 'owner' | 'customer' | 'rider' | 'staff';
export type OnlineOrderMode = 'pickup' | 'delivery';
export type OnlinePaymentMethod = 'cash' | 'qr_payment';
export type OnlineOrderStatus =
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready_for_pickup'
  | 'out_for_delivery'
  | 'completed'
  | 'cancelled';

export interface PublicDishVariant {
  id: string;
  name: string;
  nameTh?: string;
  price: number;
}

export interface PublicDish {
  id: string;
  name: string;
  nameTh?: string;
  categoryId: string;
  imageId?: string;
  description?: string;
  descriptionTh?: string;
  variants: PublicDishVariant[];
  optionGroupIds: string[];
  order: number;
}

export interface PublicOptionChoice {
  id: string;
  name: string;
  nameTh?: string;
  price: number;
  hasQuantity?: boolean;
  quantity?: number;
}

export interface PublicOptionGroup {
  id: string;
  name: string;
  nameTh?: string;
  minSelect: number;
  maxSelect: number;
  order: number;
  choices: PublicOptionChoice[];
}

export interface PublicCategory {
  id: string;
  name: string;
  nameTh?: string;
  order: number;
}

export interface PublicStoreDoc {
  id: string;
  storeId: string;
  shopName: string;
  shopAddress?: string;
  shopPhone?: string;
  qrImageId?: string;
  logoImageId?: string;
  onlineOrderingEnabled: boolean;
  onlineDeliveryFee: number;
  onlinePickupEnabled: boolean;
  onlineDeliveryEnabled: boolean;
  onlineEstimatedPrepMinutes: number;
  pricesIncludeVat: boolean;
  vatPercent: number;
  categories: PublicCategory[];
  dishes: PublicDish[];
  optionGroups: PublicOptionGroup[];
  publishedAt: string;
}

export interface PublicStoreImageDoc {
  id: string;
  dataUrl: string;
  sizeBytes: number;
  updatedAt?: string;
}

export interface PublicStoreIndexDoc {
  id: string;
  storeId: string;
  shopName: string;
  updatedAt?: string;
}

export interface OnlineOrderItemOption {
  groupId: string;
  groupName: string;
  choiceId: string;
  choiceName: string;
  price: number;
  quantity?: number;
}

export interface OnlineOrderItem {
  dishId: string;
  dishName: string;
  variantId: string;
  variantName: string;
  unitPrice: number;
  quantity: number;
  notes?: string;
  options: OnlineOrderItemOption[];
}

export interface OnlineOrderDoc {
  id: string;
  orderNumber: string;
  storeId: string;
  customerUid: string;
  customerName: string;
  customerPhone: string;
  orderMode: OnlineOrderMode;
  paymentMethod: OnlinePaymentMethod;
  deliveryAddress?: string;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  customerNote?: string;
  items: OnlineOrderItem[];
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  status: OnlineOrderStatus;
  riderName?: string;
  riderUid?: string;
  cancelReason?: string;
  workDate?: string;
  foodCostSnapshot?: number;
  packagingCostSnapshot?: number;
  pnlSyncedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  acceptedAt?: unknown;
  readyAt?: unknown;
  pickedUpAt?: unknown;
  completedAt?: unknown;
  cancelledAt?: unknown;
}

// ==========================================
// Staff Mobile Order-Taking -> Thermal Printer
// ==========================================

export type StaffOrderStatus = 'pending' | 'printed' | 'dismissed';

export interface StaffOrderItemOption {
  groupId: string;
  groupName: string;
  choiceId: string;
  choiceName: string;
  choiceNameTh?: string;
  price: number;
  quantity?: number;
}

export interface StaffOrderItem {
  dishId: string;
  dishName: string;
  dishNameTh?: string;
  variantId: string;
  variantName: string;
  variantNameTh?: string;
  unitPrice: number;
  quantity: number;
  notes?: string;
  options: StaffOrderItemOption[];
}

export interface StaffOrderDoc {
  id: string;
  orderNumber: string;
  storeId: string;
  staffUid: string;
  staffName?: string;
  tableId?: string;
  zoneId?: string;
  tableLabel: string;
  orderNote?: string;
  items: StaffOrderItem[];
  subtotal: number;
  status: StaffOrderStatus;
  syncedBillId?: string;
  printError?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  printedAt?: unknown;
}

export interface PublicFloorZone {
  id: string;
  name: string;
  nameTh?: string;
  order: number;
  zoneType?: ZoneType;
}

export interface PublicFloorTable {
  id: string;
  name: string;
  zoneId: string;
  shape: TableShape;
  x: number;
  y: number;
  width?: number;
  height?: number;
  scale?: number;
  rotation?: number;
  tableStyle?: TableStylePreset;
  itemKind?: 'table' | 'chair';
  chairStyle?: ChairStylePreset;
  isOccupied: boolean;
}

export interface PublicFloorLayoutDoc {
  id: 'layout';
  storeId: string;
  zones: PublicFloorZone[];
  tables: PublicFloorTable[];
  updatedAt: string;
}
