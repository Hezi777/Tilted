import { describe, expect, it } from "vitest";
import {
  personalSettlement,
  viewerTransfersFirst,
  type TransferLike,
} from "@/lib/personal-settlement";

const transfers: TransferLike[] = [
  { fromPlayerId: "dan", fromName: "דן", toPlayerId: "ron", toName: "רון", amount: 8_000 },
  { fromPlayerId: "avi", fromName: "אבי", toPlayerId: "ron", toName: "רון", amount: 4_000 },
  { fromPlayerId: "dan", fromName: "דן", toPlayerId: "lee", toName: "לי", amount: 1_500 },
];

describe("personalSettlement", () => {
  it("says nothing personal without a resolved seat", () => {
    expect(personalSettlement(transfers, null)).toEqual({ kind: "unknown" });
  });

  it("lists what the viewer pays, to whom", () => {
    const result = personalSettlement(transfers, "dan");
    expect(result).toEqual({
      kind: "moves",
      pay: [
        { counterpartName: "רון", amount: 8_000, fromPlayerId: "dan", toPlayerId: "ron" },
        { counterpartName: "לי", amount: 1_500, fromPlayerId: "dan", toPlayerId: "lee" },
      ],
      receive: [],
    });
  });

  it("lists what the viewer is owed, from whom", () => {
    const result = personalSettlement(transfers, "ron");
    expect(result).toMatchObject({
      kind: "moves",
      pay: [],
      receive: [
        { counterpartName: "דן", amount: 8_000 },
        { counterpartName: "אבי", amount: 4_000 },
      ],
    });
  });

  it("is even for a seat that appears in no transfer", () => {
    expect(personalSettlement(transfers, "noa")).toEqual({ kind: "even" });
    expect(personalSettlement([], "dan")).toEqual({ kind: "even" });
  });
});

describe("viewerTransfersFirst", () => {
  it("moves the viewer's transfers to the front without reordering the rest", () => {
    const ordered = viewerTransfersFirst(transfers, "lee");
    expect(ordered.map((transfer) => transfer.amount)).toEqual([1_500, 8_000, 4_000]);
  });

  it("keeps the order when there is no viewer", () => {
    expect(viewerTransfersFirst(transfers, null)).toEqual(transfers);
  });
});
