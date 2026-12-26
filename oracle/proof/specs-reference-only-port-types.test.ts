import { expect, test } from "vitest";
import { gate } from "../../src/core/compositions/gate.js";
import { DEFAULT_CONFIG } from "../../src/core/primitives/default-config.js";
import { enforcedScopes, scopeOf } from "../../src/core/readings/scope-adoption.js";
import { specTypeBoundary } from "../../src/core/readings/spec-type-boundary.js";
import { projectSnapshot } from "../core/readings/project-snapshot.js";
import { sourceFixture } from "../substrate/compositions/source-fixture.js";

test("external types reachable transitively through proofs.ports are allowed in spec prose and tables", () => {
  const snapshot = sourceFixture(
    {
      "src/core/primitives/domain.ts": [
        "export type ItemId = string;",
        "export enum OrderStatus { Pending = 'pending', Paid = 'paid' }",
        "export interface NestedDetail { readonly code: string; readonly child?: RecursiveNode; }",
        "export interface RecursiveNode { readonly label: string; readonly next?: RecursiveNode; }",
        "export interface LineItem { readonly id: ItemId; readonly detail: NestedDetail; }",
        "export interface OrderDraft { readonly id: ItemId; readonly secretToken: string; }",
        "export type PublicDraft = Omit<OrderDraft, 'secretToken'>;",
        "export interface OrderEnvelope { readonly status: OrderStatus; readonly items: ReadonlyArray<LineItem>; readonly meta: Record<string, Partial<PublicDraft>>; readonly pair: readonly [LineItem, OrderStatus]; }",
        "export interface ReexportedContract { readonly version: number; }",
        "export interface InternalScratchpad { readonly hidden: number; }",
        "export type SecretIndex = { readonly slot: number };",
        "export enum InternalFlag { Off = 0, On = 1 }",
        "export type State = { readonly ok: boolean };",
        "",
      ].join("\n"),
      "src/shell/compositions/service.ts": [
        "import type { InternalScratchpad, OrderEnvelope } from '../../core/primitives/domain.js';",
        "export async function loadOrder(): Promise<OrderEnvelope> {",
        "  const scratch: InternalScratchpad = { hidden: 1 };",
        "  void scratch;",
        "  return { status: 'paid' as never, items: [], meta: {}, pair: [] as never };",
        "}",
        "",
      ].join("\n"),
      "oracle/substrate/compositions/server-port.ts": [
        "import { loadOrder } from '../../../src/shell/compositions/service.js';",
        "export type { ReexportedContract } from '../../../src/core/primitives/domain.js';",
        "export function fetchOrder() {",
        "  return loadOrder();",
        "}",
        "",
      ].join("\n"),
      "spec/orders.md": [
        "# Orders",
        "",
        "Orders flow across the declared port.",
        "",
        "| Field | Contract |",
        "| --- | --- |",
        "| Envelope | Returns `OrderEnvelope` with `LineItem`, `NestedDetail`, `RecursiveNode`, `ItemId`, `OrderStatus`, `PublicDraft`, `OrderDraft`, and `ReexportedContract`. · {#returns-order} |",
        "| UI | Plain text InternalScratchpad and backticked single words `State`, `Duration`, `Event`, `Focus`, `Enter`, `POST`, and `UnknownPascal` are allowed. · {#ui-tokens} |",
        "",
      ].join("\n"),
    },
    {
      srcRoot: ["src", "oracle"],
      proofs: {
        attribution: "runtime",
        ports: ["oracle/substrate/compositions/server-port.ts"],
      },
    },
  );

  const portTypeNames = new Set(
    (snapshot.compiler?.projects ?? []).flatMap((project) => (project.portTypes ?? []).map((entry) => entry.name)),
  );
  expect(portTypeNames.has("OrderEnvelope")).toBe(true);
  expect(portTypeNames.has("LineItem")).toBe(true);
  expect(portTypeNames.has("NestedDetail")).toBe(true);
  expect(portTypeNames.has("RecursiveNode")).toBe(true);
  expect(portTypeNames.has("ItemId")).toBe(true);
  expect(portTypeNames.has("OrderStatus")).toBe(true);
  expect(portTypeNames.has("PublicDraft")).toBe(true);
  expect(portTypeNames.has("OrderDraft")).toBe(true);
  expect(portTypeNames.has("ReexportedContract")).toBe(true);
  expect(portTypeNames.has("InternalScratchpad")).toBe(false);
  expect(portTypeNames.has("SecretIndex")).toBe(false);
  expect(portTypeNames.has("InternalFlag")).toBe(false);

  expect(specTypeBoundary(snapshot)).toEqual([]);
});

