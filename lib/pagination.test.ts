import { describe, expect, it } from "vitest";
import { getVisiblePages } from "./pagination";

describe("getVisiblePages", () => {
  it("returns every page when there are seven or fewer", () => {
    expect(getVisiblePages(1, 0)).toEqual([]);
    expect(getVisiblePages(1, 1)).toEqual([1]);
    expect(getVisiblePages(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("keeps first, last, and a window around the current page", () => {
    expect(getVisiblePages(1, 10)).toEqual([1, 2, "ellipsis", 10]);
    expect(getVisiblePages(4, 10)).toEqual([
      1,
      "ellipsis",
      3,
      4,
      5,
      "ellipsis",
      10,
    ]);
    expect(getVisiblePages(10, 10)).toEqual([1, "ellipsis", 9, 10]);
  });
});
