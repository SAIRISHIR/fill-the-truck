// The sample wholesaler: an invented price list, minimum order and delivery days.
const ITEMS = [
  { id: "oil", name: "Sunflower oil", pack: "case of 12 one-litre bottles", price: 1620 },
  { id: "rice", name: "Rice", pack: "25 kg sack", price: 1350 },
  { id: "flour", name: "Wheat flour", pack: "30 kg sack", price: 1080 },
  { id: "sugar", name: "Sugar", pack: "50 kg sack", price: 2150 },
  { id: "dal", name: "Toor dal", pack: "30 kg sack", price: 3900 },
  { id: "tea", name: "Tea", pack: "carton of 40 packets", price: 2400 },
  { id: "soap", name: "Bath soap", pack: "carton of 72 bars", price: 1440 },
];

/** The next Thursday, Friday and Saturday run, at least two days away. */
export function priceList(now = Date.now()) {
  const first = new Date(now + 2 * 86_400_000);
  while (first.getUTCDay() !== 4) {
    first.setUTCDate(first.getUTCDate() + 1);
  }
  const days = [0, 1, 2].map((offset) => {
    const day = new Date(first.getTime() + offset * 86_400_000);
    return {
      date: day.toISOString().slice(0, 10),
      label: day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }),
    };
  });
  return { wholesaler: "Junction Wholesale", currency: "INR", minimum: 60000, items: ITEMS, days };
}
