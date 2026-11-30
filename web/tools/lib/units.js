// Unit conversion tables (pure). Each category has a base unit; a unit is either a factor
// (value_in_base = value * factor) or {to, from} functions for offset scales (temperature).
// Tested by tests/everyday.test.mjs.

const lin = (id, name, factor, sym = id) => ({ id, name, sym, factor });

export const CATEGORIES = [
  { id: 'temperature', name: 'Temperature', units: [
    { id: 'c', name: 'Celsius', sym: '°C', to: v => v, from: v => v },
    { id: 'f', name: 'Fahrenheit', sym: '°F', to: v => (v - 32) * 5 / 9, from: v => v * 9 / 5 + 32 },
    { id: 'k', name: 'Kelvin', sym: 'K', to: v => v - 273.15, from: v => v + 273.15 },
    { id: 'r', name: 'Rankine', sym: '°R', to: v => (v - 491.67) * 5 / 9, from: v => (v + 273.15) * 9 / 5 },
  ] },
  { id: 'length', name: 'Length', units: [
    lin('mm', 'Millimetre', 1e-3), lin('cm', 'Centimetre', 1e-2), lin('m', 'Metre', 1), lin('km', 'Kilometre', 1e3),
    lin('in', 'Inch', 0.0254), lin('ft', 'Foot', 0.3048), lin('yd', 'Yard', 0.9144), lin('mi', 'Mile', 1609.344),
    lin('nmi', 'Nautical mile', 1852),
  ] },
  { id: 'mass', name: 'Mass', units: [
    lin('mg', 'Milligram', 1e-6), lin('g', 'Gram', 1e-3), lin('kg', 'Kilogram', 1), lin('t', 'Tonne', 1000),
    lin('oz', 'Ounce', 0.028349523125), lin('lb', 'Pound', 0.45359237), lin('st', 'Stone', 6.35029318),
    lin('ton', 'US ton (short)', 907.18474), lin('lt', 'UK ton (long)', 1016.0469088),
  ] },
  { id: 'volume', name: 'Volume', units: [
    lin('ml', 'Millilitre', 1e-3), lin('l', 'Litre', 1), lin('m3', 'Cubic metre', 1000, 'm³'),
    lin('tsp', 'US teaspoon', 0.00492892159375), lin('tbsp', 'US tablespoon', 0.01478676478125),
    lin('floz', 'US fluid ounce', 0.0295735295625, 'fl oz'), lin('cup', 'US cup', 0.2365882365),
    lin('pt', 'US pint', 0.473176473), lin('qt', 'US quart', 0.946352946), lin('gal', 'US gallon', 3.785411784),
    lin('ukfloz', 'Imperial fluid ounce', 0.0284130625, 'imp fl oz'), lin('ukpt', 'Imperial pint', 0.56826125, 'imp pt'),
    lin('ukgal', 'Imperial gallon', 4.54609, 'imp gal'), lin('ft3', 'Cubic foot', 28.316846592, 'ft³'),
  ] },
  { id: 'area', name: 'Area', units: [
    lin('mm2', 'Square millimetre', 1e-6, 'mm²'), lin('cm2', 'Square centimetre', 1e-4, 'cm²'), lin('m2', 'Square metre', 1, 'm²'),
    lin('ha', 'Hectare', 1e4), lin('km2', 'Square kilometre', 1e6, 'km²'), lin('in2', 'Square inch', 0.00064516, 'in²'),
    lin('ft2', 'Square foot', 0.09290304, 'ft²'), lin('yd2', 'Square yard', 0.83612736, 'yd²'), lin('ac', 'Acre', 4046.8564224),
    lin('mi2', 'Square mile', 2589988.110336, 'mi²'),
  ] },
  { id: 'speed', name: 'Speed', units: [
    lin('mps', 'Metres per second', 1, 'm/s'), lin('kmh', 'Kilometres per hour', 1 / 3.6, 'km/h'),
    lin('mph', 'Miles per hour', 0.44704, 'mph'), lin('kn', 'Knot', 1852 / 3600, 'kn'), lin('fps', 'Feet per second', 0.3048, 'ft/s'),
  ] },
  { id: 'time', name: 'Time', units: [
    lin('ms', 'Millisecond', 1e-3), lin('s', 'Second', 1), lin('min', 'Minute', 60), lin('h', 'Hour', 3600),
    lin('d', 'Day', 86400), lin('wk', 'Week', 604800), lin('mo', 'Month (avg)', 2629746), lin('yr', 'Year (365.2425 d)', 31556952),
  ] },
  { id: 'data', name: 'Data size', units: [
    lin('bit', 'Bit', 1 / 8), lin('B', 'Byte', 1),
    lin('kB', 'Kilobyte', 1e3), lin('MB', 'Megabyte', 1e6), lin('GB', 'Gigabyte', 1e9), lin('TB', 'Terabyte', 1e12), lin('PB', 'Petabyte', 1e15),
    lin('KiB', 'Kibibyte', 1024), lin('MiB', 'Mebibyte', 1024 ** 2), lin('GiB', 'Gibibyte', 1024 ** 3), lin('TiB', 'Tebibyte', 1024 ** 4), lin('PiB', 'Pebibyte', 1024 ** 5),
  ] },
  { id: 'rate', name: 'Data rate', units: [
    lin('bps', 'Bits per second', 1, 'bit/s'), lin('kbps', 'Kilobits per second', 1e3, 'kbit/s'),
    lin('Mbps', 'Megabits per second', 1e6, 'Mbit/s'), lin('Gbps', 'Gigabits per second', 1e9, 'Gbit/s'),
    lin('Bps', 'Bytes per second', 8, 'B/s'), lin('kBps', 'Kilobytes per second', 8e3, 'kB/s'),
    lin('MBps', 'Megabytes per second', 8e6, 'MB/s'), lin('GBps', 'Gigabytes per second', 8e9, 'GB/s'),
    lin('MiBps', 'Mebibytes per second', 8 * 1024 ** 2, 'MiB/s'), lin('GiBps', 'Gibibytes per second', 8 * 1024 ** 3, 'GiB/s'),
  ] },
  { id: 'pressure', name: 'Pressure', units: [
    lin('pa', 'Pascal', 1, 'Pa'), lin('kpa', 'Kilopascal', 1e3, 'kPa'), lin('bar', 'Bar', 1e5), lin('mbar', 'Millibar', 100),
    lin('psi', 'Pound per square inch', 6894.757293168361, 'psi'), lin('atm', 'Atmosphere', 101325),
    lin('inhg', 'Inch of mercury', 3386.389, 'inHg'), lin('mmhg', 'Millimetre of mercury', 133.322387415, 'mmHg'),
  ] },
  { id: 'energy', name: 'Energy', units: [
    lin('j', 'Joule', 1, 'J'), lin('kj', 'Kilojoule', 1e3, 'kJ'), lin('wh', 'Watt-hour', 3600, 'Wh'), lin('kwh', 'Kilowatt-hour', 3.6e6, 'kWh'),
    lin('cal', 'Calorie', 4.184), lin('kcal', 'Kilocalorie (food Calorie)', 4184), lin('btu', 'BTU (IT)', 1055.05585262, 'BTU'),
  ] },
];

