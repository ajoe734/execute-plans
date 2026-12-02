import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import "@/index.css";
import { CockpitToday } from "@/management/components/cockpit/CockpitToday";

const row = (id: string, name: string, d: any) => ({
  personaId: id, personaName: name, runtimeStatus: "running", symbol: d.symbol ?? null,
  cycle: { status: "completed", updatedAt: "2026-12-02T01:00:00Z", failureReason: null },
  decision: { action: null, quantity: null, status: null, reason: null, occurredAt: null, symbol: null, journeyId: null, ...d },
});
const items = [
  row("p1", "衡岳", { action: "sell", quantity: 215, status: "open", reason: "pending_settlement", symbol: "0050.TWSE" }),
  row("p2", "澄川", { action: null, quantity: 1, status: "open", reason: "pending_settlement", symbol: "2317.TWSE" }),
  row("p3", "青禾", { action: "buy", quantity: 6, status: "open", reason: "pending_settlement", symbol: "2330.TWSE" }),
  row("p4", "A", { action: "buy", quantity: 10, status: "filled" }),
  row("p5", "B", { action: "buy", quantity: 10, status: "rejected", reason: "single_name_limit" }),
  row("p6", "C", { action: "buy", quantity: 3, status: "open", reason: "zzz_unknown_code" }),
  row("p7", "D", { action: "buy", quantity: 3, status: "executing" }),
  row("p8", "E", { action: "sell", quantity: 3, status: "incomplete" }),
];
i18n.changeLanguage("zh-TW").then(() => createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}><MemoryRouter><CockpitToday items={items as any} loading={false} incomplete={false} /></MemoryRouter></I18nextProvider>));
