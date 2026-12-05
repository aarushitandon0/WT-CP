const { parseCaption, parsePrice } = require("../../src/utils/captionParser");

describe("parseCaption", () => {
  test("reads a fully structured caption", () => {
    const caption = [
      "Vintage Cropped Denim Jacket",
      "Size: M | Price: ₹2,950 | Condition: Gently used",
      "Material: Denim · Category: Jackets · Measurements: Chest 40 in",
      "#thrift #mumbaithrift",
    ].join("\n");
    expect(parseCaption(caption)).toEqual({
      title: "Vintage Cropped Denim Jacket",
      size: "M",
      price: 2950,
      condition: "Gently used",
      material: "Denim",
      category: "Jackets",
      measurements: "Chest 40 in",
    });
  });

  test("is case-insensitive and accepts synonyms", () => {
    const r = parseCaption("name - Silk Slip\nSIZE: s\nfabric: Silk\nmrp: Rs. 1800\nbust: 32");
    expect(r).toMatchObject({ title: "Silk Slip", size: "S", material: "Silk", price: 1800, measurements: "bust 32" });
  });

  test("finds a rupee price anywhere when there is no price key", () => {
    expect(parseCaption("Floral dress, only ₹1,250! DM to buy").price).toBe(1250);
  });

  test("drops values outside the template vocabulary", () => {
    const r = parseCaption("Tee\nSize: Medium-ish\nCondition: meh");
    expect(r.size).toBeUndefined();
    expect(r.condition).toBeUndefined();
    expect(r.title).toBe("Tee");
  });

  test("maps free size to One Size", () => {
    expect(parseCaption("Bag\nSize: free size").size).toBe("One Size");
  });

  test("handles empty and hashtag-only captions", () => {
    expect(parseCaption("")).toEqual({});
    expect(parseCaption(undefined)).toEqual({});
    expect(parseCaption("#thrift #vintage").title).toBeUndefined();
  });
});

describe("parsePrice", () => {
  test.each([
    ["₹2,950", 2950],
    ["Rs 1800/-", 1800],
    ["1499.6", 1500],
    ["free", null],
    ["0", null],
  ])("%s -> %s", (input, expected) => expect(parsePrice(input)).toBe(expected));
});
