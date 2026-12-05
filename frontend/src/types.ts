export interface User {
  id: number;
  username: string;
  full_name: string;
  role: 'owner' | 'staff';
  is_active?: number;
  created_at?: string;
}

export interface ShopSettings {
  id: number;
  shop_name: string;
  shop_logo: string;
  shop_address: string;
  shop_phone: string;
  shop_email: string;
  gstin: string;
  default_gst_enabled: number;
  default_gst_percent: number;
  invoice_prefix: string;
  next_invoice_number: number;
  purchase_prefix: string;
  next_purchase_number: number;
  currency_symbol: string;
  currency_code: string;
  default_unit_id: number | null;
  default_unit_name?: string;
  default_unit_symbol?: string;
  low_stock_threshold: number;
  allow_negative_stock: number;
  allow_rate_edit_in_pos: number;
  invoice_footer: string;
  terms_and_conditions: string;
  default_print_format: 'a4' | '80mm' | '58mm';
  whatsapp_country_code: string;
}

export interface Category {
  id: number;
  name: string;
  description: string;
  product_count?: number;
  created_at?: string;
}

export interface Unit {
  id: number;
  name: string;
  symbol: string;
  allow_decimal: number;
  is_default: number;
  product_count?: number;
}

export interface Product {
  id: number;
  product_code: string;
  barcode: string;
  name: string;
  description: string;
  category_id: number | null;
  category_name?: string;
  unit_id: number;
  unit_name: string;
  unit_symbol: string;
  unit_allow_decimal: number;
  purchase_price: number;
  selling_price: number;
  opening_qty: number;
  available_qty: number;
  min_stock_alert: number;
  gst_percent: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  whatsapp_number: string;
  address: string;
  gstin: string;
  notes: string;
  total_purchases?: number;
  total_payments?: number;
  outstanding_balance?: number;
  invoice_count?: number;
  created_at?: string;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  gstin: string;
  notes: string;
  total_purchases?: number;
  total_payments?: number;
  outstanding_balance?: number;
  purchase_count?: number;
  created_at?: string;
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  product_name: string;
  product_code: string;
  unit_name: string;
  unit_symbol: string;
  unit_allow_decimal?: number;
  quantity: number;
  purchase_price_snapshot: number;
  selling_price: number;
  gst_percent: number;
  gst_amount: number;
  line_total: number;
}

export interface Sale {
  id: number;
  invoice_number: string;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string;
  customer_address?: string;
  customer_whatsapp?: string;
  customer_gstin?: string;
  sale_date: string;
  subtotal: number;
  discount_type: 'flat' | 'percent';
  discount_value: number;
  discount_amount: number;
  gst_enabled: number;
  gst_amount: number;
  grand_total: number;
  paid_amount: number;
  balance_due: number;
  payment_method: string;
  payment_status: 'paid' | 'partial' | 'unpaid';
  status: 'completed' | 'cancelled';
  return_count?: number;
  archived_at?: string | null;
  cancel_reason?: string;
  cancelled_at?: string;
  notes?: string;
  item_count?: number;
  items?: SaleItem[];
  payments?: Payment[];
}

export interface PurchaseItem {
  id: number;
  purchase_id: number;
  product_id: number;
  product_name: string;
  product_code?: string;
  unit_name: string;
  unit_symbol: string;
  unit_allow_decimal?: number;
  quantity: number;
  purchase_price: number;
  gst_percent: number;
  gst_amount: number;
  line_total: number;
}

export interface Purchase {
  id: number;
  purchase_number: string;
  supplier_id: number;
  supplier_name?: string;
  supplier_phone?: string;
  supplier_address?: string;
  supplier_gstin?: string;
  supplier_invoice_no: string;
  purchase_date: string;
  subtotal: number;
  discount_amount: number;
  gst_amount: number;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  payment_status: 'paid' | 'partial' | 'unpaid';
  payment_method: string;
  status: 'completed' | 'cancelled';
  notes?: string;
  item_count?: number;
  items?: PurchaseItem[];
  payments?: Payment[];
}

export interface Payment {
  id: number;
  party_type: 'customer' | 'supplier';
  party_id: number;
  party_name?: string;
  reference_type: string;
  reference_id: number | null;
  payment_date: string;
  amount: number;
  payment_method: string;
  direction: 'in' | 'out';
  notes: string;
}

export interface StockMovement {
  id: number;
  product_id: number;
  product_name: string;
  product_code: string;
  unit_symbol: string;
  movement_type: string;
  reference_type: string;
  reference_id: number | null;
  reference_number: string;
  quantity_change: number;
  stock_before: number;
  stock_after: number;
  notes: string;
  user_name?: string;
  created_at: string;
}

export interface ReturnRecord {
  id: number;
  return_number: string;
  return_type: 'sale_return' | 'purchase_return' | 'sale_cancel';
  sale_id: number | null;
  purchase_id: number | null;
  invoice_number?: string;
  purchase_number?: string;
  party_name?: string;
  return_date: string;
  total_amount: number;
  refund_amount: number;
  refund_method: string;
  refund_status: string;
  reason: string;
  item_count?: number;
}
