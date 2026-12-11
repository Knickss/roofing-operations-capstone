import { describe, expect, it } from "vitest";
import { EstimatorValidationError } from "./types";
import {
  parseEstimatorRequest,
  parseManualQuotationItems,
  parseQuotationCreate,
  parseQuotationMetadata,
  repriceManualQuotation,
  RequestValidationError,
  type ManualCatalogMaterial,
} from "./request";

const material: ManualCatalogMaterial = {
  id: "material-1",
  name: "Box Gutter",
  pricePerMeter: 725.5,
  unitType: "PIECE",
  availability: "AVAILABLE",
  allowedColors: ["Traffic Red", "White"],
};

const roofTakeoff = {
  id: "front-roof",
  label: "Front roof",
  materialId: "roof-1",
  widthM: 14,
  lengthM: 6,
  pitchDegrees: 15,
  lengthMode: "HORIZONTAL_RUN" as const,
};

it("uses shared half-cent rounding when repricing a manual quotation", () => {
  const result = repriceManualQuotation([{ materialId: "roof", quantity: 43.5 }], [{
    ...material, id: "roof", unitType: "METER", pricePerMeter: 399.99, allowedColors: [],
  }]);
  expect(result.items[0].subtotal).toBe(17399.57);
  expect(result.totalAmount).toBe(17399.57);
});

describe("estimator request parsing", () => {
  it.each([undefined, null, "", "08123456789", "0912345678", "091234567890", "09abcdefghi", "+639123456789", 9123456789])("rejects an invalid quotation mobile number: %s", (clientPhone) => {
    expect(() => parseQuotationCreate({ clientName: "Acme", clientPhone, roofTakeoffs: [roofTakeoff] })).toThrow("11-digit mobile number starting with 09");
  });
  it("rejects a request without a roof or fixed runs", () => {
    expect(() =>
      parseEstimatorRequest({ contingencies: [] }),
    ).toThrow(RequestValidationError);
  });

  it("runtime-validates nested fixed-run fields", () => {
    expect(() =>
      parseEstimatorRequest({
        fixedRuns: [
          {
            id: "front",
            label: "Front",
            materialId: "material-1",
            lengthMm: "4000",
            quantity: 1,
          },
        ],
      }),
    ).toThrow(RequestValidationError);
  });

  it("parses independently configured roof takeoffs", () => {
    const input = parseEstimatorRequest({
      roofTakeoffs: [
        {
          id: "front-roof",
          label: "Front roof",
          materialId: "roof-1",
          widthM: 14,
          lengthM: 6,
          pitchDegrees: 15,
          lengthMode: "HORIZONTAL_RUN",
        },
        {
          id: "rear-roof",
          label: "Rear roof",
          materialId: "roof-2",
          widthM: 8,
          lengthM: 5,
          pitchDegrees: 0,
          lengthMode: "SLOPE_LENGTH",
        },
      ],
    });

    expect(input.roofTakeoffs).toHaveLength(2);
    expect(input.roofTakeoffs?.map((roofTakeoff) => roofTakeoff.id)).toEqual([
      "front-roof",
      "rear-roof",
    ]);
  });

  it("parses manual add-ons and ignores client-supplied prices", () => {
    const input = parseEstimatorRequest({
      roofTakeoffs: [
        {
          id: "front-roof",
          label: "Front roof",
          materialId: "roof-1",
          widthM: 14,
          lengthM: 6,
          pitchDegrees: 15,
          lengthMode: "HORIZONTAL_RUN",
        },
      ],
      manualAddOns: [
        {
          id: "addon-1",
          materialId: "hw-1",
          quantity: 3,
          price: 0.01,
          selectedColor: " Black ",
        },
      ],
    });

    expect(input.manualAddOns).toEqual([
      {
        id: "addon-1",
        materialId: "hw-1",
        quantity: 3,
        selectedColor: "Black",
      },
    ]);
  });

  it("rejects fractional or non-positive add-on quantities", () => {
    const roof = {
      id: "front-roof",
      label: "Front roof",
      materialId: "roof-1",
      widthM: 14,
      lengthM: 6,
      pitchDegrees: 15,
      lengthMode: "HORIZONTAL_RUN",
    };

    expect(() =>
      parseEstimatorRequest({
        roofTakeoffs: [roof],
        manualAddOns: [{ id: "addon-1", materialId: "hw-1", quantity: 1.5 }],
      }),
    ).toThrow(RequestValidationError);
    expect(() =>
      parseEstimatorRequest({
        roofTakeoffs: [roof],
        manualAddOns: [{ id: "addon-1", materialId: "hw-1", quantity: 0 }],
      }),
    ).toThrow(RequestValidationError);
  });

  it("does not accept add-ons without a roof takeoff or fixed run", () => {
    expect(() =>
      parseEstimatorRequest({
        manualAddOns: [{ id: "addon-1", materialId: "hw-1", quantity: 1 }],
      }),
    ).toThrow(RequestValidationError);
  });

  it("treats quotation creates with add-ons as estimator requests", () => {
    const parsed = parseQuotationCreate({
      clientName: "Acme",
      clientPhone: "09123456789",
      roofTakeoffs: [roofTakeoff],
      manualAddOns: [{ id: "addon-1", materialId: "hw-1", quantity: 2 }],
    });

    expect(parsed.mode).toBe("ESTIMATOR");
    expect(parsed.status).toBe("Pending");
    expect(parsed.estimator.manualAddOns).toHaveLength(1);
  });

  it("defaults new quotations to Pending when status is omitted", () => {
    const parsed = parseQuotationCreate({
      clientName: "  Acme Builders  ",
      clientPhone: " 09123456789 ",
      roofTakeoffs: [roofTakeoff],
    });

    expect(parsed.clientName).toBe("Acme Builders");
    expect(parsed.clientPhone).toBe("09123456789");
    expect(parsed.status).toBe("Pending");
  });

  it("rejects creating a quotation with a non-Pending status", () => {
    expect(() =>
      parseQuotationCreate({
        clientName: "Acme",
        clientPhone: "09123456789",
        status: "Approved",
        roofTakeoffs: [roofTakeoff],
      }),
    ).toThrow(RequestValidationError);
    expect(() =>
      parseQuotationCreate({
        clientName: "Acme",
        clientPhone: "09123456789",
        status: "Draft",
        roofTakeoffs: [roofTakeoff],
      }),
    ).toThrow(RequestValidationError);
  });

  it("rejects Draft as an issued quotation status", () => {
    expect(() => parseQuotationMetadata({ status: "Draft" })).toThrow(
      RequestValidationError,
    );
  });

  it("rejects items-only quotation creates", () => {
    expect(() =>
      parseQuotationCreate({
        clientName: "Acme",
        clientPhone: "09123456789",
        items: [{ materialId: "material-1", quantity: 1 }],
      }),
    ).toThrow(RequestValidationError);
  });
});