test("internal compound PascalCase types in backticks in spec prose are flagged as R4:spec-internal-type", () => {
  const snapshot = sourceFixture(
    {
      "src/core/primitives/ledger.ts": [
        "export interface PublicReceipt { readonly total: number; }",
        "export interface InternalLedger { readonly rows: readonly string[]; }",
        "export type PrivateCursor = { readonly offset: number };",
        "export enum HiddenMode { Fast = 1, Slow = 2 }",
        "export interface State { readonly ready: boolean; }",
        "",
      ].join("\n"),
      "src/ports/api.ts": [
        "import type { InternalLedger, PublicReceipt } from '../core/primitives/ledger.js';",
        "export function getReceipt(): Promise<PublicReceipt> {",
        "  const internal: InternalLedger = { rows: [] };",
        "  void internal;",
        "  return Promise.resolve({ total: 0 });",
        "}",
        "",
      ].join("\n"),
      "spec/billing.md": [
        "# Billing",
        "",
        "Billing uses `PublicReceipt` cleanly.",
        "",
        "- Exposes `PublicReceipt` while leaking `InternalLedger`, `PrivateCursor`, and `HiddenMode` inside `Promise<InternalLedger>`. · {#leaks-internals}",
        "- Mentions `State`, `Duration`, `Event`, `Focus`, `Enter`, `POST` and plain text InternalLedger without backticks. · {#no-false-positives}",
        "",
      ].join("\n"),
      "spec/README.md": "Mentions `InternalLedger` in README.\n",
      "spec/legacy.md": "Mentions `InternalLedger` in legacy area.\n",
      "spec/terms.md": "# Terms\n\n- **internal** — mentions `InternalLedger` in terms.\n",
    },
    {
      srcRoot: "src",
      legacyAreas: ["spec/legacy.md"],
      proofs: {
        attribution: "runtime",
        ports: ["src/ports/api.ts"],
      },
    },
  );

  const findings = specTypeBoundary(snapshot);
  expect(findings.map((item) => item.debtKey)).toEqual([
    "R4:spec-internal-type:spec/billing.md:HiddenMode",
    "R4:spec-internal-type:spec/billing.md:InternalLedger",
    "R4:spec-internal-type:spec/billing.md:PrivateCursor",
  ]);
  expect(findings.every((item) => item.category === "legacy-debt" && item.status === "violation" && item.blocking && item.limit === "")).toBe(true);
  expect(findings[1]?.fix).toBe(
    "Spec references internal type `InternalLedger` (declared in src/core/primitives/ledger.ts), which is not exposed on declared proofs.ports. Describe user-facing behaviour or expose the contract type on a port.",
  );

  const gated = gate(snapshot, snapshot.config);
  expect(gated.findings.filter((item) => item.debtKey.startsWith("R4:spec-internal-type:")).map((item) => item.debtKey)).toEqual([
    "R4:spec-internal-type:spec/billing.md:HiddenMode",
    "R4:spec-internal-type:spec/billing.md:InternalLedger",
    "R4:spec-internal-type:spec/billing.md:PrivateCursor",
  ]);

  expect(enforcedScopes(snapshot.config)).toContain("port-boundary");
  expect(scopeOf("R4:spec-internal-type:spec/billing.md:InternalLedger", snapshot.config)).toBe("port-boundary");
  expect(enforcedScopes(DEFAULT_CONFIG)).not.toContain("port-boundary");
});

test("walks call/construct/index signatures, unions, intersections, and ports compiled in a separate test tsconfig", () => {
  const snapshot = sourceFixture(
    {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
        include: ["src/**/*.ts"],
      }),
      "tsconfig.test.json": JSON.stringify({
        compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
        include: ["oracle/**/*.ts"],
      }),
      "src/core/primitives/contracts.ts": [
        "export interface CallInput { readonly query: string; }",
        "export interface CallOutput { readonly ok: boolean; }",
        "export interface IndexValue { readonly count: number; }",
        "export interface UnionLeft { readonly kind: 'left'; }",
        "export interface UnionRight { readonly kind: 'right'; }",
        "export interface ExtraFacet { readonly tag: string; }",
        "export interface ConstructedClient { readonly id: string; }",
        "export interface PortGateway {",
        "  (input: CallInput): CallOutput;",
        "  new (input: CallInput): ConstructedClient;",
        "  readonly [key: string]: IndexValue;",
        "}",
        "export type CombinedResult = (UnionLeft | UnionRight) & ExtraFacet;",
        "export interface SecretState { readonly token: string; }",
        "",
      ].join("\n"),
      "oracle/ports/gateway-port.ts": [
        "import type { CombinedResult, PortGateway } from '../../src/core/primitives/contracts.js';",
        "export type GatewayContract = { readonly gateway: PortGateway; readonly result: CombinedResult };",
        "",
      ].join("\n"),
      "spec/gateway.md": [
        "# Gateway",
        "",
        "- Exposes `GatewayContract`, `PortGateway`, `CallInput`, `CallOutput`, `ConstructedClient`, `IndexValue`, `CombinedResult`, `UnionLeft`, `UnionRight`, `ExtraFacet`, and leaks `SecretState`. · {#gateway-contract}",
        "",
      ].join("\n"),
    },
    {
      srcRoot: ["src", "oracle"],
      proofs: {
        attribution: "runtime",
        ports: ["oracle/ports/gateway-port.ts"],
      },
    },
  );

  expect(specTypeBoundary(snapshot).map((item) => item.debtKey)).toEqual([
    "R4:spec-internal-type:spec/gateway.md:SecretState",
  ]);
});

test("specTypeBoundary is inactive when proofs.ports is omitted", () => {
  const base = projectSnapshot({
    files: ["src/core/primitives/internal.ts"],
    termFacts: {
      sources: [{ file: "src/core/primitives/internal.ts", factOnly: true }],
      types: [{ file: "src/core/primitives/internal.ts", name: "InternalRecord", properties: [] }],
    },
  });
  const snapshot = {
    ...base,
    prose: [{ file: "spec/app.md", text: "# App\n\n- Uses `InternalRecord`. · {#uses-internal}\n" }],
  };
  expect(specTypeBoundary(snapshot)).toEqual([]);
});
