export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function toPositiveNumber(value: unknown, fieldName: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`${fieldName} must be a positive number`);
  }
  return num;
}

export function toNonNegativeNumber(value: unknown, fieldName: string): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`${fieldName} must be a non-negative number`);
  }
  return num;
}

export function validateUnitQuantity(
  quantity: number,
  allowDecimal: boolean | number,
  unitName: string,
  fieldName = 'Quantity'
): void {
  if (!allowDecimal && !Number.isInteger(quantity)) {
    throw new Error(`${fieldName} for ${unitName} must be a whole number`);
  }
}
