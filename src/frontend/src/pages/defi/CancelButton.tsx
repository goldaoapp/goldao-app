import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { afterReleaseFee, fmtAmount, takerLegs } from "@/lib/defi-format";
import { SEND_FEE } from "@/lib/defi-wallet";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { OfferView } from "../../backend";
import TradeProgress from "./TradeProgress";
import { useCancelOffer } from "./useDefiTrade";

/** Cancel one of my open offers. The escrow comes back, minus the ledger fee of the transfer. */
export default function CancelButton({ offer }: { offer: OfferView }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancel = useCancelOffer();
  const { get: sold } = takerLegs(offer);
  const back = afterReleaseFee(offer.sellAmount, SEND_FEE[sold.asset]);

  const run = async () => {
    setBusy(true);
    const result = await cancel(offer.id);
    setBusy(false);
    setAsking(false);
    setError(result.ok ? "" : result.message);
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setAsking(true)}
        data-ocid="defi.mine.cancel"
      >
        Cancel
      </Button>
      {error && (
        <span
          role="alert"
          className="text-[11px] text-[color:var(--term-warn)]"
        >
          {error}
        </span>
      )}
      {asking &&
        // Rendered in the body, so the table cell around the button does not change its text.
        createPortal(
          <ConfirmDialog
            title={`Cancel offer #${offer.id}?`}
            detail={`You get back ${fmtAmount(back, sold.asset)} ${sold.asset}. The network fee of the transfer is taken from it. This cannot be undone.`}
            busy={busy}
            progress={
              <TradeProgress
                steps={[
                  `Returning ${fmtAmount(back, sold.asset)} ${sold.asset} to your wallet`,
                ]}
                current={0}
              />
            }
            onCancel={() => !busy && setAsking(false)}
            onConfirm={() => void run()}
          />,
          document.body,
        )}
    </>
  );
}