export const byCategory = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

const toBase = (u, v) => (u.to ? u.to(v) : v * u.factor);
const fromBase = (u, v) => (u.from ? u.from(v) : v / u.factor);

/** Convert value from unit id `from` to unit id `to` within category id `cat`. */
export function convert(cat, from, to, value) {
  const c = byCategory[cat];
  if (!c) throw new Error(`Unknown category ${cat}`);
  const f = c.units.find(u => u.id === from), t = c.units.find(u => u.id === to);
  if (!f || !t) throw new Error(`Unknown unit in ${cat}`);
  return fromBase(t, toBase(f, value));
}

/** All units of a category for a value in unit `from`: [{unit, value}]. */
export function convertAll(cat, from, value) {
  const c = byCategory[cat];
  const f = c.units.find(u => u.id === from);
  const base = toBase(f, value);
  return c.units.map(u => ({ unit: u, value: fromBase(u, base) }));
}

/** Display a converted value with `sig` significant digits and no float noise. */
export function fmtUnit(v, sig = 10) {
  if (!isFinite(v)) return '';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e15 || a < 1e-7) return v.toExponential(sig - 1).replace(/\.?0+e/, 'e');
  return String(Number(v.toPrecision(sig)));
}

/** Seconds -> "2 d 3 h 4 min 5 s" (drops zero parts; sub-second shown as ms). */
export function fmtDuration(sec) {
  if (!isFinite(sec) || sec < 0) return '—';
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  let s = Math.round(sec);
  const parts = [];
  for (const [n, u] of [[86400, 'd'], [3600, 'h'], [60, 'min'], [1, 's']]) {
    const q = Math.floor(s / n);
    if (q) { parts.push(`${q} ${u}`); s -= q * n; }
  }
  return parts.slice(0, 3).join(' ');
}

/** "1:30:00", "90:00", "1h 30m", "2d 4h", "45s", "90" (plain number = minutes) -> seconds, or NaN. */
export function parseDuration(str) {
  const t = String(str).trim().toLowerCase();
  if (!t) return NaN;
  if (/^\d+(\.\d+)?$/.test(t)) return +t * 60;
  if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(t)) {
    const p = t.split(':').map(Number);
    return p.reduce((a, v) => a * 60 + v, 0);
  }
  const re = /(\d+(?:\.\d+)?)\s*(d|days?|h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?)\b/g;
  let total = 0, used = '';
  for (const m of t.matchAll(re)) {
    const u = m[2][0];
    total += +m[1] * { d: 86400, h: 3600, m: 60, s: 1 }[u];
    used += m[0];
  }
  return used && t.replace(re, '').replace(/[\s,]+/g, '') === '' ? total : NaN;
}

/** "100 km", "-40°F", "2.5 GiB", "60mph" -> {cat, unit, value} or null. Symbols match exactly first,
 *  then ignoring case (so "gb" finds GB, not Gbit). */
export function parseQuantity(str) {
  const m = String(str).trim().match(/^(-?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?)\s*([^\d\s].*)$/i);
  if (!m) return null;
  const value = parseFloat(m[1].replace(',', '.'));
  const sym = m[2].trim();
  const norm = s => s.replace(/^°/, '').replace(/\s+/g, '');
  for (const exact of [true, false]) {
    for (const c of CATEGORIES) {
      for (const u of c.units) {
        const names = [u.id, u.sym, u.name, `${u.name}s`];
        const hit = names.some(n => (exact ? norm(n) === norm(sym) : norm(n).toLowerCase() === norm(sym).toLowerCase()));
        if (hit) return { cat: c.id, unit: u.id, value };
      }
    }
  }
  return null;
}
