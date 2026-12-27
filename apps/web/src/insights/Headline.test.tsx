import type { NationalAccessRow } from "@careroute/shared";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Headline } from "./Headline";

const row = (over: Partial<NationalAccessRow> = {}): NationalAccessRow => ({
  service: "maternity",
  mode: "motorised",
  scope: "confirmed",
  demandGroup: "women_15_49",
  women: 365_000_000,
  supplyFacilities: 2770,
  assessable: true,
  insufficientReason: null,
  shareWithin30: 0.47,
  shareWithin60: 0.7,
  shareWithin120: 0.91,
  minutesMedian: 34,
  ...over,
});

describe("Headline", () => {
  it("states the share within the service's benchmark, with the evidence scope", () => {
    render(
      <Headline
        combo={{ service: "maternity", mode: "motorised", scope: "confirmed" }}
        national={row()}
        state={undefined}
        stateName={undefined}
        onIncludeExpected={vi.fn()}
      />,
    );
    expect(screen.getByText("70%")).toBeInTheDocument();
    expect(screen.getByText(/within 60 minutes' modelled motorised travel of maternity care/i)).toBeInTheDocument();
    expect(screen.getByText(/confirmed services only/i)).toBeInTheDocument();
    expect(screen.getByText("34 min")).toBeInTheDocument();
  });

  it("refuses to give a figure when there is too little confirmed information, and offers the wider scope", async () => {
    const user = userEvent.setup();
    const onIncludeExpected = vi.fn();
    render(
      <Headline
        combo={{ service: "cervical_screening", mode: "motorised", scope: "confirmed" }}
        national={row({
          service: "cervical_screening",
          assessable: false,
          supplyFacilities: 12,
          insufficientReason: "Only 12 facilities have confirmed information about this service.",
          shareWithin30: null,
          shareWithin60: null,
          shareWithin120: null,
          minutesMedian: null,
        })}
        state={undefined}
        stateName={undefined}
        onIncludeExpected={onIncludeExpected}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/cannot be assessed with confirmed information alone/i);
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /include services expected under national norms/i }));
    expect(onIncludeExpected).toHaveBeenCalledOnce();
  });
});
