/** Angka dari DB berupa string ("40.000000"), dari form berupa number. */
export type Decimal = string | number;

const QTY = 4;
const CONVERSION = 6;
const MONEY = 2;

/** Desimal -> bilangan bulat berskala, supaya tidak ada error floating point. */
function parse(value: Decimal, scale: number): bigint {
  const text = typeof value === "number" ? value.toFixed(scale) : value.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`angka tidak valid: ${value}`);
  const [, int = "0", frac = ""] = match;
  if (/[1-9]/.test(frac.slice(scale))) throw new Error(`maksimal ${scale} desimal: ${value}`);
  return BigInt(int + frac.slice(0, scale).padEnd(scale, "0"));
}

function format(value: bigint, scale: number): string {
  const text = value.toString().padStart(scale + 1, "0");
  return `${text.slice(0, -scale)}.${text.slice(-scale)}`;
}

/** Bagi 10^digits, pembulatan setengah ke atas (nilai selalu positif). */
function roundDown10(value: bigint, digits: number): bigint {
  const divisor = 10n ** BigInt(digits);
  return (value + divisor / 2n) / divisor;
}

/** 3 sak x 40 = "120.0000" satuan dasar */
export function toBaseQty(qty: Decimal, conversion: Decimal): string {
  const base = roundDown10(parse(qty, QTY) * parse(conversion, CONVERSION), CONVERSION);
  if (base <= 0n) throw new Error("jumlah harus lebih dari 0");
  return format(base, QTY);
}

export interface TierPrice {
  tier: string;
  minQty: Decimal;
  price: Decimal;
}

/**
 * Harga dengan minQty terbesar yang <= qty pada tingkat harga diminta.
 * Kalau tidak ada, pakai fallbackTier. Hasil null = harga belum di-set.
 */
export function pickPrice(prices: readonly TierPrice[], qty: Decimal, tier: string, fallbackTier = "ECER"): string | null {
  const wanted = parse(qty, QTY);
  const one = 10n ** BigInt(QTY);
  for (const name of [tier, fallbackTier]) {
    let best: { min: bigint; price: bigint } | undefined;
    let lowest: { min: bigint; price: bigint } | undefined;
    for (const p of prices) {
      if (p.tier !== name) continue;
      const min = parse(p.minQty, QTY);
      const price = parse(p.price, MONEY);
      if (!lowest || min < lowest.min) lowest = { min, price };
      if (min <= wanted && (!best || min > best.min)) best = { min, price };
    }
    if (best) return format(best.price, MONEY);
    // qty di bawah 1 (mis. 0,5 kg) tetap pakai harga dasar min_qty 1
    if (wanted < one && lowest?.min === one) return format(lowest.price, MONEY);
  }
  return null;
}

export interface Line {
  qty: Decimal;
  unitPrice: Decimal;
  discount?: Decimal;
}

export function lineTotal({ qty, unitPrice, discount = 0 }: Line): string {
  const gross = roundDown10(parse(qty, QTY) * parse(unitPrice, MONEY), QTY);
  const net = gross - parse(discount, MONEY);
  if (net < 0n) throw new Error("diskon melebihi harga");
  return format(net, MONEY);
}

export function cartTotal(lines: readonly Line[], discount: Decimal = 0) {
  const subtotal = lines.reduce((sum, l) => sum + parse(lineTotal(l), MONEY), 0n);
  const cut = parse(discount, MONEY);
  if (cut > subtotal) throw new Error("diskon melebihi subtotal");
  return { subtotal: format(subtotal, MONEY), discount: format(cut, MONEY), total: format(subtotal - cut, MONEY) };
}
