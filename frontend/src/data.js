export const art = (name) => "/art/" + name + ".webp";
export const money = (price) => "₹" + Number(price).toLocaleString("en-IN");
export const stores = ["Sunday Archive", "Hem & Haw"];
const samples = [
  ["dress", "Rose Floral Slip Dress", 1850, "S", "Mumbai", "Dresses", "Rayon"],
  [
    "bag",
    "Espresso Suede Shoulder Bag",
    2400,
    "One Size",
    "Pune",
    "Bags",
    "Suede",
  ],
  [
    "denim",
    "Vintage Cropped Denim Jacket",
    2950,
    "M",
    "Mumbai",
    "Jackets",
    "Denim",
  ],
  ["blouse", "Ecru Embroidered Blouse", 1750, "S", "Pune", "Tops", "Cotton"],
  [
    "gingham",
    "Gingham Puff-Sleeve Blouse",
    1850,
    "S",
    "Mumbai",
    "Tops",
    "Cotton",
  ],
];
export const stock = samples.map(
  ([id, title, price, size, city, category, material]) => ({
    id,
    title,
    price,
    size,
    city,
    category,
    material,
    image: art(id),
    condition: "Gently used",
    store: stores[Number(city === "Pune")],
  }),
);
export const firstDrop = {
  id: "sunday",
  name: "Sunday Archive",
  city: "Mumbai",
  store: stores[0],
  items: ["denim", "gingham", "dress"],
  when: "Saturday · 7 PM IST",
};
export function dateLabel(iso) {
  return (
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso)) + " IST"
  );
}