describe("manual quotation repricing", () => {
  it("drops client prices and snapshots the current catalog price", () => {
    const items = parseManualQuotationItems([
      {
        materialId: "material-1",
        quantity: 2,
        price: 0.01,
        selectedColor: " traffic   red ",
      },
    ]);
    const repriced = repriceManualQuotation(items, [material]);
    expect(repriced).toEqual({
      items: [
        {
          materialId: "material-1",
          quantity: 2,
          subtotal: 1451,
          unitPriceSnapshot: 725.5,
          unitTypeSnapshot: "PIECE",
          selectedColor: "Traffic Red",
        },
      ],
      totalAmount: 1451,
    });
  });

  it("rejects stale and unavailable catalog products", () => {
    const items = [{ materialId: "material-1", quantity: 1 }];
    expect(() => repriceManualQuotation(items, [])).toThrow(
      EstimatorValidationError,
    );
    expect(() =>
      repriceManualQuotation(items, [
        { ...material, availability: "UNAVAILABLE" },
      ]),
    ).toThrow(EstimatorValidationError);
  });

  it("rejects colors outside the current catalog choices", () => {
    expect(() =>
      repriceManualQuotation(
        [
          {
            materialId: "material-1",
            quantity: 1,
            selectedColor: "Blue",
          },
        ],
        [material],
      ),
    ).toThrow(EstimatorValidationError);
  });
});
