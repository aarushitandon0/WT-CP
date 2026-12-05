// Vocabulary shared by validation, the schema CHECK constraints and the frontend.
module.exports = {
  ROLES: ["shopper", "store", "provider", "admin"],
  // Labels used by the React client, mapped to stored role values.
  ROLE_LABELS: {
    Shopper: "shopper",
    Store: "store",
    "Service provider": "provider",
  },
  SIZES: ["XS", "S", "M", "L", "XL", "XXL", "One Size"],
  CONDITIONS: [
    "New with tags",
    "Like new",
    "Gently used",
    "Good",
    "Visible wear",
  ],
  LISTING_STATUSES: ["draft", "scheduled", "live", "sold"],
  SERVICE_TYPES: ["Alterations", "Upcycling", "Alterations / Upcycling"],
  STORE_KINDS: ["thrift", "upcycler"],
  // Rough average garment weights (kg) for the impact tracker.
  GARMENT_WEIGHT_KG: {
    Jackets: 0.9,
    Coats: 1.2,
    Dresses: 0.4,
    Tops: 0.25,
    Shirts: 0.3,
    Bags: 0.6,
    Jeans: 0.7,
    Bottoms: 0.5,
    Sarees: 0.6,
    Shoes: 0.8,
  },
  DEFAULT_GARMENT_KG: 0.5,
  // Commonly cited estimate of water used to produce 1 kg of new cotton textile.
  WATER_LITRES_PER_KG: 10000,
  REQUIRED_LISTING_FIELDS: [
    "title",
    "size",
    "price",
    "condition",
    "category",
    "material",
    "measurements",
  ],
};
