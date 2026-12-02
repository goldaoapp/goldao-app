import {
  afterReleaseFee,
  cooldownMinutes,
  deltaVsSwap,
  fmtAmount,
  fmtPrice,
  isTradable,
  nsToMs,
  priceOf,
  takerLegs,
  timeLeft,
} from "@/lib/defi-format";
import { SEND_FEE } from "@/lib/defi-wallet";
import { inkFaint } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import type { OfferView } from "../../backend";
import { Chip, DeltaChip, TokenAmount, Who } from "./DefiBits";

type Props = {
  offers: OfferView[];
  /** What ICPSwap gives for the same payment, indexed like `offers`. */
  quotes: Array<bigint | null>;
  nowMs: number;
  me: string | null;
  /** Button of the row, shown only while the offer can be accepted. Added by the action phase. */
  action?: (offer: OfferView) => ReactNode;
};

/** The order book: a table on wide screens and one card per offer on phones. */
export default function OfferList({
  offers,
  quotes,
  nowMs,
  me,
  action,
}: Props) {
  const rows = offers.map((o, i) => {
    const { get, pay } = takerLegs(o);
    return {
      o,
      get,
      pay,
      price: priceOf(o),
      swapOut: quotes[i] ?? null,
      delta: deltaVsSwap(
        afterReleaseFee(get.amount, SEND_FEE[get.asset]),
        quotes[i],
      ),
      mine: me !== null && o.maker.toText() === me,
      tradable: isTradable(o, nowMs),
      wait: cooldownMinutes(o.acceptAfter, nowMs),
    };
  });

  const note = (r: (typeof rows)[number]): ReactNode => {
    if (r.tradable) return action ? action(r.o) : null;
    if (nsToMs(r.o.expiresAt) <= nowMs) return null;
    if (r.wait > 0) {
      return (
        <Chip
          tone="warn"
          title="A recent accept failed. The offer opens again shortly."
        >
          Available in {r.wait}m
        </Chip>
      );
    }
    return null;
  };

  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse font-mono text-xs">
          <thead>
            <tr className={cn("text-left", inkFaint)}>
              {[
                "Offer",
                "Maker",
                "You get",
                "You pay",
                "Price (ICP)",
                "vs ICPSwap",
                "Expires",
                "",
              ].map((h) => (
                <th
                  key={h || "action"}
                  className="whitespace-nowrap px-3 py-2 font-medium first:pl-5 last:pr-5"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.o.id.toString()}
                className={cn(
                  "border-t border-[color:var(--term-border-faint)] text-[color:var(--term-ink)]",
                  r.mine && "bg-primary/10",
                )}
              >
                <td className="whitespace-nowrap px-3 py-2.5 pl-5">
                  #{r.o.id.toString()}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <Who principal={r.o.maker.toText()} me={r.mine} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <TokenAmount asset={r.get.asset} amount={r.get.amount} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <TokenAmount asset={r.pay.asset} amount={r.pay.amount} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  {fmtPrice(r.price)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <DeltaChip
                    delta={r.delta}
                    swapOut={r.swapOut}
                    asset={r.get.asset}
                  />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  {timeLeft(r.o.expiresAt, nowMs)}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 pr-5 text-right">
                  {note(r)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col md:hidden">
        {rows.map((r) => (
          <li
            key={r.o.id.toString()}
            className={cn(
              "flex flex-col gap-1 border-t border-[color:var(--term-border-faint)] px-4 py-2.5 first:border-t-0",
              r.mine && "bg-primary/10",
            )}
          >
            <div className="flex items-center justify-between gap-2 font-mono text-sm text-[color:var(--term-ink)]">
              <TokenAmount asset={r.get.asset} amount={r.get.amount} />
              <DeltaChip
                delta={r.delta}
                swapOut={r.swapOut}
                asset={r.get.asset}
              />
            </div>
            <div
              className={cn(
                "flex items-center justify-between gap-2 font-mono text-[11px]",
                inkFaint,
              )}
            >
              <span className="truncate">
                pay {fmtAmount(r.pay.amount, r.pay.asset)} {r.pay.asset} ·{" "}
                {timeLeft(r.o.expiresAt, nowMs)} ·{" "}
                <Who principal={r.o.maker.toText()} me={r.mine} />
              </span>
              {note(r)}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
